// Runs turns on threads and relays everything to the window.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.js';
import * as claudeCode from './providers/claude-code.js';
import * as anthropicApi from './providers/anthropic-api.js';
import * as openaiCompat from './providers/openai-compat.js';
import * as codex from './providers/codex.js';
import { makeAgentTools, record } from './agentkit.js';
import { promptExtras } from './importer.js';
import * as telemetry from './telemetry.js';
import * as claudeUsage from './claude-usage.js';
import * as codexUsage from './codex-usage.js';
import * as noki from './noki.js';
import { app } from 'electron';

export const PROVIDERS = {
  'claude-code': { label: 'Claude Code', how: 'CLI · your Claude sub', runner: claudeCode, models: claudeCode.MODELS },
  codex: { label: 'Codex', how: 'CLI · your ChatGPT sub', runner: codex, models: codex.MODELS },
  anthropic: { label: 'Anthropic API', how: 'API key · pay per token', runner: anthropicApi, models: anthropicApi.MODELS },
  openai: { label: 'OpenAI API', how: 'API key', runner: openaiCompat, models: openaiCompat.ENDPOINTS.openai.models },
  openrouter: { label: 'OpenRouter', how: 'API key', runner: openaiCompat, models: openaiCompat.ENDPOINTS.openrouter.models },
  noki: { label: 'Noki', how: 'Nookara account · free, more with Pro', runner: openaiCompat, get models() { return noki.models(); } },
  nkai: { label: 'Ollama', how: 'your own server · free', runner: openaiCompat, models: openaiCompat.ENDPOINTS.nkai.models },
};

const running = new Map();   // threadId -> AbortController
const pending = new Map();   // approval event id -> { resolve, threadId }
const cache = new Map();     // threadId -> thread (loaded)
let sendWin = () => {};
const taps = new Set();      // other listeners of everything the window gets (remote control)
function send(channel, data) {
  sendWin(channel, data);
  for (const f of taps) { try { f(channel, data); } catch { /* a listener must never break a turn */ } }
}
export function tap(fn) { taps.add(fn); return () => taps.delete(fn); }
export const cached = (id) => cache.get(id) || null;
export const isRunning = (id) => running.has(id);
const inputs = new Map();  // thread id -> push(text) while a provider takes messages mid-turn (Claude Code)
const autoCompacting = new Set(); // threads being compacted because they got too long
const queued = new Map();  // thread id -> texts sent while working, for providers that can't take them mid-turn
export const isPending = (eventId, threadId) => pending.get(eventId)?.threadId === threadId;
// Remember (and show) that this thread was driven from the website.
export function markRemote(id) {
  const t = get(id);
  t.remoteAt = Date.now();
  touch(t, true);
  send('thread:meta', meta(t));
}
export function announce(id) { send('thread:meta', meta(get(id))); }
let onStatus = () => {};
export const rateLimits = {};
let limitsLoaded = false;
// Pulls fresh numbers from Claude's usage endpoint into the same shape the ring reads.
export async function refreshClaudeUsage(force = false) {
  const [w, cx, nk] = await Promise.all([claudeUsage.fetchUsage({ force }), codexUsage.read().catch(() => null), noki.signedIn() ? noki.refreshUsage() : null]);
  const all = getRateLimits();
  // Codex shows only while this PC is signed in to it (codex login)
  const cxIn = codexUsage.signedIn();
  if (!cxIn) delete all.codex;
  else all.codex = { ...(all.codex || {}), ...(cx && (!all.codex?.at || cx.at >= all.codex.at) ? cx : {}), signedIn: true };
  // Noki shows while this PC is signed in to Nookara
  if (!noki.signedIn()) delete all.noki;
  else if (nk || noki.lastUsage()) all.noki = nk || noki.lastUsage();
  if (w) { const prev = all.claude || {}; all.claude = { ...prev, windows: { ...(prev.windows || {}), ...w }, at: Date.now() }; }
  store.saveLimits(all);
  send('ratelimit', all);
  return all;
}

// Slash commands Claude Code offers (its own, plus your custom commands and skills), as last reported.
const CMD_FILE = () => path.join(app.getPath('userData'), 'claude-commands.json');
let ccCommands = null;
export function claudeCommands() {
  if (!ccCommands) { try { ccCommands = JSON.parse(fs.readFileSync(CMD_FILE(), 'utf8')); } catch { ccCommands = []; } }
  return ccCommands;
}
function saveCommands(list) {
  if (!Array.isArray(list)) return;
  ccCommands = list.map((c) => ({ name: String(c.name || '').replace(/^\//, ''), description: String(c.description || '').slice(0, 200), hint: String(c.argumentHint || '').slice(0, 80) })).filter((c) => c.name);
  try { fs.writeFileSync(CMD_FILE(), JSON.stringify(ccCommands)); } catch {}
  send('commands', ccCommands);
}
export function getRateLimits() { if (!limitsLoaded) { Object.assign(rateLimits, store.loadLimits()); limitsLoaded = true; } return rateLimits; }

export function init(sender, statusHook) { sendWin = sender; if (statusHook) onStatus = statusHook; }

function get(id) {
  if (!cache.has(id)) {
    const t = store.loadThread(id);
    if (!t) throw new Error('thread not found');
    if (t.status === 'working' || t.status === 'needs_you') t.status = 'idle'; // app restarted mid-turn
    cache.set(id, t);
  }
  return cache.get(id);
}

function meta(t) {
  const { events, state, ...m } = t;
  // What the thread has cost so far (API-price estimate) and how many tokens it used.
  let cost = 0, known = false, tin = 0, tout = 0;
  for (const e of events || []) {
    if (e.t !== 'done') continue;
    if (typeof e.turnCost === 'number') { cost += e.turnCost; known = true; }
    if (e.usage) { tin += e.usage.input || 0; tout += e.usage.output || 0; }
  }
  m.cost = known ? cost : null;
  m.tokens = tin || tout ? { input: tin, output: tout } : null;
  return m;
}

let saveTimer = new Map();
function touch(t, now = false) {
  t.updatedAt = Date.now();
  clearTimeout(saveTimer.get(t.id));
  if (now) store.saveThread(t);
  else saveTimer.set(t.id, setTimeout(() => store.saveThread(t), 400));
}

function setStatus(t, status, quiet = false) {
  const prev = t.status;
  t.status = status;
  touch(t, true);
  send('thread:meta', meta(t));
  try { onStatus(t, prev, { quiet, label: PROVIDERS[t.provider]?.label }); } catch { /* never break a turn over a popup */ }
}

export function list() {
  return store.listThreads().map((m) => (cache.has(m.id) ? meta(cache.get(m.id)) : m));
}
export function open(id) { return get(id); }

// The folder the agent works in: the project root, or a subfolder it moved to with set_working_folder.
export function workDir(t) { return t?.work ? path.join(t.cwd, t.work) : t?.cwd; }

// Move a thread's working folder. Only folders inside the project root (after following links);
// "", "." or "root" goes back to the root. Used by the agent tool and the folder chip.
export async function setWork(id, folder) {
  const t = get(id);
  if (!t.cwd) throw new Error('This thread has no project folder');
  const root = await fs.promises.realpath(t.cwd);
  const f = String(folder ?? '').trim().replace(/^["']|["']$/g, '');
  let rel = '';
  if (f && f !== '.' && f !== './' && f.toLowerCase() !== 'root') {
    const target = path.resolve(t.cwd, f);
    let real;
    try { real = await fs.promises.realpath(target); } catch { throw new Error(`There's no folder at ${target}`); }
    if (!(await fs.promises.stat(real)).isDirectory()) throw new Error(`${target} is a file, not a folder`);
    rel = path.relative(root, real);
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error(`Only folders inside the project (${t.cwd}) are allowed`);
  }
  t.work = rel;
  touch(t, true);
  send('thread:meta', meta(t));
  return { root: t.cwd, work: rel, dir: workDir(t) };
}

// Files the agent attached (and pictures it looked at) are the only files the window may preview or open.
export function knownFile(p) {
  const want = path.resolve(String(p || ''));
  for (const t of cache.values()) {
    for (const e of t.events || []) {
      if (e.t === 'attach' && path.resolve(e.path) === want) return true;
      if (e.t === 'user' && e.files?.some((f) => path.resolve(f.path) === want)) return true;
      if (e.images?.some((i) => path.resolve(i.file) === want)) return true;
    }
  }
  return false;
}

export function create(fields) {
  const s = store.getSettings();
  const t = store.newThread({ provider: s.defaultProvider, model: s.defaultModel, perm: s.defaultPerm, effort: s.defaultEffort || 'high', ...fields });
  cache.set(t.id, t);
  store.saveThread(t);
  return t;
}

export function update(id, patch) {
  const t = get(id);
  for (const k of ['title', 'provider', 'model', 'perm', 'cwd', 'effort']) if (k in patch) t[k] = patch[k];
  if ('provider' in patch || 'model' in patch) t.context = null; // a different model starts its own context
  if ('provider' in patch) t.state.allow = [];
  touch(t, true);
  send('thread:meta', meta(t));
  return meta(t);
}

// The agent's task list (update_checklist). Kept on the thread, saved with it, and pushed to the
// window (and remote control) the same way as any other thread change: a thread:meta message.
const STEP_STATES = ['pending', 'in_progress', 'completed'];
export function setChecklist(id, { items, advance } = {}) {
  const t = get(id);
  let list = Array.isArray(t.checklist) ? t.checklist.map((x) => ({ ...x })) : [];
  if (Array.isArray(items)) {
    list = items.slice(0, 40)
      .map((x) => ({ content: String(x?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 240), status: STEP_STATES.includes(x?.status) ? x.status : 'pending' }))
      .filter((x) => x.content);
  } else if (advance) {
    if (!list.length) throw new Error('There is no checklist yet: send items first');
    const cur = list.findIndex((x) => x.status === 'in_progress');
    if (cur >= 0) list[cur].status = 'completed';
    const next = list.findIndex((x) => x.status === 'pending');
    if (next >= 0) list[next].status = 'in_progress';
  } else throw new Error('Send "items" (the whole list) or "advance": true');
  t.checklist = list.length ? list : null;
  delete t.checklistHidden; // the agent touched it: show the card again
  touch(t, true);
  send('thread:meta', meta(t));
  return list;
}

export function remove(id) {
  stop(id);
  cache.delete(id);
  store.deleteThread(id);
}

export function stop(id) {
  const t = cache.get(id);
  if (t && running.has(id)) {
    // Steps still running get cut off now: mark them, and remember them for a hidden note on the next turn.
    const cut = (t.events || []).filter((e) => e.t === 'tool' && e.status === 'running');
    t.state.stopNote = { at: Date.now(), cut: cut.map((e) => `${e.name}${e.summary ? ' ' + String(e.summary).slice(0, 200) : ''}`) };
    for (const e of cut) {
      e.status = 'error';
      e.output = (e.output ? e.output + '\n' : '') + 'Stopped by you while it was running.';
      send('thread:event', { threadId: t.id, op: 'update', id: e.id, patch: { status: e.status, output: e.output } });
    }
  }
  running.get(id)?.abort();
  // answer() (not a bare resolve) so the card in the thread flips to Denied instead of staying "Needs your OK"
  for (const [eid, p] of [...pending]) if (p.threadId === id) answer(eid, 'deny');
}

export function answer(eventId, decision) {
  const p = pending.get(eventId);
  if (!p) return false;
  pending.delete(eventId);
  const t = get(p.threadId);
  const ev = t.events.find((e) => e.id === eventId);
  if (ev) {
    ev.state = decision === 'deny' ? 'denied' : 'allowed';
    send('thread:event', { threadId: t.id, op: 'update', id: eventId, patch: { state: ev.state } });
  }
  if (![...pending.values()].some((x) => x.threadId === t.id)) setStatus(t, 'working');
  p.resolve(decision);
  return true;
}

export async function sendMessage(id, text, getKey, { echo = true, files = [], compact = false } = {}) {
  const t = get(id);
  if (running.has(id)) {
    // Sent while it works: Claude Code takes it at its next step; anything else gets it right after this turn.
    const ev = { t: 'user', id: crypto.randomUUID(), text, ...(files.length ? { files } : {}) };
    const push = inputs.get(id);
    if (!(push && push(text, files))) { ev.queued = true; queued.set(id, [...(queued.get(id) || []), { text, files }]); }
    t.events.push(ev);
    touch(t, true);
    send('thread:event', { threadId: t.id, op: 'add', ev });
    return;
  }
  if (!t.cwd) throw new Error('Pick a project folder for this thread first');
  const provider = PROVIDERS[t.provider];
  if (!provider) throw new Error('Unknown provider ' + t.provider);

  const uid = () => crypto.randomUUID();
  const emit = {
    add(ev) {
      t.events.push(ev);
      touch(t);
      send('thread:event', { threadId: t.id, op: 'add', ev });
    },
    update(eid, patch) {
      const ev = t.events.find((e) => e.id === eid);
      if (ev) Object.assign(ev, patch);
      touch(t);
      send('thread:event', { threadId: t.id, op: 'update', id: eid, patch });
    },
    append(eid, chunk) {
      const ev = t.events.find((e) => e.id === eid);
      if (ev) ev.text = (ev.text || '') + chunk;
      send('thread:event', { threadId: t.id, op: 'append', id: eid, chunk });
    },
  };
  const ask = (req, signal) =>
    new Promise((resolve) => {
      const id2 = uid();
      emit.add({ t: 'approval', id: id2, tool: req.tool, summary: req.summary, input: req.input, state: 'pending' });
      pending.set(id2, { resolve, threadId: t.id });
      setStatus(t, 'needs_you');
      signal?.addEventListener('abort', () => answer(id2, 'deny'));
    });

  if (t.title === 'New session' || t.title === 'New thread') t.title = text.replace(/\s+/g, ' ').slice(0, 60);
  if (t.checklist?.length && t.checklist.every((x) => x.status === 'completed')) t.checklist = null; // a finished list doesn't follow into the next job
  if (echo) emit.add({ t: 'user', id: uid(), text, ...(files.length ? { files } : {}) });
  const ac = new AbortController();
  running.set(id, ac);
  setStatus(t, 'working');
  // Each event reports one window (5 hours, the week, ...): keep them all side by side.
  const onRateLimit = (who, info) => {
    const all = getRateLimits(), prev = all[who] || {};
    const windows = { ...(prev.windows || {}) };
    if (info?.rateLimitType) windows[info.rateLimitType] = { utilization: info.utilization, resetsAt: info.resetsAt, status: info.status, at: Date.now() };
    all[who] = { ...prev, ...info, windows, at: Date.now() };
    store.saveLimits(all);
    send('ratelimit', all);
  };
  const agentTools = makeAgentTools({ thread: t, ask, getKey, signal: ac.signal, onRateLimit, emit, uid, setWork: (f) => setWork(t.id, f) });
  try {
    const extras = [promptExtras({ claudeCode: t.provider === 'claude-code' }),
      t.work ? `Working folder for this thread: ${workDir(t)} (inside the project root ${t.cwd}). Work and run commands there unless asked otherwise.` : ''].filter(Boolean).join('\n\n');
    // A hidden note (the chat shows only what the user typed) when the last turn was force-stopped.
    const sn = t.state.stopNote;
    delete t.state.stopNote;
    const note = sn ? `[System note, not written by the user: the user force-stopped your previous turn before it finished.${sn.cut.length ? ' These were still running and were killed mid-execution: ' + sn.cut.map((c) => '`' + c + '`').join(', ') + '. Their results are missing or partial, and anything they were changing may be half done; check before relying on it.' : ''} Do not restart that work unless the user asks.]\n\n` : '';
    const onContext = (c) => { if (!c) return; t.context = { ...c, at: Date.now() }; send('thread:meta', meta(t)); };
    // A compacted Codex thread starts a new Codex session that opens with the summary.
    const carry = t.state.carry ? `[Summary of the conversation so far, from before it was compacted:]\n${t.state.carry}\n\n` : '';
    delete t.state.carry;
    const startAt = t.events.length;
    await provider.runner.run({ thread: t, text: carry + note + text, emit, ask, uid, getKey, signal: ac.signal, onRateLimit, agentTools, extras, files, onInput: (push) => inputs.set(id, push), onContext, onCommands: saveCommands });
    if (compact && !ac.signal.aborted) finishCompact(t, startAt, emit, uid);
    const done = [...t.events].reverse().find((e) => e.t === 'done');
    if (done) record(t.provider, t.model, done);
    telemetry.event('turn_done', { provider: t.provider, model: t.model, first: t.events.filter((e) => e.t === 'user').length === 1, ms: done?.ms || 0 });
    setStatus(t, 'idle');
  } catch (e) {
    if (ac.signal.aborted) emit.add({ t: 'error', id: uid(), text: 'Stopped.' });
    else { emit.add({ t: 'error', id: uid(), text: String(e?.message || e) }); telemetry.event('turn_error', { provider: t.provider, model: t.model, kind: String(e?.name || 'Error').slice(0, 30) }); }
    setStatus(t, ac.signal.aborted ? 'idle' : 'error', ac.signal.aborted);
  } finally {
    running.delete(id);
    inputs.delete(id);
    // The turn is over: the checklist card tucks away until the agent updates it again.
    if (t.checklist?.length && !t.checklistHidden) { t.checklistHidden = true; send('thread:meta', meta(t)); }
    touch(t, true);
    if (['claude-code', 'codex', 'noki'].includes(t.provider)) setTimeout(() => refreshClaudeUsage(true).catch(() => {}), 1500); // the ring catches up after each turn
  }
  const later = queued.get(id);
  queued.delete(id);
  const at = store.getSettings().autoCompactAt;
  // (never from inside a compaction: Claude Code's /compact is itself a turn that ends here)
  if (!later?.length && !ac.signal.aborted && at > 0 && t.context?.used >= at && t.status !== 'error' && !autoCompacting.has(id)) {
    autoCompacting.add(id);
    compact(id, getKey).catch((e) => console.error('auto compact', e.message)).finally(() => autoCompacting.delete(id));
    return;
  }
  if (later?.length) {
    for (const e of t.events) if (e.t === 'user' && e.queued) { delete e.queued; send('thread:event', { threadId: t.id, op: 'update', id: e.id, patch: { queued: false } }); }
    if (!ac.signal.aborted) sendMessage(id, later.map((x) => x.text).filter(Boolean).join('\n\n'), getKey, { echo: false, files: later.flatMap((x) => x.files || []) }).catch((e) => console.error('queued send', e));
  }
}

// /compact. Claude Code compacts by itself. Everything else: the model writes a summary of the
// conversation, and that summary replaces the history the next turn sends.
const COMPACT_PROMPT = (focus) => 'Write a summary of this whole conversation so far, for yourself to continue from after the earlier messages are removed. Keep: what the user asked for and decided, what has been done (files changed and why), the current state, and what is left to do. Be thorough but compact. Reply with only the summary.' + (focus ? '\nPay special attention to: ' + focus : '');
export async function compact(id, getKey, focus = '') {
  const t = get(id);
  if (running.has(id)) throw new Error('Wait for this turn to finish, then compact.');
  if (!t.events.some((e) => e.t === 'done')) throw new Error('Nothing to compact yet.');
  const ev = { t: 'note', id: crypto.randomUUID(), kind: 'compact', text: 'Compacting the conversation...' };
  t.events.push(ev); send('thread:event', { threadId: t.id, op: 'add', ev });
  if (t.provider === 'claude-code') {
    try { await sendMessage(id, '/compact' + (focus ? ' ' + focus : ''), getKey, { echo: false }); } finally { dropNote(t, ev); }
    return;
  }
  try { await sendMessage(id, COMPACT_PROMPT(focus), getKey, { echo: false, compact: true }); } finally { dropNote(t, ev); }
}
// The "Compacting..." placeholder goes once it's over: a "compacted" note or the error replaces it.
function dropNote(t, ev) {
  const i = t.events.indexOf(ev);
  if (i < 0) return;
  t.events.splice(i, 1);
  send('thread:event', { threadId: t.id, op: 'remove', id: ev.id });
  touch(t, true);
}
function finishCompact(t, startAt, emit, uid) {
  const summary = t.events.slice(startAt).filter((e) => e.t === 'text').map((e) => e.text).join('\n').trim();
  if (!summary) return;
  const intro = 'Summary of our conversation so far (the earlier messages were compacted):\n\n' + summary;
  if (t.provider === 'anthropic') t.state.messages = [{ role: 'user', content: intro }, { role: 'assistant', content: 'Understood. I have the summary and will continue from there.' }];
  else if (t.state.oaMessages) t.state.oaMessages = [t.state.oaMessages[0], { role: 'user', content: intro }, { role: 'assistant', content: 'Understood. I have the summary and will continue from there.' }];
  if (t.provider === 'codex') { t.state.codexThread = null; t.state.carry = summary; }
  t.context = null;
  emit.add({ t: 'note', id: uid(), kind: 'compact', text: 'Conversation compacted. The summary above replaces the earlier messages for the model.' });
  send('thread:meta', meta(t));
}
