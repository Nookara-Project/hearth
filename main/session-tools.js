// Tools that let an agent work with Hearth's other sessions: find them, read them, message them, and start
// child sessions of its own. A child session is a normal session with `parent` set: the sidebar shows it
// under its parent like a thread, and you can open and talk to it like any other.
import { z } from 'zod';
import * as store from './store.js';
import * as threads from './threads.js';

const MAX_DEPTH = 3;          // a session, its child, its grandchild
const WAIT_MAX = 60 * 60e3;   // wait=true gives up after an hour

const textOf = (e) => String(e.text || '').trim();
const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
const line = (m, me) => `${m.id}${m.id === me ? ' (this session)' : ''}: "${m.title}" · ${m.cwd || '?'} · ${m.provider}${m.model ? ' ' + m.model : ''} · ${m.status || 'idle'} · ${ago(m.updatedAt || 0)}${m.parent ? ' · child of ' + m.parent : ''}`;

function depthOf(id) {
  let d = 0, cur = threads.open(id);
  while (cur?.parent && d < 10) { d++; cur = threads.open(cur.parent); }
  return d;
}

function lastAnswer(t, from = 0) {
  return (t?.events || []).slice(from).filter((e) => e.t === 'text' && textOf(e)).map(textOf).at(-1) || '';
}

function waitIdle(id, signal) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      const t = threads.open(id);
      if (!t || (t.status !== 'working') || signal?.aborted || Date.now() - start > WAIT_MAX) return resolve(t);
      setTimeout(tick, 1000);
    };
    setTimeout(tick, 1500);
  });
}

// ---------- the tools ----------
async function search(ctx, { query = '', in_messages = false, limit = 20 }) {
  const me = ctx.thread.id;
  const q = String(query).toLowerCase().trim();
  const all = threads.list().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const n = Math.max(1, Math.min(Number(limit) || 20, 50));
  if (!q) return all.length ? `${all.length} sessions, newest first:\n` + all.slice(0, n).map((m) => line(m, me)).join('\n') : 'There are no sessions yet.';
  const hits = [];
  for (const m of all) {
    if (`${m.title} ${m.cwd} ${m.provider} ${m.model}`.toLowerCase().includes(q)) { hits.push(line(m, me)); continue; }
    if (!in_messages || hits.length >= n) continue;
    const t = store.loadThread(m.id);   // straight from disk: searching shouldn't keep every session in memory
    const e = t?.events?.find((x) => (x.t === 'text' || x.t === 'user') && textOf(x).toLowerCase().includes(q));
    if (e) { const s = textOf(e), i = s.toLowerCase().indexOf(q); hits.push(line(m, me) + `\n    ${e.t === 'user' ? 'user' : 'agent'}: "…${short(s.slice(Math.max(0, i - 80), i + 160).replace(/\s+/g, ' '), 240)}…"`); }
    if (hits.length >= n) break;
  }
  return hits.length ? `${hits.length} match${hits.length === 1 ? '' : 'es'} for "${query}":\n` + hits.slice(0, n).join('\n')
    : `Nothing matches "${query}"${in_messages ? '' : ' in titles or folders. Try in_messages=true to search what was said too'}.`;
}

async function read(ctx, { id, last = 20 }) {
  const t = threads.open(String(id || ''));
  if (!t) throw new Error(`No session ${id}. sessions_search lists them.`);
  const n = Math.max(1, Math.min(Number(last) || 20, 80));
  const rows = [];
  for (const e of t.events) {
    if (e.t === 'user') rows.push('USER: ' + short(textOf(e), 3000));
    else if (e.t === 'text' && textOf(e)) rows.push('AGENT: ' + short(textOf(e), 3000));
    else if (e.t === 'tool') rows.push(`  [${e.name}${e.summary ? ': ' + short(String(e.summary), 160) : ''}${e.status === 'error' ? ' (failed)' : ''}]`);
    else if (e.t === 'error') rows.push('ERROR: ' + short(textOf(e), 400));
  }
  const kids = threads.list().filter((m) => m.parent === t.id);
  return `${line(threads.list().find((m) => m.id === t.id) || t, ctx.thread.id)}\n` +
    (kids.length ? `Child sessions: ${kids.map((k) => `${k.id} "${k.title}" (${k.status || 'idle'})`).join(', ')}\n` : '') +
    `--- last ${Math.min(n, rows.length)} of ${rows.length} entries ---\n` + rows.slice(-n).join('\n');
}

async function message(ctx, { id, text, wait = false }) {
  const target = threads.open(String(id || ''));
  if (!target) throw new Error(`No session ${id}. sessions_search lists them.`);
  if (target.id === ctx.thread.id) throw new Error('That is this session. Message a different one.');
  const from = `[Message from the agent in session "${ctx.thread.title}" (${ctx.thread.id}), not typed by the user. Reply normally; your answer goes back to that agent if it waits for it.]\n\n`;
  const before = target.events.length;
  const run = threads.sendMessage(target.id, from + String(text || ''), ctx.getKey);
  if (!wait) { run.catch((e) => console.error('session_message', e.message)); return `Sent to "${target.title}" (${target.id}). It ${target.status === 'working' ? 'gets it at its next step' : 'is working on it now'}. Read its reply later with session_read.`; }
  await run.catch(() => {});
  const t = await waitIdle(target.id, ctx.signal);
  const a = lastAnswer(t, before);
  return a ? `"${target.title}" answered:\n\n${a}` : `"${target.title}" finished without a written answer. session_read shows what it did.`;
}

async function start(ctx, { task, title, provider, model, folder, wait = false }) {
  const p = ctx.thread;
  if (depthOf(p.id) + 1 > MAX_DEPTH) throw new Error(`Child sessions only go ${MAX_DEPTH} levels deep. Do this one yourself, or use run_subagent.`);
  if (provider && !threads.PROVIDERS[provider]) throw new Error(`No provider "${provider}". Use one of: ${Object.keys(threads.PROVIDERS).join(', ')}.`);
  const prov = provider || p.provider;
  const child = threads.create({
    title: short(String(title || task || 'Child session').replace(/\s+/g, ' ').trim(), 60),
    cwd: folder ? String(folder) : threads.workDir(p) || p.cwd,
    provider: prov, model: model || (prov === p.provider ? p.model : threads.PROVIDERS[prov].models[0]?.id),
    perm: p.perm, effort: p.effort, parent: p.id,
  });
  threads.announce(child.id);
  const intro = `[This session was started by the agent in session "${p.title}" (${p.id}). The user can see and join it.]\n\n`;
  const run = threads.sendMessage(child.id, intro + String(task || ''), ctx.getKey);
  if (!wait) { run.catch((e) => console.error('session_start', e.message)); return `Started child session "${child.title}" (${child.id}). It shows under this one in the sidebar. Check on it with session_read, or message it with session_message.`; }
  await run.catch(() => {});
  const t = await waitIdle(child.id, ctx.signal);
  const a = lastAnswer(t);
  return `Child session "${child.title}" (${child.id}) finished.${a ? '\n\nIts answer:\n' + a : ' It wrote no answer; session_read shows what it did.'}`;
}

// ---------- wiring for agentkit ----------
const S_DESC = 'Find Hearth sessions (chats with agents). No query lists the newest. A query matches titles, project folders and providers; with in_messages=true it also searches what was said in them (slower). Returns each session\'s id for the other session tools.';
const R_DESC = 'Read another session: its title, folder, status, child sessions, and its last messages and tool calls.';
const M_DESC = 'Send a message into another session, as if typed there (it is marked as coming from you, not the user). wait=true waits until it finishes its turn and returns its answer; otherwise returns right away. Use it to hand off or ask another session something.';
const ST_DESC = 'Start a child session: a new session that works on "task" and shows under this one in the sidebar, where the user can watch and talk to it. Unlike run_subagent it is a full, lasting session they can open and continue. It inherits this session\'s folder, provider, model and permissions unless you give others. wait=true waits for its first turn to finish and returns its answer; otherwise it runs in the background while you carry on.';

export const SESSION_TOOLS = [
  ['sessions_search', S_DESC, { query: { type: 'string' }, in_messages: { type: 'boolean' }, limit: { type: 'integer' } }, [],
    { query: z.string().optional(), in_messages: z.boolean().optional(), limit: z.number().int().optional() }],
  ['session_read', R_DESC, { id: { type: 'string' }, last: { type: 'integer', description: 'How many entries from the end (default 20).' } }, ['id'],
    { id: z.string(), last: z.number().int().optional() }],
  ['session_message', M_DESC, { id: { type: 'string' }, text: { type: 'string' }, wait: { type: 'boolean' } }, ['id', 'text'],
    { id: z.string(), text: z.string(), wait: z.boolean().optional() }],
  ['session_start', ST_DESC, {
    task: { type: 'string', description: 'Everything the new session needs to know: it sees none of this conversation.' },
    title: { type: 'string', description: 'Short name for the sidebar.' },
    provider: { type: 'string', description: 'Provider id, e.g. claude-code, codex, anthropic, openai, openrouter, noki, nkai. Defaults to this session\'s.' }, model: { type: 'string' },
    folder: { type: 'string', description: 'Project folder. Defaults to this session\'s working folder.' }, wait: { type: 'boolean' } }, ['task'],
    { task: z.string(), title: z.string().optional(), provider: z.string().optional(), model: z.string().optional(), folder: z.string().optional(), wait: z.boolean().optional() }],
];

export function sessionHandlers(ctx) {
  return {
    sessions_search: (i) => search(ctx, i),
    session_read: (i) => read(ctx, i),
    session_message: (i) => message(ctx, i),
    session_start: (i) => start(ctx, i),
  };
}
