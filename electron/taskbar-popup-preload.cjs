const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kilikiliTaskbar', {
  snapshot: () => ipcRenderer.invoke('taskbar-popup:snapshot'),
  request: input => ipcRenderer.invoke('taskbar-popup:request', input),
  setDetached: value => ipcRenderer.invoke('taskbar-popup:detach', value),
  setWidget: value => ipcRenderer.invoke('taskbar-popup:widget', value),
  loadLyrics: (sourceKey, songId) => ipcRenderer.invoke('taskbar-popup:lyrics', sourceKey, songId),
  publishLevels: (sourceKey, levels) => ipcRenderer.send('taskbar-popup:levels', sourceKey, levels),
  startSpectrum: (sourceKey, id) => ipcRenderer.invoke('taskbar-popup:spectrum', sourceKey, id),
  interacting: value => ipcRenderer.send('taskbar-popup:interacting', value === true),
  hide: () => ipcRenderer.send('taskbar-popup:hide'),
  openMain: () => ipcRenderer.send('taskbar-popup:open-main'),
  closeApp: () => ipcRenderer.send('taskbar-popup:close-app'),
  onTime: callback => {
    const listener = (_event, sourceKey, time) => callback(sourceKey, time);
    ipcRenderer.on('taskbar-popup:time', listener);
    return () => ipcRenderer.removeListener('taskbar-popup:time', listener);
  },
  onState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('taskbar-popup:state', listener);
    return () => ipcRenderer.removeListener('taskbar-popup:state', listener);
  },
});
