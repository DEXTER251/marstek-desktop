'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SettingsStore } = require('../src/main/settings');
const { Poller } = require('../src/main/poller');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'set-'));

test('settings clamp numbers and drop keys that are no longer settings', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ ip: '10.0.0.5', deviceId: 3, capacityWhOverride: 999, pollIntervalSec: 0, targetSoc: 500 }));
  const s = new SettingsStore(dir);
  const v = s.get();
  assert.equal(v.ip, '10.0.0.5');
  assert.equal(v.pollIntervalSec, 2);
  assert.equal(v.targetSoc, 100);
  assert.equal('deviceId' in v, false);
  assert.equal('capacityWhOverride' in v, false);
  assert.equal(s.update({ minSoc: 500, lowSocAlert: -5 }).minSoc, 90);
  assert.equal(s.get().lowSocAlert, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rebuild re-applies settings to the last device answer without a new poll', () => {
  let settings = { minSoc: 0, targetSoc: 100, batteryPositiveIsCharging: true, pollIntervalSec: 5 };
  const p = new Poller(() => settings);
  p.raw = { es: { bat_soc: 50, bat_cap: 5000, bat_power: 1000 }, mode: null, bat: null, pv: null, em: null };
  p.state = p._build(settings, p.raw);
  assert.equal(p.state.estimate.state, 'charging');
  assert.equal(p.state.estimate.targetSoc, 100);
  const samples = p.history.length;

  const emitted = [];
  p.on('state', (s) => emitted.push(s));
  settings = { ...settings, targetSoc: 80 };
  p.rebuild();
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].estimate.targetSoc, 80);
  assert.equal(emitted[0].estimate.hours, 1.5);
  assert.equal(p.history.length, samples);

  settings = { ...settings, batteryPositiveIsCharging: false };
  p.rebuild();
  assert.equal(p.state.estimate.state, 'discharging');
});
