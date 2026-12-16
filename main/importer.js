// Import from Claude Code (CLI and the desktop app's Code tab share ~/.claude):
// - sessions become Hearth threads that keep going (same session id, resumed)
// - memory files become app memories every agent here can be given
// - output styles, CLAUDE.md files and memory files can become personalities
import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as store from './store.js';
import { summarize } from './tools.js';
import { MODELS } from './providers/claude-code.js';
import { EventEmitter } from 'node:events';
import { recallText, forget as forgetRecall } from './recall.js';

const CLAUDE = path.join(os.homedir(), '.claude');
const PROJECTS = path.join(CLAUDE, 'projects');
const brainFile = () => path.join(app.getPath('userData'), 'brain.json');

// ---------- app memories + personalities ----------
const EMPTY = { memories: [], personalities: [], defaultPersonality: '', memoriesOn: true, memoriesForClaudeCode: false };
export function getBrain() { try { return { ...EMPTY, ...JSON.parse(fs.readFileSync(brainFile(), 'utf8')) }; } catch { return { ...EMPTY }; } }
export const brainEvents = new EventEmitter();
export function setBrain(patch, { from = 'local' } = {}) {
  const next = { ...getBrain(), ...patch };
  fs.writeFileSync(brainFile(), JSON.stringify(next, null, 1));
  forgetRecall();
  brainEvents.emit('changed', next, from);
  return next;
}

// Extra system-prompt text for an agent: the default personality, then memories.
export function promptExtras({ claudeCode = false, query = '' } = {}) {
  const b = getBrain();
  const parts = [];
  const p = b.personalities.find((x) => x.id === b.defaultPersonality);
  if (p?.prompt?.trim()) parts.push(`# Personality: ${p.name}\n${p.prompt.trim()}`);
  // Claude Code reads its own memory for the project it's in; it gets these only when asked for in Settings
  const mem = b.memoriesOn && (!claudeCode || b.memoriesForClaudeCode) ? recallText(query, { claudeCode }) : '';
  if (mem) parts.push(mem);
  // say so plainly when there are none, so a model doesn't pretend it has some
  else if (!claudeCode) parts.push('# Memories\nYou have no saved memories about the user in this app (they can import them in Settings > Memories). If asked about memories or past sessions, say that honestly instead of guessing. You only know what is in this conversation.');
  return parts.join('\n\n');
}

// ---------- reading ~/.claude ----------
function readJsonl(file) {
  const out = [];
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) { if (!line) continue; try { out.push(JSON.parse(line)); } catch { /* partial line */ } }
  return out;
}
const textOf = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : '');
// Slash commands, hook output and other harness lines aren't things the user typed.
const isHarness = (t) => !t.trim() || /^\s*<(command-|local-command|system-reminder|bash-|task-notification|user-prompt-submit-hook)/.test(t) || t.startsWith('Caveat: ');

function frontmatter(raw) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(raw.replace(/\r\n/g, '\n'));
  if (!m) return { meta: {}, body: raw };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = /^\s*([\w-]+):\s*(.*)$/.exec(line);
    if (kv && kv[2]) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return { meta, body: raw.replace(/\r\n/g, '\n').slice(m[0].length) };
}

// How many sessions there are, without reading them (for setup).
export async function countSessions() {
  let n = 0;
  try {
    for (const d of await fs.promises.readdir(PROJECTS, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      try { n += (await fs.promises.readdir(path.join(PROJECTS, d.name))).filter((f) => f.endsWith('.jsonl')).length; } catch {}
    }
  } catch {}
  return n;
}
async function readJsonlAsync(file) {
  const out = [];
  let raw = '';
  try { raw = await fs.promises.readFile(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) { if (!line) continue; try { out.push(JSON.parse(line)); } catch { /* partial line */ } }
  return out;
}
const breathe = () => new Promise((r) => setImmediate(r));
// Reads files one at a time and lets the app breathe in between, so the window never freezes.
export async function listSessions() {
  const imported = new Set(store.listThreads().map((t) => t.importedFrom).filter(Boolean));
  const out = [];
  let dirs = [];
  try { dirs = (await fs.promises.readdir(PROJECTS, { withFileTypes: true })).filter((d) => d.isDirectory()); } catch { return out; }
  for (const d of dirs) {
    let files = [];
    try { files = (await fs.promises.readdir(path.join(PROJECTS, d.name))).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) {
      const file = path.join(PROJECTS, d.name, f);
      const lines = await readJsonlAsync(file);
      await breathe();
      let title = '', firstUser = '', cwd = '', msgs = 0;
      for (const l of lines) {
        if (l.type === 'custom-title' && l.customTitle) title = l.customTitle;
        else if (l.type === 'ai-title' && l.aiTitle && !title) title = l.aiTitle;
        else if (l.type === 'summary' && l.summary && !title) title = l.summary;
        if (!cwd && l.cwd) cwd = l.cwd;
        if ((l.type === 'user' || l.type === 'assistant') && !l.isSidechain) {
          msgs++;
          if (!firstUser && l.type === 'user') { const t = textOf(l.message?.content); if (!isHarness(t)) firstUser = t; }
        }
      }
      if (!msgs) continue;
      const id = f.replace(/\.jsonl$/, '');
      out.push({
        file, id, cwd, messages: msgs,
        title: (title || firstUser.replace(/\s+/g, ' ').slice(0, 80) || 'Untitled session').trim(),
        updatedAt: (await fs.promises.stat(file)).mtimeMs,
        imported: imported.has(id),
        cwdExists: !!cwd && fs.existsSync(cwd),
      });
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function importSession(file) {
  const rel = path.relative(PROJECTS, file);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !file.endsWith('.jsonl')) throw new Error('Not a Claude Code session file');
  const sessionId = path.basename(file, '.jsonl');
  const existing = store.listThreads().find((t) => t.importedFrom === sessionId);
  if (existing) return existing;

  const lines = readJsonl(file).filter((l) => !l.isSidechain);
  const events = [];
  const tools = new Map();
  let title = '', cwd = '', model = '', first = 0, last = 0;
  const uid = () => crypto.randomUUID();
  for (const l of lines) {
    if (l.type === 'custom-title' && l.customTitle) title = l.customTitle;
    else if (l.type === 'ai-title' && l.aiTitle && !title) title = l.aiTitle;
    if (!cwd && l.cwd) cwd = l.cwd;
    const ts = l.timestamp ? Date.parse(l.timestamp) : 0;
    if (ts) { first ||= ts; last = ts; }
    if (l.type === 'user') {
      const c = l.message?.content;
      if (Array.isArray(c)) for (const r of c.filter((x) => x.type === 'tool_result')) {
        const ev = tools.get(r.tool_use_id);
        if (ev) { ev.status = r.is_error ? 'error' : 'done'; ev.output = textOf(r.content).slice(0, 8000) || (typeof r.content === 'string' ? r.content.slice(0, 8000) : ''); }
      }
      const t = textOf(c);
      if (!l.isMeta && !isHarness(t) && !(Array.isArray(c) && c.some((x) => x.type === 'tool_result'))) events.push({ t: 'user', id: uid(), text: t });
    } else if (l.type === 'assistant') {
      if (l.message?.model && !model) model = l.message.model;
      for (const b of l.message?.content || []) {
        if (b.type === 'text' && b.text?.trim()) events.push({ t: 'text', id: uid(), text: b.text });
        else if (b.type === 'tool_use') {
          const ev = { t: 'tool', id: uid(), name: b.name, summary: summarize(b.name, b.input), input: b.input, status: 'done' };
          tools.set(b.id, ev);
          events.push(ev);
        }
      }
    }
  }
  if (!cwd) throw new Error('That session has no working folder recorded');
  const firstUser = events.find((e) => e.t === 'user')?.text || '';
  events.push({ t: 'done', id: uid(), imported: true });
  const t = store.newThread({
    title: (title || firstUser.replace(/\s+/g, ' ').slice(0, 60) || 'Imported session').trim(),
    cwd, provider: 'claude-code', model: MODELS.some((m) => m.id === model) ? model : store.getSettings().defaultModel,
    perm: store.getSettings().defaultPerm,
  });
  t.events = events;
  t.state = { sessionId };          // the next message resumes the same Claude Code session
  t.importedFrom = sessionId;
  if (first) t.createdAt = first;
  t.updatedAt = last || Date.now();
  store.saveThread(t);
  const s = store.getSettings();
  if (!s.projects.some((p) => p.path === cwd)) store.setSettings({ projects: [...s.projects, { path: cwd, name: path.basename(cwd) }] });
  return t;
}

// Memory files from every project, plus CLAUDE.md files and output styles.
export function listSources() {
  const out = [];
  const add = (file, kind, project) => {
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { return; }
    const { meta, body } = frontmatter(raw);
    out.push({ file, kind, project, name: meta.name || path.basename(file, '.md'), description: meta.description || '', type: meta.type || (meta.metadata ? '' : ''), body, size: raw.length });
  };
  try {
    for (const d of fs.readdirSync(PROJECTS, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const dir = path.join(PROJECTS, d.name, 'memory');
      let files = [];
      try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')); } catch { continue; }
      for (const f of files) if (f !== 'MEMORY.md') add(path.join(dir, f), 'memory', d.name);
    }
  } catch { /* no projects */ }
  for (const f of ['CLAUDE.md']) if (fs.existsSync(path.join(CLAUDE, f))) add(path.join(CLAUDE, f), 'instructions', 'global');
  try { for (const f of fs.readdirSync(path.join(CLAUDE, 'output-styles')).filter((x) => x.endsWith('.md'))) add(path.join(CLAUDE, 'output-styles', f), 'style', 'global'); } catch { /* none */ }
  // memory type lives under metadata: in newer files; read it again simply
  for (const s of out) if (!s.type) { const m = /\n\s*type:\s*(\w+)/.exec(fs.readFileSync(s.file, 'utf8').slice(0, 600)); if (m) s.type = m[1]; }
  const have = new Set(getBrain().memories.map((m) => m.file));
  for (const s of out) s.imported = have.has(s.file);
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

function safeSource(file) {
  const rel = path.relative(CLAUDE, file);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !file.endsWith('.md')) throw new Error('Not a Claude Code memory file');
  return frontmatter(fs.readFileSync(file, 'utf8'));
}

export function importMemories(files) {
  const b = getBrain();
  const byFile = new Map(b.memories.map((m) => [m.file, m]));
  for (const file of files) {
    const { meta, body } = safeSource(file);
    const m = { id: byFile.get(file)?.id || crypto.randomUUID(), file, name: meta.name || path.basename(file, '.md'), description: meta.description || '', body, on: true, importedAt: Date.now() };
    byFile.set(file, m);
  }
  return setBrain({ memories: [...byFile.values()] });
}

export function importPersonality(files, name) {
  const parts = files.map((f) => safeSource(f).body.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Nothing to import');
  const b = getBrain();
  const p = { id: crypto.randomUUID(), name: name || path.basename(files[0], '.md'), prompt: parts.join('\n\n'), from: files };
  return setBrain({ personalities: [...b.personalities, p], defaultPersonality: b.defaultPersonality || p.id });
}
