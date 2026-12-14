// The only doorway between the page and the computer: named file operations,
// nothing else.
const { contextBridge, ipcRenderer } = require('electron');

const call = (name) => (...args) => ipcRenderer.invoke('overtone:' + name, ...args);

contextBridge.exposeInMainWorld('overtone', {
  info: call('info'),
  list: call('list'),
  read: call('read'),
  write: call('write'),
  remove: call('remove'),
  rename: call('rename'),
  exists: call('exists'),
  export: call('export'),
  reveal: call('reveal'),
  mic: call('mic'),
  micSettings: call('micSettings'),
  packInfo: call('packInfo'),
  packGet: call('packGet'),
  checkUpdates: call('checkUpdates'),
  onProgress: (fn) => ipcRenderer.on('overtone:progress', (_e, o) => fn(o)),
  onAction: (fn) => ipcRenderer.on('overtone:action', (_e, action) => fn(action)),
});
