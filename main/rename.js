// Ike Desktop is called Hearth since 0.3.0. Electron keeps settings in %APPDATA%\<app name>, so
// on the first run after the rename, move the old folder over (threads, Overview, keys, logins).
// Imported first in main.js, before anything touches userData.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const appData = app.getPath('appData');
const oldDir = path.join(appData, 'Ike Desktop');
const newDir = path.join(appData, 'Hearth');
if (!process.env.IKE_TEST_UD && fs.existsSync(oldDir) && !fs.existsSync(newDir)) {
  try { fs.renameSync(oldDir, newDir); }
  catch {
    try { fs.cpSync(oldDir, newDir, { recursive: true }); }
    catch { app.setPath('userData', oldDir); } // can't move it (files in use): keep using the old one
  }
}
