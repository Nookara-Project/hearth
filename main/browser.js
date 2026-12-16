// Hearth Browser: a real Chromium window the agents can drive (like Playwright),
// on its own saved session so cookies and logins survive restarts.
// The user logs in themselves in the window; agents never type into password fields.
//
// Looks like the rest of Hearth mixed with Vivaldi: tabs in the title
// bar, the active tab in the accent colour, the page inset in a frame, a status bar
// with zoom and a clock, and a start page with search and speed dial.
// The window's own page draws all of that; each tab is a view placed on top.
import { app, BrowserWindow, WebContentsView, ipcMain, session } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as store from './store.js';
import * as dashboard from './dashboard.js';
import { parseKey } from './browser-keys.js';

const PARTITION = 'persist:ike-browser';
const TOP = 82;      // tab strip (38) + toolbar (44)
const BOTTOM = 28;   // status bar
const SIDE = 6;      // frame around the page
let here;
let win = null;
let tabs = [];       // { id, view, favicon, agentAt }
let active = null;
let seq = 0;

// The start page has no access to anything, so what it shows comes in its URL.
let statusSum = null;
async function refreshStatus() {
  try {
    const comps = dashboard.components().map((x) => ({ name: x.name, cat: x.cat, status: x.status }));
    if (!comps.length) { statusSum = null; return; }
    statusSum = { up: comps.filter((c) => c.status === 'up').length, total: comps.length, bad: comps.filter((c) => c.status !== 'up').slice(0, 6), at: Date.now() };
  } catch { /* keep the last one */ }
}
const prideBg = () => { const s = store.getSettings(); return s.wallpaper && s.wallpaperStyle === 'pride' ? 'pride' : ''; };
const startUrl = () => pathToFileURL(path.join(here, '..', 'dist', 'start.html')).href + '#' + encodeURIComponent(JSON.stringify({ accent: store.effectiveAccent(), bg: prideBg(), flag: store.getSettings().prideFlag, status: statusSum }));
const isStart = (u) => /^file:.*\/start\.html/.test(u || '');
const chrome = () => (win && !win.isDestroyed() ? win.webContents : null);
const cur = () => tabs.find((t) => t.id === active) || tabs[0];

export function init(dir) {
  here = dir;
  const fromChrome = (e) => win && !win.isDestroyed() && e.sender === win.webContents;
  ipcMain.on('browser:go', (e, url) => { if (fromChrome(e)) navigate(url).catch(() => {}); });
  ipcMain.on('browser:cmd', (e, cmd, arg) => { if (fromChrome(e)) command(cmd, arg); });
  ipcMain.on('browser:ready', (e) => { if (fromChrome(e)) pushState(); });
}

// ---------- window + tabs ----------
function ensure() {
  if (win && !win.isDestroyed()) return;
  win = new BrowserWindow({
    width: 1340, height: 900, minWidth: 640, minHeight: 420, show: false, title: 'Hearth Browser',
    backgroundColor: '#111113', titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#111113', symbolColor: '#a1a1aa', height: 38 },
    webPreferences: { preload: path.join(here, 'browser-preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(here, '..', 'dist', 'browser.html'));
  refreshStatus().then(() => { for (const t of tabs) if (isStart(t.view.webContents.getURL())) t.view.webContents.loadURL(startUrl()); });
  const statusTimer = setInterval(refreshStatus, 60000);
  win.on('closed', () => clearInterval(statusTimer));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('before-input-event', (e, input) => { if (shortcut(input)) e.preventDefault(); });
  win.on('resize', layout);
  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, () => { layout(); pushState(); });
  // Closing only hides it, so the session (and an agent mid-task) keeps going.
  win.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); win.hide(); } });
  win.on('closed', () => { win = null; tabs = []; active = null; });
  newTab();
}

function layout() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  const full = win.isFullScreen();
  for (const t of tabs) {
    if (t.id !== active) { t.view.setVisible(false); continue; }
    t.view.setBounds(full ? { x: 0, y: 0, width: w, height: h } : { x: SIDE, y: TOP, width: Math.max(0, w - SIDE * 2), height: Math.max(0, h - TOP - BOTTOM) });
    t.view.setVisible(true);
  }
}

export function newTab(url, { activate = true } = {}) {
  ensure();
  const view = new WebContentsView({ webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true } });
  view.setBackgroundColor('#151517');
  const t = { id: ++seq, view, favicon: '', agentAt: 0 };
  tabs.push(t);
  win.contentView.addChildView(view);
  const w = view.webContents;
  // Links that open a new window become a new tab next to this one.
  w.setWindowOpenHandler(({ url: u }) => {
    if (/^https?:/i.test(u)) { const n = newTab(u); tabs.splice(tabs.indexOf(n), 1); tabs.splice(tabs.indexOf(t) + 1, 0, n); pushState(); }
    return { action: 'deny' };
  });
  w.on('page-favicon-updated', (_e, icons) => { t.favicon = icons.find((i) => /^(https?|data):/.test(i)) || ''; pushState(); });
  w.on('did-start-navigation', (_e, _u, inPage, isMain) => { if (isMain && !inPage) t.favicon = ''; });
  for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading', 'zoom-changed']) w.on(ev, () => pushState());
  w.on('before-input-event', (e, input) => { if (shortcut(input)) e.preventDefault(); });
  if (url) w.loadURL(url); else w.loadURL(startUrl());
  if (activate) select(t.id); else layout();
  return t;
}

function select(id) {
  if (!tabs.some((t) => t.id === id)) return;
  active = id;
  layout();
  const t = cur();
  // keep the active tab on top of the others
  win.contentView.removeChildView(t.view);
  win.contentView.addChildView(t.view);
  t.view.webContents.focus();
  pushState();
}

function closeTab(id) {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  const [t] = tabs.splice(i, 1);
  win.contentView.removeChildView(t.view);
  t.view.webContents.close();
  if (!tabs.length) { newTab(); return; }
  if (active === id) select(tabs[Math.min(i, tabs.length - 1)].id);
  else pushState();
}

function command(cmd, arg) {
  const t = cur();
  const w = t?.view.webContents;
  switch (cmd) {
    case 'back': if (w?.navigationHistory.canGoBack()) w.navigationHistory.goBack(); break;
    case 'forward': if (w?.navigationHistory.canGoForward()) w.navigationHistory.goForward(); break;
    case 'reload': w?.reload(); break;
    case 'stop': w?.stop(); break;
    case 'home': w?.loadURL(startUrl()); break;
    case 'new': newTab(); setTimeout(() => chrome()?.send('browser:focus-address'), 50); break;
    case 'close': closeTab(Number(arg) || active); break;
    case 'select': select(Number(arg)); break;
    case 'zoom': if (w) { w.setZoomFactor(Math.min(3, Math.max(0.3, Number(arg) || 1))); pushState(); } break;
    case 'focus-page': w?.focus(); break;
  }
}

// Browser shortcuts, from the page or the toolbar.
function shortcut(input) {
  if (input.type !== 'keyDown') return false;
  const ctrl = input.control || input.meta, k = input.key.toLowerCase();
  const go = (fn) => { fn(); return true; };
  if (ctrl && k === 't') return go(() => command('new'));
  if (ctrl && k === 'w') return go(() => command('close'));
  if (ctrl && k === 'l') return go(() => { chrome()?.focus(); chrome()?.send('browser:focus-address'); });
  if (ctrl && k === 'tab') return go(() => { const i = tabs.indexOf(cur()); select(tabs[(i + (input.shift ? tabs.length - 1 : 1)) % tabs.length].id); });
  if ((ctrl && k === 'r') || k === 'f5') return go(() => command('reload'));
  if (input.alt && k === 'arrowleft') return go(() => command('back'));
  if (input.alt && k === 'arrowright') return go(() => command('forward'));
  const z = cur()?.view.webContents.getZoomFactor() || 1;
  if (ctrl && (k === '=' || k === '+')) return go(() => command('zoom', z + 0.1));
  if (ctrl && k === '-') return go(() => command('zoom', z - 0.1));
  if (ctrl && k === '0') return go(() => command('zoom', 1));
  if (ctrl && /^[1-9]$/.test(k)) return go(() => { const t = k === '9' ? tabs[tabs.length - 1] : tabs[Number(k) - 1]; if (t) select(t.id); });
  return false;
}

let agentTimer = null;
function pushState() {
  const c = chrome();
  if (!c || c.isDestroyed() || c.isLoading()) return;
  const t = cur();
  const w = t?.view.webContents;
  const now = Date.now();
  c.send('browser:state', {
    tabs: tabs.map((x) => {
      const xw = x.view.webContents;
      const u = xw.getURL();
      return { id: x.id, title: isStart(u) ? 'Start Page' : xw.getTitle() || u, url: isStart(u) ? '' : u, favicon: x.favicon, loading: xw.isLoading(), start: isStart(u), agent: now - x.agentAt < 8000 };
    }),
    active,
    url: w && !isStart(w.getURL()) ? w.getURL() : '',
    loading: !!w?.isLoading(),
    canBack: !!w?.navigationHistory.canGoBack(),
    canForward: !!w?.navigationHistory.canGoForward(),
    zoom: w ? w.getZoomFactor() : 1,
    agent: t ? now - t.agentAt < 8000 : false,
    accent: store.effectiveAccent(),
    maximized: !!win?.isMaximized(),
    fullscreen: !!win?.isFullScreen(),
  });
}

export function show() {
  ensure();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Marks the tab an agent is working in, so the toolbar can say so.
function agentTouch() {
  ensure();
  const t = cur();
  t.agentAt = Date.now();
  t.agent = true; // the agent has used this tab: it may list / switch to / close it
  pushState();
  clearTimeout(agentTimer);
  agentTimer = setTimeout(pushState, 8100);
  return t.view.webContents;
}

function waitLoad(w, ms = 20000) {
  if (!w.isLoading()) return new Promise((r) => setTimeout(r, 300));
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); w.off('did-stop-loading', done); setTimeout(resolve, 400); }
    w.on('did-stop-loading', done);
  });
}

// What an agent may open: web pages, and local files straight from disk (a file:// link or a
// Windows path like C:\\site\\index.html), so it doesn't need a web server to look at a page it made.
function agentUrl(input) {
  let u = String(input || '').trim();
  if (/^[a-z]:[\\/]/i.test(u) || /^\\\\[^\\]/.test(u)) u = pathToFileURL(u).href;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = /\s/.test(u) || !/\./.test(u) ? 'https://duckduckgo.com/?q=' + encodeURIComponent(u) : 'https://' + u;
  if (!/^(https?:\/\/|file:\/\/)/i.test(u)) throw new Error('Only http, https and file:// pages');
  return u;
}

// ---------- what agents can do (always in the active tab) ----------
export async function navigate(url) {
  const w = agentTouch();
  const u = agentUrl(url);
  w.loadURL(u).catch(() => {});
  await new Promise((r) => setTimeout(r, 150));
  await waitLoad(w);
  return snapshot();
}

// Marks what can be clicked or typed into with numbered refs and returns the
// page as text, so a model can say "click 12" or "type into 4".
const SNAP_JS = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none'; };
  document.querySelectorAll('[data-ike-ref]').forEach((e) => e.removeAttribute('data-ike-ref'));
  const sel = 'a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [contenteditable=true], summary';
  const out = []; let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    if (!vis(el) || n >= 300) continue;
    el.setAttribute('data-ike-ref', ++n);
    const label = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.alt || el.name || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    const tag = el.tagName.toLowerCase();
    const r = el.getBoundingClientRect();
    out.push({ ref: n, inView: r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth, kind: el.getAttribute('role') || (tag === 'input' ? 'input:' + (el.type || 'text') : tag), label,
      ...(tag === 'a' ? { href: el.href.slice(0, 160) } : {}), ...(el.disabled ? { disabled: true } : {}) });
  }
  const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 14000);
  return { url: location.href, title: document.title, text, elements: out, scroll: { y: Math.round(scrollY), height: document.documentElement.scrollHeight, view: innerHeight } };
})()`;

export async function snapshot() {
  const w = agentTouch();
  await waitLoad(w, 8000);
  // an error page (say a file that isn't there) can leave this hanging: give up after 10 s
  const late = new Promise((_, no) => setTimeout(() => no(new Error('the page did not answer (it may have failed to load: check the address)')), 10000));
  try { return await Promise.race([w.executeJavaScript(SNAP_JS, true), late]); }
  catch (e) { return { url: w.getURL(), title: w.getTitle(), error: 'Could not read the page: ' + e.message }; }
}

// ---------- Chrome DevTools Protocol ----------
// The window is usually hidden, and a hidden view has no focus and nothing
// painted, so sendInputEvent / capturePage do nothing useful there. CDP goes
// straight to the renderer and works the same hidden or shown. One debugger
// session per tab; if something else holds it (DevTools open) we fall back.
const dbgState = new WeakMap(); // webContents -> { ok, failedAt }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cdpAttach(w) {
  let st = dbgState.get(w);
  if (!st) {
    st = { ok: false, failedAt: 0 };
    dbgState.set(w, st);
    w.debugger.on('detach', () => { st.ok = false; });
  }
  if (st.ok && w.debugger.isAttached()) return true;
  if (Date.now() - st.failedAt < 5000) return false; // recently refused, don't hammer it
  try {
    if (!w.debugger.isAttached()) w.debugger.attach('1.3');
    st.ok = true;
    // Pages believe they are focused and visible even when the window is hidden.
    w.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  } catch (e) {
    st.ok = false; st.failedAt = Date.now(); // e.g. "Another debugger is already attached"
  }
  return st.ok;
}

// Runs a CDP command; resolves null (never throws) when CDP is not usable, so callers can fall back.
const send = (w, method, params) => Promise.race([
  w.debugger.sendCommand(method, params),
  new Promise((_, rej) => setTimeout(() => rej(new Error('CDP timeout: ' + method)), 12000)),
]).then((r) => r ?? {});
async function cdp(w, method, params) {
  if (!cdpAttach(w)) return null;
  try { return await send(w, method, params); }
  catch (e) {
    const st = dbgState.get(w);
    if (/not attached|detached|closed/i.test(e.message)) { st.ok = false; st.failedAt = 0; if (cdpAttach(w)) { try { return await send(w, method, params); } catch { /* fall through */ } } }
    return null;
  }
}

const refSel = (ref) => `document.querySelector('[data-ike-ref="${Number(ref)}"]')`;

async function centerOf(w, ref) {
  const r = await w.executeJavaScript(`(() => {
    const el = ${refSel(ref)};
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), password: el.type === 'password' || el.autocomplete === 'current-password' || el.autocomplete === 'new-password' };
  })()`, true);
  if (!r) throw new Error(`No element ${ref} on the page any more. Take a fresh snapshot.`);
  return r;
}

// A real left click at x,y through CDP. Returns false if CDP could not do it.
async function cdpClick(w, x, y) {
  if (!(await cdp(w, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }))) return false;
  await cdp(w, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp(w, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  return true;
}

export async function click(ref) {
  const w = agentTouch();
  const { x, y } = await centerOf(w, ref);
  if (!(await cdpClick(w, x, y))) {
    // No debugger: the page's own click() beats input events sent to a hidden view.
    await w.executeJavaScript(`(() => { const el = ${refSel(ref)}; if (el) el.click(); })()`, true);
  }
  await sleep(700);
  return snapshot();
}

export async function type(ref, text, submit) {
  const w = agentTouch();
  const c = await centerOf(w, ref);
  if (c.password) throw new Error('That is a password field. Ask the user to type passwords themselves in the Hearth Browser window (browser_show opens it).');
  const value = String(text ?? '');
  const viaCdp = await cdpClick(w, c.x, c.y);
  // Focus it and select what is in there so the typed text replaces it.
  await w.executeJavaScript(`(() => { const el = ${refSel(ref)}; if (!el) return; el.focus(); if ('select' in el) el.select(); else if (el.isContentEditable) document.getSelection().selectAllChildren(el); })()`, true);
  let typed = viaCdp && !!(await cdp(w, 'Input.insertText', { text: value }));
  if (!typed) w.insertText(value);
  // Make sure the field really holds what was asked for (autocomplete can swap it).
  await sleep(120);
  await w.executeJavaScript(`(() => {
    const el = ${refSel(ref)}; if (!el || !('value' in el)) return;
    if (el.value !== ${JSON.stringify(value)}) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`, true);
  if (submit) {
    const before = w.getURL();
    await w.executeJavaScript(`(() => {
      window.__ikeSubmit = { submitted: false, prevented: false };
      const el = ${refSel(ref)}; if (!el) return;
      if (el.form) el.form.addEventListener('submit', () => { window.__ikeSubmit.submitted = true; }, { capture: true, once: true });
      document.addEventListener('keydown', (e) => { if (e.key === 'Enter') window.__ikeSubmit.prevented = e.defaultPrevented; }, { once: true });
    })()`, true);
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    if (await cdp(w, 'Input.dispatchKeyEvent', { type: 'keyDown', ...key, text: '\r' })) {
      await cdp(w, 'Input.dispatchKeyEvent', { type: 'keyUp', ...key });
    } else {
      w.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
      w.sendInputEvent({ type: 'char', keyCode: '\r' });
      w.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    }
    await sleep(800);
    // Enter did nothing visible: submit the surrounding form ourselves (unless the page handled it).
    if (w.getURL() === before && !w.isLoading()) {
      await w.executeJavaScript(`(() => {
        const el = ${refSel(ref)}, st = window.__ikeSubmit || {};
        if (el && el.form && !st.submitted && !st.prevented) { try { el.form.requestSubmit(); } catch { el.form.submit(); } }
      })()`, true).catch(() => {});
      await sleep(300);
    }
  }
  return snapshot();
}

export async function scroll(direction) {
  const w = agentTouch();
  const dy = direction === 'up' ? -0.85 : direction === 'top' ? -1e6 : direction === 'bottom' ? 1e6 : 0.85;
  await w.executeJavaScript(`scrollBy(0, ${Math.abs(dy) > 10 ? dy : `innerHeight * ${dy}`})`, true);
  await new Promise((r) => setTimeout(r, 300));
  return snapshot();
}

export async function back() {
  const w = agentTouch();
  if (w.navigationHistory.canGoBack()) w.navigationHistory.goBack();
  await waitLoad(w);
  return snapshot();
}

export async function screenshot() {
  const w = agentTouch();
  await waitLoad(w, 8000);
  // CDP renders the page itself, so it works for hidden windows and background tabs.
  const m = await cdp(w, 'Page.getLayoutMetrics');
  const vw = m?.cssVisualViewport?.clientWidth || 0, vh = m?.cssVisualViewport?.clientHeight || 0;
  const params = { format: 'jpeg', quality: 70, fromSurface: true };
  if (vw > 1280 && vh) params.clip = { x: 0, y: 0, width: vw, height: vh, scale: 1280 / vw };
  const r = await cdp(w, 'Page.captureScreenshot', params);
  if (r?.data) return r.data;
  // Fall back to capturePage, which needs something painted: show the window without stealing focus.
  const hadWin = win && !win.isDestroyed();
  const wasVisible = hadWin && win.isVisible();
  if (hadWin && !wasVisible) { win.showInactive(); await sleep(500); }
  try {
    let img = await w.capturePage();
    if (img.isEmpty()) throw new Error('The page is not painted yet');
    if (img.getSize().width > 1280) img = img.resize({ width: 1280 });
    return img.toJPEG(70).toString('base64');
  } finally {
    if (hadWin && !wasVisible && !win.isDestroyed()) win.hide();
  }
}

export async function clearCookies() {
  await session.fromPartition(PARTITION).clearStorageData();
}

// ---------- more agent tools: keys, dropdowns, hover, own tabs ----------
export async function pressKey(spec, ref) {
  const w = agentTouch();
  const k = parseKey(spec);
  if (ref != null) {
    const c = await centerOf(w, ref);
    if (c.password && !/^(Enter|Tab|Escape)$/.test(k.down.key)) throw new Error('That is a password field. Ask the user to fill it in themselves (browser_show).');
    await w.executeJavaScript(`(() => { const el = ${refSel(ref)}; if (el) el.focus(); })()`, true);
  }
  if (await cdp(w, 'Input.dispatchKeyEvent', k.down)) await cdp(w, 'Input.dispatchKeyEvent', k.up);
  else {
    const kc = k.down.key === ' ' ? 'Space' : k.down.key.length === 1 ? k.down.key.toUpperCase() : k.down.key.replace(/^Arrow/, '');
    const modifiers = [k.down.modifiers & 8 && 'shift', k.down.modifiers & 2 && 'control', k.down.modifiers & 1 && 'alt'].filter(Boolean);
    w.sendInputEvent({ type: 'keyDown', keyCode: kc, modifiers });
    if (k.down.text) w.sendInputEvent({ type: 'char', keyCode: k.down.text, modifiers });
    w.sendInputEvent({ type: 'keyUp', keyCode: kc, modifiers });
  }
  await sleep(500);
  await waitLoad(w, 8000);
  return snapshot();
}

export async function selectOption(ref, value) {
  const w = agentTouch();
  await centerOf(w, ref);
  const r = await w.executeJavaScript(`(() => {
    const el = ${refSel(ref)};
    if (!el || el.tagName !== 'SELECT') return { error: 'not_select' };
    const want = ${JSON.stringify(String(value ?? ''))}.trim().toLowerCase();
    const opts = [...el.options];
    const o = opts.find((x) => x.value.toLowerCase() === want) || opts.find((x) => x.text.trim().toLowerCase() === want) || opts.find((x) => x.text.trim().toLowerCase().includes(want));
    if (!o) return { error: 'no_option', options: opts.slice(0, 60).map((x) => x.text.trim() + (x.value && x.value !== x.text.trim() ? ' [' + x.value + ']' : '')) };
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    set.call(el, o.value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { picked: o.text.trim() };
  })()`, true);
  if (r?.error === 'not_select') throw new Error(`Element ${ref} is not a dropdown (<select>). For custom menus, click it and then click the option.`);
  if (r?.error === 'no_option') throw new Error(`No option matching "${value}". Options: ${r.options.join(' | ')}`);
  await sleep(400);
  return { ...(await snapshot()), picked: r.picked };
}

export async function hover(ref) {
  const w = agentTouch();
  const { x, y } = await centerOf(w, ref);
  if (!(await cdp(w, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }))) {
    await w.executeJavaScript(`(() => { const el = ${refSel(ref)}; if (!el) return; for (const t of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'mousemove']) el.dispatchEvent(new MouseEvent(t, { bubbles: !/enter/.test(t) })); })()`, true);
  }
  await sleep(600);
  return snapshot();
}

// Only tabs the agent opened or worked in. The user's other tabs stay private.
const tabInfo = (t) => ({ id: t.id, title: t.view.webContents.getTitle().slice(0, 100), url: t.view.webContents.getURL().slice(0, 200), current: t.id === active });
export async function listTabs() { ensure(); return tabs.filter((t) => t.agent).map(tabInfo); }
export async function openTab(url) {
  ensure();
  const u = agentUrl(url || 'https://duckduckgo.com');
  const t = newTab(u);
  t.agent = true;
  const w = agentTouch();
  await sleep(150);
  await waitLoad(w);
  return snapshot();
}
export async function switchTab(id) {
  ensure();
  const t = tabs.find((x) => x.id === Number(id) && x.agent);
  if (!t) throw new Error(`No tab ${id} of yours. browser_tabs lists them.`);
  select(t.id);
  return snapshot();
}
export async function closeOwnTab(id) {
  ensure();
  const t = id == null ? cur() : tabs.find((x) => x.id === Number(id));
  if (!t || !t.agent) throw new Error('You can only close tabs you opened or worked in. browser_tabs lists them.');
  closeTab(t.id);
  return { closed: t.id, tabs: await listTabs() };
}
