// The only bridge between the page and the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);
const on = (ch) => (fn) => {
  const h = (_e, data) => fn(data);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('ike', {
  // attachments: the real path of a dropped or pasted file ('' for a pasted screenshot), and the file picker
  pathOf: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  pickFiles: () => ipcRenderer.invoke('files:pick'),
  win: { min: call('win:min'), max: call('win:max'), close: call('win:close') },
  settings: { get: call('settings:get'), set: call('settings:set') },
  secrets: { status: call('secrets:status'), set: call('secrets:set') },
  providers: { list: call('providers:list'), detect: call('providers:detect') },
  rateLimits: call('ratelimits:get'),
  refreshRateLimits: call('ratelimits:refresh'),
  claudePlan: call('claude:plan'),
  osUser: call('os:user'),
  reportCrash: (r) => ipcRenderer.send('telemetry:crash', r),
  track: (name, props) => ipcRenderer.send('telemetry:event', { name, props }),
  telemetry: { info: call('telemetry:info'), reset: call('telemetry:reset') },
  threads: {
    list: call('threads:list'), open: call('threads:open'), create: call('threads:create'),
    update: call('threads:update'), remove: call('threads:delete'), stop: call('threads:stop'),
    answer: call('threads:answer'), send: call('threads:send'), setWork: call('threads:setWork'), compact: call('threads:compact'), close: call('threads:close'),
  },
  pickFolder: call('dialog:folder'),
  git: call('git:info'),
  files: call('files:tree'),
  mockupSave: call('mockup:save'),
  filePreview: call('files:preview'), fileOpen: call('files:open'), fileReveal: call('files:reveal'),
  dash: { get: call('dash:get'), put: call('dash:put'), remove: call('dash:remove'), move: call('dash:move'), poll: call('dash:poll'), project: call('dash:project') },
  onDashLayout: on('dash:layout'),
  onDashData: on('dash:data'),
  cloudMemories: { set: call('cloudMemories:set') },
  account: { get: call('account:get'), signIn: call('account:signIn'), cancel: call('account:cancel'), signOut: call('account:signOut'), sync: call('account:sync') },
  onAccount: on('account:changed'),
  update: { get: call('update:get'), install: call('update:install'), check: call('update:check') },
  onUpdate: on('update:changed'),
  setup: { checks: call('setup:checks'), claudeLogin: call('setup:claudeLogin'), codexLogin: call('setup:codexLogin'), done: call('setup:done') },
  openExternal: call('open:external'),
  openPath: call('open:path'),
  remote: { get: call('remote:get'), set: call('remote:set'), dismiss: call('remote:dismiss') },
  onRemote: on('remote:status'),
  remoteSessions: { list: call('remote:sessions'), options: call('remote:options'), start: call('remote:start') },
  onRemoteSessions: on('remote:sessionsChanged'),
  devices: { list: call('devices:list'), cmd: call('devices:cmd'), unsub: call('devices:unsub') },
  onDevices: on('devices:msg'),
  onThreadEvent: on('thread:event'),
  onThreadMeta: on('thread:meta'),
  onRateLimit: on('ratelimit'),
  onCommands: on('commands'),
  claudeCommands: call('commands:claude'),
  claudeLogin: call('claude:login'),
  claudeInstall: call('claude:install'),
  onToast: on('toast'),
  onNavigate: on('navigate'),
  onSettings: on('settings:changed'),
  testNotify: call('notify:test'),
  refreshAccent: call('accent:refresh'),
  openBrowser: call('browser:open'),
  importer: { sessions: call('import:sessions'), session: call('import:session'), sources: call('import:sources'), memories: call('import:memories'), personality: call('import:personality') },
  brain: { get: call('brain:get'), set: call('brain:set') },
  clearBrowser: call('browser:clear'),
  setHotkey: call('launcher:hotkey'),
  openLauncher: call('launcher:open'),
});
