// A picture of the Overview for agents: the real Overview drawn in a hidden off-screen
// window (never on the user's screen, whatever tab they are on), returned as a JPEG.
import { BrowserWindow } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let busy = null;

export function overviewShot({ width = 1440 } = {}) {
  return (busy ||= (async () => {
    const win = new BrowserWindow({
      show: false, width, height: 900, frame: false, skipTaskbar: true, backgroundColor: '#151517',
      webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, offscreen: true },
    });
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (e) => e.preventDefault());
      await win.loadFile(path.join(here, '..', 'dist', 'index.html'), { query: { shot: 'overview' } });
      // wait for the widgets (and custom widgets' frames) to draw
      for (let i = 0; i < 40; i++) {
        if (await win.webContents.executeJavaScript('!!document.querySelector(".dash .dash-grid, .dash .empty-dash, .dash .card")', true).catch(() => false)) break;
        await sleep(150);
      }
      await sleep(1500);
      const h = Math.min(4000, Math.max(600, await win.webContents.executeJavaScript('Math.ceil(document.documentElement.scrollHeight)', true).catch(() => 900)));
      win.setContentSize(width, h);
      await sleep(700);
      let img = await win.webContents.capturePage();
      if (img.isEmpty()) throw new Error('The Overview did not draw. Try again in a moment.');
      if (img.getSize().width > 1280) img = img.resize({ width: 1280 });
      return { jpeg: img.toJPEG(72).toString('base64'), height: h, cut: h >= 4000 };
    } finally {
      if (!win.isDestroyed()) win.destroy();
      busy = null;
    }
  })());
}
