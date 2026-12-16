// Background updates: checks cdn.nookara.cc/hearth/, downloads quietly, then the header shows
// "Update ready" until you restart. Checks 15 s after start, every 30 minutes, when the window
// comes back after 10+ minutes away, and whenever you press Check for updates.
import { app } from 'electron';
import { EventEmitter } from 'node:events';
import updaterPkg from 'electron-updater';
const { autoUpdater } = updaterPkg;

export const events = new EventEmitter();
// status: idle | checking | downloading | ready ; result of the last finished check: uptodate | error
let state = { status: 'idle', version: null, percent: 0, current: app.getVersion(), lastCheck: null, result: null, dev: !app.isPackaged };
export const status = () => state;
const set = patch => { state = { ...state, ...patch }; events.emit('changed', state); };

let started = false;
export function start() {
  if (!app.isPackaged) return;
  started = true;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = null;
  autoUpdater.on('checking-for-update', () => state.status !== 'ready' && set({ status: 'checking', result: null }));
  autoUpdater.on('update-available', i => set({ status: 'downloading', version: i.version, percent: 0, lastCheck: Date.now(), result: null }));
  autoUpdater.on('update-not-available', () => state.status !== 'ready' && set({ status: 'idle', lastCheck: Date.now(), result: 'uptodate' }));
  autoUpdater.on('download-progress', p => set({ status: 'downloading', percent: Math.round(p.percent || 0) }));
  autoUpdater.on('update-downloaded', i => set({ status: 'ready', version: i.version, percent: 100 }));
  autoUpdater.on('error', () => state.status !== 'ready' && set({ status: 'idle', lastCheck: Date.now(), result: 'error' }));
  setTimeout(check, 15_000);
  setInterval(check, 30 * 60_000).unref();
}
function check() {
  if (!started || state.status === 'ready' || state.status === 'checking' || state.status === 'downloading') return Promise.resolve(state);
  return autoUpdater.checkForUpdates().then(() => state, () => state);
}
// The button: checks right away (a download already running or waiting just reports itself).
export const checkNow = () => (app.isPackaged ? check() : Promise.resolve(state));
// Window focused again: check if the last one was a while ago.
export function onFocus() { if (started && (!state.lastCheck || Date.now() - state.lastCheck > 10 * 60_000)) check(); }
export function install() { if (state.status === 'ready') setImmediate(() => autoUpdater.quitAndInstall(true, true)); } // silent: no install-location screen, reopens after
