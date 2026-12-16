// Noki (ai.nookara.cc) as a provider: it signs in with this PC's Nookara account.
// The model list and limits come from Noki itself, so Pro-only models show as locked.
import { app } from 'electron';
import { accessToken } from './nookara.js';

// a local Noki for testing, only in the dev build (an installed Hearth always talks to ai.nookara.cc)
export const BASE = (!app.isPackaged && process.env.IKE_NOKI_URL) || 'https://ai.nookara.cc/hearth/v1';
// shown before Noki has answered once (and when signed out)
const FALLBACK = [{ id: 'qwen3:8b', label: 'Standard' }, { id: 'llama3.2:3b', label: 'Quick' }];
let list = null, at = 0, usage = null;

const shape = (m) => ({
  id: m.id, label: m.name || m.id,
  locked: !!m.locked, needsPro: !!m.needs_pro,
  sub: m.needs_pro ? 'Needs Nookara Pro' : m.locked ? "You can't use this one" : !m.available ? m.status || 'Currently Unavailable' : m.tools === false ? "Can't use tools" : m.premium ? 'Premium' : '',
  unavailable: !m.available,
});

async function call(p, timeout = 6000) {
  const token = accessToken();
  if (!token) return null;
  const r = await fetch(BASE + p, { headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'Hearth' }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) return null;
  return r.json();
}

export function models() { return list || FALLBACK; }
export const lastUsage = () => usage;
export const signedIn = () => !!accessToken();

// Refresh the model list (at most every 2 minutes unless forced).
export async function refresh(force = false) {
  if (!force && list && Date.now() - at < 120_000) return list;
  try {
    const d = await call('/models');
    if (d?.data) { list = d.data.map(shape); const std = list.findIndex((m) => /^standard$/i.test(m.label) && !m.locked); if (std > 0) list.unshift(...list.splice(std, 1)); /* Standard is the default pick */ at = Date.now(); if (d.usage) usage = { ...d.usage, at: Date.now() }; }
  } catch { /* keep the last list */ }
  return models();
}

export async function refreshUsage() {
  try { const d = await call('/usage'); if (d?.pools) usage = { ...d, at: Date.now() }; } catch { /* keep the last */ }
  return usage;
}
export function noteUsage(u) { if (u?.pools) usage = { ...u, at: Date.now() }; }
