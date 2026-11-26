const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mini', {
  getState: () => ipcRenderer.invoke('state:get'),
  setState: (patch) => ipcRenderer.send('state:set', patch),
  setEditing: (value) => ipcRenderer.send('ui:editing', !!value),
  setQuickSites: (sites) => ipcRenderer.send('quick-sites:set', sites),
  addHistory: (item) => ipcRenderer.send('history:add', item),
  removeHistory: (id) => ipcRenderer.send('history:remove', id),
  clearHistory: () => ipcRenderer.send('history:clear'),
  minimize: () => ipcRenderer.send('win:minimize'),
  close: () => ipcRenderer.send('win:close'),
  toggleTop: () => ipcRenderer.send('win:toggle-top'),
  resizeStart: (data) => ipcRenderer.send('win:resize-start', data),
  resizeMove: (point) => ipcRenderer.send('win:resize-move', point),
  resizeEnd: () => ipcRenderer.send('win:resize-end'),
  onStateChanged: (cb) => ipcRenderer.on('state:changed', (_event, state) => cb(state)),
  onCommand: (cb) => ipcRenderer.on('cmd', (_event, command) => cb(command)),
});
