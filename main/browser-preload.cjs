// Bridge for the Hearth Browser's own frame (tabs, toolbar, status bar) only,
// never for the web pages themselves.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bar', {
  go: (url) => ipcRenderer.send('browser:go', url),
  cmd: (c, arg) => ipcRenderer.send('browser:cmd', c, arg),
  onState: (fn) => { const h = (_e, s) => fn(s); ipcRenderer.on('browser:state', h); ipcRenderer.send('browser:ready'); return () => ipcRenderer.removeListener('browser:state', h); },
  onFocusAddress: (fn) => { const h = () => fn(); ipcRenderer.on('browser:focus-address', h); return () => ipcRenderer.removeListener('browser:focus-address', h); },
});
