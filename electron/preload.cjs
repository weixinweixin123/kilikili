const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shengban', {
  open: (query, accompaniment) => ipcRenderer.invoke('source:open', query, accompaniment),
  layout: (bounds, visible) => ipcRenderer.send('source:layout', bounds, visible),
  back: () => ipcRenderer.invoke('source:back'),
  reload: () => ipcRenderer.invoke('source:reload'),
  control: (action, value) => ipcRenderer.invoke('source:control', action, value),
  presentation: (mode) => ipcRenderer.invoke('source:presentation', mode),
  loadRecent: () => ipcRenderer.invoke('recent:load'),
  saveRecent: (tracks) => ipcRenderer.invoke('recent:save', tracks),
  loadAudioSettings: () => ipcRenderer.invoke('audio-settings:load'),
  saveAudioSettings: (settings) => ipcRenderer.invoke('audio-settings:save', settings),
  onPresentation: (callback) => {
    const listener = (_event, mode) => callback(mode);
    ipcRenderer.on('source:presentation', listener);
    return () => ipcRenderer.removeListener('source:presentation', listener);
  },
  armCapture: () => ipcRenderer.invoke('capture:arm'),
  disarmCapture: () => ipcRenderer.invoke('capture:disarm'),
  armMicrophone: () => ipcRenderer.invoke('microphone:arm'),
  disarmMicrophone: () => ipcRenderer.invoke('microphone:disarm'),
  recordingGuard: (dirty) => ipcRenderer.send('recording:guard', dirty),
  saveRecording: (bytes, title) => ipcRenderer.invoke('recording:save', bytes, title),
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
