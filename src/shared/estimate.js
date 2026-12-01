'use strict';

const IDLE_THRESHOLD_W = 15;

/** Hours needed to move from `socPercent` to `targetSoc` at `powerW` (positive = charging). */
function timeToSoc({ socPercent, targetSoc, capacityWh, powerW }) {
  if (![socPercent, targetSoc, capacityWh, powerW].every(Number.isFinite)) return null;
  if (capacityWh <= 0 || Math.abs(powerW) < 1) return null;
  const deltaWh = ((targetSoc - socPercent) / 100) * capacityWh;
  if (deltaWh === 0) return 0;
  if (Math.sign(deltaWh) !== Math.sign(powerW)) return null;
  return Math.abs(deltaWh) / Math.abs(powerW);
}

/**
 * Remaining time estimates for the battery.
 * `batteryPowerW` is normalised: positive = charging, negative = discharging.
 * Charging counts up to `targetSocPercent` (or to 100 % once that level is already reached),
 * discharging counts down to `minSocPercent` (or to 0 % once below it).
 */
function estimateTime({ socPercent, capacityWh, batteryPowerW, minSocPercent = 0, targetSocPercent = 100 }) {
  const result = { state: 'idle', hours: null, targetSoc: null };
  if (![socPercent, capacityWh, batteryPowerW].every(Number.isFinite) || capacityWh <= 0) {
    return result;
  }
  if (batteryPowerW > IDLE_THRESHOLD_W) {
    result.state = 'charging';
    result.targetSoc = socPercent < targetSocPercent ? targetSocPercent : 100;
  } else if (batteryPowerW < -IDLE_THRESHOLD_W) {
    result.state = 'discharging';
    result.targetSoc = socPercent > minSocPercent ? minSocPercent : 0;
  } else {
    return result;
  }
  result.hours = timeToSoc({
    socPercent,
    targetSoc: result.targetSoc,
    capacityWh,
    powerW: batteryPowerW,
  });
  return result;
}

/** Exponential moving average used to smooth jittery power readings. */
class PowerSmoother {
  constructor(alpha = 0.3) {
    this.alpha = alpha;
    this.value = null;
  }
  push(v) {
    if (!Number.isFinite(v)) return this.value;
    if (this.value === null || Math.sign(v) !== Math.sign(this.value)) {
      this.value = v;
    } else {
      this.value = this.alpha * v + (1 - this.alpha) * this.value;
    }
    return this.value;
  }
  reset() {
    this.value = null;
  }
}

module.exports = { estimateTime, timeToSoc, PowerSmoother, IDLE_THRESHOLD_W };
