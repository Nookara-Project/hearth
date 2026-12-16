// Notifications: watches status checks and Code threads, and
// shows custom popups in a small always-on-top window in the corner of the screen.
// Also owns the tray icon (turns red when something is down).
import { app, BrowserWindow, Tray, Menu, nativeImage, screen, ipcMain } from 'electron';
import path from 'node:path';
import * as store from './store.js';
import * as dashboard from './dashboard.js';
import * as overlay from './overlay.js';
import { parkedPosition } from './window-opts.js';

const UA = { 'User-Agent': 'Hearth/0.1' };
const WIDTH = 380;
const MAX_SHOWN = 4;

let here, getMain, navigate, onSettingsChanged, startFix;
let popup = null;
let popupReady = false;
let tray = null;
let items = [];
let seq = 0;
const seen = { status: null, bad: 0, total: 0 };

// ---------- rules ----------
function minutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
function inQuiet(q) {
  if (!q.on) return false;
  const from = minutes(q.from), to = minutes(q.to);
  if (from == null || to == null || from === to) return false;
  const d = new Date();
  const now = d.getHours() * 60 + d.getMinutes();
  return from < to ? now >= from && now < to : now >= from || now < to;
}
const mainFocused = () => { const w = getMain(); return !!(w && !w.isDestroyed() && w.isVisible() && w.isFocused()); };

export function push(n, { force = false } = {}) {
  const s = store.getSettings().notify;
  if (!force) {
    if (!s.enabled || s.kinds[n.kind] === false) return;
    if (s.pausedUntil > Date.now()) return;
    if (inQuiet(s.quiet) && !(s.quiet.letDownThrough && n.kind === 'serviceDown')) return;
    if (mainFocused() && (!s.whenFocused || n.kind.startsWith('code'))) return;
  }
  items.push({ id: ++seq, at: Date.now(), level: 'info', ...n, sound: s.sound, seconds: s.seconds });
  items = items.slice(-MAX_SHOWN);
  sync();
}

// ---------- watchers ----------
const STATUS_TEXT = {
  serviceDown: (c) => [`${c.name} is down`, c.msg || c.cat],
  serviceUp: (c) => [`${c.name} is back up`, c.cat],
  degraded: (c) => [`${c.name} is having trouble`, c.msg || c.cat],
  maintenance: (c) => [c.status === 'maintenance' ? `${c.name} is in maintenance` : `${c.name} maintenance is over`, c.cat],
};
const MANY = { serviceDown: 'services are down', serviceUp: 'services are back up', degraded: 'services are having trouble', maintenance: 'services changed maintenance' };
const LEVEL = { serviceDown: 'bad', serviceUp: 'good', degraded: 'warn', maintenance: 'info' };

async function pollStatus() {
  const s = store.getSettings();
  const now = new Map();
  for (const c of dashboard.components()) now.set(c.id, c);
  if (!now.size && !seen.status) return; // nothing polled yet
  const muted = new Set(s.notify.mutedServices);
  const all = [...now.values()];
  seen.total = all.length;
  seen.bad = all.filter((c) => c.status !== 'up' && c.status !== 'maintenance').length;
  updateTray();

  if (!seen.status) {
    seen.status = now;
    const down = all.filter((c) => c.status === 'down' && !muted.has(c.id));
    if (down.length) push({ kind: 'serviceDown', level: 'bad', tab: 'overview', fix: fixInfo(down),
      title: down.length === 1 ? `${down[0].name} is down` : `${down.length} services are down`,
      body: down.length === 1 ? down[0].msg || down[0].cat : down.map((c) => c.name).join(', ') });
    return;
  }
  const groups = {};
  for (const [id, c] of now) {
    const before = seen.status.get(id);
    if (!before || before.status === c.status || muted.has(id)) continue;
    const kind = c.status === 'maintenance' || before.status === 'maintenance' ? 'maintenance'
      : c.status === 'up' ? 'serviceUp' : c.status === 'down' ? 'serviceDown' : 'degraded';
    (groups[kind] ||= []).push(c);
  }
  seen.status = now;
  for (const [kind, list] of Object.entries(groups)) {
    const [title, body] = list.length === 1 ? STATUS_TEXT[kind](list[0]) : [`${list.length} ${MANY[kind]}`, list.map((c) => c.name).join(', ')];
    push({ kind, level: LEVEL[kind], title, body, tab: 'overview', link: list.length === 1 ? list[0].link : undefined, ...(kind === 'serviceDown' ? { fix: fixInfo(list) } : {}) });
  }
}

// What a "Fix it" press hands the agent: the services that are down and what their checks said.
function fixInfo(list) {
  return list.slice(0, 8).map((c) => ({ name: String(c.name || c.id), cat: c.cat || '', msg: c.msg || '', link: c.link || '' }));
}
export function fixPrompt(fix) {
  const lines = fix.map((c) => `- ${c.name}${c.cat ? ` (${c.cat})` : ''}${c.msg ? `: the check says "${c.msg}"` : ''}${c.link ? ` [${c.link}]` : ''}`);
  return (fix.length === 1 ? 'This service just went down on my status checks:' : 'These services just went down on my status checks:') + '\n' + lines.join('\n') +
    '\n\nFind out why and fix it. Check first and tell me what you found. Ask me before anything risky or hard to undo (restarts of shared things, deleting data, changing configs you aren\'t sure about). When it\'s back up, say what was wrong and what you did.';
}

// Called by threads.js whenever a Code thread changes state.
export function threadStatus(t, prev, { quiet = false, label = '' } = {}) {
  const who = label || 'The agent';
  if (t.status === 'needs_you' && prev !== 'needs_you') push({ kind: 'codeNeedsYou', level: 'warn', title: `${who} needs your OK`, body: t.title, tab: 'code', threadId: t.id });
  else if (t.status === 'idle' && prev === 'working' && !quiet) push({ kind: 'codeDone', level: 'good', title: `${who} finished`, body: t.title, tab: 'code', threadId: t.id });
  else if (t.status === 'error' && prev !== 'error') push({ kind: 'codeError', level: 'bad', title: `${who} hit an error`, body: t.title, tab: 'code', threadId: t.id });
}

// ---------- popup window ----------
function ensurePopup() {
  if (popup && !popup.isDestroyed()) return popup;
  popup = new BrowserWindow({
    width: WIDTH + 24, height: 10, show: false, frame: false, transparent: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false,
    alwaysOnTop: true, hasShadow: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(here, 'notify-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  popup.setAlwaysOnTop(true, 'screen-saver');
  popupReady = false;
  popup.loadFile(path.join(here, '..', 'dist', 'notify.html'));
  popup.webContents.on('will-navigate', (e) => e.preventDefault());
  popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return popup;
}

function sync() {
  if (!items.length && (!popup || popup.isDestroyed())) return;
  const p = ensurePopup();
  if (popupReady) p.webContents.send('notify:items', { items, accent: store.effectiveAccent() });
}

function place(height) {
  if (!popup || popup.isDestroyed()) return;
  const h = Math.max(0, Math.min(Math.ceil(height), 900));
  if (!h) { popup.hide(); return; }
  const w = getMain();
  const display = w && !w.isDestroyed() && w.isVisible() ? screen.getDisplayMatching(w.getBounds()) : screen.getPrimaryDisplay();
  const a = display.workArea, parked = parkedPosition();   // under IKE_SHOT the popup stays off-screen
  popup.setBounds({ x: parked ? parked.x - 500 : a.x + a.width - WIDTH - 24 - 4, y: parked ? parked.y : a.y + a.height - h - 4, width: WIDTH + 24, height: h });
  if (!popup.isVisible()) popup.showInactive();
  popup.setAlwaysOnTop(true, 'screen-saver'); popup.moveTop(); // stay above other always-on-top windows
}

function showMain(nav) {
  const w = getMain();
  if (!w || w.isDestroyed()) return;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  if (nav) navigate(nav);
}

// ---------- tray ----------
// The Hearth prompt (>_) on the accent colour; red when something is down. 32 px so it stays sharp on HiDPI.
let glyph = null;
function trayImage(hex, bad) {
  const size = 32;
  if (!glyph) glyph = nativeImage.createFromPath(path.join(here, 'assets', 'tray-glyph.png')).resize({ width: size - 8, height: size - 8, quality: 'best' }).toBitmap();
  const buf = Buffer.alloc(size * size * 4);
  const n = parseInt((/^#?([0-9a-f]{6})$/i.exec(hex) || [0, '9d8ad1'])[1], 16);
  const fill = bad ? [0x44, 0x44, 0xe0] : [n & 255, (n >> 8) & 255, n >> 16]; // B, G, R
  const lum = bad ? 0 : (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  const ink = lum > 0.6 ? [0x1c, 0x14, 0x16] : [255, 255, 255];
  const g = size - 8;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    let c = fill;
    const gx = x - 4, gy = y - 4;
    if (gx >= 0 && gy >= 0 && gx < g && gy < g) {
      const a = glyph[(gy * g + gx) * 4 + 3] / 255;
      c = [0, 1, 2].map((k) => Math.round(ink[k] * a + fill[k] * (1 - a)));
    }
    // rounded corners (radius 7 of 32), softened at the edge
    const r = 7, cx = x < r ? r - 0.5 : x > size - 1 - r ? size - 1 - r + 0.5 : x, cy = y < r ? r - 0.5 : y > size - 1 - r ? size - 1 - r + 0.5 : y;
    const d = Math.hypot(x - cx, y - cy), alpha = Math.max(0, Math.min(1, r + 0.5 - d));
    buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = Math.round(255 * alpha);
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 });
}

function updateTray() {
  if (!tray) return;
  tray.setImage(trayImage(store.effectiveAccent(), seen.bad > 0));
  tray.setToolTip('Hearth · ' + (!seen.total ? 'checking...' : seen.bad ? `${seen.bad} of ${seen.total} not up` : `${seen.total} services up`));
  const paused = store.getSettings().notify.pausedUntil > Date.now();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Hearth', click: () => showMain() },
    { label: 'Overview', click: () => showMain({ tab: 'overview' }) },
    { label: 'Code', click: () => showMain({ tab: 'code' }) },
    { type: 'separator' },
    paused
      ? { label: 'Resume notifications', click: () => { setNotify({ pausedUntil: 0 }); } }
      : { label: 'Pause notifications for 1 hour', click: () => { setNotify({ pausedUntil: Date.now() + 3600000 }); } },
    { type: 'separator' },
    { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}

function setNotify(patch) {
  const s = store.getSettings();
  store.setSettings({ notify: { ...s.notify, ...patch } });
  updateTray();
  onSettingsChanged();
}

// ---------- setup ----------
export function settingsChanged() { updateTray(); sync(); overlay.settingsChanged(); }

export function init(opts) {
  ({ here, getMain, navigate, onSettingsChanged, startFix } = opts);
  overlay.init({ here, getMain, showThread: (id) => showMain({ tab: 'code', threadId: id }) });
  // Hidden test runs (IKE_SHOT) get no tray icon: they're force-stopped, and Windows leaves a dead
  // icon behind for every copy that never got to remove its own.
  if (!process.env.IKE_SHOT) {
    tray = new Tray(trayImage(store.effectiveAccent(), false));
    // remove it on the way out (updates, Quit), so no dead icon is left behind
    app.on('will-quit', () => { try { tray?.destroy(); } catch {} tray = null; });
    tray.on('click', () => showMain());
    updateTray();
  }

  ipcMain.on('notify:ready', () => { popupReady = true; sync(); }); // the page asks once React is listening
  ipcMain.on('notify:size', (_e, h) => place(Number(h) || 0));
  ipcMain.on('notify:dismiss', (_e, id) => { items = items.filter((x) => x.id !== id); sync(); });
  ipcMain.on('notify:fix', (_e, id) => {
    const it = items.find((x) => x.id === id);
    items = items.filter((x) => x.id !== id);
    sync();
    if (it?.fix?.length && startFix) startFix(fixPrompt(it.fix));
  });
  ipcMain.on('notify:open', (_e, id) => {
    const it = items.find((x) => x.id === id);
    items = items.filter((x) => x.id !== id);
    sync();
    if (it) showMain({ tab: it.tab || 'overview', threadId: it.threadId });
  });
  ipcMain.handle('notify:test', (_e, kind) => {
    const samples = {
      serviceDown: { level: 'bad', title: 'Nookara is down', body: 'Answered HTTP 502 (this is a test)', fix: [{ name: 'Nookara (test)', cat: 'Test', msg: 'This is only a test popup: there is nothing to fix. Just say hi.', link: '' }] },
      serviceUp: { level: 'good', title: 'Nookara is back up', body: 'Nookara (this is a test)' },
      codeNeedsYou: { level: 'warn', title: 'Claude Code needs your OK', body: 'Test thread', tab: 'code' },
    };
    push({ kind: kind || 'serviceDown', tab: 'overview', ...(samples[kind] || samples.serviceDown) }, { force: true });
  });

  pollStatus();
  setInterval(pollStatus, 60000);
}
