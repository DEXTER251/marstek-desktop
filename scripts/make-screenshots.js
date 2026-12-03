'use strict';
// Renders README screenshots from the real app using a fake device and a synthetic history.
//   node scripts/make-screenshots.js            -> docs/screenshots/app-<lang>.png
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const LANGS = (process.env.SHOT_LANGS || 'en,ru,uk').split(',');
const MOCK_PORT = 31000;
const CDP_PORT = 9444;
const CAPACITY = 5120;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A week of plausible solar/household data ending now, following the local clock.
function buildHistory(now) {
  const MIN = 60000;
  const start = Math.floor((now - 7 * 24 * 3600 * 1000) / MIN) * MIN;
  const points = [];
  let wh = CAPACITY * 0.35;
  let gridIn = 1180000;
  let gridOut = 410000;
  let pvTotal = 1834000;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let t = start; t <= now; t += MIN) {
    const date = new Date(t);
    const hour = date.getHours() + date.getMinutes() / 60;
    const day = Math.floor((t - start) / 86400000);
    const weather = [0.9, 0.55, 0.75, 0.35, 0.8, 0.7, 0.5][day % 7];
    const sun = hour > 6 && hour < 20 ? Math.sin(((hour - 6) / 14) * Math.PI) : 0;
    const pv = Math.max(0, Math.round(sun * 2100 * weather * (0.9 + 0.2 * rnd())));
    const load = Math.round(170 + 60 * rnd() + (hour > 17 && hour < 23 ? 320 : 0) + (hour > 7 && hour < 9 ? 250 : 0));
    let bat = pv - load;
    bat = Math.max(-2200, Math.min(2200, bat));
    if (wh >= CAPACITY && bat > 0) bat = 0;
    if (wh <= CAPACITY * 0.08 && bat < 0) bat = 0;
    wh = Math.max(0, Math.min(CAPACITY, wh + bat / 60));
    const toGrid = Math.max(0, pv - load - bat);
    const fromGrid = Math.max(0, load - pv - Math.max(0, -bat));
    gridOut += toGrid / 60;
    gridIn += fromGrid / 60;
    pvTotal += pv / 60;
    points.push({
      t,
      soc: Math.round((wh / CAPACITY) * 1000) / 10,
      bat,
      pv,
      grid: Math.round(pv - bat),
      off: load,
      temp: Math.round((22 + sun * 7 + rnd()) * 10) / 10,
      tot: [Math.round(gridIn), Math.round(gridOut), Math.round(pvTotal)],
    });
  }
  return points;
}

async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, evaluate, close: () => ws.close() };
}

async function shoot(lang, history) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marstek-shot-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ ip: '127.0.0.2', port: MOCK_PORT, language: lang, pollIntervalSec: 2 }));
  fs.writeFileSync(path.join(dir, 'history.jsonl'), history.map((p) => JSON.stringify(p)).join('\n') + '\n');

  const last = history[history.length - 1];
  const mock = spawn(process.execPath, [path.join(__dirname, 'mock-device.js')], {
    env: { ...process.env, MOCK_PORT: String(MOCK_PORT), MOCK_FROZEN: '1', MOCK_NOBAT: '1', MOCK_SOC: String(last.soc), MOCK_PV: String(last.pv), MOCK_GRID: String(last.pv - last.bat), MOCK_TOT: JSON.stringify(last.tot) },
    stdio: 'ignore',
  });
  const electron = spawn(require('electron'), [ROOT, `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${dir}`, `--lang=${lang}`], { stdio: 'ignore' });
  try {
    let target;
    for (let i = 0; i < 60 && !target; i++) {
      await sleep(500);
      try {
        const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
        target = list.find((p) => p.type === 'page');
      } catch {
        /* not up yet */
      }
    }
    if (!target) throw new Error('Electron did not start');
    const page = await cdp(target.webSocketDebuggerUrl);
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      const ready = await page.evaluate(`!!document.querySelector('#viewDash:not(.hidden)') && document.body.innerText.includes('${Math.round(last.soc)}')`);
      if (ready) break;
    }
    await sleep(1500);
    await page.evaluate(`document.querySelector('[data-range="1440"]').click()`);
    await sleep(800);
    const height = await page.evaluate(`(() => { const m = document.querySelector('main'); return window.innerHeight - m.clientHeight + m.scrollHeight; })()`);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1040, height: Math.max(760, height), deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    const box = await page.evaluate(`(() => { const r = document.querySelector('#viewDash canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + box.w * 0.62, y: box.y + box.h * 0.45 });
    await sleep(600);
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(OUT, { recursive: true });
    const file = path.join(OUT, `app-${lang}.png`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    console.log('saved', file, `${height}px`);
    page.close();
  } finally {
    electron.kill();
    mock.kill();
    await sleep(1500);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

(async () => {
  const history = buildHistory(Date.now());
  const end = history[history.length - 1];
  console.log(`history: ${history.length} points, last SOC ${end.soc}%, battery ${end.bat} W`);
  for (const lang of LANGS) await shoot(lang, history);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
