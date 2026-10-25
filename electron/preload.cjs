const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shengban', {
  open: (query, accompaniment) => ipcRenderer.invoke('source:open', query, accompaniment),
  layout: (bounds, visible) => ipcRenderer.send('source:layout', bounds, visible),
  back: () => ipcRenderer.invoke('source:back'),
  reload: () => ipcRenderer.invoke('source:reload'),
  control: (action, value) => ipcRenderer.invoke('source:control', action, value),
  armCapture: () => ipcRenderer.invoke('capture:arm'),
  disarmCapture: () => ipcRenderer.invoke('capture:disarm'),
  searchLyrics: (query, duration) => ipcRenderer.invoke('lyrics:search', query, duration),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('source:state', listener);
    return () => ipcRenderer.removeListener('source:state', listener);
  },
  onReset: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('source:reset', listener);
    return () => ipcRenderer.removeListener('source:reset', listener);
  },
});
