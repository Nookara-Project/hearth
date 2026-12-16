// The Overview as data. Agents (and you) build it out of widgets; this file keeps the layout,
// runs the status checks itself, pulls status pages, and feeds custom widgets their data.
// Layout file: userData/dashboard.json. Check history: userData/checks-state.json.
import { app } from 'electron';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { z } from 'zod';

export const events = new EventEmitter();
const file = (n) => path.join(app.getPath('userData'), n);
const UA = { 'User-Agent': 'Hearth/' + app.getVersion() };
function readJson(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }
function writeJson(f, v) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(f + '.tmp', f); }

// ---------- widget types ----------
export const TYPES = {
  hero: 'Big greeting with a summary of every check and status page. config: {}',
  welcome: 'First-run card that explains the Overview and offers to set it up. config: {}',
  checks: 'Status checks Hearth runs itself on a timer, with 30-day uptime bars and down/up popups. config: { checks: [{ id, name, kind: "http" | "tcp" | "ping", target: "https://..." | "host:port" | "host", every?: seconds (30-3600, default 60), expect?: HTTP status number, contains?: text the page must contain, slowMs?: answer time that counts as degraded }] }',
  statuspage: 'A status page pulled every minute. config: { url: the JSON address (Ike Status /api/status, or an Atlassian Statuspage /api/v2/summary.json), link?: page for people, format?: "auto" | "ike" | "statuspage" }',
  incidents: 'Recent incidents from a status page. config: { url }',
  project: 'One project folder: git branch and changes, last commit, last thread, buttons for a new thread and the folder. config: { path: absolute folder, link?: deployed site }',
  note: 'Plain text note. config: { text }',
  custom: 'A small web widget you write. It runs sandboxed (no network, no storage). config: { html: full HTML with inline <style>/<script>, height?: px (default 220), data?: [{ key, url: http(s) JSON or text address, every?: seconds >= 30 }] }. The app fetches each data url and posts it in: window.addEventListener("message", e => { if (e.data.type === "data") e.data.data /* {key: value} */ }). Buttons can postMessage({ type: "thread", prompt }) to open a new Code thread with that prompt, or ({ type: "open", url }) to open an https page. Match the app look: dark, background transparent, text #e8e6ee, accent var(--accent) is passed as e.data.accent.',
};
const SIZES = ['full', 'main', 'side'];

// ---------- layout ----------
export const defaultLayout = () => ({ v: 1, updatedAt: Date.now(), widgets: [
  { id: 'hero', type: 'hero', size: 'full', config: {} },
  { id: 'welcome', type: 'welcome', size: 'full', config: {} },
] });

let layout = null;
export function get() { return (layout ||= readJson(file('dashboard.json'), null) || defaultLayout()); }
export function exists() { return fs.existsSync(file('dashboard.json')); }
export function replace(next, { from = 'local' } = {}) {
  layout = clean(next);
  if (from !== 'sync') layout.updatedAt = Date.now();
  writeJson(file('dashboard.json'), layout);
  events.emit('layout', layout, from);
  pollSoon();
  return layout;
}

const id = () => crypto.randomBytes(4).toString('hex');
function cleanWidget(w) {
  if (!w || !TYPES[w.type]) throw new Error(`Unknown widget type "${w?.type}". Types: ${Object.keys(TYPES).join(', ')}`);
  const out = { id: String(w.id || id()).replace(/[^\w-]/g, '').slice(0, 40) || id(), type: w.type, size: SIZES.includes(w.size) ? w.size : (w.type === 'hero' ? 'full' : 'main'), config: { ...(w.config || {}) } };
  if (w.title) out.title = String(w.title).slice(0, 80);
  const c = out.config;
  if (w.type === 'checks') {
    c.checks = (c.checks || []).slice(0, 50).map((k) => {
      const kind = ['http', 'tcp', 'ping'].includes(k.kind) ? k.kind : 'http';
      const target = String(k.target || '').trim();
      if (kind === 'http' && !/^https?:\/\/\S+$/i.test(target)) throw new Error(`Check "${k.name}": http needs a full http(s) address`);
      if (kind === 'tcp' && !/^[\w.-]+:\d{1,5}$/.test(target)) throw new Error(`Check "${k.name}": tcp needs host:port`);
      if (kind === 'ping' && !/^[\w.-]+$/.test(target)) throw new Error(`Check "${k.name}": ping needs a host name or IP`);
      return { id: String(k.id || id()).replace(/[^\w-]/g, '').slice(0, 40) || id(), name: String(k.name || target).slice(0, 60), kind, target,
        every: Math.min(3600, Math.max(30, Number(k.every) || 60)), ...(k.expect ? { expect: Number(k.expect) } : {}), ...(k.contains ? { contains: String(k.contains).slice(0, 200) } : {}), ...(k.slowMs ? { slowMs: Number(k.slowMs) } : {}) };
    });
  }
  if (w.type === 'statuspage' || w.type === 'incidents') {
    if (!/^https?:\/\/\S+$/i.test(c.url || '')) throw new Error('A status page needs its JSON address in config.url');
    if (c.link && !/^https?:\/\//i.test(c.link)) delete c.link;
  }
  if (w.type === 'project' && !path.isAbsolute(String(c.path || ''))) throw new Error('A project needs its absolute folder in config.path');
  if (w.type === 'custom') {
    if (typeof c.html !== 'string' || !c.html.trim()) throw new Error('A custom widget needs config.html');
    if (c.html.length > 200000) throw new Error('config.html is too big (200 KB max)');
    c.height = Math.min(900, Math.max(80, Number(c.height) || 220));
    c.data = (c.data || []).slice(0, 8).filter((d) => /^https?:\/\/\S+$/i.test(d.url || '')).map((d) => ({ key: String(d.key || 'data').slice(0, 40), url: d.url, every: Math.max(30, Number(d.every) || 300) }));
  }
  if (w.type === 'note') c.text = String(c.text || '').slice(0, 5000);
  return out;
}
function clean(l) { return { v: 1, updatedAt: l?.updatedAt || Date.now(), ...(l?.greetingName ? { greetingName: String(l.greetingName).slice(0, 40) } : {}), widgets: (l?.widgets || []).map(cleanWidget) }; }

export function putWidget(w, position) {
  const l = structuredClone(get());
  const nw = cleanWidget(w);
  const at = l.widgets.findIndex((x) => x.id === nw.id);
  if (at >= 0) l.widgets.splice(at, 1);
  const pos = Number.isInteger(position) ? position : at >= 0 ? at : l.widgets.length;
  l.widgets.splice(Math.max(0, Math.min(pos, l.widgets.length)), 0, nw);
  if (nw.type !== 'welcome') l.widgets = l.widgets.filter((x) => x.type !== 'welcome'); // set up now: the first-run card goes
  replace(l);
  return nw;
}
export function removeWidget(wid) {
  const l = structuredClone(get());
  const n = l.widgets.length;
  l.widgets = l.widgets.filter((x) => x.id !== wid);
  if (l.widgets.length === n) throw new Error(`No widget "${wid}"`);
  replace(l);
}
export function moveWidget(wid, position) {
  const l = structuredClone(get());
  const at = l.widgets.findIndex((x) => x.id === wid);
  if (at < 0) throw new Error(`No widget "${wid}"`);
  const [w] = l.widgets.splice(at, 1);
  l.widgets.splice(Math.max(0, Math.min(position, l.widgets.length)), 0, w);
  replace(l);
}
// Puts the listed widgets first, in that order; any not listed keep their order after them.
export function setOrder(ids, sizes = {}) {
  const l = structuredClone(get());
  const byId = new Map(l.widgets.map((w) => [w.id, w]));
  const missing = (ids || []).filter((x) => !byId.has(x));
  if (missing.length) throw new Error(`No widget ${missing.map((m) => '"' + m + '"').join(', ')}. overview_get lists the ids.`);
  const seen = new Set(ids);
  l.widgets = [...ids.map((x) => byId.get(x)), ...l.widgets.filter((w) => !seen.has(w.id))];
  for (const [wid, sz] of Object.entries(sizes || {})) { const w = byId.get(wid); if (w && SIZES.includes(sz)) w.size = sz; }
  replace(l);
  return l.widgets.map((w) => `${w.id} (${w.size})`);
}
// Change part of a widget: title, size, some config keys, or find-and-replace edits in a custom widget's HTML.
export function updateWidget(wid, { title, size, config, html_edits } = {}) {
  const l = structuredClone(get());
  const w = l.widgets.find((x) => x.id === wid);
  if (!w) throw new Error(`No widget "${wid}"`);
  if (title != null) w.title = String(title);
  if (size != null) { if (!SIZES.includes(size)) throw new Error('size is full, main or side'); w.size = size; }
  if (config && typeof config === 'object') w.config = { ...w.config, ...config };
  for (const [n, e] of (html_edits || []).entries()) {
    if (w.type !== 'custom') throw new Error('html_edits only work on custom widgets');
    const old = String(e?.old ?? ''), hits = old ? w.config.html.split(old).length - 1 : 0;
    if (hits !== 1) throw new Error(`Edit ${n + 1}: the old text must appear exactly once in the HTML (found ${hits} times). Nothing was changed.`);
    w.config.html = w.config.html.replace(old, () => String(e.new ?? ''));
  }
  const at = l.widgets.indexOf(w);
  l.widgets[at] = cleanWidget(w);
  replace(l);
  return l.widgets[at];
}
// A thread started in a folder the Overview doesn't show yet gets a project card.
export function noteProject(cwd) {
  if (!cwd || get().widgets.some((w) => w.type === 'project' && path.resolve(w.config.path).toLowerCase() === path.resolve(cwd).toLowerCase())) return;
  putWidget({ type: 'project', title: path.basename(cwd), size: 'side', config: { path: cwd } });
}

// ---------- checks ----------
let state = readJson(file('checks-state.json'), {});
const pages = new Map();   // url -> { at, data, error }
const custom = new Map();  // url -> { at, value, error }
const today = () => new Date().toISOString().slice(0, 10);

function httpCheck(k) {
  const t0 = Date.now();
  return fetch(k.target, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(15000), cache: 'no-store' }).then(async (r) => {
    const ms = Date.now() - t0;
    if (k.expect ? r.status !== k.expect : r.status >= 400) return { status: 'down', ms, msg: `HTTP ${r.status}` };
    if (k.contains && !(await r.text()).includes(k.contains)) return { status: 'down', ms, msg: `missing "${k.contains}"` };
    return { status: k.slowMs && ms > k.slowMs ? 'degraded' : 'up', ms, msg: k.slowMs && ms > k.slowMs ? `slow (${ms} ms)` : '' };
  }, (e) => ({ status: 'down', ms: Date.now() - t0, msg: e.name === 'TimeoutError' ? 'timed out' : String(e.cause?.code || e.message) }));
}
function tcpCheck(k) {
  const [host, port] = [k.target.slice(0, k.target.lastIndexOf(':')), Number(k.target.slice(k.target.lastIndexOf(':') + 1))];
  const t0 = Date.now();
  return new Promise((res) => {
    const s = net.connect({ host, port, timeout: 8000 });
    const done = (r) => { s.destroy(); res({ ms: Date.now() - t0, ...r }); };
    s.once('connect', () => done({ status: 'up', msg: '' }));
    s.once('timeout', () => done({ status: 'down', msg: 'timed out' }));
    s.once('error', (e) => done({ status: 'down', msg: e.code || e.message }));
  });
}
function pingCheck(k) {
  const t0 = Date.now();
  const args = process.platform === 'win32' ? ['-n', '1', '-w', '4000', k.target] : ['-c', '1', '-W', '4', k.target];
  return new Promise((res) => execFile('ping', args, { windowsHide: true, timeout: 8000 }, (err, out) => {
    const m = /time[=<]\s*(\d+)/i.exec(out || '');
    res(err || !m ? { status: 'down', ms: Date.now() - t0, msg: 'no reply' } : { status: 'up', ms: Number(m[1]), msg: '' });
  }));
}
async function runCheck(wid, k) {
  const r = await (k.kind === 'tcp' ? tcpCheck(k) : k.kind === 'ping' ? pingCheck(k) : httpCheck(k));
  const key = `${wid}:${k.id}`;
  const s = (state[key] ||= { days: {} });
  if (s.status !== r.status) s.since = Date.now();
  Object.assign(s, r, { at: Date.now() });
  const d = (s.days[today()] ||= [0, 0]);
  d[1]++; if (r.status !== 'down') d[0]++;
  for (const day of Object.keys(s.days).sort().slice(0, -31)) delete s.days[day];
  s.recent = [...(s.recent || []), r.ms].slice(-40);
  return s;
}

function normalizePage(j, url, format) {
  const fmt = format && format !== 'auto' ? format : j?.categories ? 'ike' : j?.components && j?.page ? 'statuspage' : 'ike';
  if (fmt === 'ike') return { format: 'ike', name: j.name || '', lastRun: j.lastRun || Date.now(), categories: j.categories || [], incidents: j.incidents || [] };
  const MAP = { operational: 'up', degraded_performance: 'degraded', partial_outage: 'degraded', major_outage: 'down', under_maintenance: 'maintenance' };
  const groups = new Map();
  for (const c of j.components || []) {
    if (c.group) continue;
    const gid = c.group_id || 'all';
    if (!groups.has(gid)) groups.set(gid, { id: gid, name: (j.components.find((g) => g.id === gid)?.name) || j.page?.name || 'Services', components: [] });
    groups.get(gid).components.push({ id: c.id, name: c.name, status: MAP[c.status] || 'up', msg: MAP[c.status] && MAP[c.status] !== 'up' ? c.status.replace(/_/g, ' ') : '' });
  }
  const cats = [...groups.values()].map((g) => ({ ...g, status: g.components.some((c) => c.status === 'down') ? 'down' : g.components.some((c) => c.status === 'degraded') ? 'degraded' : 'up' }));
  return { format: 'statuspage', name: j.page?.name || '', lastRun: Date.parse(j.page?.updated_at) || Date.now(), categories: cats,
    incidents: (j.incidents || []).map((i) => ({ id: i.id, name: i.name, start: Date.parse(i.created_at), end: i.resolved_at ? Date.parse(i.resolved_at) : null, msg: i.status, category: '' })) };
}
async function pullPage(url, format) {
  const old = pages.get(url);
  if (old && Date.now() - old.at < 50000) return old;
  try {
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000), cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    pages.set(url, { at: Date.now(), data: normalizePage(await r.json(), url, format), error: '' });
  } catch (e) { pages.set(url, { at: Date.now(), data: old?.data || null, error: String(e.message || e) }); }
  return pages.get(url);
}
async function pullCustom(d) {
  const old = custom.get(d.url);
  if (old && Date.now() - old.at < d.every * 1000) return;
  try {
    const r = await fetch(d.url, { headers: UA, signal: AbortSignal.timeout(15000) });
    const text = (await r.text()).slice(0, 1_000_000);
    let value = text; try { value = JSON.parse(text); } catch {}
    custom.set(d.url, { at: Date.now(), value, error: r.ok ? '' : 'HTTP ' + r.status });
  } catch (e) { custom.set(d.url, { at: Date.now(), value: old?.value ?? null, error: String(e.message || e) }); }
}

let polling = false, soonT = null;
export async function poll() {
  if (polling) return;
  polling = true;
  try {
    const jobs = [];
    for (const w of get().widgets) {
      if (w.type === 'checks') for (const k of w.config.checks) {
        const s = state[`${w.id}:${k.id}`];
        if (!s?.at || Date.now() - s.at >= k.every * 1000 - 2000) jobs.push(runCheck(w.id, k));
      }
      if (w.type === 'statuspage' || w.type === 'incidents') jobs.push(pullPage(w.config.url, w.config.format));
      if (w.type === 'custom') for (const d of w.config.data) jobs.push(pullCustom(d));
    }
    await Promise.allSettled(jobs);
    const keep = new Set(get().widgets.flatMap((w) => (w.type === 'checks' ? w.config.checks.map((k) => `${w.id}:${k.id}`) : [])));
    for (const k of Object.keys(state)) if (!keep.has(k)) delete state[k];
    writeJson(file('checks-state.json'), state);
    events.emit('data', data());
  } finally { polling = false; }
}
function pollSoon() { clearTimeout(soonT); soonT = setTimeout(() => poll().catch(() => {}), 400); }
export function start() { poll().catch(() => {}); setInterval(() => poll().catch(() => {}), 30000); }

// What the page draws from.
export function data() {
  const out = { checks: {}, pages: {}, custom: {} };
  for (const [k, v] of Object.entries(state)) out.checks[k] = { status: v.status, ms: v.ms, msg: v.msg, at: v.at, since: v.since, days: v.days, recent: v.recent };
  for (const [u, v] of pages) out.pages[u] = v;
  out.components = components();
  for (const w of get().widgets) if (w.type === 'custom') out.custom[w.id] = Object.fromEntries(w.config.data.map((d) => [d.key, custom.get(d.url)?.value ?? null]));
  return out;
}

// Every service the Overview watches, flat, for popups, the tray and agents.
export function components() {
  const out = [];
  for (const w of get().widgets) {
    if (w.type === 'checks') for (const k of w.config.checks) {
      const s = state[`${w.id}:${k.id}`];
      if (s?.status) out.push({ id: `check:${w.id}:${k.id}`, name: k.name, status: s.status, msg: s.msg, cat: w.title || 'Checks', ms: s.ms });
    }
    if (w.type === 'statuspage') {
      const p = pages.get(w.config.url)?.data;
      for (const c of p?.categories || []) for (const comp of c.components || [])
        out.push({ id: comp.id, name: comp.name, status: comp.status, msg: comp.msg, cat: c.name, ms: comp.ms, link: w.config.link && p.format === 'ike' ? w.config.link + '?s=' + encodeURIComponent(comp.id) : w.config.link });
    }
  }
  return out;
}
export function greetingName(account) {
  return get().greetingName || account?.user?.display_name || (() => { try { return os.userInfo().username; } catch { return ''; } })() || 'there';
}

// ---------- tools for agents ----------
const TYPE_LIST = Object.entries(TYPES).map(([k, v]) => `- ${k}: ${v}`).join('\n');
const PUT_DESC = `Add a widget to the user's Hearth Overview page, or replace one (same id). The Overview is a two-column page: size "full" spans the width, "main" goes in the wide left column, "side" in the narrow right one, in list order. Keep it tidy: group related checks into one "checks" widget, give widgets short titles, and update existing widgets instead of adding near-duplicates. Widget types:\n${TYPE_LIST}`;
export const TOOLS = [
  ['overview_get', 'Read the user\'s Overview page: every widget (id, type, title, size, config) in order, plus the live result of each status check and status page. Read it before changing the page.', {}, [], {}],
  ['overview_put_widget', PUT_DESC, {
    id: { type: 'string', description: 'Existing widget id to replace, or a new short id' },
    type: { type: 'string', enum: Object.keys(TYPES) }, title: { type: 'string' }, size: { type: 'string', enum: SIZES },
    position: { type: 'integer', description: 'Optional place in the list (0 = top)' }, config: { type: 'object', description: 'See the type list' },
  }, ['type', 'config'], { id: z.string().optional(), type: z.enum(Object.keys(TYPES)), title: z.string().optional(), size: z.enum(SIZES).optional(), position: z.number().int().optional(), config: z.record(z.string(), z.any()) }],
  ['overview_remove_widget', 'Remove a widget from the Overview by id.', { id: { type: 'string' } }, ['id'], { id: z.string() }],
  ['overview_move_widget', 'Move an Overview widget to another place in the list (0 = top).', { id: { type: 'string' }, position: { type: 'integer' } }, ['id', 'position'], { id: z.string(), position: z.number().int() }],
  ['overview_set_order', 'Put the Overview in a new order in one call: ids listed top to bottom (any not listed stay after them, in their order). Optional sizes: { id: "full" | "main" | "side" } changes sizes at the same time.', { ids: { type: 'array', items: { type: 'string' } }, sizes: { type: 'object', description: 'Optional { widgetId: size }' } }, ['ids'], { ids: z.array(z.string()), sizes: z.record(z.string(), z.enum(SIZES)).optional() }],
  ['overview_update_widget', 'Change part of one widget without resending it: title, size, some config keys (merged into the existing config), and/or html_edits for a custom widget: [{ old, new }], each old text must appear exactly once in its HTML. All or nothing.', { id: { type: 'string' }, title: { type: 'string' }, size: { type: 'string', enum: SIZES }, config: { type: 'object', description: 'Keys to change; the rest stay' }, html_edits: { type: 'array', items: { type: 'object', properties: { old: { type: 'string' }, new: { type: 'string' } }, required: ['old', 'new'] } } }, ['id'], { id: z.string(), title: z.string().optional(), size: z.enum(SIZES).optional(), config: z.record(z.string(), z.any()).optional(), html_edits: z.array(z.object({ old: z.string(), new: z.string() })).optional() }],
  ['overview_check_now', 'Run every status check and pull every status page on the Overview right now, and return the results (use after adding checks to see if they work).', {}, [], {}],
];
export const RUN = {
  overview_get: async () => ({ widgets: get().widgets, live: components().map(({ id: cid, name, status, msg, cat, ms }) => ({ id: cid, name, status, msg, group: cat, ms })) }),
  overview_put_widget: async (i) => { const w = putWidget({ id: i.id, type: i.type, title: i.title, size: i.size, config: i.config }, i.position); return `Saved widget "${w.id}" (${w.type}). The Overview updates by itself.`; },
  overview_remove_widget: async (i) => { removeWidget(i.id); return `Removed "${i.id}".`; },
  overview_move_widget: async (i) => { moveWidget(i.id, i.position); return `Moved "${i.id}" to ${i.position}.`; },
  overview_set_order: async (i) => `New order: ${setOrder(i.ids, i.sizes).join(', ')}`,
  overview_update_widget: async (i) => { const w = updateWidget(i.id, i); return `Updated "${w.id}" (${w.type}, ${w.size}).`; },
  overview_check_now: async () => {
    for (const k of Object.keys(state)) state[k].at = 0;
    for (const v of pages.values()) v.at = 0;
    await poll();
    const pageErrors = [...pages.entries()].filter(([, v]) => v.error).map(([u, v]) => ({ url: u, error: v.error }));
    return { results: components().map(({ name, status, msg, cat, ms }) => ({ name, group: cat, status, msg, ms })), ...(pageErrors.length ? { status_page_errors: pageErrors } : {}) };
  },
};
