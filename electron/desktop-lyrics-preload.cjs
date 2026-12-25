const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kilikiliDesktopLyrics', {
  initialTheme: process.argv.includes('--kilikili-theme=dark') ? 'dark' : 'light',
  onState(callback) {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('desktop-lyrics:state', listener);
    return () => ipcRenderer.removeListener('desktop-lyrics:state', listener);
  },
  onConfig(callback) {
    const listener = (_event, config) => callback(config);
    ipcRenderer.on('desktop-lyrics:config', listener);
    return () => ipcRenderer.removeListener('desktop-lyrics:config', listener);
  },
  onTime(callback) {
    const listener = (_event, time) => callback(time);
    ipcRenderer.on('desktop-lyrics:time', listener);
    return () => ipcRenderer.removeListener('desktop-lyrics:time', listener);
  },
  setBounds(bounds) {
    return ipcRenderer.invoke('desktop-lyrics:bounds', bounds);
  },
});
