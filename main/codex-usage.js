// Codex (ChatGPT plan) usage limits. Codex writes each session to ~/.codex/sessions/**/rollout-*.jsonl,
// and its token_count events carry the plan's rate limits (a short window and a weekly one).
// Hearth reads the newest of those files; nothing is sent anywhere.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

export function signedIn() {
  try { return fs.existsSync(path.join(HOME(), 'auth.json')); } catch { return false; }
}

async function newestRollouts(n = 4) {
  const root = path.join(HOME(), 'sessions');
  const out = [];
  async function walk(dir, depth) {
    let ents;
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    // folders are YYYY/MM/DD: walking newest names first finds the latest files quickly
    ents.sort((a, b) => b.name.localeCompare(a.name));
    for (const e of ents) {
      if (out.length >= n * 3) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 4) await walk(p, depth + 1);
      else if (e.isFile() && e.name.endsWith('.jsonl')) {
        try { out.push({ p, m: (await fs.promises.stat(p)).mtimeMs }); } catch {}
      }
    }
  }
  await walk(root, 0);
  return out.sort((a, b) => b.m - a.m).slice(0, n).map((x) => x.p);
}

// Turns Codex's { primary, secondary } into the same shape the Claude ring uses.
export function normalize(rl, at = Date.now()) {
  if (!rl || typeof rl !== 'object') return null;
  const win = (w) => {
    if (!w || w.used_percent == null) return null;
    const resetsAt = w.resets_at ? Number(w.resets_at) : (w.resets_in_seconds != null ? Math.round(at / 1000 + Number(w.resets_in_seconds)) : undefined);
    return { utilization: Math.max(0, Math.min(1, Number(w.used_percent) / 100)), resetsAt, minutes: w.window_minutes, at };
  };
  const windows = {};
  const p = win(rl.primary), s = win(rl.secondary);
  if (p) windows.primary = p;
  if (s) windows.secondary = s;
  return Object.keys(windows).length ? { windows, at } : null;
}

export async function read() {
  for (const file of await newestRollouts()) {
    let text;
    try { text = await fs.promises.readFile(file, 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('rate_limits')) continue;
      try {
        const o = JSON.parse(lines[i]);
        const rl = o.payload?.rate_limits || o.rate_limits || o.msg?.rate_limits;
        const at = o.timestamp ? Date.parse(o.timestamp) : Date.now();
        const n = normalize(rl, Number.isFinite(at) ? at : Date.now());
        if (n) return n;
      } catch {}
    }
  }
  return null;
}
