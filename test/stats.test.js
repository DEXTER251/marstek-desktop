'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { periodStats, changePercent, previousWindow } = require('../src/shared/stats');

const MIN = 60000;
const mk = (t0, n, f) => Array.from({ length: n }, (_, i) => ({ t: t0 + i * MIN, ...f(i) }));

test('periodStats integrates battery energy and reads counter deltas', () => {
  // 60 minutes at +600 W = 600 Wh charged, then 60 minutes at -300 W = 300 Wh discharged
  const pts = [
    ...mk(0, 60, (i) => ({ bat: 600, soc: 50, temp: 25 + (i === 10 ? 3 : 0), tot: [1000 + i * 10, 0, 0] })),
    ...mk(60 * MIN, 60, () => ({ bat: -300, soc: 60, temp: 26, tot: [1600, 5, 0] })),
  ];
  const s = periodStats(pts, 0, 120 * MIN);
  assert.ok(Math.abs(s.chargedWh - 590) < 11);
  assert.ok(Math.abs(s.dischargedWh - 300) < 11);
  assert.equal(s.maxTemp, 28);
  assert.equal(s.gridInWh, 600);
  assert.equal(s.gridOutWh, 5);
  assert.equal(s.coverage, 1);
});

test('periodStats uses the previous reading as counter baseline and skips gaps', () => {
  const pts = [
    { t: 0, bat: 0, tot: [100, 0, 0] },
    { t: 10 * MIN, bat: 1000, tot: [150, 0, 0] },
    { t: 20 * MIN, bat: 1000, tot: [400, 0, 0] },
  ];
  const s = periodStats(pts, 10 * MIN, 30 * MIN);
  assert.equal(s.gridInWh, 300);
  assert.equal(s.chargedWh, 0); // the 10-minute hole is a gap, not data
  assert.equal(s.samples, 2);
});

test('changePercent and previousWindow', () => {
  assert.equal(changePercent(150, 100), 50);
  assert.equal(changePercent(50, 100), -50);
  assert.equal(changePercent(10, 0), null);
  assert.equal(changePercent(null, 5), null);
  assert.deepEqual(previousWindow(1000, 1600, false), { from: 400, to: 1000 });
  const from = new Date(2026, 11, 2).getTime();
  assert.equal(previousWindow(from, from + 86400000, true).from, new Date(2026, 11, 1).getTime());
});
