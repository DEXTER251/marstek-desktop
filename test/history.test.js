'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dailyEnergy } = require('../src/shared/daily');
const { HistoryStore } = require('../src/main/history');

const at = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

test('dailyEnergy uses the previous day as baseline', () => {
  const r = dailyEnergy([
    { t: at(2026, 12, 1, 10), tot: [1000, 100, 0] },
    { t: at(2026, 12, 1, 23, 59), tot: [1500, 150, 0] },
    { t: at(2026, 12, 2, 0, 1), tot: [1520, 150, 0] },
    { t: at(2026, 12, 2, 12), tot: [2000, 180, 10] },
  ]);
  assert.equal(r.length, 2);
  assert.equal(r[0].inWh, 500);
  assert.equal(r[1].inWh, 500);
  assert.equal(r[1].outWh, 30);
});

test('dailyEnergy ignores counter resets and points without totals', () => {
  const r = dailyEnergy([{ t: at(2026, 12, 1, 1) }, { t: at(2026, 12, 1, 2), tot: [500, 0, 0] }, { t: at(2026, 12, 2, 2), tot: [100, 0, 0] }]);
  assert.equal(r[1].inWh, 0);
});

test('HistoryStore averages per minute, persists and reloads', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hist-'));
  const base = Math.floor((Date.now() - 5 * 60000) / 60000) * 60000;
  const s = new HistoryStore(dir);
  s.add({ t: base + 1000, soc: 50, bat: 100, totals: { gridInWh: 10, gridOutWh: 1, pvWh: 0 } });
  s.add({ t: base + 20000, soc: 52, bat: 300 });
  s.add({ t: base + 61000, soc: 60, bat: 500 });
  assert.equal(s.get().length, 1);
  assert.equal(s.get()[0].soc, 51);
  assert.equal(s.get()[0].bat, 200);
  assert.deepEqual(s.get()[0].tot, [10, 1, 0]);
  const again = new HistoryStore(dir);
  assert.equal(again.get().length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
