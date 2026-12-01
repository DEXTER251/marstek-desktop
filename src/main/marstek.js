'use strict';
const dgram = require('node:dgram');
const os = require('node:os');
const { EventEmitter } = require('node:events');

const DISCOVERY_PAYLOAD = { id: 0, method: 'Marstek.GetDevice', params: { ble_mac: '0' } };

class MarstekError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'MarstekError';
    this.code = code;
  }
}

/**
 * Minimal client for the Marstek local Open API (JSON over UDP).
 * The device replies to the port it is configured with, so we try to bind
 * the same local port and fall back to a random one if it is already in use.
 */
class MarstekClient extends EventEmitter {
  constructor({ ip, port = 30000, timeoutMs = 2500, retries = 1 } = {}) {
    super();
    this.ip = ip;
    this.port = Number(port) || 30000;
    this.timeoutMs = timeoutMs;
    this.retries = retries;
    this.socket = null;
    this.pending = new Map();
    this.nextId = 1;
    this.queue = Promise.resolve();
    this.discoveryHandler = null;
  }

  async open() {
    if (this.socket) return;
    try {
      this.socket = await this._bind(this.port);
    } catch {
      this.socket = await this._bind(0);
    }
    this.socket.on('message', (msg, rinfo) => this._onMessage(msg, rinfo));
    this.socket.on('error', (err) => this.emit('error', err));
  }

  _bind(port) {
    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      const onError = (err) => {
        socket.close();
        reject(err);
      };
      socket.once('error', onError);
      socket.bind(port, () => {
        socket.removeListener('error', onError);
        try {
          socket.setBroadcast(true);
        } catch {
          /* ignore */
        }
        resolve(socket);
      });
    });
  }

  close() {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new MarstekError('Client closed', 'CLOSED'));
    }
    this.pending.clear();
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        /* ignore */
      }
      this.socket = null;
    }
  }

  _onMessage(buf, rinfo) {
    let data;
    try {
      data = JSON.parse(buf.toString('utf8'));
    } catch {
      return;
    }
    if (!data || typeof data !== 'object') return;
    if (this.discoveryHandler && data.result && data.result.ble_mac !== undefined) {
      this.discoveryHandler(data, rinfo);
    }
    const entry = this.pending.get(data.id);
    if (!entry || rinfo.address !== entry.ip) return;
    clearTimeout(entry.timer);
    this.pending.delete(data.id);
    if (data.error) {
      entry.reject(new MarstekError(data.error.message || 'Device error', data.error.code));
    } else {
      entry.resolve(data.result || {});
    }
  }

  _send(payload, ip, port) {
    return new Promise((resolve, reject) => {
      const buf = Buffer.from(JSON.stringify(payload));
      this.socket.send(buf, port, ip, (err) => (err ? reject(err) : resolve()));
    });
  }

  /** Requests are serialized: the device handles one command at a time. */
  request(method, params = { id: 0 }, opts = {}) {
    const run = () => this._request(method, params, opts);
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  async _request(method, params, { timeoutMs = this.timeoutMs, retries = this.retries, ip = this.ip } = {}) {
    if (!this.socket) await this.open();
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const id = this.nextId++;
      try {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            this.pending.delete(id);
            reject(new MarstekError(`Timeout waiting for ${method}`, 'TIMEOUT'));
          }, timeoutMs);
          this.pending.set(id, { resolve, reject, timer, ip });
          this._send({ id, method, params }, ip, this.port).catch((err) => {
            clearTimeout(timer);
            this.pending.delete(id);
            reject(err);
          });
        });
      } catch (err) {
        lastErr = err;
        if (err.code !== 'TIMEOUT') throw err;
      }
    }
    throw lastErr;
  }

  getDevice(opts) {
    return this.request('Marstek.GetDevice', { ble_mac: '0' }, opts);
  }

  /** Broadcast discovery; resolves with all devices found within `waitMs`. */
  async discover(waitMs = 2000) {
    if (!this.socket) await this.open();
    const found = new Map();
    this.discoveryHandler = (data, rinfo) => {
      const r = data.result;
      found.set(r.ble_mac || rinfo.address, {
        ip: r.ip || rinfo.address,
        device: r.device || 'Marstek',
        version: r.ver,
        bleMac: r.ble_mac,
        wifiMac: r.wifi_mac,
        wifiName: r.wifi_name,
        port: rinfo.port,
      });
    };
    try {
      const targets = new Set(['255.255.255.255']);
      for (const list of Object.values(os.networkInterfaces())) {
        for (const a of list || []) {
          if (a.family !== 'IPv4' || a.internal) continue;
          const ip = a.address.split('.').map(Number);
          const mask = a.netmask.split('.').map(Number);
          targets.add(ip.map((o, i) => (o | (~mask[i] & 255))).join('.'));
        }
      }
      // 255.255.255.255 leaves through a single (possibly virtual) adapter, so also hit each subnet broadcast.
      for (const target of targets) await this._send(DISCOVERY_PAYLOAD, target, this.port).catch(() => {});
      await new Promise((r) => setTimeout(r, waitMs));
    } finally {
      this.discoveryHandler = null;
    }
    return [...found.values()];
  }
}

module.exports = { MarstekClient, MarstekError };
