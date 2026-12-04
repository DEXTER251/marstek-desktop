'use strict';

const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Energy per local day from cumulative counters.
 * points: [{ t, tot: [gridInWh, gridOutWh, pvWh] }]; returns [{ day, t, inWh, outWh, pvWh }] oldest first.
 * The baseline for a day is the last counter value of the previous day (so nothing is lost at midnight).
 */
function dailyEnergy(points) {
  const days = new Map();
  for (const p of points) {
    if (!Array.isArray(p.tot)) continue;
    const key = dayKey(p.t);
    let d = days.get(key);
    if (!d) {
      d = { day: key, t: p.t, first: p.tot, last: p.tot };
      days.set(key, d);
    }
    d.last = p.tot;
  }
  const out = [];
  let prevLast = null;
  for (const d of days.values()) {
    const base = prevLast || d.first;
    const delta = (i) => {
      const a = d.last[i];
      const b = base[i];
      return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, a - b) : 0;
    };
    out.push({ day: d.day, t: d.t, inWh: delta(0), outWh: delta(1), pvWh: delta(2) });
    prevLast = d.last;
  }
  return out;
}

/**
 * Device counters minus the values captured when the user pressed "Reset".
 * A counter that went backwards (device reset or firmware update) is shown as-is.
 */
function energySince(totals, baseline) {
  const keys = ['pvWh', 'gridInWh', 'gridOutWh', 'loadWh'];
  const out = {};
  for (const k of keys) {
    const cur = totals ? totals[k] : null;
    const base = baseline ? baseline[k] : null;
    if (!Number.isFinite(cur)) out[k] = null;
    else if (!Number.isFinite(base)) out[k] = cur;
    else out[k] = cur >= base ? cur - base : cur;
  }
  return out;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { dailyEnergy, dayKey, energySince };
