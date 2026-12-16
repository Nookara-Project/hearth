// Tools the app gives its own agents: subagents on any provider, and a usage
// report so an agent can pick a provider by cost and remaining limits.
// Also keeps a small per-month usage ledger (userData/usage.json).
import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import * as store from './store.js';
import { PROVIDERS, rateLimits, setChecklist } from './threads.js';
import * as claudeCode from './providers/claude-code.js';
import * as codex from './providers/codex.js';
import * as builtin from './browser.js';
import { KEY_HELP } from './browser-keys.js';
import { overviewShot } from './overview-shot.js';
import * as dashboard from './dashboard.js';
import * as pageview from './pageview.js';
import * as noki from './noki.js';
import { SESSION_TOOLS, sessionHandlers } from './session-tools.js';
import { MEMORY_TOOLS, memoryHandlers } from './recall.js';
import * as mockup from './mockup.js';
const browser = builtin; // the built-in Hearth Browser

const KEY_FOR = { anthropic: 'anthropic', openai: 'openai', openrouter: 'openrouter', nkai: 'nkai' };
const OPEN_MODEL = new Set(['openai', 'openrouter', 'nkai']); // any model name is fine there
// Anthropic API list prices, $ per million tokens (input, output).
const PRICE = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5], 'claude-fable-5-2': [8, 40] };
const HOW = {
  'claude-code': 'Claude subscription (flat, until its 5-hour / weekly limits)',
  codex: 'ChatGPT subscription (flat, until its limits)',
  anthropic: 'Anthropic API key, paid per token',
  openai: 'OpenAI API key, paid per token',
  openrouter: 'OpenRouter key, paid per token',
  noki: 'Noki (ai.nookara.cc) on the user\'s Nookara account: free, counted in Noki units against its 5-hour / weekly limits; small local models (Pro unlocks bigger ones)',
  nkai: 'Ollama on the user\'s own server (Settings > Providers), free but usually small models',
};

// ---------- ledger ----------
const ledgerFile = () => path.join(app.getPath('userData'), 'usage.json');
const month = () => new Date().toISOString().slice(0, 7);
function readLedger() { try { return JSON.parse(fs.readFileSync(ledgerFile(), 'utf8')); } catch { return {}; } }

export function record(provider, model, done) {
  if (!done) return;
  const all = readLedger();
  const m = (all[month()] ||= {});
  const p = (m[provider] ||= { turns: 0, input: 0, output: 0, cost: 0, subValue: 0 });
  p.turns++;
  const u = done.usage || {};
  const inTok = (u.input_tokens ?? u.prompt_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  const outTok = u.output_tokens ?? u.completion_tokens ?? 0;
  p.input += inTok; p.output += outTok;
  if (provider === 'claude-code') p.subValue += done.cost || 0;   // what it would have cost on the API
  else if (provider === 'anthropic' && PRICE[model]) p.cost += (inTok * PRICE[model][0] + outTok * PRICE[model][1]) / 1e6;
  for (const k of Object.keys(all).sort().slice(0, -13)) delete all[k];
  fs.writeFileSync(ledgerFile(), JSON.stringify(all, null, 1));
}

// ---------- availability + usage ----------
let codexCache = { at: 0, v: null };
// Ollama counts as set up only when its server really answers (the one in Settings, or this PC's own),
// and the model dropdown lists what that server actually has, not a fixed list.
const ollama = { at: 0, ready: false, why: 'checking for Ollama...', base: '', running: null };
const OLLAMA_LOCAL = 'http://localhost:11434/v1';
export function refreshOllama(maxAge = 0) {
  const base = String(store.getSettings().ollamaUrl || OLLAMA_LOCAL).trim().replace(/\/+$/, '');
  if (ollama.running) return ollama.running;
  if (base === ollama.base && Date.now() - ollama.at < maxAge) return Promise.resolve(ollama);
  const key = store.getSecret(KEY_FOR.nkai);
  ollama.running = (async () => {
    let ready = false, why = '', models = [];
    try {
      const r = await fetch(base + '/models', { signal: AbortSignal.timeout(2500), headers: { 'User-Agent': 'Hearth', ...(key ? { Authorization: 'Bearer ' + key } : {}) } });
      if (r.status === 401 || r.status === 403) why = 'the Ollama server at ' + base + ' wants a key (Settings > Providers)';
      else if (!r.ok) why = 'the Ollama server at ' + base + ' answered HTTP ' + r.status;
      else {
        const d = await r.json();
        models = (d.data || d.models || []).map((m) => String(m.id || m.name || '')).filter((id) => id && !/embed/i.test(id)).sort();
        ready = models.length > 0;
        if (!ready) why = 'Ollama is running but has no models yet (ollama pull qwen3:8b)';
      }
    } catch {
      why = base === OLLAMA_LOCAL ? 'Ollama isn\'t running on this PC' : 'no answer from the Ollama server at ' + base;
    }
    // the dropdown reads this same array (PROVIDERS.nkai.models), so update it in place
    const list = PROVIDERS.nkai.models;
    if (ready) list.splice(0, list.length, ...models.map((id) => ({ id, label: id.replace(/:latest$/, '').replace(':', ' ') })));
    Object.assign(ollama, { at: Date.now(), ready, why, base, running: null });
    return ollama;
  })();
  return ollama.running;
}
setTimeout(() => refreshOllama().catch(() => {}), 1500);
setInterval(() => refreshOllama().catch(() => {}), 5 * 60000).unref?.();
export function availability() {
  const out = {};
  for (const id of Object.keys(PROVIDERS)) {
    if (id === 'claude-code') { const d = claudeCode.detect(); out[id] = { ready: d.signedIn, why: d.signedIn ? '' : d.detail }; }
    else if (id === 'nkai') out[id] = { ready: ollama.ready, why: ollama.ready ? '' : ollama.why };
    else if (id === 'codex') {
      codexCache = { at: Date.now(), v: codex.detectNow() };
      const ok = codexCache.v.installed && codexCache.v.signedIn !== false;
      out[id] = { ready: ok, why: ok ? '' : codexCache.v.detail };
    } else if (id === 'noki') out[id] = noki.signedIn() ? { ready: true, why: '' } : { ready: false, why: 'not signed in to Nookara' };
    else out[id] = store.getSecret(KEY_FOR[id]) ? { ready: true, why: '' } : { ready: false, why: 'no API key in Settings' };
  }
  return out;
}

const pct = (x) => (typeof x === 'number' ? Math.round(x * 100) : null);
export function providerUsage() {
  const av = availability();
  const led = readLedger()[month()] || {};
  const w = rateLimits.claude?.unifiedWindows || {};
  return {
    claude_subscription_limits: rateLimits.claude ? {
      five_hour_used_percent: pct(w.five_hour?.utilization),
      weekly_used_percent: pct(w.seven_day?.utilization),
      five_hour_resets_at: w.five_hour?.resetsAt ?? w.five_hour?.resets_at ?? null,
      weekly_resets_at: w.seven_day?.resetsAt ?? w.seven_day?.resets_at ?? null,
      checked: new Date(rateLimits.claude.at).toISOString(),
    } : 'not seen yet (shows up after a Claude Code turn)',
    codex_limits: 'not reported by the Codex CLI',
    noki_limits: noki.lastUsage()?.pools ? Object.fromEntries(noki.lastUsage().pools.map((p) => [p.key, { used_units: p.used, limit_units: p.limit < 0 ? 'none' : p.limit, resets_at: p.resets_at }])) : 'not seen yet',
    providers: Object.entries(PROVIDERS).map(([id, p]) => {
      const l = led[id];
      return {
        id, label: p.label, billing: HOW[id], ready: av[id].ready, ...(av[id].why ? { not_ready_because: av[id].why } : {}),
        models: p.models.filter((m) => !m.locked).map((m) => m.id),
        this_month: l ? {
          turns: l.turns, input_tokens: l.input, output_tokens: l.output,
          ...(l.cost ? { spent_usd: Number(l.cost.toFixed(4)) } : {}),
          ...(l.subValue ? { api_equivalent_usd: Number(l.subValue.toFixed(4)) } : {}),
        } : { turns: 0 },
      };
    }),
  };
}

// ---------- subagents ----------
export async function runSubagent({ parent, provider, model, task, ask, getKey, signal, onRateLimit, onProgress }) {
  const p = PROVIDERS[provider];
  if (!p) throw new Error(`Unknown provider "${provider}". Use one of: ${Object.keys(PROVIDERS).join(', ')}`);
  const av = availability()[provider];
  if (!av.ready) throw new Error(`${p.label} can't be used: ${av.why}`);
  let m = model || (p.models.find((x) => !x.locked) || p.models[0]).id;
  if (!OPEN_MODEL.has(provider) && !p.models.some((x) => x.id === m)) throw new Error(`${p.label} has no model "${m}". Pick one of: ${p.models.map((x) => x.id).join(', ')}`);
  if (p.models.find((x) => x.id === m)?.locked) throw new Error(`${m} on ${p.label} is locked for this account${p.models.find((x) => x.id === m).needsPro ? ' (needs Nookara Pro)' : ''}. Pick another model.`);
  if (!String(task || '').trim()) throw new Error('Give the subagent a task');

  const t = { id: 'sub-' + crypto.randomUUID(), title: 'Subagent', cwd: parent.work ? path.join(parent.cwd, parent.work) : parent.cwd, provider, model: m, perm: parent.perm, status: 'working', events: [], state: {} };
  let tools = 0, done = null, err = '';
  const find = (id) => t.events.find((e) => e.id === id);
  const emit = {
    add(ev) {
      t.events.push(ev);
      if (ev.t === 'tool') { tools++; onProgress?.(`${p.label} · ${ev.name} ${ev.summary || ''}`.trim()); }
      if (ev.t === 'done') done = ev;
      if (ev.t === 'error') err = ev.text;
    },
    update(id, patch) { const ev = find(id); if (ev) Object.assign(ev, patch); },
    append(id, chunk) { const ev = find(id); if (ev) ev.text = (ev.text || '') + chunk; },
  };
  // Its risky steps ask in the parent thread, labelled so you know who's asking.
  const subAsk = (req, sig) => ask({ ...req, summary: `[subagent · ${p.label}] ${req.summary || ''}` }, sig);
  onProgress?.(`${p.label} · ${m} is working...`);
  await p.runner.run({ thread: t, text: task, emit, ask: subAsk, uid: () => crypto.randomUUID(), getKey, signal, onRateLimit });
  record(provider, m, done);
  const answer = t.events.filter((e) => e.t === 'text' && e.text).map((e) => e.text).at(-1) || '';
  if (!answer && err) throw new Error(`${p.label} subagent failed: ${err}`);
  return { provider: p.label, model: m, tool_calls: tools, answer: answer.slice(0, 30000), ...(err ? { error: err } : {}), ...(done?.cost ? { api_equivalent_usd: done.cost } : {}) };
}

const SUB_DESC = () => {
  const av = availability();
  const lines = Object.entries(PROVIDERS).map(([id, p]) =>
    `- ${id}: ${p.label}, ${HOW[id]}${av[id].ready ? '' : ' (NOT available: ' + av[id].why + ')'}. Models: ${p.models.map((m) => m.id).join(', ')}`);
  return `Hand a self-contained task to a subagent that runs on a provider and model you choose, in the same project folder with the same permissions. It sees none of this conversation, so put everything it needs in "task". Returns its final answer. Use it for parallel or side work, a second opinion from another model, or to save the Claude subscription by sending simple work to a cheaper or free provider. Call provider_usage first when cost or limits matter.\nProviders:\n${lines.join('\n')}`;
};
const USAGE_DESC = 'Show how much of the Claude subscription limits are used, which providers are set up, how each is billed, and what each has used this month in this app. Use it to choose a provider for a subagent.';

const B = 'The browser is a real Chromium browser with a saved session (cookies and logins stay), shared with the user. You work in your own tab, which glows while you use it. ';
const BROWSER_TOOLS = [
  ['browser_navigate', B + 'Open a URL (or search words), or a local file (a file:// link or a path like C:\\site\\index.html: it opens straight from disk, no web server needed). Returns the start of the page text and the numbered elements on screen (use browser_snapshot for the whole page).', { url: { type: 'string' } }, ['url'], { url: z.string() }],
  ['browser_snapshot', 'Read the whole current page: all of its text plus every numbered clickable / typeable element (* marks the ones on screen). Other browser tools only return what changed and what is on screen, to save context.', {}, [], {}],
  ['browser_click', 'Click element number "ref" (from the latest browser result). Returns what changed and the elements on screen now.', { ref: { type: 'integer' } }, ['ref'], { ref: z.number().int() }],
  ['browser_type', 'Type text into element number "ref" (replaces what is there). submit=true presses Enter after. Never works on password fields: ask the user to log in themselves (browser_show).', { ref: { type: 'integer' }, text: { type: 'string' }, submit: { type: 'boolean' } }, ['ref', 'text'], { ref: z.number().int(), text: z.string(), submit: z.boolean().optional() }],
  ['browser_scroll', 'Scroll the page: down, up, top or bottom.', { direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'] } }, ['direction'], { direction: z.enum(['down', 'up', 'top', 'bottom']) }],
  ['browser_back', 'Go back one page.', {}, [], {}],
  ['browser_show', 'Bring your browser tab to the front, for example so the user can log in or solve a check themselves. Say what you need them to do.', {}, [], {}],
  ['browser_press_key', 'Press a key in the page, e.g. Escape to close a popup or modal, Tab / Shift+Tab to move focus, arrows to move through a menu, Enter to confirm. Optional "ref" focuses that element first. Keys: ' + KEY_HELP + '.', { key: { type: 'string' }, ref: { type: 'integer' } }, ['key'], { key: z.string(), ref: z.number().int().optional() }],
  ['browser_find', 'Find elements on the whole page whose text, label or link matches "text" (not case sensitive), with their refs, so you can click "Sign in" straight away instead of scrolling and snapshotting. Also shows matching lines of page text.', { text: { type: 'string' } }, ['text'], { text: z.string() }],
  ['browser_wait_for', 'Wait until "text" appears on the page (or disappears, with gone=true), or with no text until the page settles (address and text stop changing). Use on apps that load after the page itself. timeout_s defaults to 10, at most 30.', { text: { type: 'string' }, gone: { type: 'boolean' }, timeout_s: { type: 'number' } }, [], { text: z.string().optional(), gone: z.boolean().optional(), timeout_s: z.number().optional() }],
  ['browser_select', 'Choose an option in a <select> dropdown, element "ref", by its text or value. For custom (non-select) menus, click the menu and then the option instead.', { ref: { type: 'integer' }, value: { type: 'string' } }, ['ref', 'value'], { ref: z.number().int(), value: z.string() }],
  ['browser_hover', 'Move the pointer over element "ref", for menus or tooltips that only open on hover.', { ref: { type: 'integer' } }, ['ref'], { ref: z.number().int() }],
  ['browser_tabs', 'List your own browser tabs (the ones you opened or worked in), with ids, titles and which one is current. The user\'s other tabs are private.', {}, [], {}],
  ['browser_new_tab', 'Open a new tab of your own (optionally at a URL) and work in it from now on.', { url: { type: 'string' } }, [], { url: z.string().optional() }],
  ['browser_switch_tab', 'Work in another of your own tabs (id from browser_tabs).', { id: { type: 'integer' } }, ['id'], { id: z.number().int() }],
  ['browser_close', 'Close one of your own tabs (id from browser_tabs; default: the current one). Close tabs you are done with.', { id: { type: 'integer' } }, [], { id: z.number().int().optional() }],
];
// The agent's own task list: shown as a card in the Code chat and in the working overlay.
const CHECKLIST_DESC = 'Keep a visible checklist of your plan for the user. Use it for ANY task with more than 2 steps: send the whole list first (items), then keep it current as you go. Each item is { content, status } where status is "pending", "in_progress" or "completed"; have exactly one step in_progress while you work on it. Either send items (the whole list, replaces the old one; send an empty list to clear it) or send advance: true to finish the step that is in progress and start the next one in a single call. Update it when a step finishes, when the plan changes, and tick the last step off before you give your final answer. The user watches it live, so write short, plain step names (under 60 characters). Skip it only for one-step questions.';
const CHECKLIST_TOOL = ['update_checklist', CHECKLIST_DESC,
  { items: { type: 'array', description: 'The whole list, in order.', items: { type: 'object', properties: { content: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] } }, required: ['content', 'status'] } }, advance: { type: 'boolean', description: 'Finish the in_progress step and start the next one.' } },
  [],
  { items: z.array(z.object({ content: z.string(), status: z.enum(['pending', 'in_progress', 'completed']) })).optional(), advance: z.boolean().optional() }];
const checklistText = (list) => {
  const done = list.filter((x) => x.status === 'completed').length;
  return list.length ? `Checklist (${done}/${list.length} done):\n` + list.map((x) => `${x.status === 'completed' ? '[x]' : x.status === 'in_progress' ? '[>]' : '[ ]'} ${x.content}`).join('\n') : 'Checklist cleared.';
};

// Matches on the whole page: refs + labels, plus a few lines of text.
async function findOnPage(q) {
  const want = String(q || '').trim().toLowerCase();
  if (!want) throw new Error('Say what to look for.');
  const snap = await browser.snapshot();
  if (snap?.error) return pageview.render(snap, 'short');
  const els = (snap.elements || []).filter((e) => `${e.label || ''} ${e.href || ''} ${e.kind || ''}`.toLowerCase().includes(want)).slice(0, 25);
  const lines = String(snap.text || '').split('\n').map((l) => l.trim()).filter((l) => l && l.toLowerCase().includes(want)).slice(0, 8);
  if (!els.length && !lines.length) return `Nothing on ${snap.url} matches "${q}". (${(snap.elements || []).length} elements checked.)`;
  return [`On ${snap.title || snap.url}:`,
    ...(els.length ? ['Elements:', ...els.map((e) => `[${e.ref}]${e.inView ? '*' : ''} ${e.kind}: ${e.label || ''}${e.href ? ' -> ' + e.href : ''}${e.disabled ? ' (disabled)' : ''}`)] : ['No clickable or typeable element matches.']),
    ...(lines.length ? ['Text:', ...lines.map((l) => '  ' + l.slice(0, 200))] : []),
    '(* = on screen now; click or type by ref)'].join('\n');
}
async function waitFor(i) {
  const until = Date.now() + Math.min(30, Math.max(1, Number(i.timeout_s) || 10)) * 1000;
  const want = String(i.text || '').trim().toLowerCase();
  let prev = null, stable = 0, snap;
  for (;;) {
    snap = await browser.snapshot();
    const hay = `${snap?.title || ''} ${snap?.text || ''} ${(snap?.elements || []).map((e) => e.label).join(' ')}`.toLowerCase(); // the tab title counts too
    if (want) { if (hay.includes(want) !== !!i.gone) return `${i.gone ? 'Gone' : 'Found'}: "${i.text}".\n` + pageview.render(snap, 'short'); }
    else {
      const sig = `${snap?.url}|${(snap?.text || '').length}|${(snap?.elements || []).length}`;
      stable = sig === prev ? stable + 1 : 0; prev = sig;
      if (stable >= 2) return 'The page has settled.\n' + pageview.render(snap, 'short');
    }
    if (Date.now() > until) return (want ? `Gave up waiting for "${i.text}" to ${i.gone ? 'go away' : 'appear'}.` : 'The page kept changing.') + '\n' + pageview.render(snap, 'short');
    await new Promise((r) => setTimeout(r, 600));
  }
}
const BROWSER_RUN = {
  browser_navigate: async (i) => pageview.render(await browser.navigate(i.url), 'short'),
  browser_snapshot: async () => pageview.render(await browser.snapshot(), 'full'),
  browser_click: async (i) => pageview.render(await browser.click(i.ref), 'short'),
  browser_type: async (i) => pageview.render(await browser.type(i.ref, i.text, i.submit), 'short'),
  browser_scroll: async (i) => pageview.render(await browser.scroll(i.direction), 'short'),
  browser_back: async () => pageview.render(await browser.back(), 'short'),
  browser_show: async () => { await browser.show(); return 'The Hearth Browser window is in front now.'; },
  browser_press_key: async (i) => pageview.render(await browser.pressKey(i.key, i.ref), 'short'),
  browser_find: async (i) => findOnPage(i.text),
  browser_wait_for: async (i) => waitFor(i),
  browser_select: async (i) => { const s = await browser.selectOption(i.ref, i.value); return (s?.picked ? `Chose "${s.picked}".\n` : '') + pageview.render(s, 'short'); },
  browser_hover: async (i) => pageview.render(await browser.hover(i.ref), 'short'),
  browser_tabs: async () => { const t = await browser.listTabs(); return t.length ? t.map((x) => `${x.current ? '> ' : '  '}${x.id}: ${x.title || '(no title)'} - ${x.url}`).join('\n') : 'You have no tabs yet. browser_new_tab or browser_navigate opens one.'; },
  browser_new_tab: async (i) => pageview.render(await browser.openTab(i.url), 'short'),
  browser_switch_tab: async (i) => pageview.render(await browser.switchTab(i.id), 'short'),
  browser_close: async (i) => { const r = await browser.closeOwnTab(i.id); return `Closed tab ${r.closed}.` + (r.tabs.length ? ' Your tabs now:\n' + r.tabs.map((x) => `${x.current ? '> ' : '  '}${x.id}: ${x.title || '(no title)'}`).join('\n') : ' You have no other tabs.'); },
};
// Clicking and typing on websites can do real things (buy, post, delete), so they ask unless the thread has full access.
export const ASKING_BROWSER_TOOLS = ['browser_click', 'browser_type', 'browser_press_key', 'browser_select'];

// Thread tools: move the working folder, hand the user a file.
const WORK_DESC = 'Change this thread\'s working folder to a subfolder of the project (for example one you just made for the work), or back to the project root with folder ".". Hearth\'s git info, file list and diff follow it, and your next steps should run there (cd into it for shell commands). Only folders inside the project root work; the path can be relative to the root or absolute.';
const ATTACH_DESC = 'Show the user a file in the chat: pictures (png, jpg, gif, webp, svg) show full size, anything else as a file card they can open. Use it to hand over results: a screenshot you took and saved, an image you made, a PDF or zip you built. The path is relative to the working folder or absolute; the file must exist.';
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
async function attachFile(ctx, input) {
  const t = ctx.thread;
  const base = t.work ? path.join(t.cwd, t.work) : t.cwd;
  const file = path.resolve(base || '.', String(input.path || ''));
  let st;
  try { st = await fs.promises.stat(file); } catch { throw new Error(`There's no file at ${file}`); }
  if (!st.isFile()) throw new Error(`${file} is a folder; attach files one by one`);
  const kind = IMAGE_EXT.test(file) ? 'image' : 'file';
  ctx.emit?.add({ t: 'attach', id: ctx.uid ? ctx.uid() : crypto.randomUUID(), path: file, name: path.basename(file), size: st.size, kind, caption: input.caption ? String(input.caption).slice(0, 300) : '' });
  return `Attached ${path.basename(file)} (${kind === 'image' ? 'shown as a picture' : 'shown as a file card'}).`;
}

// show_mockup: a live HTML preview card in the chat; the same id again updates it in place.
async function showMockup(ctx, input) {
  if (!ctx.emit) throw new Error('Only the main agent of a session can show mockups; describe the design in your answer instead.');
  const html = typeof input.html === 'string' ? input.html : '';
  if (!html.trim()) throw new Error('html is empty: give the mockup\'s HTML (a fragment or a whole document).');
  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes > mockup.MAX_BYTES) throw new Error(`That mockup is ${Math.round(bytes / 1024)} KB; the limit is ${mockup.MAX_BYTES / 1024} KB. Make it smaller: shorter content, smaller or fewer data: images, SVG instead of pictures.`);
  const title = String(input.title || '').trim().slice(0, 120) || 'Mockup';
  if (input.id) {
    const ev = (ctx.thread.events || []).find((e) => e.t === 'mockup' && e.id === String(input.id));
    if (!ev) throw new Error(`There is no mockup with id ${input.id} in this session. Leave id out to make a new one.`);
    const v = (ev.v || 1) + 1;
    ctx.emit.update(ev.id, { t: 'mockup', title, html, v, at: Date.now() });
    return `Updated mockup "${title}" in place (id ${ev.id}, version ${v}).`;
  }
  const id = ctx.uid ? ctx.uid() : crypto.randomUUID();
  ctx.emit.add({ t: 'mockup', id, title, html, v: 1, at: Date.now() });
  return `Showing mockup "${title}" in the chat. Its id is ${id}: call show_mockup with this id and the full new html to update it in place.`;
}

const ASK_DESC = 'Ask the user 1-4 multiple-choice questions as a card in the chat, and wait for the answers. Use it when you are blocked on a decision only they can make (an approach, a name, which of several options), not for things you can find out or sensibly default. Each question has 2-4 options (label + a short description); the user can always type their own answer instead, so do not add an "Other" option. Returns the answers.';
const MOCKUP_PROPS = {
  title: { type: 'string', description: 'Short name shown on the card, like "Settings page, option B".' },
  html: { type: 'string', description: 'The whole mockup: an HTML fragment or a full document, everything inline (no network).' },
  id: { type: 'string', description: 'Optional: the id an earlier show_mockup returned, to update that mockup in place.' },
};
// For the built-in agent (Anthropic API / OpenAI-style runners): JSON-schema defs + handlers.
export function builtinDefs() {
  return [
    { name: 'run_subagent', description: SUB_DESC(), schema: { type: 'object', properties: {
      provider: { type: 'string', enum: Object.keys(PROVIDERS) },
      model: { type: 'string', description: 'Optional. Defaults to the provider\'s first model.' },
      task: { type: 'string', description: 'The full task, with all context the subagent needs.' } }, required: ['provider', 'task'] } },
    { name: 'provider_usage', description: USAGE_DESC, schema: { type: 'object', properties: {} } },
    { name: 'ask_user', description: ASK_DESC, schema: { type: 'object', properties: { questions: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'object', properties: {
      question: { type: 'string', description: 'The full question, ending with a question mark.' },
      header: { type: 'string', description: 'A very short label (max 12 characters).' },
      multiSelect: { type: 'boolean', description: 'true if more than one option may be picked.' },
      options: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'object', properties: { label: { type: 'string' }, description: { type: 'string' } }, required: ['label', 'description'] } },
    }, required: ['question', 'header', 'options'] } } }, required: ['questions'] } },
    { name: 'set_working_folder', description: WORK_DESC, schema: { type: 'object', properties: { folder: { type: 'string' } }, required: ['folder'] } },
    { name: 'attach_file', description: ATTACH_DESC, schema: { type: 'object', properties: { path: { type: 'string' }, caption: { type: 'string', description: 'Optional short line shown under it.' } }, required: ['path'] } },
    { name: 'show_mockup', description: mockup.DESC, schema: { type: 'object', properties: MOCKUP_PROPS, required: ['title', 'html'] } },
    ...[CHECKLIST_TOOL, ...SESSION_TOOLS, ...MEMORY_TOOLS, ...BROWSER_TOOLS].map(([name, description, properties, required]) => ({ name, description, schema: { type: 'object', properties, required } })),
    ...dashboard.TOOLS.map(([name, description, properties, required]) => ({ name, description, schema: { type: 'object', properties, required } })),
  ];
}

// The tools every top-level thread gets. ctx = { thread, ask, getKey, signal, onRateLimit }.
export function makeAgentTools(ctx) {
  const handlers = {
    run_subagent: async (input, onProgress) => runSubagent({ parent: ctx.thread, provider: input.provider, model: input.model, task: input.task,
      ask: ctx.ask, getKey: ctx.getKey, signal: ctx.signal, onRateLimit: ctx.onRateLimit, onProgress }),
    provider_usage: async () => providerUsage(),
    ask_user: async (input) => {
      if (!ctx.askQuestion) throw new Error('Subagents can\'t ask the user: return what you need decided in your answer instead.');
      const a = await ctx.askQuestion(input.questions, ctx.signal);
      if (!a) return 'The user closed the question without answering. Carry on with your best judgement, or ask in plain text.';
      return Object.entries(a).map(([q, v]) => `${q}\n-> ${v}`).join('\n\n');
    },
    set_working_folder: async (input) => {
      if (!ctx.setWork) throw new Error('Subagents keep their parent\'s folder');
      const r = await ctx.setWork(input.folder);
      return r.work ? `Working folder is now ${r.dir}. Run your commands from there (cd "${r.dir}").` : `Back at the project root: ${r.dir}.`;
    },
    attach_file: async (input) => attachFile(ctx, input),
    show_mockup: async (input) => showMockup(ctx, input),
    update_checklist: async (input) => checklistText(setChecklist(ctx.thread.id, { items: input.items, advance: input.advance === true })),
    ...sessionHandlers(ctx),
    ...memoryHandlers(),
    ...BROWSER_RUN,
    ...dashboard.RUN,
  };
  const asText = (v) => (typeof v === 'string' ? v : JSON.stringify(v, null, 1));
  return {
    defs: builtinDefs(),
    has: (name) => name in handlers,
    // Returns { ok, text } like tools.runTool.
    async run(name, input, onProgress) {
      try { return { ok: true, text: asText(await handlers[name](input || {}, onProgress)) }; }
      catch (e) { return { ok: false, text: String(e?.message || e) }; }
    },
    // Same tools as an in-process MCP server for the Claude Agent SDK.
    mcp() {
      const wrap = (name) => async (args) => {
        const r = await this.run(name, args);
        return { content: [{ type: 'text', text: r.text }], isError: !r.ok };
      };
      return createSdkMcpServer({
        name: 'ike', version: '0.1.0', alwaysLoad: true, timeout: 60 * 60 * 1000,
        tools: [
          tool('run_subagent', SUB_DESC(), { provider: z.enum(Object.keys(PROVIDERS)), model: z.string().optional(), task: z.string() }, wrap('run_subagent')),
          tool('provider_usage', USAGE_DESC, {}, wrap('provider_usage')),
          tool('set_working_folder', WORK_DESC, { folder: z.string() }, wrap('set_working_folder')),
          tool('attach_file', ATTACH_DESC, { path: z.string(), caption: z.string().optional() }, wrap('attach_file')),
          tool('show_mockup', mockup.DESC, { title: z.string().describe(MOCKUP_PROPS.title.description), html: z.string().describe(MOCKUP_PROPS.html.description), id: z.string().optional().describe(MOCKUP_PROPS.id.description) }, wrap('show_mockup')),
          ...[CHECKLIST_TOOL, ...SESSION_TOOLS, ...MEMORY_TOOLS, ...BROWSER_TOOLS].map(([name, desc, , , shape]) => tool(name, desc, shape, wrap(name))),
          ...dashboard.TOOLS.map(([name, desc, , , shape]) => tool(name, desc, shape, wrap(name))),
          tool('overview_screenshot', 'See the user\'s Overview page as a picture (drawn off-screen at desktop width, the whole page top to bottom), to check a layout you built.', {}, async () => {
            try { const r = await overviewShot(); return { content: [{ type: 'image', data: r.jpeg, mimeType: 'image/jpeg' }, ...(r.cut ? [{ type: 'text', text: 'The page is taller than 4000 px; the picture stops there.' }] : [])] }; }
            catch (e) { return { content: [{ type: 'text', text: String(e.message || e) }], isError: true }; }
          }),
          tool('browser_screenshot', 'Take a screenshot of the browser page (to see layout, images or anything the text misses).', {}, async () => {
            try { return { content: [{ type: 'image', data: await browser.screenshot(), mimeType: 'image/jpeg' }] }; }
            catch (e) { return { content: [{ type: 'text', text: String(e.message || e) }], isError: true }; }
          }),
        ],
      });
    },
  };
}
