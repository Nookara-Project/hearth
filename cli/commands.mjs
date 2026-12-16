// The `hearth` commands. Loaded after cli/hearth.mjs registered the 'electron' stand-in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { app, dataDir } from './electron-shim.mjs';
import * as store from '../main/store.js';
import * as nookara from '../main/nookara.js';
import * as threads from '../main/threads.js';
import * as remote from '../main/remote.js';
import * as claudeCode from '../main/providers/claude-code.js';
import * as codex from '../main/providers/codex.js';
import { claudeExePath } from '../main/claude-bin.js';
import { availability, refreshOllama } from '../main/agentkit.js';
import { cloudName, workspaceDir } from '../main/cloud.js';

const WIN = process.platform === 'win32';
const here = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.join(here, 'hearth.mjs');
const statusFile = () => path.join(dataDir(), 'status.json');
const logFile = () => path.join(dataDir(), 'hearth.log');
const c = process.stdout.isTTY ? { b: (s) => `\x1b[1m${s}\x1b[0m`, d: (s) => `\x1b[2m${s}\x1b[0m`, a: (s) => `\x1b[38;5;141m${s}\x1b[0m`, g: (s) => `\x1b[32m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m` }
  : { b: (s) => s, d: (s) => s, a: (s) => s, g: (s) => s, r: (s) => s };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const osLabel = () => (WIN ? 'Windows' : process.platform === 'darwin' ? 'macOS' : process.env.HEARTH_DOCKER === '1' ? 'Docker' : 'Linux');

const PROVIDER_KEYS = { anthropic: 'anthropic', openai: 'openai', openrouter: 'openrouter', ollama: 'nkai' };
const SETTINGS = {
  name: ['cloudName', 'what this machine is called in Hearth and on ai.nookara.cc'],
  provider: ['defaultProvider', 'provider for new sessions (claude-code, codex, anthropic, openai, openrouter, noki, nkai)'],
  model: ['defaultModel', 'model for new sessions'],
  perm: ['defaultPerm', 'permission mode for new sessions: supervised, edits or full'],
  effort: ['defaultEffort', 'effort for new sessions: low, medium, high, xhigh, max'],
  'ollama-url': ['ollamaUrl', 'an Ollama (or OpenAI-compatible) server, e.g. http://localhost:11434/v1'],
};

const HELP = `${c.a('Hearth Cloud')} ${c.d(app.getVersion())}: Hearth's coding agents on a server, controlled from Hearth or ai.nookara.cc.

${c.b('Getting started')}
  hearth login                 sign in with your Nookara account (shows a code to enter at nookara.cc/device)
  hearth auth claude           sign Claude Code in (your Claude subscription)   [--token <claude setup-token>]
  hearth auth codex            sign Codex in (your ChatGPT subscription)
  hearth key set <provider>    save an API key: anthropic, openai, openrouter, ollama
  hearth up                    run it (keep it running: hearth service install)

${c.b('More')}
  hearth status                account, agents, connection
  hearth set <name> <value>    ${Object.keys(SETTINGS).join(', ')}, cloud-memories on|off
  hearth projects              list projects   (new <name> | clone <git-url> [name])
  hearth service install       start at boot (systemd, launchd or a Windows log-on task); also: uninstall, status
  hearth logs                  the last lines of the log   [-f to follow]
  hearth key remove <provider>
  hearth update                install the newest version (then restart: hearth service install)
  hearth logout
  hearth version

Data: ${dataDir()}   Projects: ${workspaceDir()}`;

export async function run(argv) {
  const [cmd = 'help', ...rest] = argv;
  switch (cmd) {
    case 'help': case '-h': case '--help': return console.log(HELP);
    case 'version': case '-v': case '--version': return console.log(app.getVersion());
    case 'login': return login();
    case 'logout': nookara.signOut(); store.setSettings({ remoteControl: false, remoteUser: '' }); return console.log('Signed out.');
    case 'status': return status();
    case 'auth': return auth(rest);
    case 'key': return key(rest);
    case 'set': return set(rest);
    case 'projects': case 'project': return projects(rest);
    case 'up': case 'start': case 'run': return up();
    case 'service': return service(rest);
    case 'logs': case 'log': return logs(rest);
    case 'update': return update();
    default: throw new Error(`Unknown command "${cmd}". Try: hearth help`);
  }
}

// ---------- sign-in: OAuth-style device code ----------
async function login() {
  const cur = nookara.account();
  if (cur) console.log(c.d(`Signed in as ${cur.user.username} already; signing in again replaces it.`));
  const post = async (p, body) => {
    const r = await fetch(nookara.API + p, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'HearthCloud/' + app.getVersion() }, body: JSON.stringify(body) });
    let d = null; try { d = await r.json(); } catch {}
    return { ok: r.ok, status: r.status, d: d || {} };
  };
  const start = await post('/auth/device/code', { app_id: nookara.APP_ID, device_name: `${cloudName()} (${osLabel()})`.slice(0, 60) });
  if (!start.ok) throw new Error(`Nookara didn't start the sign-in (${start.d.error || 'HTTP ' + start.status}).`);
  const { device_code, user_code, verification_uri, verification_uri_complete, expires_in = 600 } = start.d;
  let interval = Math.max(2, Number(start.d.interval) || 5);
  console.log(`\n  Open ${c.a(verification_uri || 'https://nookara.cc/device')} and enter this code:\n\n      ${c.b(user_code)}\n`);
  if (verification_uri_complete) console.log(c.d(`  Or open: ${verification_uri_complete}\n`));
  console.log(c.d('  Waiting for you to approve it...'));
  const until = Date.now() + expires_in * 1000;
  while (Date.now() < until) {
    await sleep(interval * 1000);
    const r = await post('/auth/device/token', { device_code });
    if (r.ok && r.d.token) {
      const a = await nookara.adoptToken(r.d.token, r.d.scopes);
      store.setSettings({ remoteControl: true, remoteUser: a.user.username, remotePrompted: true });
      if (store.getSettings().cloudMemories == null) {
        try { const r = await nookara.enableCloudMemories(); console.log(c.d(`  Cloud Memories is on: ${r.memories} memories and ${r.personalities} personalities from your account (hearth set cloud-memories off to stop).`)); } catch { /* try again on the next sync */ }
      }
      console.log(c.g(`\n  Signed in as ${a.user.username}.`) + ` This machine shows up as ${c.b(cloudName())} (Cloud) once it runs: hearth up`);
      return;
    }
    const e = r.d.error;
    if (e === 'authorization_pending') continue;
    if (e === 'slow_down') { interval += 5; continue; }
    if (e === 'access_denied') throw new Error('The sign-in was declined on nookara.cc.');
    if (e === 'expired_token') break;
    throw new Error(`Sign-in failed: ${e || 'HTTP ' + r.status}`);
  }
  throw new Error('The code expired before it was approved. Run hearth login again.');
}

// ---------- agents ----------
function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: WIN, ...opts });
  if (r.error) throw r.error;
  return r.status;
}
function have(bin) { return spawnSync(WIN ? 'where' : 'which', [bin], { stdio: 'ignore', shell: WIN }).status === 0; }

async function auth([what, ...rest]) {
  if (what === 'claude' || what === 'claude-code') {
    const t = rest.indexOf('--token');
    if (t >= 0) {
      const v = rest[t + 1] || (await ask('Paste the token from `claude setup-token`: ', true));
      if (!v.trim()) throw new Error('No token given.');
      store.setSecret('claudeToken', v.trim());
      return console.log(c.g('Saved. Claude Code uses this token from now on (restart hearth up if it runs).'));
    }
    if (!claudeExePath()) {
      console.log('Claude Code is not installed here. Installing it...');
      if (WIN) sh('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex']);
      else sh('bash', ['-c', 'curl -fsSL https://claude.ai/install.sh | bash']);
    }
    const exe = claudeExePath();
    if (!exe) throw new Error('Claude Code still isn\'t found. Install it (https://claude.ai/install.sh), then run hearth auth claude again.');
    console.log(c.d('Starting Claude Code\'s sign-in. On a machine without a browser, open the link it shows on any device, then paste the code back here.\n'));
    sh(exe, ['auth', 'login'], { shell: false });
    return console.log(claudeCode.detect().signedIn ? c.g('\nClaude Code is signed in.') : c.r('\nClaude Code is not signed in yet.'));
  }
  if (what === 'codex') {
    if (!have('codex')) { console.log('Codex is not installed here. Installing it with npm...'); sh('npm', ['i', '-g', '@openai/codex']); }
    console.log(c.d('Starting Codex\'s device sign-in: open the link it shows on any device.\n'));
    sh('codex', ['login', '--device-auth']);
    return;
  }
  throw new Error('Usage: hearth auth claude [--token <token>]  |  hearth auth codex');
}

async function key([op, prov, value]) {
  const name = PROVIDER_KEYS[prov];
  if (!['set', 'remove'].includes(op) || !name) throw new Error(`Usage: hearth key set|remove <${Object.keys(PROVIDER_KEYS).join('|')}> [key]`);
  if (op === 'remove') { store.setSecret(name, ''); return console.log(`Removed the ${prov} key.`); }
  const v = (value || (await ask(`${prov} API key: `, true))).trim();
  if (!v) throw new Error('No key given.');
  store.setSecret(name, v);
  console.log(c.g(`Saved the ${prov} key`) + c.d(' (encrypted in ' + dataDir() + ').'));
}

async function set([k, ...v]) {
  if (k === 'cloud-memories') {
    const on = /^(on|true|yes|1)$/i.test(v[0] || '');
    if (!on && !/^(off|false|no|0)$/i.test(v[0] || '')) throw new Error('Usage: hearth set cloud-memories on|off');
    const r = on ? await nookara.enableCloudMemories() : await nookara.disableCloudMemories();
    return console.log(on ? `Cloud Memories is on (${r.memories} memories, ${r.personalities} personalities).` : `Cloud Memories is off${r.added ? `; ${r.added} copied here first` : ''}.`);
  }
  const s = SETTINGS[k];
  if (!s) throw new Error('Settings: ' + Object.entries(SETTINGS).map(([n, [, d]]) => `\n  ${n}: ${d}`).join(''));
  const val = v.join(' ').trim();
  if (k === 'perm' && !['supervised', 'edits', 'full'].includes(val)) throw new Error('perm is supervised, edits or full');
  store.setSettings({ [s[0]]: val });
  console.log(`${k} = ${val || '(default)'}` + c.d('  (restart hearth up to use it if it runs)'));
}

// ---------- projects ----------
async function projects([op, a, b]) {
  const ws = workspaceDir();
  fs.mkdirSync(ws, { recursive: true });
  if (op === 'new') {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(a || '')) throw new Error('Usage: hearth projects new <name>  (letters, digits, - _ .)');
    fs.mkdirSync(path.join(ws, a), { recursive: true });
    remote.syncWorkspace();
    return console.log(`Made ${path.join(ws, a)}`);
  }
  if (op === 'clone') {
    if (!a) throw new Error('Usage: hearth projects clone <git-url> [name]');
    const code = sh('git', ['clone', a, ...(b ? [b] : [])], { cwd: ws, shell: false });
    if (code) throw new Error('git clone failed');
    remote.syncWorkspace();
    return console.log('Cloned. It shows up as a project in Hearth now.');
  }
  remote.syncWorkspace();
  const list = store.getSettings().projects || [];
  console.log(list.length ? list.map((p) => '  ' + p.path).join('\n') : `No projects yet. Make one: hearth projects new my-app  (or put folders in ${ws})`);
}

// ---------- status ----------
async function status() {
  const a = nookara.account();
  console.log(`${c.a('Hearth Cloud')} ${app.getVersion()} on ${c.b(cloudName())} (${osLabel()})`);
  console.log(`  Nookara      ${a ? c.g(a.user.username) : c.r('not signed in') + c.d('  hearth login')}`);
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN === undefined && store.getSecret('claudeToken')) process.env.CLAUDE_CODE_OAUTH_TOKEN = store.getSecret('claudeToken');
  await Promise.all([refreshOllama().catch(() => {}), codex.detect().catch(() => {})]);
  const av = availability();
  for (const [id, p] of Object.entries(threads.PROVIDERS)) console.log(`  ${p.label.padEnd(12)} ${av[id]?.ready ? c.g('ready') : c.d(av[id]?.why || 'not set up')}`);
  let s = null; try { s = JSON.parse(fs.readFileSync(statusFile(), 'utf8')); } catch {}
  const alive = s?.pid && (() => { try { process.kill(s.pid, 0); return true; } catch { return false; } })();
  console.log(`  Running      ${alive ? c.g(`yes (pid ${s.pid}), link: ${s.state}${s.error ? ' - ' + s.error : ''}`) : c.d('no  (hearth up, or hearth service install)')}`);
  console.log(c.d(`  Data ${dataDir()}  Projects ${workspaceDir()}`));
}

// ---------- the daemon ----------
async function up() {
  const a = nookara.account();
  if (!a) throw new Error('Sign in first: hearth login');
  if (store.getSecret('claudeToken')) process.env.CLAUDE_CODE_OAUTH_TOKEN = store.getSecret('claudeToken');
  if (!store.getSettings().setupDone) store.setSettings({ setupDone: true });
  const s = store.getSettings();
  if (!s.remoteControl || s.remoteUser !== a.user.username) store.setSettings({ remoteControl: true, remoteUser: a.user.username, remotePrompted: true });
  fs.mkdirSync(workspaceDir(), { recursive: true });
  remote.syncWorkspace();

  const log = (m) => { const line = `${new Date().toISOString()} ${m}`; console.log(line); try { fs.appendFileSync(logFile(), line + '\n'); } catch {} };
  const writeStatus = (st) => { try { fs.writeFileSync(statusFile(), JSON.stringify({ pid: process.pid, at: Date.now(), state: st.state, error: st.error || '', viewers: st.viewers || 0 })); } catch {} };
  threads.init(() => {}, (t, prev) => { if (t.status !== prev) log(`session "${t.title}" ${prev || 'new'} -> ${t.status}`); });
  remote.events.on('status', (st) => { writeStatus(st); log(`link ${st.state}${st.error ? ': ' + st.error : ''}${st.viewers ? ` (${st.viewers} watching)` : ''}`); });
  remote.events.on('toast', (m) => log('note: ' + m));
  nookara.startSync?.();
  remote.init();
  log(`Hearth Cloud ${app.getVersion()} up as "${cloudName()}" for ${a.user.username}. Projects in ${workspaceDir()}.`);
  writeStatus(remote.status());

  const bye = (sig) => {
    log(`stopping (${sig})`);
    for (const t of threads.list()) if (t.status === 'working') { try { threads.stop(t.id); } catch {} }
    try { fs.unlinkSync(statusFile()); } catch {}
    setTimeout(() => process.exit(0), 1500);
  };
  process.on('SIGINT', () => bye('SIGINT'));
  process.on('SIGTERM', () => bye('SIGTERM'));
  setInterval(() => writeStatus(remote.status()), 30_000);
  await new Promise(() => {}); // runs until stopped
}

// ---------- background service ----------
function service([op = 'status']) {
  const node = process.execPath;
  const env = { HEARTH_HOME: dataDir(), HEARTH_WORKSPACE: workspaceDir(), ...(process.env.HEARTH_NAME ? { HEARTH_NAME: process.env.HEARTH_NAME } : {}) };
  if (process.platform === 'linux') {
    const root = process.getuid?.() === 0;
    const unit = root ? '/etc/systemd/system/hearth.service' : path.join(os.homedir(), '.config/systemd/user/hearth.service');
    const ctl = root ? ['systemctl'] : ['systemctl', '--user'];
    if (op === 'install') {
      fs.mkdirSync(path.dirname(unit), { recursive: true });
      fs.writeFileSync(unit, `[Unit]\nDescription=Hearth Cloud\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nExecStart="${node}" "${ENTRY}" up\n${Object.entries(env).map(([k, v]) => `Environment=${k}=${v}`).join('\n')}\nEnvironment=PATH=${process.env.PATH}\nRestart=always\nRestartSec=5\n\n[Install]\nWantedBy=${root ? 'multi-user.target' : 'default.target'}\n`);
      sh(ctl[0], [...ctl.slice(1), 'daemon-reload'], { shell: false });
      sh(ctl[0], [...ctl.slice(1), 'enable', '--now', 'hearth'], { shell: false });
      if (!root) console.log(c.d(`So it also runs while you're logged out: sudo loginctl enable-linger ${os.userInfo().username}`));
      return console.log(c.g('Installed: hearth runs in the background and at boot.') + c.d(`  (${unit})`));
    }
    if (op === 'uninstall') { sh(ctl[0], [...ctl.slice(1), 'disable', '--now', 'hearth'], { shell: false }); try { fs.unlinkSync(unit); } catch {} return console.log('Removed the service.'); }
    return sh(ctl[0], [...ctl.slice(1), 'status', 'hearth', '--no-pager'], { shell: false });
  }
  if (process.platform === 'darwin') {
    const plist = path.join(os.homedir(), 'Library/LaunchAgents/cc.nookara.hearth.plist');
    if (op === 'install') {
      const envXml = Object.entries({ ...env, PATH: process.env.PATH }).map(([k, v]) => `<key>${k}</key><string>${v}</string>`).join('');
      fs.mkdirSync(path.dirname(plist), { recursive: true });
      fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>cc.nookara.hearth</string><key>ProgramArguments</key><array><string>${node}</string><string>${ENTRY}</string><string>up</string></array><key>EnvironmentVariables</key><dict>${envXml}</dict><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>StandardOutPath</key><string>${logFile()}</string><key>StandardErrorPath</key><string>${logFile()}</string></dict></plist>\n`);
      sh('launchctl', ['unload', plist], { shell: false, stdio: 'ignore' });
      sh('launchctl', ['load', '-w', plist], { shell: false });
      return console.log(c.g('Installed: hearth runs in the background and when you log in.'));
    }
    if (op === 'uninstall') { sh('launchctl', ['unload', '-w', plist], { shell: false }); try { fs.unlinkSync(plist); } catch {} return console.log('Removed the service.'); }
    return sh('launchctl', ['list', 'cc.nookara.hearth'], { shell: false });
  }
  // Windows: a log-on task that starts it hidden
  const task = 'Hearth Cloud';
  if (op === 'install') {
    const envSet = Object.entries(env).map(([k, v]) => `$env:${k}='${v.replace(/'/g, "''")}'`).join('; ');
    const ps = `${envSet}; & '${node.replace(/'/g, "''")}' '${ENTRY.replace(/'/g, "''")}' up *>> '${logFile().replace(/'/g, "''")}'`;
    const tr = `powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command "${ps.replace(/"/g, '\\"')}"`;
    if (sh('schtasks', ['/Create', '/TN', task, '/SC', 'ONLOGON', '/RL', 'LIMITED', '/F', '/TR', tr], { shell: false })) throw new Error('Could not create the log-on task.');
    sh('schtasks', ['/Run', '/TN', task], { shell: false });
    return console.log(c.g('Installed: hearth starts hidden when you log in, and is running now.'));
  }
  if (op === 'uninstall') { sh('schtasks', ['/End', '/TN', task], { shell: false, stdio: 'ignore' }); sh('schtasks', ['/Delete', '/TN', task, '/F'], { shell: false }); return console.log('Removed the log-on task.'); }
  return sh('schtasks', ['/Query', '/TN', task], { shell: false });
}

function logs(rest) {
  const f = logFile();
  if (!fs.existsSync(f)) return console.log('No log yet. It starts with hearth up.');
  const lines = fs.readFileSync(f, 'utf8').trimEnd().split('\n');
  console.log(lines.slice(-60).join('\n'));
  if (!rest.includes('-f')) return;
  let size = fs.statSync(f).size;
  fs.watchFile(f, { interval: 1000 }, () => {
    const st = fs.statSync(f);
    if (st.size < size) size = 0;
    if (st.size > size) { const fd = fs.openSync(f, 'r'); const b = Buffer.alloc(st.size - size); fs.readSync(fd, b, 0, b.length, size); fs.closeSync(fd); process.stdout.write(b); size = st.size; }
  });
  return new Promise(() => {});
}

// ---------- update: the same installer people ran first ----------
async function update() {
  if (process.env.HEARTH_DOCKER === '1') return console.log('In Docker, update by pulling or rebuilding the image, then recreate the container.');
  const r = await fetch('https://cdn.nookara.cc/hearth/cloud/latest.json').then((x) => x.json()).catch(() => null);
  if (r?.version === app.getVersion()) return console.log(`Hearth Cloud ${app.getVersion()} is the newest.`);
  console.log(`Updating ${app.getVersion()} -> ${r?.version || 'newest'}...`);
  const code = WIN ? sh('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://cdn.nookara.cc/hearth/cloud/install.ps1 | iex'], { shell: false })
    : sh('sh', ['-c', 'curl -fsSL https://cdn.nookara.cc/hearth/cloud/install.sh | sh'], { shell: false, env: { ...process.env, HEARTH_APP: path.resolve(here, '..') } });
  if (code) throw new Error('The update failed.');
  console.log('Updated. If hearth runs as a service, restart it (Linux: systemctl --user restart hearth).');
}

// Reads a line; hidden=true doesn't echo what's typed (keys, tokens).
function ask(q, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.startsWith(q)) rl.output.write(q); };
    rl.question(q, (v) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(v); });
  });
}
