// Quick prompt: a global hotkey opens a small box in the middle of the screen.
// A small Claude (on the Claude subscription, through the Agent SDK) gets only
// app tools: open a view, open a Windows app, open a link,
// start a Code thread or message one. Risky steps ask in the box first.
import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, screen, shell } from 'electron';
import fs from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { query, createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import * as store from './store.js';
import * as threads from './threads.js';
import * as browser from './browser.js';
import { providerUsage } from './agentkit.js';
import * as notify from './notify.js';
import { promptExtras } from './importer.js';
import { MEMORY_TOOLS, memoryHandlers } from './recall.js';
import { claudeExe } from './claude-bin.js';
import * as dashboard from './dashboard.js';

const WIDTH = 720;
let here, getMain, navigate;
let win = null;
let registered = '';
let session = { id: null, last: 0 };
let running = null;          // AbortController of the current turn
const pending = new Map();   // ask id -> resolve

// ---------- window ----------
function ensure() {
  if (win && !win.isDestroyed()) return win;
  win = new BrowserWindow({
    width: WIDTH + 40, height: HEIGHT, show: false, paintWhenInitiallyHidden: true, frame: false, transparent: true, resizable: false, movable: true,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: path.join(here, 'launcher-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'pop-up-menu');
  win.loadFile(path.join(here, '..', 'dist', 'launcher.html'));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('blur', () => { if (!pending.size) hide(); });
  return win;
}

// One fixed size: resizing a see-through window on every keystroke is what
// made it stutter. The box draws inside it; clicking the empty part closes it.
const HEIGHT = 640;
function place() {
  if (!win || win.isDestroyed()) return;
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  win.setBounds({ x: Math.round(d.x + (d.width - WIDTH - 40) / 2), y: Math.round(d.y + d.height * 0.18), width: WIDTH + 40, height: Math.min(HEIGHT, Math.round(d.height * 0.8)) });
}

export function toggle() {
  const w = ensure();
  if (w.isVisible() && w.isFocused() && !hideTimer) { hide(); return; }
  if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  if (Date.now() - session.last > 10 * 60000 && !running) { session = { id: null, last: 0 }; w.webContents.send('launcher:reset'); }
  place();
  w.webContents.send('launcher:shown', { accent: store.effectiveAccent(), key: store.getSettings().launcherKey, data: catalog() });
  w.show();
  w.focus();
  // Refresh the slower sources for next time (and this time, if they change).
  startApps().then(() => { if (w.isVisible()) send('launcher:data', catalog()); warmIcons(); });
}
// Let the box animate out first; it stays invisible so the next open starts clean.
let hideTimer = null;
function hide() {
  if (!win || win.isDestroyed() || !win.isVisible() || hideTimer) return;
  win.webContents.send('launcher:closing');
  hideTimer = setTimeout(() => { hideTimer = null; if (win && !win.isDestroyed()) win.hide(); }, 140);
}
const send = (ch, d) => { if (win && !win.isDestroyed()) win.webContents.send(ch, d); };

function recentThreads() {
  return threads.list().slice(0, 6).map((t) => ({ id: t.id, title: t.title, project: path.basename(t.cwd || ''), status: t.status, provider: t.provider }));
}

// ---------- hotkey ----------
export function registerHotkey() {
  const key = store.getSettings().launcherKey;
  if (key === registered) return { ok: true };
  if (registered) globalShortcut.unregister(registered);
  registered = '';
  if (!key) return { ok: true };
  let ok = false;
  try { ok = globalShortcut.register(key, toggle); } catch { ok = false; }
  if (ok) registered = key;
  return { ok, error: ok ? '' : `${key} is taken by another app or isn't a valid shortcut` };
}

// ---------- Windows apps (from the Start menu) ----------
let appsCache = { at: 0, list: [] };
function startApps() {
  if (Date.now() - appsCache.at < 10 * 60000 && appsCache.list.length) return Promise.resolve(appsCache.list);
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-StartApps | ConvertTo-Json -Compress'],
      { windowsHide: true, timeout: 20000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
        let list = [];
        try { list = [].concat(JSON.parse(out)).filter((a) => a && a.Name && a.AppID).map((a) => ({ name: a.Name, id: a.AppID })); } catch { /* none */ }
        if (list.length) appsCache = { at: Date.now(), list };
        resolve(list.length ? list : appsCache.list);
      });
  });
}
function score(name, q) {
  const n = name.toLowerCase(), s = q.toLowerCase().trim();
  if (!s) return 0;
  if (n === s) return 100;
  if (n.startsWith(s)) return 80;
  if (n.split(/[\s\-_.]+/).some((w) => w.startsWith(s))) return 60;
  if (n.includes(s)) return 40;
  const parts = s.split(/\s+/);
  return parts.every((p) => n.includes(p)) ? 30 : 0;
}
async function findApps(q) {
  return (await startApps()).map((a) => ({ ...a, s: score(a.name, q) })).filter((a) => a.s > 0).sort((a, b) => b.s - a.s).slice(0, 8);
}
async function openApp(name) {
  const list = await startApps();
  const hit = list.find((a) => a.name.toLowerCase() === String(name).toLowerCase()) || (await findApps(name))[0];
  if (!hit) throw new Error(`No app called "${name}" in the Start menu. Try find_windows_apps.`);
  // Only ever an AppID taken from the Start menu list, launched through the shell.
  spawn('explorer.exe', ['shell:AppsFolder\\' + hit.id], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return `Opened ${hit.name}`;
}

// ---------- Spotlight-style search (all local, no model) ----------
const histFile = () => path.join(app.getPath('userData'), 'launcher-history.json');
let hist = null;
function history() {
  if (!hist) { try { hist = JSON.parse(fs.readFileSync(histFile(), 'utf8')); } catch { hist = {}; } }
  return hist;
}
function bump(key) {
  const h = history();
  h[key] = { n: Math.min((h[key]?.n || 0) + 1, 50), at: Date.now() };
  try { fs.writeFileSync(histFile(), JSON.stringify(h)); } catch { /* ignore */ }
}

// App icons, the way the Start menu draws them (main/app-icons.ps1): Store
// apps get their own transparent logo, others the shell icon. Cached on disk;
// only apps that are new since last time get looked up.
const iconFile = () => path.join(app.getPath('userData'), 'app-icons.json');
let icons = null;
function iconCache() {
  if (!icons) { try { icons = new Map(Object.entries(JSON.parse(fs.readFileSync(iconFile(), 'utf8')))); } catch { icons = new Map(); } }
  return icons;
}

const SECTIONS = [['providers', 'Providers', 'cpu'], ['brain', 'Memory & personality', 'sparkle'], ['import', 'Import from Claude Code', 'download'],
  ['notifications', 'Notifications', 'bell'], ['appearance', 'Appearance', 'palette'], ['projects', 'Projects', 'folder'], ['privacy', 'Privacy', 'shield'], ['general', 'General', 'settings']];
function views() {
  return [
    { key: 'view:overview', kind: 'view', title: 'Overview', sub: 'Hearth', icon: 'grid', words: 'dashboard status home', nav: { tab: 'overview' } },
    { key: 'view:code', kind: 'view', title: 'Code', sub: 'Hearth', icon: 'code', words: 'threads agent', nav: { tab: 'code' } },
    { key: 'view:settings', kind: 'view', title: 'Settings', sub: 'Hearth', icon: 'settings', words: 'preferences options', nav: { tab: 'settings' } },
    ...SECTIONS.map(([id, t, icon]) => ({ key: 'view:settings:' + id, kind: 'view', title: t, sub: 'Settings', icon, words: 'settings', nav: { tab: 'settings', section: id } })),
    { key: 'view:browser', kind: 'browser', title: 'Hearth Browser', sub: 'The built-in browser, saved logins', icon: 'globe', words: 'web internet' },
  ];
}

// A "@project" anywhere in the text picks where Delegate to Code runs.
function splitProject(text) {
  const m = /(^|\s)@([\w.\-]+)/.exec(text);
  const p = m && projectFor(m[2]);
  return { text: p ? (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim() : text.trim(), project: p };
}

// Everything the box can find, sent once per open; the box searches it itself
// so typing never waits on this process.
function catalog() {
  const thr = threads.list();
  const s = store.getSettings();
  return {
    apps: appsCache.list.map((a) => ({ key: 'app:' + a.id, kind: 'app', title: a.name, sub: 'Application', id: a.id, img: iconCache().get(a.id) || '' })),
    views: views(),
    threads: thr.map((t) => ({ key: 'thread:' + t.id, kind: 'thread', title: t.title, sub: `Thread · ${path.basename(t.cwd || '')}${t.status === 'working' ? ' · working' : t.status === 'needs_you' ? ' · needs you' : ''}`, icon: 'code', id: t.id, words: path.basename(t.cwd || ''), busy: t.status === 'working' || t.status === 'needs_you', cwd: t.cwd })),
    actions: [],
    projects: s.projects,
    defaultCwd: thr[0]?.cwd || s.projects[0]?.path || '',
    history: history(),
  };
}
// Fill in app icons in the background, a few at a time, then refresh the box.
let iconsRunning = false;
async function warmIcons() {
  if (iconsRunning) return;
  const cache = iconCache();
  const apps = await startApps();
  if (!apps.some((a) => !cache.has(a.id))) return;
  iconsRunning = true;
  const script = Buffer.from(fs.readFileSync(path.join(here, 'app-icons.ps1'), 'utf8'), 'utf16le').toString('base64');
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', script], {
    windowsHide: true, timeout: 120000, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, IKE_ICON_SKIP: JSON.stringify([...cache.keys()]) },
  }, (err, out) => {
    iconsRunning = false;
    let added = 0;
    for (const line of String(out || '').split(/\r?\n/)) {
      if (!line.startsWith('{')) continue;
      try { const { id, png } = JSON.parse(line); if (id && png) { cache.set(id, 'data:image/png;base64,' + png); added++; } } catch { /* partial line */ }
    }
    // Apps with no icon at all get '' so they aren't asked about every time.
    for (const a of apps) if (!cache.has(a.id)) cache.set(a.id, '');
    try { fs.writeFileSync(iconFile(), JSON.stringify(Object.fromEntries(cache))); } catch { /* ignore */ }
    if (added && win && !win.isDestroyed() && win.isVisible()) send('launcher:data', catalog());
  });
}

async function exec(item, raw) {
  const q = String(raw || '').trim();
  if (item.key && !['ask', 'delegate', 'web', 'calc', 'url', 'url-ike'].includes(item.key) && !item.key.startsWith('send:')) bump(item.key);
  switch (item.kind) {
    case 'app': { const hit = (await startApps()).find((a) => a.id === item.id); if (!hit) throw new Error('That app is gone'); spawn('explorer.exe', ['shell:AppsFolder\\' + hit.id], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); return { hide: true }; }
    case 'view': showMain(item.nav); return { hide: true };
    case 'browser': browser.show(); return { hide: true };
    case 'thread': showMain({ tab: 'code', threadId: item.id }); return { hide: true };
    case 'url': if (!/^https?:\/\//i.test(item.url)) throw new Error('Not a web address');
      if (item.ike) { browser.show(); browser.navigate(item.url).catch(() => {}); } else shell.openExternal(item.url); return { hide: true };
    case 'web': shell.openExternal('https://duckduckgo.com/?q=' + encodeURIComponent(q)); return { hide: true };
    case 'calc': clipboard.writeText(item.value); return { message: 'Copied ' + item.value };
    case 'delegate': {
      const { text, project } = splitProject(q);
      const cwd = project?.path || item.cwd;
      if (!cwd) throw new Error('No projects yet. Add one in Settings › Projects.');
      const t = threads.create({ cwd });
      threads.sendMessage(t.id, text, store.getSecret).catch(() => {});
      showMain({ tab: 'code', threadId: t.id });
      return { hide: true };
    }
    case 'send': {
      await threads.open(item.id);
      threads.sendMessage(item.id, q, store.getSecret).catch((e) => notify.push({ kind: 'codeError', level: 'bad', title: 'Could not send', body: String(e.message || e), tab: 'code', threadId: item.id }, { force: true }));
      showMain({ tab: 'code', threadId: item.id });
      return { hide: true };
    }
    default: throw new Error('Unknown result');
  }
}

// ---------- tools ----------
const projectFor = (name) => {
  const ps = store.getSettings().projects;
  if (!name) return null;
  const n = String(name).toLowerCase();
  return ps.find((p) => p.name.toLowerCase() === n) || ps.find((p) => p.name.toLowerCase().includes(n) || p.path.toLowerCase() === n) || null;
};
const showMain = (nav) => {
  const w = getMain();
  if (!w || w.isDestroyed()) return;
  if (w.isMinimized()) w.restore();
  w.show(); w.focus();
  if (nav) navigate(nav);
};

const RISKY = new Set(); // no tool needs a second OK here
function makeServer(action) {
  const ok = (v) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) }] });
  const safe = (fn) => async (a) => { try { return ok(await fn(a)); } catch (e) { return { content: [{ type: 'text', text: String(e.message || e) }], isError: true }; } };
  return createSdkMcpServer({
    name: 'app', version: '0.1.0', alwaysLoad: true, timeout: 120000,
    tools: [
      ...MEMORY_TOOLS.map(([name, desc, , , shape]) => tool(name, desc, shape, safe(memoryHandlers()[name]))),
      tool('open_view', 'Open a part of Hearth and bring it to the front.',
        { view: z.enum(['overview', 'code', 'settings']), settings_section: z.enum(['providers', 'notifications', 'appearance', 'projects', 'general']).optional() },
        safe(async (a) => { showMain({ tab: a.view, section: a.settings_section }); action(`Opened ${a.view}${a.settings_section ? ' › ' + a.settings_section : ''}`); return 'done'; })),
      tool('find_windows_apps', 'Search the Windows Start menu for installed apps by name.', { query: z.string() },
        safe(async (a) => (await findApps(a.query)).map((x) => x.name))),
      tool('open_windows_app', 'Open an installed Windows app from the Start menu by its name.', { name: z.string() },
        safe(async (a) => { const r = await openApp(a.name); action(r); return r; })),
      tool('open_url', 'Open a web page: in the normal browser (default) or in Hearth Browser, the built-in browser with saved logins.', { url: z.string(), where: z.enum(['default', 'ike']).optional() },
        safe(async (a) => {
          const u = /^https?:\/\//i.test(a.url) ? a.url : 'https://' + a.url;
          if (!/^https?:\/\/[^\s]+$/i.test(u)) throw new Error('Not a web address');
          if (a.where === 'ike') { browser.show(); await browser.navigate(u); } else shell.openExternal(u);
          action('Opened ' + u); return 'done';
        })),
      tool('list_threads', 'List recent Code threads (id, title, project, provider, status).', {}, safe(async () => threads.list().slice(0, 20).map((t) => ({ id: t.id, title: t.title, project: path.basename(t.cwd || ''), provider: t.provider, status: t.status })))),
      tool('list_projects', 'List the project folders the user has set up for Code.', {}, safe(async () => store.getSettings().projects)),
      tool('start_thread', 'Start a new Code thread (a full coding agent, Claude Code on the user subscription by default) in a project with a first message, and open it. Use for anything that needs real work on files, a project, or the web.',
        { prompt: z.string(), project: z.string().optional().describe('Project name from list_projects. Leave out to use the most recent thread\'s project.'), provider: z.enum(Object.keys(threads.PROVIDERS)).optional(), model: z.string().optional() },
        safe(async (a) => {
          const p = projectFor(a.project);
          const cwd = p?.path || threads.list()[0]?.cwd || store.getSettings().projects[0]?.path;
          if (!cwd) throw new Error('No projects yet. Ask the user to add one in Settings › Projects.');
          const t = threads.create({ cwd, ...(a.provider ? { provider: a.provider } : {}), ...(a.model ? { model: a.model } : {}) });
          threads.sendMessage(t.id, a.prompt, store.getSecret).catch(() => {});
          showMain({ tab: 'code', threadId: t.id });
          action(`Started a thread in ${path.basename(cwd)}`);
          return { thread_id: t.id, project: cwd };
        })),
      tool('message_thread', 'Send a message to an existing Code thread (it must not be busy) and open it.', { thread_id: z.string(), text: z.string() },
        safe(async (a) => {
          await threads.open(a.thread_id);
          threads.sendMessage(a.thread_id, a.text, store.getSecret).catch((e) => notify.push({ kind: 'codeError', level: 'bad', title: 'Could not send', body: String(e.message || e), tab: 'code', threadId: a.thread_id }, { force: true }));
          showMain({ tab: 'code', threadId: a.thread_id });
          action('Sent to the thread'); return 'sent';
        })),
      tool('status_summary', 'What is down or slow right now on the Overview (its own checks and status pages), ', {},
        safe(async () => {
          const comps = dashboard.components();
          return { services: comps.length, not_up: comps.filter((c) => c.status !== 'up').map((c) => `${c.name} (${c.cat}): ${c.status}${c.msg ? ', ' + c.msg : ''}`) };
        })),
      ...dashboard.TOOLS.map(([name, desc, , , shape]) => tool(name, desc, shape, safe(async (a) => { const r = await dashboard.RUN[name](a); if (name !== 'overview_get' && name !== 'overview_check_now') { action('Updated the Overview'); showMain({ tab: 'overview' }); } return r; }))),
      tool('provider_usage', 'Claude subscription limits and what each provider has used this month.', {}, safe(async () => providerUsage())),
    ],
  });
}

const SYSTEM = `You are the quick-prompt box of Hearth, the user's AI coding app on their Windows PC. They pressed a hotkey and typed one line.
Do what they ask with the app tools, then answer in one or two short, warm sentences. Never use emoji.
- Something to open (an app, a site, a part of Hearth): just do it.
- Real work (code, a project, research, anything needing files, a shell or the web): start_thread with a clear first message, or message_thread if they name a thread. Don't try to do that work yourself.
- A question you can answer from status_summary, provider_usage or list_threads: answer it.
- Changes to the Overview page (add a status check, a status page, a project, a widget; remove or move one): use the overview_* tools (overview_get first).
- Plain chat or a quick question: just answer.
If something is unclear, make the obvious choice instead of asking.`;

// ---------- a turn ----------
async function runTurn(text, target) {
  if (running) return;
  const ac = new AbortController();
  running = ac;
  const action = (label) => send('launcher:event', { type: 'action', text: label });

  // Picked a thread or "new thread" in the box: skip the agent entirely.
  if (target && target !== 'auto') {
    try {
      if (target === 'new') {
        const cwd = threads.list()[0]?.cwd || store.getSettings().projects[0]?.path;
        if (!cwd) throw new Error('No projects yet. Add one in Settings › Projects.');
        const t = threads.create({ cwd });
        threads.sendMessage(t.id, text, store.getSecret).catch(() => {});
        showMain({ tab: 'code', threadId: t.id });
        action(`Started a thread in ${path.basename(cwd)}`);
      } else {
        await threads.open(target);
        threads.sendMessage(target, text, store.getSecret).catch((e) => send('launcher:event', { type: 'error', text: String(e.message || e) }));
        showMain({ tab: 'code', threadId: target });
        action('Sent to the thread');
      }
      send('launcher:event', { type: 'done' });
      hide();
    } catch (e) { send('launcher:event', { type: 'error', text: String(e.message || e) }); }
    running = null;
    return;
  }

  const s = store.getSettings();
  let live = '';
  const extras = promptExtras({ query: text });
  try {
    const q = query({
      prompt: text,
      options: {
        cwd: os.homedir(),
        ...claudeExe(),
        model: s.launcherModel || 'claude-haiku-5-5',
        resume: session.id || undefined,
        tools: [],
        mcpServers: { app: makeServer(action) },
        allowedTools: ['memory_search', 'memory_read', 'open_view', 'find_windows_apps', 'open_windows_app', 'open_url', 'list_threads', 'list_projects', 'start_thread', 'message_thread', 'status_summary', 'provider_usage', ...dashboard.TOOLS.map(([n]) => n)].map((n) => 'mcp__app__' + n),
        settingSources: [],
        systemPrompt: SYSTEM + (extras ? '\n\n' + extras : ''),
        includePartialMessages: true,
        abortController: ac,
        canUseTool: async (name, input, opts) => {
          const short = name.replace(/^mcp__app__/, '');
          if (!RISKY.has(short)) return { behavior: 'deny', message: 'Not available here.' };
          const id = Math.random().toString(36).slice(2);
          const label = short;
          send('launcher:event', { type: 'ask', id, text: label });
          const ans = await new Promise((resolve) => { pending.set(id, resolve); opts.signal?.addEventListener('abort', () => resolve('deny')); });
          pending.delete(id);
          return ans === 'allow' ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'The user said no.' };
        },
      },
    });
    for await (const m of q) {
      if (m.session_id) session.id = m.session_id;
      if (m.type === 'stream_event') {
        const ev = m.event;
        if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') { live = ''; send('launcher:event', { type: 'text-start' }); }
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { live += ev.delta.text; send('launcher:event', { type: 'text', text: ev.delta.text }); }
      } else if (m.type === 'result' && m.subtype !== 'success') {
        send('launcher:event', { type: 'error', text: (m.errors || []).join('\n') || 'Stopped: ' + m.subtype });
      }
    }
    send('launcher:event', { type: 'done' });
    if (win && !win.isVisible() && live) notify.push({ kind: 'codeDone', level: 'info', title: 'Quick prompt', body: live.slice(0, 200), tab: 'overview' }, { force: true });
  } catch (e) {
    if (!ac.signal.aborted) send('launcher:event', { type: 'error', text: String(e.message || e) });
  } finally {
    session.last = Date.now();
    running = null;
  }
}

export function init(opts) {
  ({ here, getMain, navigate } = opts);
  ipcMain.on('launcher:hide', (e) => { if (win && e.sender === win.webContents) hide(); });
  ipcMain.on('launcher:run', (e, { text, target }) => { if (win && e.sender === win.webContents && String(text || '').trim()) runTurn(String(text).slice(0, 8000), target); });
  ipcMain.on('launcher:answer', (e, { id, decision }) => { if (win && e.sender === win.webContents) pending.get(id)?.(decision); });
  ipcMain.on('launcher:stop', (e) => { if (win && e.sender === win.webContents) running?.abort(); });
  ipcMain.handle('launcher:exec', async (e, item, q) => {
    if (!win || e.sender !== win.webContents) return {};
    const r = await exec(item, q);
    if (r.hide) setTimeout(hide, 60);
    return r;
  });
  ipcMain.on('launcher:new', (e) => { if (win && e.sender === win.webContents) session = { id: null, last: 0 }; });
  const r = registerHotkey();
  ensure(); // warm, so the first press is instant
  startApps().then(warmIcons);
  app.on('will-quit', () => globalShortcut.unregisterAll());
  return r;
}
