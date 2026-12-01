'use strict';
const { EventEmitter } = require('node:events');
const { MarstekClient } = require('./marstek');
const { estimateTime, PowerSmoother, IDLE_THRESHOLD_W } = require('../shared/estimate');

const HISTORY_LIMIT = 5000;
const METHOD_NOT_FOUND = -32601;
const OPTIONAL_MAX_FAILS = 3;
const OPTIONAL_BACKOFF_MS = 5 * 60 * 1000;
const OPTIONAL_STALE_MS = 5 * 60 * 1000;
const OFFLINE_AFTER_FAILURES = 3;
// Upper limit of what the device can pull from the grid.
const MAX_GRID_W = 2500;
// SOC at or above which the battery counts as full.
const FULL_SOC = 99.5;
// Marstek devices expose a single instance; the id is part of the protocol, not a user setting.
const DEVICE_ID = 0;

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

const MODE_NAMES = { auto: 'Auto', ai: 'AI', manual: 'Manual', passive: 'Passive', ups: 'UPS' };
const normalizeMode = (m) => (typeof m === 'string' ? MODE_NAMES[m.toLowerCase()] || m : null);

class Poller extends EventEmitter {
  constructor(getSettings) {
    super();
    this.getSettings = getSettings;
    this.client = null;
    this.timer = null;
    this.running = false;
    this.unsupported = new Set();
    this.optional = new Map();
    this.smoother = new PowerSmoother();
    this.history = [];
    this.failures = 0;
    this.state = this._emptyState();
  }

  _emptyState() {
    return { online: false, configured: false, lastUpdate: null, error: null };
  }

  start() {
    this.stop();
    const s = this.getSettings();
    if (!s.ip) {
      this.state = this._emptyState();
      this.emit('state', this.state);
      return;
    }
    this.client = new MarstekClient({ ip: s.ip, port: s.port });
    this.client.on('error', () => {});
    this.unsupported.clear();
    this.optional.clear();
    this.smoother.reset();
    this.failures = 0;
    this.raw = null;
    this.running = true;
    this.state = { ...this._emptyState(), configured: true };
    this._loop();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    if (this.client) this.client.close();
    this.client = null;
  }

  async _loop() {
    const client = this.client;
    while (this.running && this.client === client) {
      await this.poll().catch(() => {});
      const ms = Math.max(2, this.getSettings().pollIntervalSec) * 1000;
      await new Promise((resolve) => {
        this.wake = resolve;
        this.timer = setTimeout(resolve, ms);
      });
    }
  }

  /** Cut the current wait short, e.g. after the refresh interval changed. */
  reschedule() {
    clearTimeout(this.timer);
    if (this.wake) this.wake();
  }

  /** Re-derive the state from the last device answer with the current settings (no network, no new samples). */
  rebuild() {
    if (!this.raw || !this.state.online) return;
    this.state = { ...this._build(this.getSettings(), this.raw, false), lastUpdate: this.state.lastUpdate };
    this.emit('state', this.state);
  }

  /** Optional queries are flaky on some firmwares: reuse the last good answer and back off while they keep failing. */
  async _optional(method, params) {
    const slot = this.optional.get(method) || { fails: 0, retryAt: 0, data: null, dataAt: 0 };
    this.optional.set(method, slot);
    const now = Date.now();
    if (this.unsupported.has(method)) return null;
    if (slot.fails < OPTIONAL_MAX_FAILS || now >= slot.retryAt) {
      try {
        slot.data = await this.client.request(method, params, { retries: 0, timeoutMs: 1500 });
        slot.dataAt = now;
        slot.fails = 0;
      } catch (err) {
        if (err.code === METHOD_NOT_FOUND) this.unsupported.add(method);
        slot.fails += 1;
        if (slot.fails >= OPTIONAL_MAX_FAILS) slot.retryAt = now + OPTIONAL_BACKOFF_MS;
      }
    }
    return slot.data && now - slot.dataAt < OPTIONAL_STALE_MS ? slot.data : null;
  }

  async poll() {
    const client = this.client;
    if (!client) return;
    const s = this.getSettings();
    const params = { id: DEVICE_ID };
    try {
      const es = await client.request('ES.GetStatus', params, { retries: 2 });
      const mode = await this._optional('ES.GetMode', params);
      const bat = await this._optional('Bat.GetStatus', params);
      const pv = await this._optional('PV.GetStatus', params);
      const em = await this._optional('EM.GetStatus', params);
      if (this.client !== client) return;
      this.failures = 0;
      this.raw = { es, mode, bat, pv, em };
      this.state = this._build(s, this.raw);
    } catch (err) {
      if (this.client !== client) return;
      this.failures += 1;
      // A single lost UDP packet should not flip the UI to "offline".
      if (this.state.online && this.failures < OFFLINE_AFTER_FAILURES) return;
      this.state = { ...this.state, configured: true, online: false, error: err.message };
    }
    this.emit('state', this.state);
  }

  _build(s, { es, mode, bat, pv, em }, record = true) {
    const sign = s.batteryPositiveIsCharging ? 1 : -1;
    const soc = num(es.bat_soc) ?? num(bat && bat.soc) ?? num(mode && mode.bat_soc);
    const ratedWh = num(bat && bat.rated_capacity);
    const capacityWh = num(es.bat_cap) ?? ratedWh;
    const pvPower = num(pv && pv.pv_power) ?? num(es.pv_power);
    const gridPower = num(es.ongrid_power) ?? num(mode && mode.ongrid_power);
    const offgridPower = num(es.offgrid_power) ?? num(mode && mode.offgrid_power);
    const rawBat = num(es.bat_power);
    const full = soc !== null && soc >= FULL_SOC;
    let batteryPowerW = rawBat === null ? null : rawBat * sign;
    let batteryPowerEstimated = false;
    // On a full battery the grid carries the off-grid output itself (the battery only idles), so there is
    // nothing to charge and nothing to discharge.
    let fullPassThrough = false;
    if (batteryPowerW === null && gridPower !== null) {
      // Newer firmwares (e.g. Venus E 3.0) do not report bat_power, so derive it from the grid port:
      // its power is negative while importing, so charging = PV + import. Load on the off-grid port is passed
      // through from the grid and does not touch the battery (a 850 W charge shows as -844 W on the grid port).
      batteryPowerW = (pvPower ?? 0) - gridPower;
      batteryPowerEstimated = true;
      if (full) {
        batteryPowerW = 0;
        fullPassThrough = true;
      } else if (Math.abs(batteryPowerW) <= IDLE_THRESHOLD_W && (offgridPower ?? 0) > IDLE_THRESHOLD_W) {
        // With the grid port and solar idle, the load on the off-grid port can only come from the battery.
        batteryPowerW = -offgridPower;
      }
    }
    // After a settings change (e.g. the sign flip) the old smoothed value is meaningless, so start it over.
    if (!record) this.smoother.reset();
    const smoothed = this.smoother.push(batteryPowerW);

    const estimate = estimateTime({
      socPercent: soc,
      capacityWh,
      batteryPowerW: smoothed,
      minSocPercent: s.minSoc,
      targetSocPercent: s.targetSoc,
    });
    estimate.etaTs = estimate.hours === null ? null : Date.now() + estimate.hours * 3600 * 1000;

    // While charging from the grid the device feeds the battery and also carries the off-grid output itself,
    // so the real draw from the grid is the charge plus that output (the port only reports the charge part).
    let gridTotal = gridPower;
    let gridIncludesOutput = false;
    if (gridPower !== null && gridPower < -IDLE_THRESHOLD_W && batteryPowerW !== null && batteryPowerW > IDLE_THRESHOLD_W && (offgridPower ?? 0) > IDLE_THRESHOLD_W) {
      gridTotal = Math.max(-MAX_GRID_W, gridPower - offgridPower);
      gridIncludesOutput = true;
    } else if (fullPassThrough && gridPower !== null && Math.abs(gridPower) <= IDLE_THRESHOLD_W && (offgridPower ?? 0) > IDLE_THRESHOLD_W) {
      // Full battery: the port reports ~0 but the output is fed from the grid.
      gridTotal = -Math.min(MAX_GRID_W, offgridPower);
      gridIncludesOutput = true;
    }

    const now = Date.now();
    if (record) {
      this.history.push({ t: now, soc, bat: batteryPowerW, pv: pvPower, grid: gridTotal, off: offgridPower, temp: num(bat && bat.bat_temp) });
      if (this.history.length > HISTORY_LIMIT) this.history.splice(0, this.history.length - HISTORY_LIMIT);
    }

    return {
      online: true,
      configured: true,
      error: null,
      lastUpdate: now,
      soc,
      capacityWh,
      ratedWh,
      remainingWh: num(bat && bat.bat_capacity) ?? (soc !== null && capacityWh ? (soc / 100) * capacityWh : null),
      tempC: num(bat && bat.bat_temp),
      chargeAllowed: bat ? Boolean(bat.charg_flag) : null,
      dischargeAllowed: bat ? Boolean(bat.dischrg_flag) : null,
      batteryPowerW,
      batteryPowerEstimated,
      pvPowerW: pvPower,
      pvVoltage: num(pv && pv.pv_voltage),
      pvCurrent: num(pv && pv.pv_current),
      gridPowerW: gridTotal,
      gridIncludesOutput,
      offgridPowerW: offgridPower,
      mode: normalizeMode(mode && mode.mode),
      ct: em ? { connected: em.ct_state === 1, total: num(em.total_power), a: num(em.a_power), b: num(em.b_power), c: num(em.c_power) } : null,
      totals: {
        pvWh: num(es.total_pv_energy),
        gridOutWh: num(es.total_grid_output_energy),
        gridInWh: num(es.total_grid_input_energy),
        loadWh: num(es.total_load_energy),
      },
      estimate,
    };
  }

  /** Reuse the polling socket when possible: two sockets on one UDP port would steal each other's replies. */
  async _withClient(port, fn) {
    if (this.client && this.client.port === port) return fn(this.client);
    const client = new MarstekClient({ ip: '', port });
    client.on('error', () => {});
    try {
      return await fn(client);
    } finally {
      client.close();
    }
  }

  testConnection(ip, port) {
    return this._withClient(port, (c) => c.getDevice({ ip, timeoutMs: 2000, retries: 1 }));
  }

  discover(port) {
    return this._withClient(port || this.getSettings().port, (c) => c.discover(2200));
  }
}

module.exports = { Poller };
