// Bridge for the working-overlay window only.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
  onState: (fn) => { const h = (_e, d) => fn(d); ipcRenderer.on('overlay:state', h); ipcRenderer.send('overlay:ready'); return () => ipcRenderer.removeListener('overlay:state', h); },
  size: (h) => ipcRenderer.send('overlay:size', h),
  hit: (on) => ipcRenderer.send('overlay:hit', !!on),
  open: (id) => ipcRenderer.send('overlay:open', id),
});
