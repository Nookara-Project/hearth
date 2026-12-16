// Options for Hearth's main window. boot.js makes the window (showing the loader) before the
// rest of the app has loaded; main.js then loads the real UI into that same window.
import path from 'node:path';
// IKE_SHOT=1 (tests): every window is parked off-screen so nothing ever pops onto a real screen.
export const parkedPosition = () => (process.env.IKE_SHOT ? { x: -6000, y: 200 } : null);
export const mainWindowOptions = (here) => ({
  width: 1440,
  height: 900,
  minWidth: 900,
  minHeight: 600,
  frame: false,
  show: false, // shown once something has painted, so it never appears blank
  // IKE_SHOT=1: parked off-screen and out of the taskbar, for taking screenshots over CDP
  ...(process.env.IKE_SHOT ? { x: -6000, y: 200, skipTaskbar: true } : {}),
  backgroundColor: '#151517',
  title: 'Hearth',
  webPreferences: {
    preload: path.join(here, 'preload.cjs'),
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
  },
});
