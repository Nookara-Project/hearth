// Which Claude Code program the Agent SDK runs.
// 1. the copy shipped inside Hearth (app.asar.unpacked: programs can't run from inside an asar)
// 2. a Claude Code you installed yourself (native installer: ~/.local/bin/claude.exe, or npm's global one)
// 3. anything called claude.exe on PATH
// Antivirus sometimes quarantines the shipped unsigned copy, so it's checked every time, not cached.
import { app } from 'electron';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const exeName = process.platform === 'win32' ? 'claude.exe' : 'claude';

function shipped() {
  try {
    const dir = path.dirname(require.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`)).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    return path.join(dir, exeName);
  } catch { return null; }
}
function installed() {
  const home = os.homedir();
  const c = [path.join(home, '.local', 'bin', exeName), path.join(home, '.claude', 'local', exeName)];
  if (process.env.APPDATA) c.push(path.join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', exeName));
  return c;
}
let onPath;
function fromPath() {
  if (onPath !== undefined) return onPath;
  try { onPath = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['claude'], { encoding: 'utf8', timeout: 3000, windowsHide: true }).split(/\r?\n/).find((p) => /\.exe$/i.test(p) || process.platform !== 'win32') || null; }
  catch { onPath = null; }
  return onPath;
}

export function claudeExePath() {
  const found = [shipped(), ...installed()].find((p) => p && fs.existsSync(p));
  if (found) return found;
  const p = fromPath(); // where.exe: slow, only when nothing above is there
  return p && fs.existsSync(p) ? p : null;
}
export function claudeExe() {
  if (!app.isPackaged) return {}; // dev: the SDK finds its own copy in node_modules
  const p = claudeExePath();
  return p ? { pathToClaudeCodeExecutable: p } : {};
}
