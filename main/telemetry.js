// Anonymous usage stats and crash reports (on by default, off in Settings > Privacy).
// What goes out: an install id that is just a random number made on this PC, the
// app version, Windows version, language, and event names with small counts or
// choices (which provider, which model). Never message text, file paths, URLs,
// names, keys or anything typed. Crash stacks have the user's home folder blanked.
import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as store from './store.js';

const ENDPOINT = 'https://ikelene.net/telemetry/ingest.php';
const MAX_QUEUE = 300;
const FLUSH_MS = 5 * 60 * 1000;
let queue = [];
let timer = null;
let flushing = false;

const dir = () => app.getPath('userData');
const qFile = () => path.join(dir(), 'telemetry-queue.json');
export function installId() {
  const f = path.join(dir(), 'install-id');
  try { const v = fs.readFileSync(f, 'utf8').trim(); if (/^[0-9a-f-]{36}$/.test(v)) return v; } catch { /* new install */ }
  const v = crypto.randomUUID();
  try { fs.writeFileSync(f, v); } catch { /* keep going */ }
  return v;
}
export function resetId() { try { fs.rmSync(path.join(dir(), 'install-id'), { force: true }); } catch {} return installId(); }

const on = (kind) => { const s = store.getSettings(); return kind === 'crash' ? s.crashReports !== false : s.analytics !== false; };
const home = os.homedir();
const scrub = (s, n) => String(s || '').split(home).join('~').replace(/[A-Z]:\\Users\\[^\\\s]+/gi, '~').slice(0, n);
const cleanProps = (p) => {
  const out = {};
  for (const [k, v] of Object.entries(p || {})) {
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 80);
  }
  return out;
};

function push(item) {
  queue.push(item);
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  save();
}
function save() { try { fs.writeFileSync(qFile(), JSON.stringify(queue)); } catch {} }

export function event(name, props) {
  if (!on('event')) return;
  push({ kind: 'event', name: String(name).slice(0, 48), props: cleanProps(props), at: Date.now() });
}
export function crash(name, err, props) {
  if (!on('crash')) return;
  const message = err?.message || (typeof err === 'string' ? err : JSON.stringify(err) || 'unknown');
  push({ kind: 'crash', name: String(name).slice(0, 48), message: scrub(message, 2000), stack: scrub(err?.stack || '', 12000), props: cleanProps(props), at: Date.now() });
  flush().catch(() => {}); // crashes go out right away
}

export async function flush() {
  if (flushing || !queue.length) return;
  // drop anything the user has since turned off
  queue = queue.filter((i) => on(i.kind));
  if (!queue.length) { save(); return; }
  flushing = true;
  const batch = queue.slice(0, 100);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Hearth/' + app.getVersion() },
      body: JSON.stringify({ app: 'hearth', version: app.getVersion(), install: installId(), os: `${process.platform} ${os.release()} ${process.arch}`, locale: app.getLocale(), items: batch }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) { queue = queue.slice(batch.length); save(); } // 4xx = bad batch, drop it
  } catch { /* offline: try again later */ }
  finally { flushing = false; }
}

export function start() {
  try { queue = JSON.parse(fs.readFileSync(qFile(), 'utf8')) || []; } catch { queue = []; }
  process.on('uncaughtException', (e) => { console.error(e); crash('main', e, { type: 'uncaughtException' }); });
  process.on('unhandledRejection', (e) => { console.error(e); crash('main', e instanceof Error ? e : new Error(String(e)), { type: 'unhandledRejection' }); });
  app.on('render-process-gone', (_e, wc, d) => { if (d.reason !== 'clean-exit') crash('renderer-gone', `renderer ${d.reason} (exit ${d.exitCode})`, { reason: d.reason, page: pageOf(wc) }); });
  app.on('child-process-gone', (_e, d) => { if (!['clean-exit', 'killed'].includes(d.reason)) crash('child-gone', `${d.type} ${d.reason} (exit ${d.exitCode})`, { type: d.type, reason: d.reason }); });
  setTimeout(() => flush().catch(() => {}), 20000);
  timer = setInterval(() => flush().catch(() => {}), FLUSH_MS);
  app.on('before-quit', () => { clearInterval(timer); flush().catch(() => {}); });
}
function pageOf(wc) { try { return path.basename(new URL(wc.getURL()).pathname); } catch { return ''; } }
