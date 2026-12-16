// Sign in with Nookara (app-link flow with PKCE, in a small window) and sync through the
// app's own Store Data folder: the Overview layout, personalities + memories, and preferences.
// Each key holds {at, data}; the newer side wins, key by key.
import { app, net, safeStorage, shell } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import * as store from './store.js';
import * as dashboard from './dashboard.js';
import { getBrain, setBrain, brainEvents } from './importer.js';

export const API = 'https://nookara.cc';
export const APP_ID = 'app_e9af9839b947a78c9e36';
export const SCHEME = 'ikedesktop';
const REDIRECT = SCHEME + '://signed-in';
const FOLDER = 'ike-desktop';
export const events = new EventEmitter();
// Preferences that follow you between PCs (not keys, not folders, not this PC's hotkey).
const SYNCED = ['accent', 'accentSource', 'wallpaper', 'wallpaperStyle', 'prideFlag', 'defaultProvider', 'defaultModel', 'defaultPerm', 'ollamaUrl', 'limitFallback', 'notify', 'rightPane'];

const accFile = () => path.join(app.getPath('userData'), 'account.json');
const syncFile = () => path.join(app.getPath('userData'), 'sync-state.json');
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 1));

// Local testing of remote control only (never in an installed build): a fake signed-in account.
const DEV = () => (!app.isPackaged && process.env.IKE_DEV_TOKEN ? { token: process.env.IKE_DEV_TOKEN, user: process.env.IKE_DEV_USER || 'devuser' } : null);

let acc = null, pending = null;
const load = () => (acc ||= readJson(accFile(), null));
function token() {
  if (DEV()) return DEV().token;
  const a = load();
  if (!a?.token) return null;
  try { return safeStorage.decryptString(Buffer.from(a.token, 'base64')); } catch { return null; }
}
export const accessToken = () => token();
export function account() {
  if (DEV()) return { user: { id: 'dev', username: DEV().user, display_name: DEV().user, pfp_url: '', color: '' }, at: 0, syncedAt: 0, syncError: '' };
  const a = load();
  return a?.user?.username ? { user: a.user, at: a.at, syncedAt: a.syncedAt || 0, syncError: a.syncError || '' } : null;
}

async function call(method, p, body, { auth = true } = {}) {
  const headers = { 'content-type': 'application/json', 'user-agent': 'Hearth/' + app.getVersion() };
  const t = auth ? token() : null;
  if (t) headers.authorization = 'Bearer ' + t;
  const res = await net.fetch(API + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) { const e = new Error(data?.error || `http_${res.status}`); e.status = res.status; throw e; }
  return data;
}
const b64u = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Opens Nookara in your normal browser (where you're probably already signed in). When you
// approve, Nookara sends the browser to ikedesktop://signed-in?..., Windows hands that link to
// Hearth (second-instance in main.js) and handleLink() finishes the sign-in.
let waiting = null;
export async function signIn() {
  const verifier = b64u(crypto.randomBytes(48));
  const challenge = b64u(crypto.createHash('sha256').update(verifier).digest());
  const state = b64u(crypto.randomBytes(18));
  const r = await call('POST', '/auth/ext-code', { app_id: APP_ID, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state }, { auth: false });
  pending = { code: r.code, verifier, state, started: Date.now() };
  waiting?.reject(new Error('cancelled'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { if (waiting?.timer === timer) { waiting = null; pending = null; reject(new Error('The sign-in wasn\'t finished within 10 minutes. Try again.')); } }, 10 * 60_000);
    waiting = { resolve, reject, timer };
    shell.openExternal(`${API}/login?code=${encodeURIComponent(r.code)}`).catch((e) => { clearTimeout(timer); waiting = null; reject(e); });
  });
}
export function cancelSignIn() {
  const w = waiting; waiting = null; pending = null;
  if (w) { clearTimeout(w.timer); w.reject(new Error('cancelled')); }
}
// A link Windows passed us (ikedesktop://...). Returns true if it was a sign-in link.
export function handleLink(url) {
  if (!String(url).toLowerCase().startsWith(SCHEME + '://signed-in')) return false;
  const w = waiting; waiting = null;
  if (w) clearTimeout(w.timer);
  finish(url).then((a) => w?.resolve(a), (e) => { if (w) w.reject(e); else events.emit('error', e); });
  return true;
}

async function finish(link) {
  const u = new URL(link);
  const code = u.searchParams.get('nookara_code'), grant = u.searchParams.get('nookara_grant'), state = u.searchParams.get('state');
  if (!pending || Date.now() - pending.started > 10 * 60_000) throw new Error('That sign-in took longer than 10 minutes. Try again.');
  if (code !== pending.code || state !== pending.state) throw new Error('This sign-in link was not started by this Hearth.');
  const p = pending; pending = null;
  const r = await call('POST', '/auth/ext-code/exchange', { code, grant, code_verifier: p.verifier }, { auth: false });
  acc = { token: safeStorage.encryptString(r.token).toString('base64'), scopes: r.scopes, at: Date.now(), user: null };
  writeJson(accFile(), acc);
  await refreshMe();
  syncNow().catch(() => {});
  return account();
}

export async function refreshMe() {
  const me = await call('GET', '/account/me');
  const a = load();
  const ac = me.account || me, pr = me.profile || me;
  const username = ac.username || me.username || '';
  if (!username) throw new Error('Nookara did not say who you are.');
  a.user = { id: ac.id ?? me.id, username, display_name: ac.display_name || username, pfp_url: pr.pfp || pr.pfp_url || '', color: pr.color || '' };
  writeJson(accFile(), a);
  // Your Nookara colour becomes the accent (unless you picked your own).
  if (store.getSettings().nookaraUser !== username) store.setSettings({ nookaraUser: username });
  events.emit('changed', account());
  return a.user;
}

export function signOut() {
  acc = null;
  if (store.getSettings().nookaraUser) events.emit('settings', store.setSettings({ nookaraUser: '', ...(store.getSettings().accentSource === 'nookara' ? { accentSource: 'custom' } : {}) }));
  try { fs.unlinkSync(accFile()); } catch {}
  events.emit('changed', null);
}

// ---------- sync ----------
const local = () => readJson(syncFile(), {});
function mark(k) { if (applying) return; const s = local(); s[k] = Date.now(); writeJson(syncFile(), s); schedule(); }
let pushT = null, applying = false;
function schedule() { if (!token()) return; clearTimeout(pushT); pushT = setTimeout(() => syncNow().catch(() => {}), 5000); }

export function settingsChanged(patch) { if (Object.keys(patch || {}).some((k) => SYNCED.includes(k))) mark('prefs'); }
dashboard.events.on('layout', (_l, from) => { if (from !== 'sync') mark('dashboard'); });
brainEvents.on('changed', (_b, from) => { if (from !== 'sync') mark('brain'); });

async function getKey(k) {
  try { const r = await call('GET', `/storage/${FOLDER}/${k}`); return JSON.parse(r.value); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
const putKey = (k, v) => call('PUT', `/storage/${FOLDER}/${k}`, { value: JSON.stringify(v) });

// Memories can be big: stored in 700 KB parts.
const PART = 700_000;
async function getBig(k) {
  const head = await getKey(k);
  if (!head?.parts) return head;
  let text = '';
  for (let i = 1; i <= head.parts; i++) text += (await getKey(`${k}-${i}`))?.chunk || '';
  return { at: head.at, data: JSON.parse(text) };
}
async function putBig(k, at, data) {
  const text = JSON.stringify(data);
  const parts = Math.ceil(text.length / PART) || 1;
  for (let i = 1; i <= parts; i++) await putKey(`${k}-${i}`, { chunk: text.slice((i - 1) * PART, i * PART) });
  await putKey(k, { at, parts });
}

let syncing = null;
export function syncNow() {
  if (DEV() || !token()) return Promise.resolve({ skipped: true });
  return (syncing ||= (async () => {
    const st = local(), out = {};
    applying = true;
    try {
      // Overview layout
      {
        const r = await getKey('dashboard');
        const mine = dashboard.exists() ? dashboard.get() : null;
        const myAt = st.dashboard || (mine ? mine.updatedAt : 0);
        if (r && r.at > myAt) { dashboard.replace({ ...r.data, updatedAt: r.at }, { from: 'sync' }); st.dashboard = r.at; out.dashboard = 'pulled'; }
        else if (mine && (!r || r.at < myAt)) { st.dashboard = myAt || Date.now(); await putKey('dashboard', { at: st.dashboard, data: mine }); out.dashboard = 'pushed'; }
      }
      // Personalities + memories
      {
        const r = await getBig('brain');
        if (r && r.at > (st.brain || 0)) { setBrain(r.data, { from: 'sync' }); st.brain = r.at; out.brain = 'pulled'; }
        else if (!r || r.at < (st.brain || 0) || !st.brain) { st.brain ||= Date.now(); await putBig('brain', st.brain, getBrain()); out.brain = 'pushed'; }
      }
      // Preferences
      {
        const r = await getKey('prefs');
        if (r && r.at > (st.prefs || 0)) {
          const patch = {}; for (const k of SYNCED) if (k in (r.data || {})) patch[k] = r.data[k];
          store.setSettings(patch); st.prefs = r.at; out.prefs = 'pulled'; events.emit('settings');
        } else if (!r || r.at < (st.prefs || 0) || !st.prefs) {
          const s = store.getSettings(), data = {}; for (const k of SYNCED) data[k] = s[k];
          st.prefs ||= Date.now(); await putKey('prefs', { at: st.prefs, data }); out.prefs = 'pushed';
        }
      }
      writeJson(syncFile(), st);
      const a = load(); if (a) { a.syncedAt = Date.now(); a.syncError = ''; writeJson(accFile(), a); }
      events.emit('changed', account());
      return out;
    } catch (e) {
      const a = load(); if (a) { a.syncError = String(e.message || e); writeJson(accFile(), a); }
      events.emit('changed', account());
      if (e.status === 401) signOut();
      throw e;
    } finally { applying = false; syncing = null; }
  })());
}
export function startSync() {
  if (DEV() || !token()) return;
  refreshMe().catch(() => {});
  syncNow().catch(() => {});
  setInterval(() => syncNow().catch(() => {}), 10 * 60_000);
}
