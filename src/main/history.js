'use strict';
const fs = require('node:fs');
const path = require('node:path');

const RETENTION_MS = 30 * 24 * 3600 * 1000;
const MINUTE = 60 * 1000;

/**
 * Keeps a persistent, minute-resolution history (JSON lines) next to the settings.
 * Samples are averaged per minute and appended when the minute rolls over.
 */
class HistoryStore {
  constructor(dir, now = Date.now) {
    this.file = path.join(dir, 'history.jsonl');
    this.now = now;
    this.points = [];
    this.bucket = null;
    this.load();
  }

  load() {
    let lines = [];
    try {
      lines = fs.readFileSync(this.file, 'utf8').split('\n');
    } catch {
      return;
    }
    const cutoff = this.now() - RETENTION_MS;
    for (const line of lines) {
      if (!line) continue;
      try {
        const p = JSON.parse(line);
        if (Number.isFinite(p.t) && p.t >= cutoff) this.points.push(p);
      } catch {
        /* skip a partially written line */
      }
    }
    this.points.sort((a, b) => a.t - b.t);
    try {
      fs.writeFileSync(this.file, this.points.map((p) => JSON.stringify(p)).join('\n') + (this.points.length ? '\n' : ''));
    } catch {
      /* non-fatal: history just won't be compacted */
    }
  }

  /** sample: { t, soc, bat, pv, grid, off, temp, totals: { pvWh, gridInWh, gridOutWh } } */
  add(sample) {
    const minute = Math.floor(sample.t / MINUTE) * MINUTE;
    if (this.bucket && this.bucket.minute !== minute) this.flush();
    if (!this.bucket) this.bucket = { minute, n: {}, sum: {}, totals: null };
    for (const key of ['soc', 'bat', 'pv', 'grid', 'off', 'temp']) {
      if (Number.isFinite(sample[key])) {
        this.bucket.sum[key] = (this.bucket.sum[key] || 0) + sample[key];
        this.bucket.n[key] = (this.bucket.n[key] || 0) + 1;
      }
    }
    if (sample.totals) this.bucket.totals = sample.totals;
  }

  flush() {
    const b = this.bucket;
    this.bucket = null;
    if (!b) return;
    const point = { t: b.minute };
    for (const key of Object.keys(b.sum)) point[key] = Math.round((b.sum[key] / b.n[key]) * 10) / 10;
    if (b.totals) point.tot = [b.totals.gridInWh ?? null, b.totals.gridOutWh ?? null, b.totals.pvWh ?? null];
    this.points.push(point);
    const cutoff = this.now() - RETENTION_MS;
    while (this.points.length && this.points[0].t < cutoff) this.points.shift();
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.appendFileSync(this.file, `${JSON.stringify(point)}\n`);
    } catch {
      /* disk errors must not break monitoring */
    }
  }

  get() {
    return this.points;
  }
}

module.exports = { HistoryStore, RETENTION_MS };
