// Claude subscription usage (the same numbers as Claude Code's /usage), read with the
// person's own Claude Code login. Claude Code only reports usage now and then during a
// turn, so the ring would often stay empty; this asks directly instead.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { net } from 'electron';

const CRED = () => path.join(os.homedir(), '.claude', '.credentials.json');
const WINDOWS = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet'];
let last = 0, inflight = null;

async function token() {
  try {
    const o = JSON.parse(await fs.promises.readFile(CRED(), 'utf8')).claudeAiOauth;
    if (!o?.accessToken) return null;
    if (o.expiresAt && o.expiresAt < Date.now()) return null; // Claude Code refreshes it on its next run
    return o.accessToken;
  } catch { return null; }
}

// Returns { five_hour: { utilization 0..1, resetsAt seconds }, ... } or null.
export function fetchUsage({ force = false } = {}) {
  if (!force && Date.now() - last < 60_000) return Promise.resolve(null);
  return (inflight ||= (async () => {
    try {
      const t = await token();
      if (!t) return null;
      last = Date.now();
      const r = await net.fetch('https://api.anthropic.com/api/oauth/usage', {
        headers: { Authorization: 'Bearer ' + t, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'Hearth' },
      });
      if (!r.ok) return null;
      const j = await r.json();
      const out = {};
      for (const k of WINDOWS) {
        const w = j?.[k];
        if (!w || w.utilization == null) continue;
        const pct = Number(w.utilization_precise ?? w.utilization);
        out[k] = { utilization: Math.max(0, Math.min(1, pct / 100)), resetsAt: w.resets_at ? Math.round(Date.parse(w.resets_at) / 1000) : undefined, status: pct >= 100 ? 'rejected' : 'allowed', at: Date.now() };
      }
      return Object.keys(out).length ? out : null;
    } catch { return null; } finally { inflight = null; }
  })());
}
