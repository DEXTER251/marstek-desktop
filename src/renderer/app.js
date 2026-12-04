'use strict';
/* global I18N, resolveLang, redrawCharts, bindChart, loadHistory, updateToday, energySince, marstek */

const $ = (id) => document.getElementById(id);
const LIVE_LIMIT = 6000;
const LONG_REFRESH_MS = 2 * 60 * 1000;

let settings = null;
let state = { online: false, configured: false };
let lang = 'en';
let systemLocale = 'en';
let live = [];
let longHist = [];
let firstRun = true;
let lastTotals = null;

function t(key, vars = {}) {
  const s = (I18N[lang] && I18N[lang][key]) || I18N.en[key] || key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : ''));
}

function applyI18n() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
  });
  $('setupTitle').textContent = t(firstRun ? 'welcome' : 'settingsTitle');
  renderTotals();
}

function parseBaseline() {
  try {
    const b = settings && settings.totalsBaseline ? JSON.parse(settings.totalsBaseline) : null;
    return b && typeof b === 'object' ? b : null;
  } catch {
    return null;
  }
}

/** Device counters are lifetime values; after "Reset" they are shown relative to that moment. */
function renderTotals() {
  const base = parseBaseline();
  const tot = energySince(lastTotals, base);
  $('totPv').textContent = fmtEnergy(tot.pvWh);
  $('totIn').textContent = fmtEnergy(tot.gridInWh);
  $('totOut').textContent = fmtEnergy(tot.gridOutWh);
  $('totLoad').textContent = fmtEnergy(tot.loadWh);
  $('totTitle').textContent = base && base.t ? t('totalsSince', { d: new Date(base.t).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }) }) : t('totals');
  $('btnTotAll').classList.toggle('hidden', !base);
  $('btnTotReset').disabled = !lastTotals;
}

async function resetTotals() {
  if (!lastTotals || !window.confirm(t('totalsResetConfirm'))) return;
  settings = await marstek.saveSettings({ totalsBaseline: JSON.stringify({ t: Date.now(), ...lastTotals }) });
  renderTotals();
}

async function showAllTotals() {
  settings = await marstek.saveSettings({ totalsBaseline: '' });
  renderTotals();
}

/* ---------- formatting ---------- */
const nf = (digits) => new Intl.NumberFormat(lang, { maximumFractionDigits: digits });

function fmtPower(w, signed = false) {
  if (w === null || w === undefined) return '—';
  const sign = signed && w > 0 ? '+' : '';
  return Math.abs(w) >= 1000 ? `${sign}${nf(2).format(w / 1000)} ${t('u_kW')}` : `${sign}${nf(0).format(w)} ${t('u_W')}`;
}
function fmtEnergy(wh, digits = 2) {
  if (wh === null || wh === undefined) return '—';
  return `${nf(digits).format(wh / 1000)} ${t('u_kWh')}`;
}
function fmtDur(hours) {
  const total = Math.max(1, Math.round(hours * 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h} ${t('h')} ${m} ${t('m')}` : `${m} ${t('m')}`;
}
function fmtClock(ts) {
  return new Date(ts).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
}
function fmtEta(ts) {
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? fmtClock(ts) : `${d.toLocaleDateString(lang, { weekday: 'short' })} ${fmtClock(ts)}`;
}

/* ---------- views ---------- */
function showView(name) {
  $('viewSetup').classList.toggle('hidden', name !== 'setup');
  $('viewDash').classList.toggle('hidden', name !== 'dash');
  if (name === 'dash') redrawCharts();
}

function fillLanguageSelect(value) {
  const sel = $('fLang');
  sel.innerHTML = '';
  const opts = [['auto', t('languageAuto')], ...Object.keys(I18N).map((code) => [code, I18N[code]._name])];
  for (const [val, label] of opts) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = label;
    sel.appendChild(o);
  }
  sel.value = value;
}

function fillSetup() {
  $('fIp').value = settings.ip;
  $('fPort').value = settings.port;
  $('fPoll').value = settings.pollIntervalSec;
  $('fMinSoc').value = settings.minSoc;
  $('fTarget').value = settings.targetSoc;
  $('fLow').value = settings.lowSocAlert;
  $('fTray').checked = settings.minimizeToTray;
  $('fStartMin').checked = settings.startMinimized;
  $('fAuto').checked = settings.autoStart;
  $('fNotif').checked = settings.notifications;
  $('fInvert').checked = !settings.batteryPositiveIsCharging;
  $('viewSetup').classList.toggle('first-run', firstRun);
  document.querySelector('details.advanced').open = false;
  $('setupHint').classList.toggle('hidden', !firstRun);
  $('btnCancel').classList.toggle('hidden', firstRun);
  $('btnQuit').classList.toggle('hidden', firstRun);
  $('btnSave').dataset.i18n = firstRun ? 'saveConnect' : 'save';
  $('setupMsg').textContent = '';
  $('found').classList.add('hidden');
  applyI18n();
  fillLanguageSelect(settings.language);
}

function setMsg(text, kind = '') {
  const el = $('setupMsg');
  el.textContent = text;
  el.className = `msg ${kind}`;
}

function readSetup() {
  const int = (id, fallback) => {
    const n = Number($(id).value);
    return $(id).value !== '' && Number.isFinite(n) ? n : fallback;
  };
  return {
    ip: $('fIp').value.trim(),
    port: int('fPort', 30000),
    pollIntervalSec: int('fPoll', 5),
    minSoc: int('fMinSoc', 0),
    targetSoc: int('fTarget', 100),
    lowSocAlert: int('fLow', 0),
    language: $('fLang').value,
    minimizeToTray: $('fTray').checked,
    startMinimized: $('fStartMin').checked,
    autoStart: $('fAuto').checked,
    notifications: $('fNotif').checked,
    batteryPositiveIsCharging: !$('fInvert').checked,
  };
}

const cleanError = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

async function onScan() {
  $('btnScan').disabled = true;
  setMsg(t('scanning'));
  try {
    const list = await marstek.discover(Number($('fPort').value) || 30000);
    const box = $('found');
    box.innerHTML = '';
    if (!list.length) {
      setMsg(t('noDevices'), 'err');
      box.classList.add('hidden');
    } else {
      setMsg('');
      box.classList.remove('hidden');
      for (const d of list) {
        const row = document.createElement('div');
        row.className = 'found-item';
        const label = document.createElement('span');
        label.textContent = `${d.device} · ${d.ip}${d.wifiName ? ` · ${d.wifiName}` : ''}`;
        const btn = document.createElement('button');
        btn.className = 'btn';
        btn.textContent = t('use');
        btn.addEventListener('click', () => {
          $('fIp').value = d.ip;
          setMsg(`${d.device} — ${d.ip}`, 'ok');
        });
        row.append(label, btn);
        box.appendChild(row);
      }
    }
  } catch (e) {
    setMsg(cleanError(e), 'err');
  }
  $('btnScan').disabled = false;
}

async function onTest() {
  const ip = $('fIp').value.trim();
  if (!ip) return setMsg(t('needIp'), 'err');
  $('btnTest').disabled = true;
  setMsg(t('testing'));
  try {
    const d = await marstek.testConnection(ip, Number($('fPort').value) || 30000);
    setMsg(`${t('connected')}: ${d.device || 'Marstek'}${d.ver ? ` (fw ${d.ver})` : ''}`, 'ok');
  } catch (e) {
    const raw = cleanError(e);
    setMsg(/timeout/i.test(raw) ? t('timeoutHint') : raw, 'err');
  }
  $('btnTest').disabled = false;
}

async function onSave() {
  const patch = readSetup();
  if (!patch.ip) return setMsg(t('needIp'), 'err');
  const reconnect = patch.ip !== settings.ip || patch.port !== settings.port;
  settings = await marstek.saveSettings(patch);
  lang = resolveLang(settings.language, systemLocale);
  firstRun = false;
  if (reconnect) live = [];
  applyI18n();
  if (reconnect) await loadHistory();
  render(await marstek.getState());
  showView('dash');
}

/* ---------- dashboard ---------- */
function setGauge(soc, charging) {
  const circ = 590.6;
  const pct = soc === null ? 0 : Math.max(0, Math.min(100, soc));
  $('gaugeFill').style.strokeDashoffset = String(circ * (1 - pct / 100));
  let c1 = '#38bdf8';
  let c2 = '#4ade80';
  if (!charging && pct <= 15) [c1, c2] = ['#f85149', '#fbb040'];
  else if (!charging && pct <= 35) [c1, c2] = ['#fbb040', '#fde047'];
  $('gStop1').setAttribute('stop-color', c1);
  $('gStop2').setAttribute('stop-color', c2);
}

function setSigned(el, w) {
  el.textContent = fmtPower(w, true);
  el.classList.toggle('pos', w !== null && w > 15);
  el.classList.toggle('neg', w !== null && w < -15);
}

function render(s) {
  state = s;
  const conn = $('conn');
  conn.className = `conn ${!s.configured ? '' : s.online ? 'online' : 'offline'}`;
  $('connText').textContent = !s.configured ? t('notConfigured') : s.online ? t('online') : s.lastUpdate ? t('offline') : t('connecting');
  const banner = $('offlineBanner');
  const showBanner = s.configured && !s.online && s.lastUpdate !== null;
  banner.classList.toggle('hidden', !showBanner);
  if (showBanner) banner.textContent = t('offlineBanner', { ip: settings ? settings.ip : '' });

  if (!s.soc && s.soc !== 0) {
    setGauge(null, false);
    $('socVal').textContent = '--';
    return;
  }
  const est = s.estimate || { state: 'idle', hours: null };
  const full = est.state === 'idle' && s.soc >= 99.5;
  const stateEl = $('stateText');
  stateEl.className = `state ${est.state}`;
  stateEl.textContent = full ? t('fullyCharged') : t(est.state);
  $('socVal').textContent = nf(0).format(s.soc);
  setGauge(s.soc, est.state === 'charging');

  if (est.hours !== null) {
    $('etaLabel').textContent = est.state === 'charging' ? (est.targetSoc < 100 ? t('toTarget', { n: est.targetSoc }) : t('toFull')) : t('toEmpty');
    $('etaVal').textContent = fmtDur(est.hours);
    $('etaSub').textContent = `${t('around')} ${fmtEta(est.etaTs)}`;
  } else {
    $('etaLabel').textContent = t('noEstimate');
    // A full battery that is not being drained will not run down by itself: "infinity" is the honest answer.
    $('etaVal').textContent = full ? '∞' : '—';
    $('etaVal').classList.toggle('inf', full);
    $('etaSub').textContent = full ? '' : t('estimateHint');
  }
  if (est.hours !== null) $('etaVal').classList.remove('inf');
  $('energyNow').textContent = fmtEnergy(s.remainingWh);
  $('energyCap').textContent = fmtEnergy(s.capacityWh);

  setSigned($('tBat'), s.batteryPowerW);
  const flags = [];
  if (s.batteryPowerEstimated) flags.push(t('estimated'));
  if (s.chargeAllowed === false) flags.push(t('chargeBlocked'));
  if (s.dischargeAllowed === false) flags.push(t('dischargeBlocked'));
  $('tBatS').textContent = flags.join(' · ');
  $('tPv').textContent = fmtPower(s.pvPowerW);
  $('tPvS').textContent = s.pvVoltage !== null ? `${nf(1).format(s.pvVoltage)} V · ${nf(1).format(s.pvCurrent ?? 0)} A` : '';
  $('tGrid').textContent = fmtPower(s.gridPowerW);
  const gridNote = s.gridPowerW === null || Math.abs(s.gridPowerW) < 15 ? '' : t(s.gridPowerW < 0 ? 'gridImport' : 'gridExport');
  const inclNote = s.gridIncludesOutput ? t('gridInclOutput') : '';
  const ctNote = s.ct && s.ct.connected && s.ct.total !== null ? `CT: ${fmtPower(s.ct.total)}` : '';
  $('tGridS').textContent = [gridNote, inclNote, ctNote].filter(Boolean).join(' · ');
  $('tOff').textContent = fmtPower(s.offgridPowerW);
  $('tTemp').textContent = s.tempC === null ? '—' : `${nf(1).format(s.tempC)} °C`;
  $('tUpd').textContent = s.lastUpdate ? new Date(s.lastUpdate).toLocaleTimeString(lang) : '—';
  $('tMode').textContent = s.mode || '';

  const tot = s.totals || {};
  lastTotals = tot;
  renderTotals();

  if (s.online && s.lastUpdate && (!live.length || live[live.length - 1].t !== s.lastUpdate)) {
    live.push({ t: s.lastUpdate, soc: s.soc, bat: s.batteryPowerW, pv: s.pvPowerW, grid: s.gridPowerW, off: s.offgridPowerW, temp: s.tempC });
    if (live.length > LIVE_LIMIT) live.shift();
  }
  redrawCharts();
}

/* ---------- init ---------- */
function bind() {
  $('btnMin').addEventListener('click', () => marstek.minimize());
  $('btnClose').addEventListener('click', () => marstek.close());
  $('btnQuit').addEventListener('click', () => marstek.quit());
  $('btnSettings').addEventListener('click', () => {
    fillSetup();
    showView('setup');
  });
  $('btnCancel').addEventListener('click', () => showView('dash'));
  $('btnScan').addEventListener('click', onScan);
  $('btnTest').addEventListener('click', onTest);
  $('btnSave').addEventListener('click', onSave);
  $('btnTotReset').addEventListener('click', resetTotals);
  $('btnTotAll').addEventListener('click', showAllTotals);
  $('linkRepo').addEventListener('click', (e) => {
    e.preventDefault();
    marstek.openRepo();
  });
  $('fIp').addEventListener('keydown', (e) => e.key === 'Enter' && onSave());
  bindChart();
  window.addEventListener('resize', redrawCharts);
}

async function init() {
  bind();
  const info = await marstek.appInfo();
  systemLocale = info.locale || navigator.language || 'en';
  settings = await marstek.getSettings();
  lang = resolveLang(settings.language, systemLocale);
  firstRun = !settings.ip;
  applyI18n();
  $('appVer').textContent = `v${info.version}`;
  fillSetup();
  if (firstRun) showView('setup');
  else {
    await loadHistory();
    showView('dash');
  }
  render(await marstek.getState());
  marstek.onState(render);
  setInterval(redrawCharts, 30000);
  setInterval(() => loadHistory().catch(() => {}), LONG_REFRESH_MS);
}

init();
