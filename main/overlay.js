// Working overlay: a small always-on-top, click-through, frameless window in a screen corner that shows
// every agent that is working or waiting for you, and fades away when there are none.
// It watches threads through threads.tap(), the same stream the remote control listens to.
import { BrowserWindow, screen, ipcMain } from 'electron';
import path from 'node:path';
import * as store from './store.js';
import * as threads from './threads.js';
import { parkedPosition } from './window-opts.js';

const WIDTH = 340;        // card 316 + room for its shadow
const MARGIN = 6;
let here, getMain, showThread;
let win = null, ready = false;
let height = 0;
let hitting = false;
const active = new Map();      // threadId -> { tool }
let pushTimer = null, lastDisplay = null;

const mainOf = () => { const w = getMain?.(); return w && !w.isDestroyed() ? w : null; };
const mainFocused = () => { const w = mainOf(); return !!(w && w.isVisible() && !w.isMinimized() && w.isFocused()); };

function corner() { const c = store.getSettings().overlayCorner; return ['off', 'top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(c) ? c : 'top-right'; }
function wanted() {
  const s = store.getSettings();
  if (corner() === 'off' || !active.size) return false;
  if (s.overlayHideFocused !== false && mainFocused()) return false;
  return true;
}

// ---------- what each card shows ----------
const base = (p) => (p ? String(p).split(/[\\/]/).filter(Boolean).pop() || '' : '');
function cardFor(id, a) {
  const t = threads.cached(id);
  if (!t) return null;
  const list = Array.isArray(t.checklist) ? t.checklist : [];
  const done = list.filter((x) => x.status === 'completed').length;
  const cur = list.find((x) => x.status === 'in_progress');
  let ask = '';
  if (t.status === 'needs_you') {
    for (let i = t.events.length - 1; i >= 0 && i > t.events.length - 60; i--) {
      const e = t.events[i];
      if (e.t === 'approval' && e.state === 'pending') { ask = `${e.tool || ''} ${e.summary || ''}`.replace(/\s+/g, ' ').trim().slice(0, 120); break; }
    }
  }
  return {
    id, title: t.title || 'Thread', project: base(t.cwd), needs: t.status === 'needs_you', ask,
    total: list.length, done, pct: list.length ? Math.round((done / list.length) * 100) : null,
    step: cur ? cur.content : list.length && done === list.length ? 'All steps done' : a.tool || '',
    fromList: !!cur,
  };
}

function snapshot() {
  const out = [];
  for (const [id, a] of active) { const c = cardFor(id, a); if (c) out.push(c); }
  return out;
}

function schedulePush() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; refresh(); }, 120);
}

function refresh() {
  if (!wanted()) { if (win && !win.isDestroyed() && ready) win.webContents.send('overlay:state', { threads: [], accent: store.effectiveAccent() }); return; }
  ensure();
  if (ready) win.webContents.send('overlay:state', { threads: snapshot(), accent: store.effectiveAccent() });
}

// ---------- window ----------
function ensure() {
  if (win && !win.isDestroyed()) return win;
  win = new BrowserWindow({
    width: WIDTH, height: 10, show: false, frame: false, transparent: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false,
    alwaysOnTop: true, hasShadow: false, backgroundColor: '#00000000', title: 'Hearth overlay',
    ...(parkedPosition() || {}),
    webPreferences: { preload: path.join(here, 'overlay-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');   // same level as the popups: above normal and other always-on-top windows
  win.setIgnoreMouseEvents(true, { forward: true });   // click-through; the page tells us when the pointer is over a card
  hitting = false; ready = false; height = 0;
  win.loadFile(path.join(here, '..', 'dist', 'overlay.html'));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('closed', () => { win = null; ready = false; });
  return win;
}

function place() {
  if (!win || win.isDestroyed()) return;
  const h = Math.max(0, Math.min(Math.ceil(height), 1000));
  if (!h) { win.hide(); return; }
  const parked = parkedPosition();
  let x, y;
  if (parked) { x = parked.x; y = parked.y; }
  else {
    const m = mainOf();
    if (m && m.isVisible() && !m.isMinimized()) lastDisplay = screen.getDisplayMatching(m.getBounds()).id;
    const display = screen.getAllDisplays().find((d) => d.id === lastDisplay) || screen.getPrimaryDisplay();
    const a = display.workArea, c = corner();
    x = c.endsWith('left') ? a.x + MARGIN : a.x + a.width - WIDTH - MARGIN;
    y = c.startsWith('top') ? a.y + MARGIN : a.y + a.height - h - MARGIN;
  }
  win.setBounds({ x, y, width: WIDTH, height: h });
  if (!win.isVisible()) win.showInactive();
  raise();
}

// Windows drops a hidden-then-shown window's topmost spot, and other always-on-top apps (the Claude app,
// browsers in picture-in-picture) can land over it. Re-assert it on every show and every few seconds while
// it's up, without taking focus.
let raiseTimer = null;
function raise() {
  if (!win || win.isDestroyed() || !win.isVisible()) { clearInterval(raiseTimer); raiseTimer = null; return; }
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
  if (!raiseTimer) raiseTimer = setInterval(raise, 3000);
}

// ---------- wiring ----------
export function settingsChanged() {
  if (corner() === 'off') { active.size && refresh(); if (win && !win.isDestroyed()) win.hide(); return; }
  refresh();
  if (win && !win.isDestroyed() && height) place();   // corner changed
}

export function init(opts) {
  ({ here, getMain, showThread } = opts);
  threads.tap((channel, d) => {
    if (!d) return;
    if (channel === 'thread:meta') {
      const on = d.status === 'working' || d.status === 'needs_you';
      if (on && !active.has(d.id)) active.set(d.id, { tool: '' });
      else if (!on && active.delete(d.id)) { /* gone: the page fades it out */ }
      else if (!on) return;
      schedulePush();
    } else if (channel === 'thread:event' && d.op === 'add' && d.ev?.t === 'tool' && active.has(d.threadId)) {
      if (/checklist/i.test(d.ev.name || '')) return;   // the checklist step is shown instead
      const name = String(d.ev.name || '').replace(/^Browser · /, 'Browser ');
      active.get(d.threadId).tool = `${name}${d.ev.summary ? ' · ' + String(d.ev.summary).replace(/\s+/g, ' ') : ''}`.slice(0, 110);
      schedulePush();
    }
  });
  const hook = () => { const w = mainOf(); if (!w) return; for (const ev of ['focus', 'blur', 'show', 'hide', 'minimize', 'restore']) w.on(ev, () => active.size && schedulePush()); w.on('move', () => height && place()); };
  hook();

  ipcMain.on('overlay:ready', (e) => { if (win && e.sender === win.webContents) { ready = true; refresh(); } });
  ipcMain.on('overlay:size', (e, h) => {
    if (!win || e.sender !== win.webContents) return;
    height = Number(h) || 0;
    if (!height) { win.hide(); return; }
    place();
  });
  ipcMain.on('overlay:hit', (e, on) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents || hitting === !!on) return;
    hitting = !!on;
    win.setIgnoreMouseEvents(!hitting, { forward: true });
  });
  ipcMain.on('overlay:open', (e, id) => {
    if (!win || e.sender !== win.webContents) return;
    showThread?.(String(id));
  });
}
