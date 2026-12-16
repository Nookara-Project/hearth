// Memory recall for agents that don't have Claude Code's own memory: Hearth's saved memories plus,
// unless turned off, the memory files Claude Code keeps in ~/.claude/projects/*/memory (read live,
// so nothing has to be imported first). Small models never go looking on their own, so each turn the
// few memories that best match the user's message are put straight into the prompt, and every agent
// also gets memory_search / memory_read tools for the rest.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import { getBrain } from './importer.js';

// Other devices' Claude Code memories, pulled by Cloud Memories sync (nookara.js): { devices: { id: { name, at, list } } }
export const cloudCacheFile = () => path.join(app.getPath('userData'), 'cloud-memories.json');

const PROJECTS = path.join(os.homedir(), '.claude', 'projects');
const STOP = new Set(('the a an and or but of to in on at for with from by is are was were be been it its this that these those what whats which who whom how why when where my me mine your you i we our us they them he she his her can could would should do does did done have has had get got again just please tell show give know any some all about into than then there here also not no yes ok').split(' '));

function parse(raw) {
  raw = raw.replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
  const meta = {};
  if (m) for (const line of m[1].split('\n')) { const kv = /^\s*([\w-]+):\s*(.*)$/.exec(line); if (kv && kv[2]) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, ''); }
  return { meta, body: m ? raw.slice(m[0].length) : raw };
}

let cache = { at: 0, list: [] };
// Every memory an agent may use: { key, name, description, body, from }
export function pool() {
  if (Date.now() - cache.at < 30_000) return cache.list;
  const b = getBrain();
  const list = [];
  const seen = new Set();
  if (b.memoriesOn) {
    for (const m of b.memories) {
      if (m.on === false) continue;
      list.push({ key: m.name, name: m.name, description: m.description || '', body: m.body || '', from: 'Hearth' });
      if (m.file) seen.add(path.resolve(m.file));
    }
    if (b.claudeMemories !== false) {
      let dirs = [];
      try { dirs = fs.readdirSync(PROJECTS, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { /* no Claude Code here */ }
      for (const d of dirs) {
        const dir = path.join(PROJECTS, d.name, 'memory');
        let files = [];
        try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md'); } catch { continue; }
        for (const f of files) {
          const file = path.resolve(dir, f);
          if (seen.has(file)) continue;
          try {
            const { meta, body } = parse(fs.readFileSync(file, 'utf8'));
            const name = meta.name || f.replace(/\.md$/, '');
            list.push({ key: name, name, description: meta.description || '', body, from: 'Claude Code' });
          } catch { /* unreadable */ }
        }
      }
    }
  }
  // Cloud Memories: what Claude Code remembers on your other devices (only names this PC doesn't have)
  if (b.memoriesOn && b.claudeMemories !== false) {
    let cloud = null; try { cloud = JSON.parse(fs.readFileSync(cloudCacheFile(), 'utf8')); } catch { /* none yet */ }
    const have = new Set(list.map((m) => m.name.toLowerCase()));
    for (const d of Object.values(cloud?.devices || {})) for (const m of d.list || []) {
      if (have.has(String(m.name).toLowerCase())) continue;
      have.add(String(m.name).toLowerCase());
      list.push({ key: m.name, name: m.name, description: m.description || '', body: m.body || '', from: 'Cloud: ' + (d.name || 'another device') });
    }
  }
  cache = { at: Date.now(), list };
  return list;
}

// This PC's Claude Code memory files, for Cloud Memories to upload.
export function localClaudeMemories() {
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(PROJECTS, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return out; }
  for (const d of dirs) {
    const dir = path.join(PROJECTS, d.name, 'memory');
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md'); } catch { continue; }
    for (const f of files) {
      try { const { meta, body } = parse(fs.readFileSync(path.join(dir, f), 'utf8')); out.push({ name: meta.name || f.replace(/\.md$/, ''), description: meta.description || '', body }); } catch { /* skip */ }
    }
  }
  return out;
}
export function forget() { cache.at = 0; }

const words = (s) => String(s || '').toLowerCase().match(/[a-z0-9][a-z0-9.:_-]*[a-z0-9]|[a-z0-9]/g) || [];
function terms(q) {
  const out = new Set();
  for (const w of words(q)) {
    if (STOP.has(w) || w.length < 2) continue;
    out.add(w);
    for (const p of w.split(/[.:_-]/)) if (p.length >= 3 && !STOP.has(p)) out.add(p);
  }
  return [...out];
}
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Whole words only for short terms ("ip" must not match "sip"); longer ones may start a word ("migrat" -> "migration").
const rx = (t) => new RegExp(`(?<![a-z0-9])${esc(t)}${t.length < 4 ? '(?![a-z0-9])' : ''}`, 'g');
const count = (hay, re) => { re.lastIndex = 0; let n = 0; while (re.exec(hay) && n < 8) n++; return n; };

// The memories that best match some text, best first. Rare words count for more than common ones.
export function search(query, limit = 5) {
  const ts = terms(query);
  if (!ts.length) return [];
  const all = pool();
  const docs = all.map((m) => ({ m, head: `${m.name.replace(/-/g, ' ')} ${m.name} ${m.description}`.toLowerCase(), body: m.body.toLowerCase() }));
  const scored = new Map();
  for (const t of ts) {
    const re = rx(t);
    const hits = [];
    for (const d of docs) {
      let s = count(d.head, re) * 4 + Math.min(count(d.body, re), 5);
      // "ovhcloud" should still find "ovh": a memory-name word that starts the search word counts too
      if (!s && t.length >= 5) for (const w of d.head.split(/[^a-z0-9]+/)) if (w.length >= 3 && t.startsWith(w)) { s = 3; break; }
      if (s) hits.push([d, s]);
    }
    if (!hits.length) continue;
    const idf = Math.log(1 + all.length / hits.length);
    for (const [d, s] of hits) { const e = scored.get(d.m) || { score: 0, n: 0 }; e.score += s * idf; e.n++; scored.set(d.m, e); }
  }
  return [...scored].map(([m, e]) => ({ m, score: e.score * (1 + e.n / ts.length) }))
    .sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.m);
}

// Prompt text: a short index of everything, then the full text of the best matches for this message.
export function recallText(query, { claudeCode = false } = {}) {
  const all = pool();
  if (!all.length) return '';
  let idx = '';
  for (const m of all) {
    const line = `- ${m.name}: ${m.description}`.slice(0, 160) + '\n';
    if (idx.length + line.length > 7000) { idx += `- (${all.length} memories in all; use memory_search to find the rest)\n`; break; }
    idx += line;
  }
  const hits = query ? search(query, 4) : [];
  let rel = '';
  for (const m of hits) {
    const block = `\n## ${m.name}${m.description ? ' (' + m.description + ')' : ''}\n${m.body.trim()}\n`;
    if (rel.length + block.length > 9000) { rel += `\n## ${m.name}\n(${m.body.trim().slice(0, 600)}...) use memory_read for all of it\n`; continue; }
    rel += block;
  }
  return [
    `# Memories about the user and their projects${claudeCode ? ' (from Hearth, on top of your own)' : ''}`,
    'These are real notes about the user. When a question could be answered from them (addresses, servers, accounts, how things are set up), answer from them; when you are unsure, call memory_search with a few keywords before saying you don\'t know. Never make up values like IP addresses.',
    rel ? `## Most relevant to this message\n${rel}` : '',
    `## Everything saved (names only)\n${idx}`,
  ].filter(Boolean).join('\n\n');
}

export function readMemory(name) {
  const n = String(name || '').toLowerCase().replace(/\.md$/, '');
  return pool().find((m) => m.name.toLowerCase() === n) || pool().find((m) => m.name.toLowerCase().includes(n));
}

// Tools every agent gets (same shape as SESSION_TOOLS: name, description, JSON props, required, zod shape).
import { z } from 'zod';
export const MEMORY_TOOLS = [
  ['memory_search', 'Search the user\'s saved memories (notes about them, their servers, accounts, projects and how things are set up) by keywords. Use it before saying you don\'t know something about the user or their setup. Returns the best matches with their full text.',
    { query: { type: 'string', description: 'A few keywords, e.g. "vps ip ovh".' } }, ['query'], { query: z.string() }],
  ['memory_read', 'Read one saved memory in full by its name (names are listed under "Everything saved" in your instructions).',
    { name: { type: 'string' } }, ['name'], { name: z.string() }],
];
export function memoryHandlers() {
  return {
    memory_search: async ({ query }) => {
      const hits = search(query, 5);
      if (!hits.length) return `No saved memory matches "${query}". Try other keywords, or tell the user it isn't saved.`;
      return hits.map((m) => `## ${m.name}${m.description ? ' (' + m.description + ')' : ''}\n${m.body.trim().slice(0, 4000)}`).join('\n\n');
    },
    memory_read: async ({ name }) => {
      const m = readMemory(name);
      return m ? `## ${m.name}${m.description ? ' (' + m.description + ')' : ''}\n${m.body.trim()}` : `No memory called "${name}". Use memory_search.`;
    },
  };
}
