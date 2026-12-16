// Bridge for the quick-prompt box only.
const { contextBridge, ipcRenderer } = require('electron');
const on = (ch) => (fn) => { const h = (_e, d) => fn(d); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

contextBridge.exposeInMainWorld('launcher', {
  exec: (item, q) => ipcRenderer.invoke('launcher:exec', item, q),
  run: (text, target) => ipcRenderer.send('launcher:run', { text, target }),
  answer: (id, decision) => ipcRenderer.send('launcher:answer', { id, decision }),
  stop: () => ipcRenderer.send('launcher:stop'),
  fresh: () => ipcRenderer.send('launcher:new'),
  hide: () => ipcRenderer.send('launcher:hide'),
  onShown: on('launcher:shown'),
  onEvent: on('launcher:event'),
  onReset: on('launcher:reset'),
  onClosing: on('launcher:closing'),
  onData: on('launcher:data'),
});
