import './rename.js'; // also run by boot.js first; harmless twice
import { attachContextMenu } from './context-menu.js';
import * as uploads from './uploads.js';
import * as mockup from './mockup.js';
import { app, BrowserWindow, ipcMain, dialog, shell, protocol } from 'electron';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import * as threads from './threads.js';
import * as claudeCode from './providers/claude-code.js';
import * as codex from './providers/codex.js';
import * as notify from './notify.js';
import * as browser from './browser.js';
import * as launcher from './launcher.js';
import * as importer from './importer.js';
import * as dashboard from './dashboard.js';
import * as nookara from './nookara.js';
import * as noki from './noki.js';
import { availability, refreshOllama } from './agentkit.js';
import * as updater from './updater.js';
import * as remote from './remote.js';
import * as rproxy from './remote-proxy.js';
import { claudeExePath } from './claude-bin.js';
import * as telemetry from './telemetry.js';
import { mainWindowOptions } from './window-opts.js';
const launchStarted = Date.now();

const here = path.dirname(fileURLToPath(import.meta.url));
let win;

function createWindow() {
  // boot.js usually made the window already and is showing the loader in it
  win = globalThis.__hearthWin && !globalThis.__hearthWin.isDestroyed() ? globalThis.__hearthWin : new BrowserWindow(mainWindowOptions(here));
  globalThis.__hearthWin = null;
  win.loadFile(path.join(here, '..', 'dist', 'index.html'));
  win.on('focus', () => updater.onFocus()); // back after a while: look for an update
  const reveal = () => { if (win.isDestroyed() || win.isVisible()) return; if (process.env.IKE_SHOT) win.showInactive(); else { win.show(); win.focus(); } };
  if (!win.isVisible()) { win.once('ready-to-show', reveal); setTimeout(reveal, 2500); }
  // started by the installer or an update: make sure it comes to the front, not just the tray
  else if (!process.env.IKE_SHOT) win.focus();
  attachContextMenu(win); // spelling fixes + cut/copy/paste
  // Links open in the real browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // nothing may navigate the main window away, except reloading Hearth's own page (crash screen, setup)
  const ownPage = (u) => { try { const x = new URL(u), y = new URL(win.webContents.getURL()); return x.protocol === 'file:' && x.pathname === y.pathname; } catch { return false; } };
  win.webContents.on('will-navigate', (e, url) => { if (!ownPage(url)) e.preventDefault(); });
  win.webContents.once('did-finish-load', () => {
    const s = store.getSettings();
    telemetry.event('app_open', { launch_ms: Date.now() - launchStarted, setup_done: !!s.setupDone, signed_in: !!s.nookaraUser, provider: s.defaultProvider, background: s.wallpaper === false ? 'plain' : s.wallpaperStyle || 'ribbons' });
  });
  // With the tray on, closing only hides the window so popups keep coming.
  win.on('close', (e) => {
    // (during first-run setup closing really closes: no tray, no music playing in the background)
    if (app.isQuitting) return;
    if (!store.getSettings().setupDone) { app.isQuitting = true; app.quit(); return; } // hidden popup windows would keep it running
    if (store.getSettings().closeToTray) { e.preventDefault(); win.hide(); }
  });
}

const sendToWin = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
threads.init(sendToWin, (t, prev, o) => notify.threadStatus(t, prev, o));

function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { maxBuffer: 8 * 1024 * 1024, windowsHide: true, timeout: 15000 }, (err, stdout) =>
      resolve(err ? '' : stdout));
  });
}

function fileTree(root, rel = '', depth = 0, out = []) {
  if (depth > 3 || out.length > 400) return out;
  let entries = [];
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  entries.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
  for (const e of entries) {
    if (e.name === '.git' || e.name === 'node_modules' || e.name === 'dist') continue;
    const p = rel ? rel + '/' + e.name : e.name;
    out.push({ path: p, dir: e.isDirectory(), depth });
    if (e.isDirectory()) fileTree(root, p, depth + 1, out);
  }
  return out;
}

const handle = (ch, fn) => ipcMain.handle(ch, (_e, ...args) => fn(...args));

handle('win:min', () => win.minimize());
handle('win:max', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
handle('win:close', () => win.close());

handle('settings:get', () => store.getSettings());
let ollamaTimer = null;
handle('settings:set', (patch) => { const s = store.setSettings(patch); if ('ollamaUrl' in patch) { clearTimeout(ollamaTimer); ollamaTimer = setTimeout(() => refreshOllama().catch(() => {}), 600); } notify.settingsChanged(); nookara.settingsChanged(patch); if ('remoteControl' in patch) remote.reconcile(); return s; });
handle('remote:get', () => remote.status());
handle('remote:set', (on) => remote.setEnabled(!!on));
handle('remote:dismiss', () => remote.dismissPrompt());
handle('devices:list', () => remote.controlState());
handle('devices:cmd', (device, op, args) => remote.controlCmd(device, op, args));
handle('devices:unsub', (device, thread) => remote.controlUnsub(device, thread));
handle('secrets:status', () => store.secretStatus());
handle('secrets:set', (name, value) => { store.setSecret(name, value); if (name === 'nkai') refreshOllama().catch(() => {}); return store.secretStatus(); });

handle('providers:list', async () => {
  await Promise.all([nookara.accessToken() ? noki.refresh().catch(() => {}) : null, refreshOllama(30000).catch(() => {})]);
  const av = availability();
  return Object.fromEntries(Object.entries(threads.PROVIDERS).map(([id, p]) => [id, { label: p.label, how: p.how, models: p.models, ready: !!av[id]?.ready, why: av[id]?.why || '' }]));
});
handle('providers:detect', async () => ({ 'claude-code': claudeCode.detect(), codex: await codex.detect() }));
handle('ratelimits:get', () => { threads.refreshClaudeUsage().catch(() => {}); return threads.getRateLimits(); });
handle('ratelimits:refresh', () => threads.refreshClaudeUsage(true));
setInterval(() => threads.refreshClaudeUsage().catch(() => {}), 5 * 60_000);
// Which Claude plan this PC is signed in to (only the plan name is read, never the tokens).
handle('claude:plan', () => {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(app.getPath('home'), '.claude', '.credentials.json'), 'utf8')).claudeAiOauth || {};
    const t = String(o.subscriptionType || '').toLowerCase();
    return { plan: { max: 'Max', pro: 'Pro', team: 'Team', enterprise: 'Enterprise' }[t] || (t ? t[0].toUpperCase() + t.slice(1) : null), tier: /max_20x/.test(o.rateLimitTier || '') ? '20x' : /max_5x/.test(o.rateLimitTier || '') ? '5x' : null };
  } catch { return { plan: null }; }
});
handle('os:user', () => os.userInfo().username);
// From the renderer: crashes caught by its guards, and a few named events.
const UI_EVENTS = new Set(['settings_open', 'settings_section', 'setup_done', 'browser_open', 'usage_open', 'thread_new', 'launcher_pick']);
ipcMain.on('telemetry:crash', (e, r) => { if (e.sender === win?.webContents) telemetry.crash(String(r?.name || 'renderer').slice(0, 40), { message: String(r?.message || ''), stack: String(r?.stack || '') }); });
ipcMain.on('telemetry:event', (e, r) => { if (UI_EVENTS.has(r?.name)) telemetry.event(r.name, r.props); });
handle('telemetry:info', () => ({ installId: telemetry.installId() }));
handle('telemetry:reset', () => ({ installId: telemetry.resetId() }));

handle('threads:list', () => threads.list());
handle('threads:open', (id) => { if (rproxy.isRemote(id)) return rproxy.open(id); const { state, ...t } = threads.open(id); return t; });
handle('threads:close', (id) => { if (rproxy.isRemote(id)) rproxy.close(id); return true; });
handle('remote:sessions', () => rproxy.list());
handle('remote:options', (device) => rproxy.options(device));
handle('remote:start', (device, args) => rproxy.start(device, args));
handle('threads:create', (fields) => { const t = threads.create(fields); if (store.getSettings().autoProjectCards !== false && fields?.cwd) { try { dashboard.noteProject(fields.cwd); } catch { /* not a folder */ } } return t; });
handle('threads:update', (id, patch) => { if (rproxy.isRemote(id)) throw new Error('That session runs on another device: rename, delete and settings changes happen there.'); return threads.update(id, patch); });
handle('threads:compact', (id, focus) => { if (rproxy.isRemote(id)) throw new Error('That session runs on another device: rename, delete and settings changes happen there.'); threads.compact(id, store.getSecret, String(focus || '').slice(0, 500)).catch((e) => sendToWin('toast', String(e.message || e))); return true; });
handle('commands:claude', () => threads.claudeCommands());
handle('threads:delete', (id) => { if (rproxy.isRemote(id)) throw new Error('That session runs on another device: rename, delete and settings changes happen there.'); return threads.remove(id); });
handle('threads:stop', (id) => (rproxy.isRemote(id) ? rproxy.stop(id) : threads.stop(id)));
handle('threads:answer', (eventId, decision) => (rproxy.owns(eventId) ? rproxy.answer(eventId, decision) : threads.answer(eventId, decision)));
handle('threads:send', async (id, text, items) => {
  if (rproxy.isRemote(id)) return rproxy.sendText(id, String(text || ''), items);
  // Attachments are copied into Hearth's folder first (a bad file fails here, before anything is sent).
  const files = await uploads.stash(id, items);
  // Fire and forget: progress arrives as thread:event messages.
  threads.sendMessage(id, String(text || ''), store.getSecret, { files }).catch((e) => sendToWin('toast', String(e.message || e)));
  return true;
});
handle('files:pick', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], title: 'Attach files' });
  if (r.canceled) return [];
  const out = [];
  for (const p of r.filePaths.slice(0, uploads.MAX_FILES)) { try { const st = await fs.promises.stat(p); out.push({ path: p, name: path.basename(p), size: st.size, kind: uploads.kindOf(p) }); } catch {} }
  return out;
});

handle('dialog:folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

handle('git:info', async (cwd) => {
  if (!cwd) return null;
  const [top, branch, status, diff, numstat, ab, last] = await Promise.all([
    git(cwd, ['rev-parse', '--show-toplevel']),
    git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(cwd, ['status', '--porcelain']),
    git(cwd, ['diff', 'HEAD', '--no-color', '--no-ext-diff']),
    git(cwd, ['diff', 'HEAD', '--numstat']),
    git(cwd, ['rev-list', '--left-right', '--count', '@{u}...HEAD']),
    git(cwd, ['log', '-1', '--format=%h%x1f%s%x1f%ct']),
  ]);
  let add = 0, del = 0;
  for (const l of numstat.split('\n')) { const [a, d] = l.split('\t'); if (/^\d+$/.test(a)) add += +a; if (/^\d+$/.test(d)) del += +d; }
  const files = status.split('\n').filter(Boolean);
  const [behind, ahead] = ab.trim() ? ab.trim().split(/\s+/).map(Number) : [null, null];
  const [hash, subject, at] = last.trim().split('\x1f');
  return {
    repo: !!top.trim(), root: top.trim(), branch: branch.trim(), status: files, diff: diff.slice(0, 400000),
    changes: files.length, untracked: files.filter((f) => f.startsWith('??')).length, add, del,
    ahead, behind, last: hash ? { hash, subject, at: Number(at) * 1000 } : null,
  };
});
handle('threads:setWork', (id, folder) => threads.setWork(id, folder));
// Attached files and pictures the agent looked at: only those, never any path the window names.
handle('files:preview', async (p) => {
  if (!threads.knownFile(p)) throw new Error('Not an attached file');
  const st = await fs.promises.stat(p);
  if (st.size > 20 * 1024 * 1024) return { tooBig: true, size: st.size };
  const ext = path.extname(p).slice(1).toLowerCase();
  const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' }[ext];
  if (!mime) return { size: st.size };
  return { url: `data:${mime};base64,` + (await fs.promises.readFile(p)).toString('base64'), size: st.size };
});
handle('files:open', (p) => { if (!threads.knownFile(p)) throw new Error('Not an attached file'); return shell.openPath(p); });
handle('files:reveal', (p) => { if (!threads.knownFile(p)) throw new Error('Not an attached file'); shell.showItemInFolder(p); return true; });
handle('files:tree', (cwd) => (cwd ? fileTree(cwd) : []));

handle('dash:get', () => ({ layout: dashboard.get(), data: dashboard.data(), name: dashboard.greetingName(nookara.account()), types: dashboard.TYPES }));
handle('dash:put', (w, position) => dashboard.putWidget(w, position));
handle('dash:remove', (id) => dashboard.removeWidget(id));
handle('dash:move', (id, position) => dashboard.moveWidget(id, position));
handle('dash:poll', () => dashboard.poll());
handle('dash:project', (cwd) => projectInfo(cwd));
handle('dash:widgetMsg', (wid, msg) => widgetMessage(wid, msg));
handle('account:get', () => nookara.account());
handle('account:signIn', async () => { try { return await nookara.signIn(); } catch (e) { if (e.message === 'cancelled') return null; throw e; } });
handle('account:cancel', () => nookara.cancelSignIn());
handle('account:signOut', () => nookara.signOut());
handle('account:sync', () => nookara.syncNow());
handle('cloudMemories:set', (on) => (on ? nookara.enableCloudMemories() : nookara.disableCloudMemories()));
handle('update:get', () => updater.status());
handle('update:install', () => updater.install());
handle('update:check', () => updater.checkNow());
// Claude Code's login ran out: open its own sign-in ("claude auth login") in a console window.
handle('claude:login', () => {
  const exe = claudeExePath();
  if (!exe) throw new Error("Claude Code isn't on this PC. Install it from claude.ai/install, then try again.");
  const child = spawn(exe, ['auth', 'login'], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  return true;
});
handle('setup:checks', () => setupChecks());
handle('setup:claudeLogin', () => openClaudeLogin());
// Claude Code isn't shipped inside Hearth: this runs Anthropic's own installer (claude.ai/install.ps1)
// in a PowerShell window you can watch, then opens Claude Code's sign-in.
handle('claude:install', () => {
  const ps = "$ErrorActionPreference='Stop'; Write-Host 'Installing Claude Code (claude.ai/install.ps1)...'; irm https://claude.ai/install.ps1 | iex; " +
    "Write-Host ''; Write-Host 'Done. Signing in to Claude Code next...'; & (Join-Path $env:USERPROFILE '.local\\bin\\claude.exe') auth login; Write-Host ''; Write-Host 'All set. You can close this window.'";
  spawn('powershell.exe', ['-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  return true;
});
handle('setup:codexLogin', () => openCodexLogin());
handle('setup:done', () => { store.setSettings({ setupDone: true }); return true; });
handle('browser:open', () => browser.show()); // the built-in Hearth Browser
handle('import:sessions', () => importer.listSessions());
handle('import:session', (file) => { const t = importer.importSession(file); sendToWin('thread:meta', (({ events, state, ...x }) => x)(t)); return t.id; });
handle('import:sources', () => importer.listSources());
handle('import:memories', (files) => importer.importMemories(files));
handle('import:personality', (files, name) => importer.importPersonality(files, name));
handle('brain:get', () => importer.getBrain());
handle('brain:set', (patch) => importer.setBrain(patch));
handle('browser:clear', () => browser.clearCookies());
handle('launcher:hotkey', () => launcher.registerHotkey());
handle('launcher:open', () => launcher.toggle());

// ---------- Overview helpers ----------
async function projectInfo(cwd) {
  if (!cwd || !fs.existsSync(cwd)) return { missing: true };
  const [branch, status, last, remote] = await Promise.all([
    git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']), git(cwd, ['status', '--porcelain']),
    git(cwd, ['log', '-1', '--format=%s%x1f%ct']), git(cwd, ['remote', 'get-url', 'origin']),
  ]);
  const [subject, ts] = last.trim().split('\x1f');
  const norm = (p) => path.resolve(p).toLowerCase();
  const th = threads.list().filter((t) => t.cwd && norm(t.cwd) === norm(cwd)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return { git: !!branch.trim(), branch: branch.trim(), changes: status.split('\n').filter(Boolean).length, lastCommit: subject ? { subject, at: Number(ts) * 1000 } : null,
    remote: remote.trim().replace(/\.git$/, '').replace(/^git@([^:]+):/, 'https://$1/'), threads: th.length, lastThread: th[0] ? { id: th[0].id, title: th[0].title, status: th[0].status, at: th[0].updatedAt } : null };
}

// ---------- setup ----------
async function setupChecks() {
  const [sessions, cx] = await Promise.all([importer.countSessions(), codex.detect()]);
  return { claude: claudeCode.detect(), claudeExe: !!claudeExePath(), codex: cx, secrets: store.secretStatus(), sessions, account: nookara.account() };
}
// Opens a console with Claude Code's own sign-in (the Agent SDK uses that login).
function openClaudeLogin() {
  const exe = claudeExePath();
  if (!exe) { shell.openExternal('https://docs.claude.com/en/docs/claude-code/setup'); return { ok: false, why: 'Claude Code is not on this PC. The setup page is open in your browser.' }; }
  spawn('cmd.exe', ['/c', 'start', 'Claude sign-in', exe, '/login'], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  return { ok: true };
}
function openCodexLogin() {
  spawn('cmd.exe', ['/c', 'start', 'Codex sign-in', 'cmd.exe', '/k', 'codex login'], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  return { ok: true };
}

// Installs from before 0.2 had no setup screen: mark them set up and keep the layout they had.
function migrate() {
  const raw = store.rawSettings();
  // 0.3.17: the working overlay moved to the top right by default (once; a corner you pick later stays)
  if (raw && !raw.overlayMoved317) store.setSettings({ overlayMoved317: true, ...(raw.overlayCorner === 'bottom-right' || raw.overlayCorner === undefined ? { overlayCorner: 'top-right' } : {}) });
  if (!raw || raw.setupDone !== undefined) return;
  store.setSettings({ setupDone: true });
  if (!dashboard.exists()) dashboard.replace(dashboard.defaultLayout());
}

// Live accent from the signed-in user's Nookara profile (public lookup).
async function refreshAccent() {
  const s = store.getSettings();
  if (s.accentSource !== 'nookara' || !/^[\w.-]{1,40}$/.test(s.nookaraUser || '')) return;
  try {
    const res = await fetch('https://nookara.cc/account/lookup/' + encodeURIComponent(s.nookaraUser), { headers: { 'User-Agent': 'Hearth/0.1' }, signal: AbortSignal.timeout(10000) });
    const color = (await res.json()).color;
    if (/^#[0-9a-f]{6}$/i.test(color || '') && color.toLowerCase() !== (s.liveAccent || '').toLowerCase()) {
      sendToWin('settings:changed', store.setSettings({ liveAccent: color.toLowerCase() }));
      notify.settingsChanged();
    }
  } catch { /* keep the last one */ }
}
handle('accent:refresh', refreshAccent);

handle('open:external', (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
handle('open:path', (p) => { if (typeof p === 'string' && path.isAbsolute(p) && fs.existsSync(p) && fs.statSync(p).isDirectory()) shell.openPath(p); });

// (autoplay switch for popup sounds + setup music is set in boot.js, before the app is ready)
// Agent-written Overview widgets load from ikewidget://<id>/ with their own strict CSP (no network).
// (ikewidget: is registered as privileged in boot.js, which has to do it before the app is ready)
const WIDGET_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
function serveWidget(req) {
  const wid = new URL(req.url).hostname;
  const w = dashboard.get().widgets.find((x) => x.type === 'custom' && x.id.toLowerCase() === wid);
  const base = '<style>:root{color-scheme:dark}html,body{margin:0;background:transparent;color:#e8e6ee;font:13px/1.45 "Segoe UI",sans-serif}</style>';
  const html = !w ? '' : /<head[^>]*>/i.test(w.config.html) ? w.config.html.replace(/<head[^>]*>/i, (x) => x + base) : base + w.config.html;
  return new Response(html, { status: w ? 200 : 404, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': WIDGET_CSP, 'cache-control': 'no-store' } });
}

// Agent mockups (show_mockup) load from ikemockup://m/<thread>/<event>?v=..&t=<theme> into a
// sandboxed frame: the same strict no-network CSP as a header, the theme + bridge put in front.
function serveMockup(req) {
  const u = new URL(req.url);
  const [, threadId, evId] = u.pathname.split('/');
  const html = u.hostname === 'm' && threadId && evId ? threads.mockupHtml(threadId, evId) : null;
  const body = html == null ? '' : mockup.compose(html, mockup.themeFromQuery(u.searchParams.get('t')));
  return new Response(body, { status: html == null ? 404 : 200, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': mockup.CSP, 'cache-control': 'no-store' } });
}
handle('mockup:save', (threadId, evId, theme) => threads.saveMockup(String(threadId), String(evId), theme));

if (!app.requestSingleInstanceLock()) app.quit();
// ikedesktop:// links (Nookara sign-in from your browser) start a second Hearth, which hands
// its command line here and quits.
const linkIn = (argv) => (argv || []).find((a) => /^ikedesktop:\/\//i.test(a));
app.on('second-instance', (_e, argv) => {
  const link = linkIn(argv);
  if (link) nookara.handleLink(link);
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});
if (app.isPackaged) app.setAsDefaultProtocolClient(nookara.SCHEME);
else app.setAsDefaultProtocolClient(nookara.SCHEME, process.execPath, [path.resolve(process.argv[1] || '.')]);
app.on('before-quit', () => { app.isQuitting = true; });

app.whenReady().then(() => {
  telemetry.start();
  protocol.handle('ikewidget', serveWidget);
  protocol.handle('ikemockup', serveMockup);
  try { migrate(); } catch (e) { console.error("migrate failed", e); }
  createWindow();
  notify.init({
    here,
    getMain: () => win,
    navigate: (nav) => sendToWin('navigate', nav),
    onSettingsChanged: () => sendToWin('settings:changed', store.getSettings()),
    // "Fix it" on a service down popup: a new session with your defaults, sent right away
    startFix: (prompt) => {
      const s = store.getSettings();
      const recent = threads.list().find((m) => m.cwd && fs.existsSync(m.cwd))?.cwd;
      const cwd = (s.defaultFolder && fs.existsSync(s.defaultFolder) && s.defaultFolder) || recent || s.projects?.[0]?.path || os.homedir();
      const t = threads.create({ cwd, title: 'Fix: ' + (prompt.match(/^- ([^(:[\n]+)/m)?.[1]?.trim() || 'service down') });
      threads.sendMessage(t.id, prompt, store.getSecret).catch((e) => notify.push({ kind: 'codeError', level: 'bad', title: 'Could not start the fix', body: String(e.message || e), tab: 'code', threadId: t.id }, { force: true }));
      sendToWin('navigate', { tab: 'code', threadId: t.id });
      const w = win; if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
    },
  });
  refreshAccent();
  setInterval(refreshAccent, 5 * 60000);
  browser.init(here);
  dashboard.start();
  dashboard.events.on('layout', (l) => sendToWin('dash:layout', l));
  dashboard.events.on('data', (d) => sendToWin('dash:data', d));
  nookara.events.on('changed', (a) => sendToWin('account:changed', a));
  nookara.events.on('settings', () => { sendToWin('settings:changed', store.getSettings()); notify.settingsChanged(); refreshAccent(); });
  nookara.startSync();
  remote.events.on('status', (s) => sendToWin('remote:status', s));
  remote.events.on('settings', () => sendToWin('settings:changed', store.getSettings()));
  remote.control.on('msg', (m) => sendToWin('devices:msg', m));
  rproxy.init(sendToWin);
  remote.events.on('toast', (m) => sendToWin('toast', m));
  nookara.events.on('changed', () => remote.reconcile());
  remote.init();
  updater.events.on('changed', (u) => sendToWin('update:changed', u));
  updater.start();
  const hk = launcher.init({ here, getMain: () => win, navigate: (nav) => sendToWin('navigate', nav) });
  if (!hk.ok) setTimeout(() => sendToWin('toast', 'Quick prompt hotkey: ' + hk.error + '. Pick another in Settings › General.'), 3000);
});
app.on('window-all-closed', () => { const s = store.getSettings(); if (!s.closeToTray || !s.setupDone || app.isQuitting) app.quit(); });
