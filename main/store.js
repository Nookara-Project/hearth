// Settings, threads and secrets, all kept in the app's userData folder.
// Secrets (API keys) are encrypted with Electron safeStorage (Windows DPAPI),
// never sent to the renderer: it only learns whether a key is set.
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = () => app.getPath('userData');
const threadsDir = () => path.join(dir(), 'threads');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}

export const DEFAULT_SETTINGS = {
  accent: '#9d8ad1',
  analytics: true,              // anonymous usage stats (Settings > Privacy)
  crashReports: true,           // crash reports (Settings > Privacy)
  defaultProvider: 'claude-code',
  defaultModel: 'claude-opus-5-5',
  defaultPerm: 'supervised',
  defaultEffort: 'high',
  defaultFolder: '',            // '' = the folder you used last
  autoCompactAt: 0,             // compact a thread once its context passes this many tokens; 0 = only the provider's own
  projects: [],                 // [{ path, name }]
  ollamaUrl: 'http://localhost:11434/v1',
  limitFallback: 'ask',         // what to do when the Claude sub is out: ask | codex | api
  accentSource: 'nookara',      // nookara = follow the live accent on the signed-in user's Nookara profile | custom
  nookaraUser: '',              // filled in when you sign in with Nookara
  liveAccent: '',               // last colour read from Nookara
  wallpaper: true,
  wallpaperStyle: 'ribbons',    // ribbons = blurred dark ribbons | pride = light paper with flag stripes (and a light palette)
  prideFlag: 'soft',            // soft | progress | rainbow | trans | lesbian | bi | pan | nonbinary | ace
  launcherKey: 'Alt+Space', // global hotkey for the quick-prompt box
  launcherModel: 'claude-haiku-5-5',
  threadsOlderDays: 3,          // Code thread list: threads untouched this many days fold into "Older"
  rightPane: 'auto',            // Code side panel: auto (only with a diff or commands) | open | closed
  cloudMemories: null,          // Cloud Memories: null = not asked yet (a popup asks once signed in), true = synced to the Nookara account, false = this device only
  cloudClaudeMemories: true,    // with Cloud Memories, also share what Claude Code remembers on this device
  remoteControl: false,         // Settings > Remote control: lets ai.nookara.cc (signed in as you) drive threads on this PC. Off until you turn it on; never synced.
  remoteUser: '',               // the Nookara account that turned it on (a different account starts with it off)
  remotePrompted: false,        // the one-time offer after sign-in was answered
  remoteLastAt: 0,              // last time the website did something here
  remoteDeviceId: '',           // this install's id on the relay
  closeToTray: true,
  setupDone: false,
  autoProjectCards: true,      // a thread in a new folder adds a project card to the Overview            // closing the window keeps the app (and its popups) running
  overlayCorner: 'top-right',   // Settings > Notifications > Working overlay: off | top-left | top-right | bottom-left | bottom-right
  overlayHideFocused: true,      // ...and hide it while Hearth itself is the active window
  notify: {
    enabled: true,
    sound: true,
    whenFocused: true,          // also pop up while Hearth is the active window
    seconds: 8,
    pausedUntil: 0,
    quiet: { on: false, from: '23:00', to: '08:00', letDownThrough: true },
    mutedServices: [],          // Ike Status component ids
    kinds: {
      serviceDown: true, serviceUp: true, degraded: true, maintenance: false,
      codeNeedsYou: true, codeDone: true, codeError: true,
    },
  },
};

// Last known Claude subscription limits, so the usage ring survives a restart.
export const loadLimits = () => readJson(path.join(dir(), 'ratelimits.json'), {});
export const saveLimits = (v) => writeJson(path.join(dir(), 'ratelimits.json'), v);
export function rawSettings() { return readJson(path.join(dir(), 'settings.json'), null); }
export function getSettings() {
  const s = { ...DEFAULT_SETTINGS, ...readJson(path.join(dir(), 'settings.json'), {}) };
  const n = s.notify || {};
  s.notify = { ...DEFAULT_SETTINGS.notify, ...n,
    quiet: { ...DEFAULT_SETTINGS.notify.quiet, ...n.quiet },
    kinds: { ...DEFAULT_SETTINGS.notify.kinds, ...n.kinds } };
  return s;
}
export function setSettings(patch) {
  const next = { ...getSettings(), ...patch };
  delete next.secrets;
  writeJson(path.join(dir(), 'settings.json'), next);
  return next;
}

// ---- secrets ----
const SECRET_NAMES = ['anthropic', 'openai', 'openrouter', 'nkai', 'claudeToken'];
const secretsFile = () => path.join(dir(), 'secrets.json');

export function setSecret(name, value) {
  if (!SECRET_NAMES.includes(name)) throw new Error('unknown secret ' + name);
  const all = readJson(secretsFile(), {});
  if (!value) delete all[name];
  else {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is not available, so the key was not saved');
    all[name] = safeStorage.encryptString(String(value)).toString('base64');
  }
  writeJson(secretsFile(), all);
}
export function getSecret(name) {
  const v = readJson(secretsFile(), {})[name];
  if (!v) return '';
  try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { return ''; }
}
export function secretStatus() {
  const all = readJson(secretsFile(), {});
  const out = {};
  for (const n of SECRET_NAMES) {
    const v = all[n] ? getSecret(n) : '';
    out[n] = v ? { set: true, hint: v.slice(0, 6) + '...' + v.slice(-4) } : { set: false };
  }
  return out;
}

// ---- threads ----
// A thread holds its provider state and a list of UI events:
//   { t: 'user'|'text'|'tool'|'approval'|'error'|'done', id, ... }
export function newThread(fields) {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    title: 'New session',
    cwd: '',
    provider: 'claude-code',
    model: 'claude-opus-5-5',
    perm: 'supervised',
    status: 'idle',
    createdAt: now,
    updatedAt: now,
    events: [],
    state: {},                  // provider-specific: sessionId, codex thread id, api history
    ...fields,
  };
}
// Thread list metadata, kept in memory: listing used to parse every thread
// file (tens of MB once sessions are imported) on each call.
const metaCache = new Map(); // id -> { mtime, size, meta }
const metaOf = ({ events, state, ...meta }) => meta;
export function saveThread(t) {
  const file = path.join(threadsDir(), t.id + '.json');
  writeJson(file, t);
  try { const st = fs.statSync(file); metaCache.set(t.id, { mtime: st.mtimeMs, size: st.size, meta: metaOf(t) }); } catch { metaCache.delete(t.id); }
}
export function loadThread(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  return readJson(path.join(threadsDir(), id + '.json'), null);
}
export async function loadThreadAsync(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  try { return JSON.parse(await fs.promises.readFile(path.join(threadsDir(), id + '.json'), 'utf8')); } catch { return null; }
}
export function deleteThread(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return;
  fs.rmSync(path.join(threadsDir(), id + '.json'), { force: true });
  metaCache.delete(id);
}
export function listThreads() {
  let files = [];
  try { files = fs.readdirSync(threadsDir()).filter((f) => f.endsWith('.json')); } catch { return []; }
  const seen = new Set();
  const out = [];
  for (const f of files) {
    const id = f.slice(0, -5);
    seen.add(id);
    const file = path.join(threadsDir(), f);
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    let c = metaCache.get(id);
    if (!c || c.mtime !== st.mtimeMs || c.size !== st.size) {
      const t = readJson(file, null);
      if (!t) continue;
      c = { mtime: st.mtimeMs, size: st.size, meta: metaOf(t) };
      metaCache.set(id, c);
    }
    out.push({ ...c.meta });
  }
  for (const id of metaCache.keys()) if (!seen.has(id)) metaCache.delete(id);
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function effectiveAccent(s = getSettings()) {
  return s.accentSource === 'nookara' && /^#[0-9a-f]{6}$/i.test(s.liveAccent) ? s.liveAccent : s.accent;
}
