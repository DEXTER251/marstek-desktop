'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Poller } = require('../src/main/poller');

const settings = { minSoc: 0, targetSoc: 100, batteryPositiveIsCharging: true, pollIntervalSec: 5 };
const build = (poller, es) => poller._build(settings, { es, mode: null, bat: null, pv: null, em: null });

test('without bat_power the load on the off-grid port is not taken from the battery (UPS, 97 %, 850 W charge)', () => {
  const p = new Poller(() => settings);
  const s = build(p, { bat_soc: 97, bat_cap: 5120, pv_power: 0, ongrid_power: -844, offgrid_power: 221 });
  assert.equal(s.batteryPowerW, 844);
  assert.equal(s.batteryPowerEstimated, true);
  assert.equal(s.estimate.state, 'charging');
});

test('grid and solar idle with a load on the off-grid port means the battery is discharging', () => {
  const p = new Poller(() => settings);
  const s = build(p, { bat_soc: 99, bat_cap: 5120, pv_power: 0, ongrid_power: 0, offgrid_power: 181 });
  assert.equal(s.batteryPowerW, -181);
  assert.equal(s.estimate.state, 'discharging');
  assert.ok(s.estimate.hours > 20);
});

test('truly idle battery (no grid, no solar, no load) stays idle', () => {
  const p = new Poller(() => settings);
  const s = build(p, { bat_soc: 100, bat_cap: 5120, pv_power: 0, ongrid_power: 0, offgrid_power: 0 });
  assert.equal(s.batteryPowerW, 0);
  assert.equal(s.estimate.state, 'idle');
});

test('a real bat_power from the device is used as is', () => {
  const p = new Poller(() => settings);
  const s = build(p, { bat_soc: 50, bat_cap: 5000, bat_power: -700, ongrid_power: 0, offgrid_power: 700 });
  assert.equal(s.batteryPowerW, -700);
  assert.equal(s.batteryPowerEstimated, false);
});
