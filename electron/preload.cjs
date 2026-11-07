const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shengban', {
  initialTheme: process.argv.includes('--kilikili-theme=dark') ? 'dark' : 'light',
  loadTheme: () => ipcRenderer.invoke('appearance:load'),
  saveTheme: (theme) => ipcRenderer.invoke('appearance:save', theme),
  loadFontScale: () => ipcRenderer.invoke('ui-settings:font-scale:load'),
  saveFontScale: (value) => ipcRenderer.invoke('ui-settings:font-scale:save', value),
  loadPageScale: () => ipcRenderer.invoke('ui-settings:page-scale:load'),
  savePageScale: (value) => ipcRenderer.invoke('ui-settings:page-scale:save', value),
  loadWebTheme: () => ipcRenderer.invoke('ui-settings:web-theme:load'),
  saveWebTheme: (value) => ipcRenderer.invoke('ui-settings:web-theme:save', value),
  open: (query, accompaniment, requestId) => ipcRenderer.invoke('source:open', query, accompaniment, requestId),
  openListening: (track, requestId, showVideo) => ipcRenderer.invoke('source:open-listening', track, requestId, showVideo),
  openNetease: (track, requestId) => ipcRenderer.invoke('source:open-netease', track, requestId),
  neteaseAccount: () => ipcRenderer.invoke('netease:account'),
  neteaseLoginStart: () => ipcRenderer.invoke('netease:login-start'),
  neteaseLoginCheck: () => ipcRenderer.invoke('netease:login-check'),
  neteaseLoginCancel: () => ipcRenderer.invoke('netease:login-cancel'),
  neteaseLogout: () => ipcRenderer.invoke('netease:logout'),
  neteasePlaylists: page => ipcRenderer.invoke('netease:playlists', page),
  neteaseSearch: (query, page) => ipcRenderer.invoke('netease:search', query, page),
  neteasePlaylist: (input, page, all) => ipcRenderer.invoke('netease:playlist', input, page, all),
  ensureVideo: () => ipcRenderer.invoke('source:ensure-video'),
  planAudioCache: (urls) => ipcRenderer.invoke('audio-cache:plan', urls),
  audioCacheStats: () => ipcRenderer.invoke('audio-cache:stats'),
  clearAudioCache: () => ipcRenderer.invoke('audio-cache:clear'),
  openLocal: (filePath, title, identity, requestId) => ipcRenderer.invoke('source:open-local', filePath, title, identity, requestId),
  importAudio: () => ipcRenderer.invoke('library:import-audio'),
  browse: (query) => ipcRenderer.invoke('source:browse', query),
  setMode: (mode) => ipcRenderer.invoke('source:mode', mode),
  onBrowserState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('browser:state', listener);
    return () => ipcRenderer.removeListener('browser:state', listener);
  },
  onVideoSelected: (callback) => {
    const listener = (_event, url) => callback(url);
    ipcRenderer.on('source:selected', listener);
    return () => ipcRenderer.removeListener('source:selected', listener);
  },
  layout: (bounds, visible) => ipcRenderer.send('source:layout', bounds, visible),
  back: () => ipcRenderer.invoke('source:back'),
  reload: () => ipcRenderer.invoke('source:reload'),
  control: (action, value, requestId) => ipcRenderer.invoke('source:control', action, value, requestId),
  presentation: (mode, revealPlayback) => ipcRenderer.invoke('source:presentation', mode, revealPlayback),
  loadRecent: () => ipcRenderer.invoke('recent:load'),
  saveRecent: (tracks) => ipcRenderer.invoke('recent:save', tracks),
  loadAudioSettings: () => ipcRenderer.invoke('audio-settings:load'),
  saveAudioSettings: (settings) => ipcRenderer.invoke('audio-settings:save', settings),
  loadLibrary: () => ipcRenderer.invoke('library:load'),
  saveLibrary: (library) => ipcRenderer.invoke('library:save', library),
  loadWorkspace: () => ipcRenderer.invoke('workspace:load'),
  saveWorkspace: (state) => ipcRenderer.invoke('workspace:save', state),
  videoMetadata: (url) => ipcRenderer.invoke('library:metadata', url),
  checkVideo: (url) => ipcRenderer.invoke('library:check-video', url),
  videoComments: (input) => ipcRenderer.invoke('video:comments', input),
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
  downloadAudio: (input) => ipcRenderer.invoke('audio-download:start', input),
  listDownloadedAudio: () => ipcRenderer.invoke('audio-download:list'),
  openDownloadsFolder: () => ipcRenderer.invoke('audio-download:open-folder'),
  onDownloadedAudioChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('audio-download:changed', listener);
    return () => ipcRenderer.removeListener('audio-download:changed', listener);
  },
  cancelAudioDownload: (id) => ipcRenderer.invoke('audio-download:cancel', id),
  onAudioDownloadProgress: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('audio-download:progress', listener);
    return () => ipcRenderer.removeListener('audio-download:progress', listener);
  },
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  isWindowMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onWindowState: (callback) => {
    const listener = (_event, maximized) => callback(maximized);
    ipcRenderer.on('window:state', listener);
    return () => ipcRenderer.removeListener('window:state', listener);
  },
  updateTaskbar: (state) => ipcRenderer.send('taskbar:state', state),
  onTaskbarAction: (callback) => {
    const listener = (_event, action) => {
      if (['previous', 'toggle', 'next'].includes(action)) callback(action);
    };
    ipcRenderer.on('taskbar:action', listener);
    return () => ipcRenderer.removeListener('taskbar:action', listener);
  },
  onTaskbarRequest: callback => {
    const listener = (_event, request) => {
      if (!request || typeof request.id !== 'string' || !['previous', 'toggle', 'next', 'seek', 'volume', 'mute'].includes(request.action)) return;
      void Promise.resolve().then(() => callback(request)).then(
        success => ipcRenderer.send('taskbar:acknowledge', request.id, success === true),
        () => ipcRenderer.send('taskbar:acknowledge', request.id, false),
      );
    };
    ipcRenderer.on('taskbar:request', listener);
    return () => ipcRenderer.removeListener('taskbar:request', listener);
  },
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('source:state', listener);
    return () => ipcRenderer.removeListener('source:state', listener);
  },
  onEnded: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('source:ended', listener);
    return () => ipcRenderer.removeListener('source:ended', listener);
  },
  onReset: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('source:reset', listener);
    return () => ipcRenderer.removeListener('source:reset', listener);
  },
});
