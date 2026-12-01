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

test('while charging, the grid shows the charge plus the off-grid output (capped at 2.5 kW)', () => {
  const p = new Poller(() => settings);
  const s = build(p, { bat_soc: 98, bat_cap: 5120, pv_power: 0, ongrid_power: -844, offgrid_power: 340 });
  assert.equal(s.batteryPowerW, 844); // battery power still comes from the raw grid port
  assert.equal(s.gridPowerW, -1184);
  assert.equal(s.gridIncludesOutput, true);
  const big = build(p, { bat_soc: 50, bat_cap: 5120, pv_power: 0, ongrid_power: -2300, offgrid_power: 900 });
  assert.equal(big.gridPowerW, -2500);
});

test('grid is left as reported when not charging', () => {
  const p = new Poller(() => settings);
  const s = build(p, { bat_soc: 98, bat_cap: 5120, pv_power: 0, ongrid_power: 0, offgrid_power: 340 });
  assert.equal(s.gridPowerW, 0);
  assert.equal(s.gridIncludesOutput, false);
});

test('full battery: the output is fed from the grid, the battery neither charges nor discharges', () => {
  const p = new Poller(() => settings);
  const idleGrid = build(p, { bat_soc: 100, bat_cap: 5120, pv_power: 0, ongrid_power: 0, offgrid_power: 181 });
  assert.equal(idleGrid.batteryPowerW, 0);
  assert.equal(idleGrid.estimate.state, 'idle');
  assert.equal(idleGrid.gridPowerW, -181);
  assert.equal(idleGrid.gridIncludesOutput, true);
  const reported = build(p, { bat_soc: 100, bat_cap: 5120, pv_power: 0, ongrid_power: -190, offgrid_power: 181 });
  assert.equal(reported.batteryPowerW, 0);
  assert.equal(reported.gridPowerW, -190);
  assert.equal(reported.gridIncludesOutput, false);
});
