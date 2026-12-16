// Tools for the built-in agent (API keys and local models). Claude Code and
// Codex bring their own tools; these are only used by api-agent / openai-agent.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { killTree } from './proc-kill.js';
import { z } from 'zod';

const MAX_OUT = 30000;
const WIN = process.platform === 'win32';
const SHELL = WIN ? 'PowerShell' : 'bash';
const OS_NAME = WIN ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux';

export const TOOL_DEFS = [
  {
    name: 'read_file',
    description: 'Read a text file in the project. Path is relative to the project root.',
    schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    zod: z.object({ path: z.string() }),
  },
  {
    name: 'list_files',
    description: 'List files under a folder of the project (skips .git and node_modules). Path is relative to the project root; use "." for the root.',
    schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    zod: z.object({ path: z.string() }),
  },
  {
    name: 'write_file',
    description: 'Create or overwrite a text file in the project with the given contents.',
    schema: { type: 'object', properties: { path: { type: 'string' }, contents: { type: 'string' } }, required: ['path', 'contents'] },
    zod: z.object({ path: z.string(), contents: z.string() }),
  },
  {
    name: 'edit_file',
    description: 'Replace one exact, unique piece of text in a project file with new text.',
    schema: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['path', 'old_text', 'new_text'] },
    zod: z.object({ path: z.string(), old_text: z.string(), new_text: z.string() }),
  },
  {
    name: 'run_command',
    description: `Run a ${SHELL} command in the project root and return its output. Times out after 2 minutes.`,
    schema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
    zod: z.object({ command: z.string() }),
  },
];

// Which tools ask first, per permission mode.
export function needsApproval(name, perm) {
  if (perm === 'full') return false;
  if (['browser_click', 'browser_type', 'browser_press_key', 'browser_select'].includes(name)) return true;
  if (perm === 'edits') return name === 'run_command';
  return name === 'write_file' || name === 'edit_file' || name === 'run_command';
}

export function summarize(name, input) {
  if (!input || typeof input !== 'object') return '';
  if (/show_mockup$/.test(String(name || ''))) return String(input.title || 'Mockup').slice(0, 160) + (input.id ? ' (update)' : '');
  if (input.id && input.text) return `${String(input.id).slice(0, 8)}: ${String(input.text).slice(0, 160)}`;
  if (input.id && /^[0-9a-f-]{36}$/.test(input.id)) return String(input.id).slice(0, 8);
  if (input.task && !input.title) return String(input.task).slice(0, 200);
  if (input.ref != null) return `element ${input.ref}${input.text != null ? ': "' + String(input.text).slice(0, 80) + '"' : ''}`;
  return String(input.command ?? input.title ?? input.query ?? input.path ?? input.file_path ?? input.pattern ?? input.url ?? input.direction ?? input.folder ?? '').slice(0, 200);
}

// Model-supplied paths are untrusted: keep them inside the project root.
function inRoot(root, p, base = root) {
  const target = path.resolve(base, p);
  const rel = path.relative(root, target);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('path is outside the project');
  return target;
}

function listFiles(dir, root, out = [], depth = 0) {
  if (out.length > 500 || depth > 6) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    out.push(path.relative(root, full) + (e.isDirectory() ? '/' : ''));
    if (e.isDirectory()) listFiles(full, root, out, depth + 1);
  }
  return out;
}

function runCommand(command, cwd, signal) {
  return new Promise((resolve) => {
    const child = WIN ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { cwd, windowsHide: true })
      : spawn('bash', ['-lc', command], { cwd, detached: true }); // own process group, so a stop kills its children too
    let out = '';
    const add = (b) => { if (out.length < MAX_OUT) out += b.toString(); };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const kill = () => { killTree(child.pid); }; // the whole tree: powershell's own children too
    const timer = setTimeout(kill, 120000);
    signal?.addEventListener('abort', kill);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, text: (out || '(no output)').slice(0, MAX_OUT) + `\n[exit ${code}]` });
    });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, text: e.message }); });
  });
}

// Returns { ok, text }. Never throws.
// Lines added/removed between two texts: drop the shared start and end, the rest changed.
// Not a real diff, but right for the usual one-place edit and cheap for big files.
export function lineDelta(a, b) {
  const x = a ? String(a).split('\n') : [], y = b ? String(b).split('\n') : [];
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  return { add: y.length - s - e, del: x.length - s - e };
}

// base = the thread's working folder (a subfolder of root, or root itself).
export async function runTool(name, rawInput, root, signal, base = root) {
  const def = TOOL_DEFS.find((d) => d.name === name);
  if (!def) return { ok: false, text: 'unknown tool ' + name };
  const parsed = def.zod.safeParse(rawInput);
  if (!parsed.success) return { ok: false, text: 'INVALID_JSON: ' + JSON.stringify(rawInput).slice(0, 2000) };
  const input = parsed.data;
  try {
    switch (name) {
      case 'read_file': {
        const t = fs.readFileSync(inRoot(root, input.path, base), 'utf8');
        return { ok: true, text: t.length > MAX_OUT * 3 ? t.slice(0, MAX_OUT * 3) + '\n[cut off]' : t };
      }
      case 'list_files':
        return { ok: true, text: listFiles(inRoot(root, input.path, base), base).join('\n') || '(empty)' };
      case 'write_file': {
        const f = inRoot(root, input.path, base);
        let before = '';
        try { before = fs.readFileSync(f, 'utf8'); } catch {}
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, input.contents);
        return { ok: true, text: `wrote ${input.path} (${input.contents.length} chars)`, diff: lineDelta(before, input.contents) };
      }
      case 'edit_file': {
        const f = inRoot(root, input.path, base);
        const t = fs.readFileSync(f, 'utf8');
        const n = t.split(input.old_text).length - 1;
        if (n !== 1) return { ok: false, text: n === 0 ? 'old_text was not found' : `old_text matches ${n} places, make it unique` };
        fs.writeFileSync(f, t.replace(input.old_text, () => input.new_text));
        return { ok: true, text: `edited ${input.path}`, diff: lineDelta(input.old_text, input.new_text) };
      }
      case 'run_command':
        return await runCommand(input.command, base, signal);
    }
  } catch (e) {
    return { ok: false, text: String(e.message || e) };
  }
  return { ok: false, text: 'not handled' };
}

export const SYSTEM_PROMPT = (root) =>
  `You are a coding agent working in the project at ${root} on ${OS_NAME}. Commands run in ${SHELL}. ` +
  'Use the tools to read and change files and run commands. Keep paths relative to the project root. ' +
  'Before changing a file, read it. When you are done, say briefly what you changed.';
