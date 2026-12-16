// Bridge for the notification popup window only.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('notify', {
  onItems: (fn) => { const h = (_e, d) => fn(d); ipcRenderer.on('notify:items', h); ipcRenderer.send('notify:ready'); return () => ipcRenderer.removeListener('notify:items', h); },
  size: (h) => ipcRenderer.send('notify:size', h),
  dismiss: (id) => ipcRenderer.send('notify:dismiss', id),
  open: (id) => ipcRenderer.send('notify:open', id),
  fix: (id) => ipcRenderer.send('notify:fix', id),
});
