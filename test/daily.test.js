'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { energySince } = require('../src/shared/daily.js');

test('energySince subtracts the baseline captured at reset', () => {
  const r = energySince({ pvWh: 0, gridInWh: 45371, gridOutWh: 3446, loadWh: null }, { pvWh: 0, gridInWh: 44000, gridOutWh: 3446, loadWh: null });
  assert.deepEqual(r, { pvWh: 0, gridInWh: 1371, gridOutWh: 0, loadWh: null });
});

test('energySince without a baseline returns raw counters', () => {
  assert.equal(energySince({ gridInWh: 500 }, null).gridInWh, 500);
  assert.equal(energySince(null, null).pvWh, null);
});

test('energySince shows the raw value when a counter went backwards', () => {
  assert.equal(energySince({ gridInWh: 10 }, { gridInWh: 5000 }).gridInWh, 10);
});
