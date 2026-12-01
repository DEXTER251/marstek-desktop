'use strict';
/* global periodStats, changePercent, previousWindow, dailyEnergy, dayKey, marstek, lang, t, nf, fmtPower, fmtEnergy, fmtDur, fmtClock, live, longHist */

const KEYS = ['soc', 'bat', 'pv', 'grid', 'off', 'temp'];
const NICE_BUCKET_SECONDS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600];
const COLORS = { soc: '#4ade80', bat: '#38bdf8', pv: '#fbb040', grid: '#a78bfa', off: '#94a3b8', temp: '#f472b6' };

let view = { mode: 'range', minutes: 60, day: null };
let model = null;
let hoverIdx = null;
let statsLang = null;

/* ---------- window & data ---------- */
function viewWindow() {
  if (view.mode === 'day') {
    const [y, m, d] = view.day.split('-').map(Number);
    return { from: new Date(y, m - 1, d).getTime(), to: new Date(y, m - 1, d + 1).getTime(), isDay: true };
  }
  const to = Date.now();
  return { from: to - view.minutes * 60000, to, isDay: false };
}

function pointsIn(from, to) {
  const liveStart = live.length ? live[0].t : Infinity;
  const older = longHist.filter((p) => p.t >= from && p.t < to && p.t < liveStart);
  return older.concat(live.filter((p) => p.t >= from && p.t < to));
}

/** Averages points into fixed time buckets so long ranges show a few smooth points instead of thousands. */
function bucketize(points, from, to, target) {
  const want = (to - from) / target;
  const seconds = NICE_BUCKET_SECONDS.find((s) => s * 1000 >= want) || 21600;
  const bucketMs = seconds * 1000;
  if (bucketMs <= 5000 || !points.length) return { data: points, bucketMs: 0 };
  const groups = new Map();
  for (const p of points) {
    const k = Math.floor(p.t / bucketMs);
    let g = groups.get(k);
    if (!g) {
      g = { sumT: 0, n: 0, sum: {}, cnt: {} };
      groups.set(k, g);
    }
    g.sumT += p.t;
    g.n += 1;
    for (const key of KEYS) {
      if (Number.isFinite(p[key])) {
        g.sum[key] = (g.sum[key] || 0) + p[key];
        g.cnt[key] = (g.cnt[key] || 0) + 1;
      }
    }
  }
  const data = [...groups.values()].map((g) => {
    const o = { t: g.sumT / g.n };
    for (const key of KEYS) o[key] = g.cnt[key] ? g.sum[key] / g.cnt[key] : null;
    return o;
  });
  return { data, bucketMs };
}

/* ---------- formatting ---------- */
function fmtAxis(ts, span) {
  const d = new Date(ts);
  if (span <= 36 * 3600000) return fmtClock(ts);
  if (span <= 8 * 86400000) return `${d.toLocaleDateString(lang, { weekday: 'short' })} ${fmtClock(ts)}`;
  return d.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
}
const fmtDateTime = (ts) => new Date(ts).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtDay = (ts) => new Date(ts).toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'long' });
const fmtBucket = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)} s` : fmtDur(ms / 3600000));

/* ---------- canvas ---------- */
function prepCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.font = '11px "Segoe UI", sans-serif';
  return { ctx, w, h };
}

function drawChart() {
  const canvas = $('chart');
  if (!canvas || canvas.offsetParent === null) return;
  const { ctx, w, h } = prepCanvas(canvas);
  const pad = { l: 52, r: 38, t: 10, b: 24 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const win = viewWindow();
  const span = win.to - win.from;
  const target = view.mode === 'range' && view.minutes <= 60 ? 180 : 120;
  const { data, bucketMs } = bucketize(pointsIn(win.from, win.to), win.from, win.to, target);

  const maxP = Math.max(200, ...data.map((p) => Math.abs(p.bat ?? 0)), ...data.map((p) => p.pv ?? 0));
  const limit = Math.ceil(maxP / 100) * 100;
  const x = (tm) => pad.l + ((tm - win.from) / span) * pw;
  const yP = (v) => pad.t + ph / 2 - (v / limit) * (ph / 2);
  const yS = (v) => pad.t + ph - (v / 100) * ph;
  const gapMs = Math.max(3 * 60000, bucketMs * 3);
  model = { data, bucketMs, win, pad, pw, w, h, x, gapMs };

  ctx.fillStyle = '#8c97b2';
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const yy = pad.t + (ph / 4) * i;
    ctx.beginPath();
    ctx.moveTo(pad.l, yy);
    ctx.lineTo(w - pad.r, yy);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(limit - (limit / 2) * i)}`, pad.l - 8, yy + 4);
    ctx.textAlign = 'left';
    ctx.fillText(`${100 - 25 * i}%`, w - pad.r + 6, yy + 4);
  }
  for (let i = 0; i <= 4; i++) {
    ctx.textAlign = i === 0 ? 'left' : i === 4 ? 'right' : 'center';
    ctx.fillText(fmtAxis(win.from + (span / 4) * i, span), pad.l + (pw / 4) * i, h - 6);
  }

  // Break lines over gaps (app closed / device offline) instead of drawing a misleading straight segment.
  const line = (key, yFn, color, fill) => {
    const pts = data.filter((p) => Number.isFinite(p[key]));
    if (pts.length < 1) return;
    const segments = [];
    let seg = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].t - pts[i - 1].t > gapMs) {
        segments.push(seg);
        seg = [];
      }
      seg.push(pts[i]);
    }
    segments.push(seg);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    for (const s of segments) {
      if (s.length < 2) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x(s[0].t), yFn(s[0][key]), 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      s.forEach((p, i) => (i ? ctx.lineTo(x(p.t), yFn(p[key])) : ctx.moveTo(x(p.t), yFn(p[key]))));
      ctx.stroke();
      if (fill) {
        ctx.lineTo(x(s[s.length - 1].t), yFn(0));
        ctx.lineTo(x(s[0].t), yFn(0));
        ctx.closePath();
        const g = ctx.createLinearGradient(0, pad.t, 0, pad.t + ph);
        g.addColorStop(0, `${color}55`);
        g.addColorStop(1, `${color}08`);
        ctx.fillStyle = g;
        ctx.fill();
      }
    }
  };
  line('bat', yP, COLORS.bat, true);
  if (data.some((p) => p.pv)) line('pv', yP, COLORS.pv, false);
  line('soc', yS, COLORS.soc, false);

  const hp = hoverIdx !== null ? data[hoverIdx] : null;
  if (!hp) {
    $('chartTip').classList.add('hidden');
    return;
  }
  const hx = x(hp.t);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(hx, pad.t);
  ctx.lineTo(hx, pad.t + ph);
  ctx.stroke();
  ctx.setLineDash([]);
  const dot = (v, yFn, color) => {
    if (!Number.isFinite(v)) return;
    ctx.fillStyle = '#0b1020';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hx, yFn(v), 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  };
  dot(hp.bat, yP, COLORS.bat);
  if (data.some((p) => p.pv)) dot(hp.pv, yP, COLORS.pv);
  dot(hp.soc, yS, COLORS.soc);
  showTip(hp, hx);
}

function showTip(p, hx) {
  const tip = $('chartTip');
  tip.replaceChildren();
  const head = document.createElement('div');
  head.className = 'tip-time';
  head.textContent = fmtDateTime(p.t);
  tip.appendChild(head);

  const row = (color, label, value, note) => {
    const r = document.createElement('div');
    r.className = 'tip-row';
    const dot = document.createElement('i');
    dot.style.background = color;
    const l = document.createElement('span');
    l.className = 'tip-l';
    l.textContent = label;
    const v = document.createElement('b');
    v.textContent = value;
    r.append(dot, l, v);
    if (note) {
      const n = document.createElement('small');
      n.textContent = note;
      r.appendChild(n);
    }
    tip.appendChild(r);
  };
  const has = Number.isFinite;
  if (has(p.soc)) row(COLORS.soc, t('legendSoc'), `${nf(1).format(p.soc)}%`);
  if (has(p.bat)) row(COLORS.bat, t('batPower'), fmtPower(p.bat, true), p.bat > 15 ? t('charging') : p.bat < -15 ? t('discharging') : '');
  if (has(p.pv)) row(COLORS.pv, t('solar'), fmtPower(p.pv));
  if (has(p.grid)) row(COLORS.grid, t('grid'), fmtPower(p.grid), Math.abs(p.grid) < 15 ? '' : t(p.grid < 0 ? 'gridImport' : 'gridExport'));
  if (has(p.off)) row(COLORS.off, t('offgrid'), fmtPower(p.off));
  if (has(p.temp)) row(COLORS.temp, t('temp'), `${nf(1).format(p.temp)} °C`);
  if (model.bucketMs >= 30000) {
    const foot = document.createElement('div');
    foot.className = 'tip-foot';
    foot.textContent = t('avgOver', { d: fmtBucket(model.bucketMs) });
    tip.appendChild(foot);
  }

  tip.classList.remove('hidden');
  const wrapW = $('chartWrap').clientWidth;
  const left = hx + 16 + tip.offsetWidth > wrapW ? hx - 16 - tip.offsetWidth : hx + 16;
  tip.style.left = `${Math.max(4, left)}px`;
  tip.style.top = '12px';
}

function onChartMove(e) {
  if (!model || !model.data.length) return;
  const rect = $('chart').getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const { data, win, pad, pw, gapMs } = model;
  if (mx < pad.l || mx > pad.l + pw) return clearHover();
  const tm = win.from + ((mx - pad.l) / pw) * (win.to - win.from);
  let lo = 0;
  let hi = data.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (data[mid].t < tm) lo = mid;
    else hi = mid;
  }
  const idx = Math.abs(data[lo].t - tm) <= Math.abs(data[hi].t - tm) ? lo : hi;
  if (Math.abs(data[idx].t - tm) > gapMs) return clearHover();
  if (idx !== hoverIdx) {
    hoverIdx = idx;
    drawChart();
  }
}

function clearHover() {
  if (hoverIdx === null) return;
  hoverIdx = null;
  drawChart();
}

/* ---------- statistics ---------- */
function deltaInfo(cur, prev, c, p, kind, fmt) {
  if (cur.samples === 0 || c === null) return null;
  if (prev.samples === 0 || p === null) return { text: t('cmpNoData'), cls: 'muted' };
  if (kind === 'temp') {
    const d = c - p;
    if (Math.abs(d) < 0.1) return { text: t('cmpSame'), cls: '', prev: fmt(p) };
    return { text: `${d > 0 ? '▲' : '▼'} ${nf(1).format(Math.abs(d))} °C`, cls: d > 0 ? 'up' : 'down', prev: fmt(p) };
  }
  const pct = changePercent(c, p);
  if (pct === null) return { text: c > 0 ? t('cmpNoData') : t('cmpSame'), cls: 'muted' };
  if (Math.abs(pct) < 1) return { text: t('cmpSame'), cls: '', prev: fmt(p) };
  const text = `${pct > 0 ? '▲' : '▼'} ${t(pct > 0 ? 'cmpMore' : 'cmpLess', { p: nf(0).format(Math.abs(pct)) })}`;
  return { text, cls: pct > 0 ? 'up' : 'down', prev: fmt(p) };
}

function refreshStats() {
  statsLang = lang;
  const win = viewWindow();
  const effTo = Math.min(win.to, Date.now());
  let prevWin = previousWindow(win.from, win.to, win.isDay);
  // Compare like with like: today so far against the same elapsed part of yesterday.
  if (win.isDay) prevWin = { from: prevWin.from, to: prevWin.from + (effTo - win.from) };
  const cur = periodStats(longHist, win.from, effTo);
  const prev = periodStats(longHist, prevWin.from, prevWin.to);

  $('statsPeriod').textContent = win.isDay
    ? `${fmtDay(win.from)} · ${t('vsPrev')}: ${fmtDay(prevWin.from)}`
    : `${fmtDateTime(win.from)} – ${fmtDateTime(effTo)} · ${t('vsPrev')}: ${fmtDateTime(prevWin.from)} – ${fmtDateTime(prevWin.to)}`;

  const energy = (wh) => fmtEnergy(wh);
  const temp = (v) => `${nf(1).format(v)} °C`;
  const tiles = [
    { label: t('charged'), c: cur.chargedWh, p: prev.chargedWh, fmt: energy },
    { label: t('discharged'), c: cur.dischargedWh, p: prev.dischargedWh, fmt: energy },
  ];
  if (cur.gridInWh !== null) tiles.push({ label: t('legendIn'), c: cur.gridInWh, p: prev.gridInWh, fmt: energy });
  if (cur.gridOutWh !== null) tiles.push({ label: t('legendOut'), c: cur.gridOutWh, p: prev.gridOutWh, fmt: energy });
  if (cur.pvWh > 0 || prev.pvWh > 0) tiles.push({ label: t('legendPv'), c: cur.pvWh, p: prev.pvWh, fmt: energy });
  if (cur.maxTemp !== null) tiles.push({ label: t('maxTemp'), c: cur.maxTemp, p: prev.maxTemp, fmt: temp, kind: 'temp' });

  const grid = $('statsGrid');
  grid.replaceChildren();
  for (const tile of tiles) {
    const el = document.createElement('div');
    el.className = 'stat';
    const k = document.createElement('div');
    k.className = 'tile-k';
    k.textContent = tile.label;
    const v = document.createElement('div');
    v.className = 'stat-v';
    v.textContent = cur.samples && tile.c !== null ? tile.fmt(tile.c) : '—';
    el.append(k, v);
    const d = deltaInfo(cur, prev, tile.c, tile.p, tile.kind, tile.fmt);
    if (d) {
      const dl = document.createElement('div');
      dl.className = `stat-d ${d.cls}`;
      dl.textContent = d.text;
      el.appendChild(dl);
      if (d.prev) {
        const pl = document.createElement('div');
        pl.className = 'stat-p';
        pl.textContent = `${t('previous')}: ${d.prev}`;
        el.appendChild(pl);
      }
    }
    grid.appendChild(el);
  }

  const notes = [];
  if (cur.samples && cur.coverage < 0.95) notes.push(t('coverage', { p: Math.round(cur.coverage * 100) }));
  if (prev.samples && prev.coverage < 0.95) notes.push(`${t('previous')}: ${t('coverage', { p: Math.round(prev.coverage * 100) })}`);
  $('statsNote').textContent = notes.join(' · ');
  $('statsCard').classList.toggle('hidden', !longHist.length);
}

/** "+x today" under the lifetime counters, from the persisted history. */
function updateToday() {
  const today = dailyEnergy(longHist).find((d) => d.day === dayKey(Date.now()));
  const set = (id, wh) => {
    $(id).textContent = today ? `+${fmtEnergy(wh)} ${t('today')}` : '';
  };
  set('todPv', today && today.pvWh);
  set('todIn', today && today.inWh);
  set('todOut', today && today.outWh);
}

/* ---------- controls ---------- */
function syncControls() {
  document.querySelectorAll('#rangeSeg button').forEach((b) => b.classList.toggle('active', view.mode === 'range' && Number(b.dataset.range) === view.minutes));
  $('dayPick').classList.toggle('active', view.mode === 'day');
  const input = $('dayInput');
  input.value = view.mode === 'day' ? view.day : '';
  const today = dayKey(Date.now());
  input.max = today;
  const first = longHist.length ? dayKey(longHist[0].t) : null;
  if (first) input.min = first;
  $('dayNext').disabled = view.mode !== 'day' || view.day >= today;
  $('dayPrev').disabled = Boolean(first) && view.mode === 'day' && view.day <= first;
}

function applyView(next) {
  view = next;
  hoverIdx = null;
  syncControls();
  drawChart();
  refreshStats();
}

function shiftDay(delta) {
  const base = view.mode === 'day' ? view.day : dayKey(Date.now());
  const [y, m, d] = base.split('-').map(Number);
  const key = dayKey(new Date(y, m - 1, d + delta).getTime());
  if (key > dayKey(Date.now())) return;
  applyView({ mode: 'day', minutes: 0, day: key });
}

function bindChart() {
  $('rangeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) applyView({ mode: 'range', minutes: Number(b.dataset.range), day: null });
  });
  $('dayInput').addEventListener('change', (e) => {
    if (e.target.value) applyView({ mode: 'day', minutes: 0, day: e.target.value });
  });
  $('dayPrev').addEventListener('click', () => shiftDay(-1));
  $('dayNext').addEventListener('click', () => shiftDay(1));
  $('chart').addEventListener('mousemove', onChartMove);
  $('chart').addEventListener('mouseleave', clearHover);
}

/* ---------- data loading ---------- */
async function loadHistory() {
  const h = await marstek.getHistory();
  longHist = h.minute || [];
  if (!live.length) live = (h.raw || []).map((p) => ({ t: p.t, soc: p.soc, bat: p.bat, pv: p.pv, grid: p.grid, off: p.off, temp: p.temp }));
  syncControls();
  drawChart();
  refreshStats();
  updateToday();
}

function redrawCharts() {
  drawChart();
  if (statsLang !== lang) {
    syncControls();
    refreshStats();
    updateToday();
  }
}
