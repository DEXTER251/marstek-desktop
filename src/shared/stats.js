'use strict';

const MAX_GAP_MS = 3 * 60 * 1000;
const MINUTE = 60 * 1000;

/**
 * Statistics for [from, to) over minute-resolution points
 * ({ t, soc, bat, pv, grid, off, temp, tot: [gridInWh, gridOutWh, pvWh] }, sorted by time).
 * Battery energy is integrated from power (positive = charging); grid/solar energy comes from the device counters.
 */
function periodStats(points, from, to) {
  const inRange = points.filter((p) => p.t >= from && p.t < to);
  const res = { chargedWh: 0, dischargedWh: 0, gridInWh: null, gridOutWh: null, pvWh: null, maxTemp: null, avgSoc: null, coverage: 0, samples: inRange.length };
  if (!inRange.length) return res;

  for (let i = 1; i < inRange.length; i++) {
    const a = inRange[i - 1];
    const b = inRange[i];
    const dt = b.t - a.t;
    if (dt > MAX_GAP_MS || !Number.isFinite(a.bat) || !Number.isFinite(b.bat)) continue;
    const wh = (((a.bat + b.bat) / 2) * dt) / 3600000;
    if (wh >= 0) res.chargedWh += wh;
    else res.dischargedWh += -wh;
  }

  const temps = inRange.map((p) => p.temp).filter(Number.isFinite);
  if (temps.length) res.maxTemp = Math.max(...temps);
  const socs = inRange.map((p) => p.soc).filter(Number.isFinite);
  if (socs.length) res.avgSoc = socs.reduce((x, y) => x + y, 0) / socs.length;

  // Counter deltas: baseline is the last reading before the period (nothing is lost at the boundary).
  const withTot = inRange.filter((p) => Array.isArray(p.tot));
  if (withTot.length) {
    let before = null;
    for (let i = points.length - 1; i >= 0; i--) {
      if (points[i].t < from && Array.isArray(points[i].tot)) {
        before = points[i];
        break;
      }
    }
    const base = (before || withTot[0]).tot;
    const last = withTot[withTot.length - 1].tot;
    const delta = (i) => (Number.isFinite(last[i]) && Number.isFinite(base[i]) ? Math.max(0, last[i] - base[i]) : null);
    res.gridInWh = delta(0);
    res.gridOutWh = delta(1);
    res.pvWh = delta(2);
  }

  res.coverage = Math.min(1, (inRange.length * MINUTE) / (to - from));
  return res;
}

/** Relative change in percent, or null when it can't be expressed (no baseline). */
function changePercent(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

/**
 * Previous period of the same length ending where the current one starts.
 * Day view compares with the previous calendar day (DST-safe), rolling views with the preceding window.
 */
function previousWindow(from, to, isDay) {
  if (isDay) {
    const d = new Date(from);
    d.setDate(d.getDate() - 1);
    return { from: d.getTime(), to: from };
  }
  return { from: from - (to - from), to: from };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { periodStats, changePercent, previousWindow };
