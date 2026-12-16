// Remote control: lets ai.nookara.cc, signed in as the same Nookara account, see and run the
// threads on this PC. Off until the person turns it on in Settings > Remote control.
//
// Hearth connects OUT to the relay (nothing listens here). The first message carries the
// Nookara access token; the relay asks Nookara who it belongs to. After that the relay may send
// only the commands below. Everything else is refused here too, even if the relay (or whoever
// is on the other end) asks. It never touches settings, keys, files, the permission mode or the
// project list.
import { app } from 'electron';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import * as store from './store.js';
import * as threads from './threads.js';
import * as nookara from './nookara.js';
import * as claudeCode from './providers/claude-code.js';
import * as codex from './providers/codex.js';
import { availability } from './agentkit.js';
import { isCloud, cloudName, workspaceDir } from './cloud.js';

export const events = new EventEmitter();
const DEFAULT_URL = 'wss://ai.nookara.cc/api/remote/hearth';
// Only the environment can point this somewhere else (local testing): the Nookara token goes there.
const relayUrl = () => (!app.isPackaged && process.env.IKE_REMOTE_URL) || DEFAULT_URL; // installed copies always use the real relay

const MAX_TEXT = 20000;
const MAX_SNAPSHOT = 800 * 1024;     // one thread read, in bytes of JSON
const MAX_FIELD = 8000;              // one text field of one event
const MAX_SUBS = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let st = { enabled: false, state: 'off', viewers: 0, lastActivity: 0, error: '', url: '' };
// state: off | signedout | connecting | connected | error
const status = () => ({ ...st, signedIn: !!nookara.account(), user: nookara.account()?.user?.username || '' });
export { status };
function setStatus(patch) {
  const prev = JSON.stringify(st);
  st = { ...st, ...patch };
  if (JSON.stringify(st) !== prev) events.emit('status', status());
}

let ws = null, gen = 0, ready = false, backoff = 1000, retry = null, ping = null, rx = 0;
const subs = new Set();
let listCache = null;
const hits = [];                     // our own command rate limit, on top of the relay's

function sendRaw(o) { try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); } catch { /* closing */ } }

// ---------- connection ----------
function deviceId() {
  const s = store.getSettings();
  if (/^[A-Za-z0-9_-]{8,64}$/.test(s.remoteDeviceId || '')) return s.remoteDeviceId;
  const id = crypto.randomUUID();
  store.setSettings({ remoteDeviceId: id });
  return id;
}

function teardown() {
  gen++;
  clearTimeout(retry); retry = null;
  clearInterval(ping); ping = null;
  flushAppend(true);
  const w = ws; ws = null; ready = false; subs.clear(); resetControl();
  if (w) { try { w.onopen = w.onmessage = w.onclose = w.onerror = null; w.close(1000); } catch { /* already closed */ } }
}

function connect() {
  const token = nookara.accessToken();
  if (!token) return setStatus({ state: 'signedout' });
  const my = ++gen;
  setStatus({ state: 'connecting', error: '', url: relayUrl() });
  let sock;
  try { sock = new WebSocket(relayUrl()); } catch (e) { return later(String(e?.message || e)); }
  ws = sock;
  rx = Date.now();
  sock.onopen = () => {
    if (my !== gen) return;
    sendRaw({ t: 'hello', token, deviceId: deviceId(), name: isCloud() ? cloudName() : os.hostname(), version: app.getVersion(), kind: isCloud() ? 'cloud' : 'desktop', platform: process.platform });
  };
  sock.onmessage = (m) => { if (my === gen) { rx = Date.now(); onMessage(m.data); } };
  sock.onerror = () => {};
  sock.onclose = (ev) => {
    if (my !== gen) return;
    const was = st.state === 'connected';
    ws = null; ready = false; subs.clear(); clearInterval(ping); ping = null; resetControl();
    setStatus({ viewers: 0 });
    const code = ev?.code || 0;
    if (code === 4003) return later('Nookara did not accept this sign-in. Sign out and back in.', 5 * 60_000);
    if (code === 4000) return later('Another Hearth on this PC took over the connection.', 60_000);
    later(was ? '' : 'Could not reach the relay.');
  };
}

function later(error, wait) {
  if (!wantOn()) return;
  const ms = wait || Math.min(60_000, backoff) * (0.8 + Math.random() * 0.4);
  backoff = Math.min(60_000, backoff * 2);
  setStatus({ state: error ? 'error' : 'connecting', error: error || '' });
  clearTimeout(retry);
  retry = setTimeout(() => { retry = null; if (wantOn() && !ws) connect(); }, ms);
}

function wantOn() {
  const s = store.getSettings(), a = nookara.account();
  return !!s.remoteControl && !!a && !!nookara.accessToken() && a.user.username === s.remoteUser;
}

// Called at start, when settings change and when the Nookara account changes.
export function reconcile() {
  const s = store.getSettings(), a = nookara.account();
  // turned on by one account, now someone else (or nobody) is signed in: back to off
  if (s.remoteControl && (!a || a.user.username !== s.remoteUser)) {
    store.setSettings({ remoteControl: false, remoteUser: '', remotePrompted: !a ? false : s.remotePrompted });
    events.emit('settings');
  }
  const on = wantOn();
  setStatus({ enabled: on });
  if (!on) { teardown(); setStatus({ state: a ? 'off' : 'signedout', viewers: 0, error: '' }); return; }
  if (!ws && !retry) { backoff = 1000; connect(); }
}

export function setEnabled(on) {
  const a = nookara.account();
  if (on && !a) throw new Error('Sign in with Nookara first.');
  store.setSettings({ remoteControl: !!on, remoteUser: on ? a.user.username : '', remotePrompted: true });
  events.emit('settings');
  reconcile();
  return status();
}
export function dismissPrompt() { store.setSettings({ remotePrompted: true }); events.emit('settings'); }

export function init() {
  threads.tap(onThreadChannel);
  reconcile();
  setInterval(() => { if (st.enabled && !ws && !retry) reconcile(); }, 30_000).unref?.();
}

function onMessage(raw) {
  let m; try { m = JSON.parse(raw); } catch { return; }
  if (!m || typeof m !== 'object') return;
  if (m.t === 'ready') {
    ready = true; backoff = 1000;
    setStatus({ state: 'connected', error: '' });
    clearInterval(ping);
    ping = setInterval(() => {
      if (Date.now() - rx > 75_000) { const w = ws; teardownSocketOnly(w); return; }   // silent too long: start over
      sendRaw({ t: 'ping' });
    }, 25_000);
    ping.unref?.();
  } else if (m.t === 'error') {
    // the close that follows carries the reason
  } else if (m.t === 'viewers') {
    setStatus({ viewers: Math.max(0, Math.min(99, Number(m.n) || 0)) });
  } else if (m.t === 'unsub') {
    if (typeof m.thread === 'string') subs.delete(m.thread);
  } else if (m.t === 'cmd' && ready) {
    runCommand(m);
  } else if (typeof m.t === 'string' && m.t.startsWith('c.')) {
    onControl({ ...m, t: m.t.slice(2) });
  }
}
function teardownSocketOnly(w) {
  if (!w || w !== ws) return;
  const my = gen;
  try { w.close(); } catch { /* gone */ }
  // a dead socket may never call onclose
  setTimeout(() => { if (my === gen && ws === w) { ws = null; ready = false; subs.clear(); clearInterval(ping); later('Lost the connection.'); } }, 2000);
}

// ---------- commands ----------
const fail = (error, message) => Object.assign(new Error(message), { code: error });

async function runCommand(m) {
  const id = String(m.id || '').slice(0, 40);
  const now = Date.now();
  while (hits.length && now - hits[0] > 60_000) hits.shift();
  if (hits.length >= 300) return sendRaw({ t: 'res', id, ok: false, error: 'rate_limited', message: 'Hearth is being asked too much at once' });
  hits.push(now);
  try {
    const a = m.args && typeof m.args === 'object' ? m.args : {};
    const data = await dispatch(String(m.op), a);
    sendRaw({ t: 'res', id, ok: true, data });
  } catch (e) {
    sendRaw({ t: 'res', id, ok: false, error: e?.code && /^[a-z_]{1,30}$/.test(e.code) ? e.code : 'failed', message: String(e?.message || e).slice(0, 300) });
  }
}

const uuid = (v) => { if (typeof v !== 'string' || !UUID.test(v)) throw fail('bad_request', 'Not a thread id'); return v; };
const text = (v) => { if (typeof v !== 'string' || !v.trim() || v.length > MAX_TEXT) throw fail('bad_request', `Message must be 1-${MAX_TEXT} characters`); return v; };
const norm = (p) => path.resolve(String(p)).toLowerCase();

// The fixed allow-list.
async function dispatch(op, a) {
  switch (op) {
    case 'options': return options();
    case 'threads': return { threads: (await listThreads()).map(metaOut) };
    case 'thread': return snapshot(uuid(a.thread), Number(a.limit) || 200);
    case 'sub': {
      const id = uuid(a.thread);
      if (!subs.has(id) && subs.size >= MAX_SUBS) throw fail('too_many', 'Too many threads followed at once');
      const snap = await snapshot(id);
      subs.add(id);
      return snap;
    }
    case 'send': return sendInto(uuid(a.thread), text(a.text));
    case 'start': return startThread(a);
    case 'stop': {
      const id = uuid(a.thread);
      if (!(threads.cached(id) || (await store.loadThreadAsync(id)))) throw fail('not_found', 'No such thread');
      threads.stop(id);
      active();
      return { ok: true };
    }
    case 'answer': {
      const id = uuid(a.thread);
      if (typeof a.event !== 'string' || a.event.length > 80) throw fail('bad_request', 'Bad approval id');
      if (a.decision !== 'allow' && a.decision !== 'deny') throw fail('bad_request', 'Allow or deny');
      if (!threads.isPending(a.event, id)) throw fail('not_pending', 'That question was already answered');
      // "once" only: the website can never grant "always in this thread"
      threads.answer(a.event, a.decision === 'allow' ? 'once' : 'deny');
      active();
      return { ok: true };
    }
    default: throw fail('unknown_op', 'Not something Hearth does for the website');
  }
}

function active() {
  st.lastActivity = Date.now();
  events.emit('status', status());
  if (Date.now() - (store.getSettings().remoteLastAt || 0) > 30_000) { store.setSettings({ remoteLastAt: st.lastActivity }); events.emit('settings'); }
}

async function options() {
  const s = store.getSettings();
  const cx = await codex.detect().catch(() => ({ installed: false, detail: 'Codex not found' }));
  const av = availability();
  const ok = Object.fromEntries(Object.keys(threads.PROVIDERS).map((id) => [id, id === 'codex' ? [!!cx.installed, cx.detail] : [!!av[id]?.ready, av[id]?.why || 'Not set up']]));
  if (isCloud()) syncWorkspace();
  return {
    kind: isCloud() ? 'cloud' : 'desktop',
    perms: isCloud() ? PERMS : ['supervised', 'edits'],
    ...(isCloud() ? { newProjects: true } : {}),
    projects: (s.projects || []).map((p) => ({ path: String(p.path), name: String(p.name || path.basename(p.path)) })),
    providers: Object.entries(threads.PROVIDERS).map(([id, p]) => ({
      id, label: p.label, how: p.how, available: !!ok[id]?.[0], reason: ok[id]?.[0] ? '' : ok[id]?.[1] || 'Not set up',
      models: p.models.map((x) => ({ id: x.id, label: x.label })),
    })),
    defaults: { provider: s.defaultProvider, model: s.defaultModel, perm: remotePerm(store.getSettings()) },
  };
}
// New threads started remotely use the person's default permission mode, but never full access on a
// desktop PC. A Hearth Cloud machine is a box set aside for agents: any mode, Full Access included.
const PERMS = ['supervised', 'edits', 'full'];
const remotePerm = (s, want) => {
  if (isCloud()) return PERMS.includes(want) ? want : PERMS.includes(s.defaultPerm) ? s.defaultPerm : 'full';
  return want === 'edits' || (!want && s.defaultPerm === 'edits') ? 'edits' : 'supervised';
};

let listAt = 0;
async function listThreads() {
  if (listCache && Date.now() - listAt < 2000) return listCache;
  await new Promise((r) => setImmediate(r));
  // a thread file saved mid-turn (Hearth closed while working) still says working: it is idle now
  listCache = threads.list().slice(0, 300).map((t) => (!threads.cached(t.id) && (t.status === 'working' || t.status === 'needs_you') ? { ...t, status: 'idle' } : t));
  listAt = Date.now();
  return listCache;
}
function metaOut(t) {
  return { id: t.id, title: String(t.title || '').slice(0, 200), cwd: t.cwd ? path.basename(t.cwd) : '', provider: t.provider, model: t.model, perm: t.perm,
    status: t.status, createdAt: t.createdAt, updatedAt: t.updatedAt, remoteAt: t.remoteAt || 0,
    ...(t.checklist !== undefined ? { checklist: (t.checklistHidden ? [] : t.checklist || []).slice(0, 40).map((x) => ({ content: String(x.content || '').slice(0, 240), status: x.status })) } : {}) };
}

// Large fields are cut so one tool result can't flood the link. The window still has the full thing.
function slim(ev) {
  if (!ev || typeof ev !== 'object') return ev;
  // Mockups are drawn only in the app: their HTML (up to 600 KB) stays on this PC.
  if (ev.t === 'mockup' && typeof ev.html === 'string') ev = { ...ev, html: '', htmlCut: ev.html.length, note: 'Mockup shown in Hearth on the PC' };
  const out = {};
  for (const [k, v] of Object.entries(ev)) {
    if (typeof v === 'string') out[k] = v.length > MAX_FIELD ? v.slice(0, MAX_FIELD) + `\n... [${v.length - MAX_FIELD} more characters not sent]` : v;
    else if (v && typeof v === 'object') {
      const j = JSON.stringify(v);
      out[k] = j.length > MAX_FIELD ? { _cut: j.slice(0, MAX_FIELD) + '...' } : v;
    } else out[k] = v;
  }
  return out;
}

async function snapshot(id, limit = 200) {
  let t = threads.cached(id);
  if (!t) { t = await store.loadThreadAsync(id); if (t && (t.status === 'working' || t.status === 'needs_you')) t = { ...t, status: 'idle' }; }
  if (!t) throw fail('not_found', 'No such thread');
  let evs = (t.events || []).slice(-Math.max(1, Math.min(500, limit))).map(slim);
  let cut = (t.events || []).length - evs.length;
  let body;
  for (;;) {
    body = { thread: metaOut(t), events: evs, olderEvents: cut, running: threads.isRunning(id) };
    if (evs.length <= 1 || JSON.stringify(body).length <= MAX_SNAPSHOT) break;
    evs = evs.slice(Math.ceil(evs.length / 4)); cut = (t.events || []).length - evs.length;
  }
  return body;
}

async function sendInto(id, msg) {
  let t = threads.cached(id) || (await store.loadThreadAsync(id) && threads.open(id));
  if (!t) throw fail('not_found', 'No such thread');
  // Threads that already have full access take remote messages too.
  // Starting one remotely never gives full access, and remote can never switch a thread to it.
  // A thread that is working takes the message mid-turn (or right after it), same as typing in Hearth.
  if (!t.cwd) throw fail('no_project', 'This thread has no project folder');
  threads.markRemote(id);
  threads.sendMessage(id, msg, store.getSecret).catch((e) => events.emit('toast', String(e?.message || e)));
  active();
  return { ok: true };
}

// Every folder in the Cloud workspace is a project.
function syncWorkspace() {
  let names = [];
  try { names = fs.readdirSync(workspaceDir(), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name); } catch { return; }
  const s = store.getSettings();
  const have = new Set((s.projects || []).map((p) => norm(p.path)));
  const add = names.map((n) => path.join(workspaceDir(), n)).filter((p) => !have.has(norm(p)));
  if (add.length) store.setSettings({ projects: [...(s.projects || []), ...add.map((p) => ({ path: p, name: path.basename(p) }))] });
}
export { syncWorkspace };

async function startThread(a) {
  const s = store.getSettings();
  // Cloud: "newProject" makes a fresh folder in the workspace (letters, digits, - _ . only)
  if (isCloud() && typeof a.newProject === 'string' && a.newProject.trim()) {
    const name = a.newProject.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) throw fail('bad_project', 'Folder names may use letters, digits, - _ and . only');
    const dir = path.join(workspaceDir(), name);
    await fs.promises.mkdir(dir, { recursive: true });
    syncWorkspace();
    a = { ...a, project: dir };
  }
  const s2 = store.getSettings();
  const want = typeof a.project === 'string' ? norm(a.project) : '';
  const project = (s2.projects || []).find((p) => norm(p.path) === want);
  if (!project) throw fail('bad_project', 'That folder is not one of the projects saved in Hearth');
  try { if (!(await fs.promises.stat(project.path)).isDirectory()) throw 0; } catch { throw fail('bad_project', 'That project folder is gone from this PC'); }
  const opts = await options();
  const prov = opts.providers.find((p) => p.id === a.provider);
  if (!prov) throw fail('bad_provider', 'Hearth does not have that provider');
  if (!prov.available) throw fail('bad_provider', prov.label + ' is not set up on this PC' + (prov.reason ? ': ' + prov.reason : ''));
  let model = typeof a.model === 'string' ? a.model : '';
  if (!model) model = a.provider === s.defaultProvider && prov.models.some((m) => m.id === s.defaultModel) ? s.defaultModel : (prov.models.find((m) => !m.locked) || prov.models[0])?.id ?? '';
  if (!prov.models.some((m) => m.id === model)) throw fail('bad_model', 'That model is not on the list Hearth reported');
  const msg = text(a.text);
  const t = threads.create({ cwd: project.path, provider: prov.id, model, perm: remotePerm(s, a.perm), remoteAt: Date.now() });
  threads.announce(t.id);
  threads.sendMessage(t.id, msg, store.getSecret).catch((e) => events.emit('toast', String(e?.message || e)));
  active();
  return { thread: metaOut(t) };
}

// ---------- live stream ----------
let appendBuf = null, appendTimer = null;
function flushAppend() {
  clearTimeout(appendTimer); appendTimer = null;
  const b = appendBuf; appendBuf = null;
  if (b && b.chunk) sendRaw({ t: 'ev', thread: b.thread, ev: { op: 'append', id: b.id, chunk: b.chunk } });
}
function onThreadChannel(channel, d) {
  if (!ready || !d) return;
  if (channel === 'thread:meta') {
    listCache = null;
    flushAppend();
    return sendRaw({ t: 'meta', thread: metaOut(d) });
  }
  if (channel !== 'thread:event' || !subs.has(d.threadId)) return;
  if (d.op === 'append') {
    if (appendBuf && (appendBuf.thread !== d.threadId || appendBuf.id !== d.id)) flushAppend();
    appendBuf ||= { thread: d.threadId, id: d.id, chunk: '' };
    appendBuf.chunk += String(d.chunk || '');
    if (appendBuf.chunk.length > 6000) flushAppend();
    else appendTimer ||= setTimeout(flushAppend, 60);   // many tiny deltas become one small message
    return;
  }
  flushAppend();
  if (d.op === 'add') sendRaw({ t: 'ev', thread: d.threadId, ev: { op: 'add', ev: slim(d.ev) } });
  else if (d.op === 'update') sendRaw({ t: 'ev', thread: d.threadId, ev: { op: 'update', id: d.id, patch: slim(d.patch) } });
}

// ---------- this PC controlling the account's OTHER PCs ----------
// Same relay, same allow-list, in the "c." namespace. Needs this PC's own remote control to be on (it is the
// same connection). The relay never lists this PC to itself and refuses commands aimed at it.
const CTL_OPS = new Set(['options', 'threads', 'thread', 'sub', 'send', 'start', 'stop', 'answer']);
const CTL_KEYS = ['thread', 'text', 'project', 'newProject', 'perm', 'provider', 'model', 'event', 'decision', 'limit'];
let ctlDevices = [], ctlN = 0;
const ctlPend = new Map();
export const control = new EventEmitter();   // forwarded to the window: devices, meta, ev, resync, down

function resetControl() {
  for (const [, p] of ctlPend) p({ ok: false, error: 'offline', message: 'Not connected' });
  ctlPend.clear();
  if (ctlDevices.length || st.state === 'connected') { ctlDevices = []; control.emit('msg', { t: 'down' }); }
}
export const controlState = () => ({ up: ready, devices: ctlDevices });

function onControl(m) {
  if (m.t === 'hello' || m.t === 'devices') { ctlDevices = Array.isArray(m.devices) ? m.devices.slice(0, 50) : []; return control.emit('msg', { t: 'devices', up: true, devices: ctlDevices }); }
  if (m.t === 'res') { const p = ctlPend.get(m.id); if (p) { ctlPend.delete(m.id); p(m); } return; }
  if (m.t === 'ev' || m.t === 'meta' || m.t === 'resync') control.emit('msg', m);
}

export function controlCmd(device, op, args = {}) {
  return new Promise((resolve) => {
    if (!ready) return resolve({ ok: false, error: 'offline', message: 'Remote control is not connected' });
    if (!CTL_OPS.has(op) || typeof device !== 'string' || device.length > 64) return resolve({ ok: false, error: 'unknown_op', message: 'Not allowed' });
    const id = 'k' + (++ctlN);
    const clean = {};
    for (const k of CTL_KEYS) if (args && typeof args[k] !== 'undefined') clean[k] = args[k];
    const t = setTimeout(() => { ctlPend.delete(id); resolve({ ok: false, error: 'timeout', message: 'That PC did not answer in time' }); }, 60_000);
    ctlPend.set(id, (r) => { clearTimeout(t); resolve(r); });
    sendRaw({ t: 'c.cmd', id, device, op, ...clean });
  });
}
export function controlUnsub(device, thread) {
  if (ready && typeof device === 'string' && typeof thread === 'string') sendRaw({ t: 'c.unsub', device, thread });
}
