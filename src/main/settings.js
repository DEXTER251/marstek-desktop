'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = Object.freeze({
  ip: '',
  port: 30000,
  pollIntervalSec: 5,
  minSoc: 0,
  targetSoc: 100,
  // Sign conventions are not documented by Marstek and can be flipped here.
  batteryPositiveIsCharging: true,
  language: 'auto',
  startMinimized: false,
  minimizeToTray: true,
  autoStart: false,
  notifications: true,
  lowSocAlert: 15,
  // JSON of the device energy counters at the moment the user pressed "Reset" ('' = show raw device counters).
  totalsBaseline: '',
});

// [min, max] for numeric settings; values outside are clamped.
const LIMITS = Object.freeze({
  port: [1, 65535],
  pollIntervalSec: [2, 300],
  minSoc: [0, 90],
  targetSoc: [10, 100],
  lowSocAlert: [0, 90],
});

class SettingsStore {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    this.data = { ...DEFAULTS };
    this.load();
  }

  load() {
    this.data = { ...DEFAULTS };
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      // Ignore keys that are no longer settings (older versions wrote more).
      for (const key of Object.keys(DEFAULTS)) {
        if (raw[key] !== undefined) this.data[key] = coerce(key, raw[key]);
      }
    } catch {
      /* first run or unreadable file: defaults */
    }
  }

  get() {
    return { ...this.data };
  }

  update(patch) {
    const next = { ...this.data };
    for (const key of Object.keys(DEFAULTS)) {
      if (patch[key] !== undefined) next[key] = coerce(key, patch[key]);
    }
    this.data = next;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(next, null, 2));
    return this.get();
  }

  isConfigured() {
    return Boolean(this.data.ip);
  }
}

function coerce(key, value) {
  const def = DEFAULTS[key];
  if (typeof def === 'number') {
    const n = Number(value);
    if (!Number.isFinite(n)) return def;
    const [lo, hi] = LIMITS[key] || [-Infinity, Infinity];
    return Math.min(hi, Math.max(lo, n));
  }
  if (typeof def === 'boolean') return Boolean(value);
  return String(value).trim();
}

module.exports = { SettingsStore, DEFAULTS, LIMITS };
