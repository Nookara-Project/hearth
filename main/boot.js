// First thing Hearth runs. Opens the main window right away with the animated loader in it
// (the loader markup from index.html), then loads the rest of the app, which
// can take a few seconds on a slow disk or while antivirus scans the files.
import './rename.js'; // must stay first: moves the old Ike Desktop settings folder
import { app, BrowserWindow, protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mainWindowOptions } from './window-opts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
protocol.registerSchemesAsPrivileged([{ scheme: 'ikewidget', privileges: { standard: true, secure: true } }, { scheme: 'ikemockup', privileges: { standard: true, secure: true } }]); // used by main.js
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required'); // popup sounds, setup music
if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.whenReady().then(() => {
    try {
      // the main window itself, showing just the loader (index.html without its scripts) until
      // main.js has loaded and puts the real UI in it
      const html = fs.readFileSync(path.join(here, '..', 'dist', 'index.html'), 'utf8')
        .replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<link[^>]*>/gi, '');
      const win = new BrowserWindow(mainWindowOptions(here));
      // show it once the loader has painted, or after a moment whatever happens (never stuck invisible)
      const reveal = () => { if (win.isDestroyed() || win.isVisible()) return; if (process.env.IKE_SHOT) win.showInactive(); else { win.show(); win.focus(); } };
      win.once('ready-to-show', reveal);
      setTimeout(reveal, 1200);
      win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      globalThis.__hearthWin = win;
    } catch { /* main.js makes the window itself */ }
    import('./main.js');
  });
}
