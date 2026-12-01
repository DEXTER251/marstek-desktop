'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { estimateTime, timeToSoc, PowerSmoother } = require('../src/shared/estimate');

test('charging: time to full from SOC and capacity', () => {
  const r = estimateTime({ socPercent: 50, capacityWh: 5000, batteryPowerW: 1250 });
  assert.equal(r.state, 'charging');
  assert.equal(r.targetSoc, 100);
  assert.equal(r.hours, 2);
});

test('discharging: time to minimum SOC', () => {
  const r = estimateTime({ socPercent: 60, capacityWh: 5000, batteryPowerW: -500, minSocPercent: 10 });
  assert.equal(r.state, 'discharging');
  assert.equal(r.hours, 5);
});

test('idle: no estimate near zero power', () => {
  const r = estimateTime({ socPercent: 60, capacityWh: 5000, batteryPowerW: 5 });
  assert.equal(r.state, 'idle');
  assert.equal(r.hours, null);
});

test('charging counts to the target SOC, and to 100 % once the target is reached', () => {
  const toTarget = estimateTime({ socPercent: 50, capacityWh: 5000, batteryPowerW: 1000, targetSocPercent: 80 });
  assert.equal(toTarget.targetSoc, 80);
  assert.equal(toTarget.hours, 1.5);
  const past = estimateTime({ socPercent: 85, capacityWh: 5000, batteryPowerW: 1000, targetSocPercent: 80 });
  assert.equal(past.targetSoc, 100);
  assert.equal(past.hours, 0.75);
});

test('discharge below the minimum SOC counts to 0 %', () => {
  const r = estimateTime({ socPercent: 8, capacityWh: 5000, batteryPowerW: -400, minSocPercent: 10 });
  assert.equal(r.targetSoc, 0);
  assert.equal(r.hours, 1);
});

test('invalid input yields no estimate', () => {
  assert.equal(estimateTime({ socPercent: null, capacityWh: 5000, batteryPowerW: 500 }).hours, null);
  assert.equal(estimateTime({ socPercent: 50, capacityWh: 0, batteryPowerW: 500 }).hours, null);
});

test('timeToSoc: wrong direction returns null, equal returns 0', () => {
  assert.equal(timeToSoc({ socPercent: 50, targetSoc: 80, capacityWh: 1000, powerW: -100 }), null);
  assert.equal(timeToSoc({ socPercent: 50, targetSoc: 50, capacityWh: 1000, powerW: 100 }), 0);
  assert.equal(timeToSoc({ socPercent: 50, targetSoc: 20, capacityWh: 1000, powerW: -100 }), 3);
});

test('PowerSmoother averages and resets on direction change', () => {
  const s = new PowerSmoother(0.5);
  assert.equal(s.push(1000), 1000);
  assert.equal(s.push(500), 750);
  assert.equal(s.push(-300), -300);
});
