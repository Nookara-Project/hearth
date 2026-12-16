// Stand-in for the 'electron' module when Hearth runs headless (Hearth Cloud). The engine in main/ imports
// a few Electron APIs (paths, version, encryption, fetch, opening links); these give the same answers on a
// server. Window classes exist so imports work, but making one fails with a clear message.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
export const dataDir = () => process.env.HEARTH_HOME || path.join(os.homedir(), '.hearth');
fs.mkdirSync(dataDir(), { recursive: true, mode: 0o700 });

// ---------- app ----------
const bus = new EventEmitter();
export const app = {
  isPackaged: !process.env.HEARTH_DEV,   // packaged = always the real relay / servers
  getVersion: () => pkg.version,
  getName: () => 'Hearth',
  getLocale: () => Intl.DateTimeFormat().resolvedOptions().locale || 'en-US',
  getPath(name) {
    const d = dataDir();
    switch (name) {
      case 'home': return os.homedir();
      case 'temp': return os.tmpdir();
      case 'downloads': { const p = path.join(d, 'downloads'); fs.mkdirSync(p, { recursive: true }); return p; }
      case 'appData': return path.dirname(d);
      case 'exe': return process.execPath;
      default: return d;     // userData, logs, sessionData...
    }
  },
  setPath() {},
  on: (e, f) => { bus.on(e, f); return app; },
  once: (e, f) => { bus.once(e, f); return app; },
  off: (e, f) => { bus.off(e, f); return app; },
  emit: (e, ...a) => bus.emit(e, ...a),
  whenReady: () => Promise.resolve(),
  isReady: () => true,
  requestSingleInstanceLock: () => true,
  setAsDefaultProtocolClient: () => false,
  setAppUserModelId() {},
  quit() { bus.emit('before-quit'); bus.emit('will-quit'); setTimeout(() => process.exit(0), 50).unref?.(); },
  exit: (c = 0) => process.exit(c),
  relaunch() {},
  getAppPath: () => root,
  commandLine: { appendSwitch() {} },
};

// ---------- safeStorage: AES-256-GCM with a key file only this user can read ----------
function key() {
  const f = path.join(dataDir(), '.key');
  try { const k = fs.readFileSync(f); if (k.length === 32) return k; } catch { /* first run */ }
  const k = crypto.randomBytes(32);
  fs.writeFileSync(f, k, { mode: 0o600 });
  return k;
}
export const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString(s) {
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv);
    const body = Buffer.concat([c.update(String(s), 'utf8'), c.final()]);
    return Buffer.concat([Buffer.from('HC1'), iv, c.getAuthTag(), body]);
  },
  decryptString(buf) {
    const b = Buffer.from(buf);
    if (b.subarray(0, 3).toString() !== 'HC1') throw new Error('not a Hearth Cloud secret');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(3, 15));
    d.setAuthTag(b.subarray(15, 31));
    return Buffer.concat([d.update(b.subarray(31)), d.final()]).toString('utf8');
  },
};

// ---------- the rest ----------
export const net = { fetch: (...a) => globalThis.fetch(...a) };
export const shell = {
  openExternal: async (url) => { process.stderr.write(`\nOpen this link in a browser:\n  ${url}\n\n`); },
  openPath: async () => 'No desktop on a Hearth Cloud machine',
  showItemInFolder() {},
};
const noWindows = () => { throw new Error('There are no windows on a Hearth Cloud machine'); };
class Win extends EventEmitter { constructor() { super(); noWindows(); } static getAllWindows() { return []; } static getFocusedWindow() { return null; } static fromWebContents() { return null; } }
export const BrowserWindow = Win;
export class WebContentsView extends Win {}
export class Tray extends Win {}
export const ipcMain = Object.assign(new EventEmitter(), { handle() {}, removeHandler() {} });
export const screen = { getPrimaryDisplay: () => ({ id: 0, workArea: { x: 0, y: 0, width: 1920, height: 1080 }, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }), getAllDisplays: () => [], getDisplayMatching: () => screen.getPrimaryDisplay(), on() {} };
const img = { resize() { return img; }, toBitmap: () => Buffer.alloc(0), toPNG: () => Buffer.alloc(0), toDataURL: () => '', isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }) };
export const nativeImage = { createFromPath: () => img, createFromBuffer: () => img, createFromDataURL: () => img, createEmpty: () => img };
export const clipboard = { writeText() {}, readText: () => '' };
export const Menu = { buildFromTemplate: () => ({ popup() {} }), setApplicationMenu() {} };
export const globalShortcut = { register: () => false, unregister() {}, unregisterAll() {}, isRegistered: () => false };
export const dialog = { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }), showMessageBox: async () => ({ response: 0 }), showErrorBox() {} };
export const protocol = { registerSchemesAsPrivileged() {}, handle() {}, registerFileProtocol() {} };
export const session = { defaultSession: { webRequest: { onBeforeSendHeaders() {}, onHeadersReceived() {} }, setPermissionRequestHandler() {}, clearStorageData: async () => {}, cookies: { get: async () => [] } }, fromPartition: () => session.defaultSession };
export const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleTime: () => 0 });
export const nativeTheme = { shouldUseDarkColors: true, themeSource: 'dark', on() {} };
export const Notification = class { static isSupported() { return false; } show() {} on() {} };
export const webContents = { getAllWebContents: () => [] };
export default { app, safeStorage, net, shell, BrowserWindow, WebContentsView, Tray, ipcMain, screen, nativeImage, clipboard, Menu, globalShortcut, dialog, protocol, session, powerMonitor, nativeTheme, Notification, webContents };
