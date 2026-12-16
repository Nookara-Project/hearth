// Codex CLI ("codex login" = your ChatGPT subscription). Runs `codex exec --json`
// and turns its JSONL events into thread events. codex exec can't stop for an
// OK mid-run, so the permission mode picks its sandbox instead:
//   supervised = read-only, edits = workspace-write, full = no sandbox.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import readline from 'node:readline';
import { killTree } from '../proc-kill.js';
import { codexInput } from '../uploads.js';
import { normalize as normLimits } from '../codex-usage.js';

export const MODELS = [
  { id: '', label: 'Codex default' },
  { id: 'gpt-5.5', label: 'GPT-5.5' },
  { id: 'gpt-5.5-codex', label: 'GPT-5.5 Codex' },
];

const IS_WIN = process.platform === 'win32';

// codex is an npm .cmd shim on Windows, which only cmd.exe can start. Every
// argument passed is fixed or checked against a strict pattern first.
const launch = (args) => (IS_WIN ? [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'codex', ...args]] : ['codex', args]);

// Codex keeps its login in ~/.codex/auth.json (or $CODEX_HOME); an OpenAI key in the environment works too.
function codexSignedIn() {
  if (process.env.OPENAI_API_KEY) return true;
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  try { return fs.statSync(path.join(home, 'auth.json')).size > 2; } catch { return false; }
}

// Runs "codex --version" in the background (it can take seconds through npm's shim); never blocks the window.
let det = null, last = { installed: false, signedIn: false, detail: 'Checking...' };
export function detect() {
  if (det && Date.now() - det.at < 60000) return det.p;
  const p = new Promise((resolve) => {
    const [cmd, a] = launch(['--version']);
    execFile(cmd, a, { timeout: 8000, windowsHide: true }, (err, out) => resolve(last = err
      ? { installed: false, signedIn: false, detail: 'Not installed: npm i -g @openai/codex, then codex login' }
      : { installed: true, signedIn: codexSignedIn(), detail: codexSignedIn() ? String(out).trim() : 'Not signed in: codex login' }));
  });
  det = { at: Date.now(), p };
  return p;
}
// The last answer, right now (starts a fresh check in the background when it's old).
export function detectNow() { detect(); return last; }

const SANDBOX = { supervised: ['--sandbox', 'read-only'], edits: ['--sandbox', 'workspace-write'], full: ['--dangerously-bypass-approvals-and-sandbox'] };

const EFFORT = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'xhigh', ultracode: 'xhigh' };

export function run({ thread, text, files, emit, signal, uid, onRateLimit, onContext }) {
  const input = codexInput(text, files);
  const args = ['exec', '--json', '--skip-git-repo-check', ...(SANDBOX[thread.perm] || SANDBOX.supervised)];
  if (thread.model && /^[\w.:-]+$/.test(thread.model)) args.push('--model', thread.model);
  if (EFFORT[thread.effort]) args.push('-c', 'model_reasoning_effort=' + EFFORT[thread.effort]);
  const prev = thread.state.codexThread;
  if (prev && /^[\w-]+$/.test(prev)) args.push('resume', prev);
  for (const img of input.images) args.push('--image', img); // saved copies have shell-safe names (uploads.js)
  args.push('-'); // prompt comes on stdin, so it never touches the shell

  return new Promise((resolve, reject) => {
    const [cmd, a] = launch(args);
    const child = spawn(cmd, a, { cwd: thread.work ? path.join(thread.cwd, thread.work) : thread.cwd, windowsHide: true });
    signal.addEventListener('abort', () => { killTree(child.pid); });
    child.stdin.end(input.text);
    let errText = '';
    child.stderr.on('data', (b) => { errText = (errText + b).slice(-4000); });
    const items = new Map();

    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let e;
      try { e = JSON.parse(line); } catch { return; }
      if (e.type === 'thread.started' && e.thread_id) thread.state.codexThread = e.thread_id;
      const rl = normLimits(e.rate_limits || e.msg?.rate_limits || e.payload?.rate_limits);
      if (rl) onRateLimit?.('codex', rl);
      const it = e.item;
      if (!it) {
        if (e.type === 'turn.completed') {
          const u = e.usage || {};
          emit.add({ t: 'done', id: uid(), turnCost: 0, usage: { input: u.input_tokens || 0, output: u.output_tokens || 0 } });
          if (u.input_tokens) onContext?.({ used: (u.input_tokens || 0) + (u.output_tokens || 0) });
        }
        if (e.type === 'turn.failed' || e.type === 'error') emit.add({ t: 'error', id: uid(), text: e.error?.message || e.message || 'Codex failed' });
        return;
      }
      if (it.type === 'agent_message' && e.type === 'item.completed') {
        emit.add({ t: 'text', id: uid(), text: it.text || '' });
      } else if (it.type === 'command_execution' || it.type === 'file_change' || it.type === 'mcp_tool_call' || it.type === 'web_search') {
        const name = { command_execution: 'Bash', file_change: 'Edit', mcp_tool_call: 'MCP', web_search: 'Search' }[it.type];
        const summary = it.command || (it.changes || []).map((c) => `${c.kind} ${c.path}`).join(', ') || it.tool || it.query || '';
        if (!items.has(it.id)) {
          const id = uid();
          items.set(it.id, id);
          emit.add({ t: 'tool', id, name, summary, input: it, status: 'running' });
        }
        if (e.type === 'item.completed') {
          const failed = it.status === 'failed' || (typeof it.exit_code === 'number' && it.exit_code !== 0);
          emit.update(items.get(it.id), { status: failed ? 'error' : 'done', output: String(it.aggregated_output || '').slice(0, 8000), summary });
        }
      }
    });

    child.on('error', (e) => reject(new Error('Could not start Codex: ' + e.message)));
    child.on('close', (code) => {
      if (code === 0 || signal.aborted) resolve();
      else reject(new Error(`Codex exited with ${code}${errText ? ': ' + errText.trim().split('\n').slice(-3).join(' ') : ''}`));
    });
  });
}
