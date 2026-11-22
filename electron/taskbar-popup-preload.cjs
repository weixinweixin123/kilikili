const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kilikiliTaskbar', {
  snapshot: () => ipcRenderer.invoke('taskbar-popup:snapshot'),
  request: input => ipcRenderer.invoke('taskbar-popup:request', input),
  interacting: value => ipcRenderer.send('taskbar-popup:interacting', value === true),
  hide: () => ipcRenderer.send('taskbar-popup:hide'),
  openMain: () => ipcRenderer.send('taskbar-popup:open-main'),
  closeApp: () => ipcRenderer.send('taskbar-popup:close-app'),
  onState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('taskbar-popup:state', listener);
    return () => ipcRenderer.removeListener('taskbar-popup:state', listener);
  },
});
