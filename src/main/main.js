'use strict';
const path = require('node:path');
const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, shell, nativeImage } = require('electron');
const { SettingsStore } = require('./settings');
const { Poller } = require('./poller');
const { HistoryStore } = require('./history');
const { createTrayIcon } = require('./trayIcon');
const { I18N, resolveLang } = require('../shared/i18n');

const REPO_URL = 'https://github.com/DEXTER251/marstek-desktop';
const APP_NAME = 'Marstek Desktop';
const APP_ID = 'dev.marstek-desktop.app';
const launchedHidden = process.argv.includes('--hidden');

let win = null;
let tray = null;
let quitting = false;
let store;
let poller;
let history;
let lastNotified = { online: null, low: false, full: false };
let lastSampleTs = 0;

function t() {
  return I18N[resolveLang(store.get().language, app.getLocale())];
}

function fmtDuration(hours, s) {
  const total = Math.max(1, Math.round(hours * 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}${s.h} ${m}${s.m}` : `${m}${s.m}`;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1040,
    height: 760,
    minWidth: 860,
    minHeight: 620,
    show: false,
    frame: false,
    backgroundColor: '#0b1020',
    title: 'Marstek Desktop',
    icon: path.join(__dirname, '../../assets/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, '../renderer/index.html'));
  win.once('ready-to-show', () => {
    if (!(launchedHidden || store.get().startMinimized)) win.show();
  });
  win.on('close', (e) => {
    if (!quitting && store.get().minimizeToTray) {
      e.preventDefault();
      win.hide();
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray() {
  tray = new Tray(createTrayIcon({ state: 'offline' }));
  tray.on('click', showWindow);
  updateTray(poller.state);
}

function updateTray(state) {
  if (!tray) return;
  const s = t();
  let tooltip = 'Marstek Desktop';
  let icon;
  if (!state.configured) {
    tooltip += ` — ${s.tray_notConfigured}`;
    icon = createTrayIcon({ state: 'offline' });
  } else if (!state.online) {
    tooltip += ` — ${s.tray_offline}`;
    icon = createTrayIcon({ state: 'offline' });
  } else {
    const parts = [`${Math.round(state.soc ?? 0)}%`];
    if (state.batteryPowerW !== null) parts.push(`${state.batteryPowerW > 0 ? '+' : ''}${Math.round(state.batteryPowerW)} ${s.u_W}`);
    const est = state.estimate;
    if (est && est.hours !== null) {
      parts.push(`${fmtDuration(est.hours, s)} ${est.state === 'charging' ? s.toFull : s.toEmpty}`);
    }
    tooltip = `Marstek: ${parts.join(' · ')}`;
    icon = createTrayIcon({ soc: state.soc ?? 0, state: state.estimate ? state.estimate.state : 'idle' });
  }
  tray.setToolTip(tooltip.slice(0, 127));
  tray.setImage(icon);
  const menuKey = store.get().language;
  if (menuKey === tray.menuKey) return;
  tray.menuKey = menuKey;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: s.tray_show, click: showWindow },
      { type: 'separator' },
      {
        label: s.tray_quit,
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function notify(title, body) {
  if (!store.get().notifications || !Notification.isSupported()) return;
  new Notification({ title, body, icon: nativeImage.createFromPath(path.join(__dirname, '../../assets/icon.png')) }).show();
}

function handleNotifications(state) {
  const s = t();
  if (!state.configured) return;
  if (lastNotified.online !== null && lastNotified.online !== state.online) {
    notify(state.online ? s.onlineTitle : s.offlineTitle, store.get().ip);
  }
  lastNotified.online = state.online;
  if (!state.online || state.soc === null) return;
  const lowLimit = store.get().lowSocAlert;
  const isLow = lowLimit > 0 && state.soc <= lowLimit && state.estimate.state !== 'charging';
  if (isLow && !lastNotified.low) notify(s.lowTitle, `${Math.round(state.soc)}%`);
  lastNotified.low = isLow;
  const isFull = state.soc >= 100;
  if (isFull && !lastNotified.full) notify(s.fullTitle, '100%');
  lastNotified.full = isFull;
}

function recordSample(state) {
  if (!state.online || !state.lastUpdate || state.lastUpdate === lastSampleTs) return;
  lastSampleTs = state.lastUpdate;
  history.add({
    t: state.lastUpdate,
    soc: state.soc,
    bat: state.batteryPowerW,
    pv: state.pvPowerW,
    grid: state.gridPowerW,
    off: state.offgridPowerW,
    temp: state.tempC,
    totals: state.totals,
  });
}

function applyAutoStart() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: store.get().autoStart, args: ['--hidden'] });
}

/**
 * Windows labels toasts with the Start-menu shortcut that carries the app's AppUserModelID, and shows the raw ID
 * when there is none. The installer creates that shortcut; the portable build does not, so make one.
 */
function ensureStartMenuShortcut() {
  const exe = process.env.PORTABLE_EXECUTABLE_FILE;
  if (process.platform !== 'win32' || !exe) return;
  const link = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${APP_NAME}.lnk`);
  let existing = null;
  try {
    existing = shell.readShortcutLink(link);
  } catch {
    /* no shortcut yet */
  }
  if (existing && existing.target === exe && existing.appUserModelId === APP_ID) return;
  try {
    shell.writeShortcutLink(link, existing ? 'replace' : 'create', {
      target: exe,
      cwd: path.dirname(exe),
      icon: exe,
      iconIndex: 0,
      description: APP_NAME,
      appUserModelId: APP_ID,
    });
  } catch {
    /* notifications still work, only the label stays technical */
  }
}

function registerIpc() {
  const sender = (channel, payload) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  poller.on('state', (state) => {
    recordSample(state);
    updateTray(state);
    handleNotifications(state);
    sender('state', state);
  });

  ipcMain.handle('settings:get', () => store.get());
  ipcMain.handle('settings:save', (_e, patch) => {
    const before = store.get();
    const next = store.update(patch || {});
    applyAutoStart();
    // Only a different address needs a new connection; everything else is applied on the fly.
    if (before.ip !== next.ip || before.port !== next.port) {
      history.flush();
      poller.start();
    } else {
      if (before.pollIntervalSec !== next.pollIntervalSec) poller.reschedule();
      lastNotified.low = false;
      lastNotified.full = false;
      poller.rebuild();
      updateTray(poller.state);
    }
    return next;
  });
  ipcMain.handle('state:get', () => poller.state);
  ipcMain.handle('history:get', () => ({ minute: history.get(), raw: poller.history }));
  ipcMain.handle('device:discover', (_e, port) => poller.discover(Number(port) || undefined));
  ipcMain.handle('device:test', (_e, { ip, port }) => poller.testConnection(String(ip).trim(), Number(port) || 30000));
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), repo: REPO_URL, platform: process.platform, locale: app.getLocale() }));
  ipcMain.handle('app:openRepo', () => shell.openExternal(REPO_URL));
  ipcMain.on('window:minimize', () => win && win.minimize());
  ipcMain.on('window:close', () => win && win.close());
  ipcMain.on('window:quit', () => {
    quitting = true;
    app.quit();
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    app.setAppUserModelId(APP_ID);
    ensureStartMenuShortcut();
    store = new SettingsStore(app.getPath('userData'));
    history = new HistoryStore(app.getPath('userData'));
    poller = new Poller(() => store.get());
    registerIpc();
    createWindow();
    createTray();
    applyAutoStart();
    poller.start();
  });
  app.on('before-quit', () => {
    quitting = true;
    if (history) history.flush();
    if (poller) poller.stop();
  });
  app.on('window-all-closed', () => {});
}
