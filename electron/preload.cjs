const { contextBridge, ipcRenderer } = require('electron');
const doubleClickTimeArgument = '--kilikili-double-click-time=';

contextBridge.exposeInMainWorld('shengban', {
  initialTheme: process.argv.includes('--kilikili-theme=dark') ? 'dark' : 'light',
  doubleClickTime: Number(process.argv.find(arg => arg.startsWith(doubleClickTimeArgument))?.slice(doubleClickTimeArgument.length)) || 500,
  loadStartupSettings: () => ipcRenderer.invoke('settings:startup'),
  loadSyncedSettings: () => ipcRenderer.invoke('settings:load'),
  resetSettings: () => ipcRenderer.invoke('settings:reset'),
  loginStartupStatus: () => ipcRenderer.invoke('login-startup:status'),
  setLoginStartup: enabled => ipcRenderer.invoke('login-startup:set', enabled),
  appUpdateStatus: () => ipcRenderer.invoke('app-update:status'),
  saveAppAutoUpdate: enabled => ipcRenderer.invoke('app-update:auto:save', enabled),
  checkAppUpdate: () => ipcRenderer.invoke('app-update:check'),
  downloadAppUpdate: () => ipcRenderer.invoke('app-update:download'),
  installAppUpdate: () => ipcRenderer.invoke('app-update:install'),
  onAppUpdateStatus: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('app-update:status', listener);
    return () => ipcRenderer.removeListener('app-update:status', listener);
  },
  onSyncedSettingsChanged: callback => {
    const listener = (_event, settings) => callback(settings);
    ipcRenderer.on('settings:changed', listener);
    return () => ipcRenderer.removeListener('settings:changed', listener);
  },
  loadTheme: () => ipcRenderer.invoke('appearance:load'),
  saveTheme: (theme) => ipcRenderer.invoke('appearance:save', theme),
  loadFontScale: () => ipcRenderer.invoke('ui-settings:font-scale:load'),
  saveFontScale: (value) => ipcRenderer.invoke('ui-settings:font-scale:save', value),
  saveFontWeight: value => ipcRenderer.invoke('ui-settings:font-weight:save', value),
  savePageFonts: (value, base) => ipcRenderer.invoke('ui-settings:page-fonts:save', value, base),
  loadFontFamily: () => ipcRenderer.invoke('ui-settings:font-family:load'),
  saveFontFamily: (value) => ipcRenderer.invoke('ui-settings:font-family:save', value),
  loadPlaylistDisplay: () => ipcRenderer.invoke('ui-settings:playlist-display:load'),
  savePlaylistSections: (value, base) => ipcRenderer.invoke('ui-settings:playlist-sections:save', value, base),
  savePlaylistDisplay: (value, base) => ipcRenderer.invoke('ui-settings:playlist-display:save', value, ...(base === undefined ? [] : [base])),
  loadPlaylistIconButtons: () => ipcRenderer.invoke('ui-settings:playlist-icon-buttons:load'),
  savePlaylistIconButtons: value => ipcRenderer.invoke('ui-settings:playlist-icon-buttons:save', value),
  loadNeteaseFullPlaylist: () => ipcRenderer.invoke('ui-settings:netease-full-playlist:load'),
  loadShufflePlaylistTracks: () => ipcRenderer.invoke('ui-settings:shuffle-playlist-tracks:load'),
  saveShufflePlaylistTracks: value => ipcRenderer.invoke('ui-settings:shuffle-playlist-tracks:save', value),
  saveNeteaseFullPlaylist: value => ipcRenderer.invoke('ui-settings:netease-full-playlist:save', value),
  loadTrackIndicators: () => ipcRenderer.invoke('ui-settings:track-indicators:load'),
  loadTrackLocateSelection: () => ipcRenderer.invoke('ui-settings:track-locate-selection:load'),
  saveTrackLocateSelection: value => ipcRenderer.invoke('ui-settings:track-locate-selection:save', value),
  loadReorderAnimation: () => ipcRenderer.invoke('ui-settings:reorder-animation:load'),
  saveReorderAnimation: value => ipcRenderer.invoke('ui-settings:reorder-animation:save', value),
  loadTrackHoverStyle: () => ipcRenderer.invoke('ui-settings:track-hover-style:load'),
  saveTrackHoverStyle: value => ipcRenderer.invoke('ui-settings:track-hover-style:save', value),
  saveMusicMotionStrength: value => ipcRenderer.invoke('ui-settings:music-motion-strength:save', value),
  saveLyricLayout: value => ipcRenderer.invoke('ui-settings:lyric-layout:save', value),
  saveLyricAppearance: (value, base) => ipcRenderer.invoke('ui-settings:lyric-appearance:save', value, base),
  saveWallpaperTheme: (value, base) => ipcRenderer.invoke('ui-settings:wallpaper-theme:save', value, base),
  currentWallpaper: refresh => ipcRenderer.invoke('wallpaper-engine:current', refresh),
  locateWallpaperEngine: () => ipcRenderer.invoke('wallpaper-engine:locate'),
  saveStudyVoices: (value, base) => ipcRenderer.invoke('ui-settings:study-voices:save', value, base),
  saveVinylThickness: value => ipcRenderer.invoke('ui-settings:vinyl-thickness:save', value),
  saveVinylEffect: value => ipcRenderer.invoke('ui-settings:vinyl-effect:save', value),
  saveVinylRotation: value => ipcRenderer.invoke('ui-settings:vinyl-rotation:save', value),
  saveProgressMotion: value => ipcRenderer.invoke('ui-settings:progress-motion:save', value),
  savePlaylistScrollbar: value => ipcRenderer.invoke('ui-settings:playlist-scrollbar:save', value),
  saveTrackDividers: value => ipcRenderer.invoke('ui-settings:track-dividers:save', value),
  saveCoverGlow: (value, base) => ipcRenderer.invoke('ui-settings:cover-glow:save', value, base),
  saveInspiration: (value, base) => ipcRenderer.invoke('ui-settings:inspiration:save', value, base),
  saveCoverPresentation: (value, previous) => ipcRenderer.invoke('ui-settings:cover-presentation:save', value, previous),
  saveNeteaseQuality: value => ipcRenderer.invoke('ui-settings:netease-quality:save', value),
  saveQQMusicQuality: value => ipcRenderer.invoke('ui-settings:qqmusic-quality:save', value),
  saveDownloadFormat: value => ipcRenderer.invoke('ui-settings:download-format:save', value),
  saveAccent: value => ipcRenderer.invoke('ui-settings:accent:save', value),
  saveCoverGlowStrength: value => ipcRenderer.invoke('ui-settings:cover-glow-strength:save', value),
  loadRecentPlaylistsFirst: () => ipcRenderer.invoke('recent-playlists-first:load'),
  saveRecentPlaylistsFirst: value => ipcRenderer.invoke('recent-playlists-first:save', value),
  loadSkipUnavailable: () => ipcRenderer.invoke('skip-unavailable:load'),
  saveSkipUnavailable: value => ipcRenderer.invoke('skip-unavailable:save', value),
  saveShufflePrevious: value => ipcRenderer.invoke('shuffle-previous:save', value),
  loadWheelControls: () => ipcRenderer.invoke('ui-settings:wheel-controls:load'),
  saveWheelControls: value => ipcRenderer.invoke('ui-settings:wheel-controls:save', value),
  loadNeteaseRefreshMinutes: () => ipcRenderer.invoke('ui-settings:netease-refresh:load'),
  saveNeteaseRefreshMinutes: value => ipcRenderer.invoke('ui-settings:netease-refresh:save', value),
  loadQQMusicRefreshMinutes: () => ipcRenderer.invoke('ui-settings:qqmusic-refresh:load'),
  saveQQMusicRefreshMinutes: value => ipcRenderer.invoke('ui-settings:qqmusic-refresh:save', value),
  saveTrackIndicators: (value, base) => ipcRenderer.invoke('ui-settings:track-indicators:save', value, ...(base === undefined ? [] : [base])),
  loadPageScale: () => ipcRenderer.invoke('ui-settings:page-scale:load'),
  savePageScale: (value) => ipcRenderer.invoke('ui-settings:page-scale:save', value),
  savePageShortcuts: value => ipcRenderer.invoke('ui-settings:page-shortcuts:save', value),
  saveBottomBarButtons: (value, base) => ipcRenderer.invoke('ui-settings:bottom-bar-buttons:save', value, base),
  onPageShortcutAction: callback => {
    const listener = (_event, action) => {
      if (action === 'zoomIn' || action === 'zoomOut') callback(action);
    };
    ipcRenderer.on('page-shortcuts:action', listener);
    return () => ipcRenderer.removeListener('page-shortcuts:action', listener);
  },
  loadWebTheme: () => ipcRenderer.invoke('ui-settings:web-theme:load'),
  saveWebTheme: (value) => ipcRenderer.invoke('ui-settings:web-theme:save', value),
  loadPopupTiming: () => ipcRenderer.invoke('ui-settings:popup-timing:load'),
  loadTaskbarPopupTheme: () => ipcRenderer.invoke('taskbar-popup-theme:load'),
  saveTaskbarPopupTheme: value => ipcRenderer.invoke('taskbar-popup-theme:save', value),
  loadTaskbarHiddenPlaylists: () => ipcRenderer.invoke('taskbar-playlists:load'),
  saveTaskbarHiddenPlaylists: ids => ipcRenderer.invoke('taskbar-playlists:save', ids),
  loadTaskbarLyrics: () => ipcRenderer.invoke('taskbar-lyrics:load'),
  saveTaskbarLyrics: value => ipcRenderer.invoke('taskbar-lyrics:save', value),
  loadDesktopLyrics: () => ipcRenderer.invoke('desktop-lyrics:load'),
  saveDesktopLyrics: value => ipcRenderer.invoke('desktop-lyrics:save', value),
  loadDesktopLyricsScale: () => ipcRenderer.invoke('desktop-lyrics-scale:load'),
  saveDesktopLyricsScale: value => ipcRenderer.invoke('desktop-lyrics-scale:save', value),
  saveDesktopLyricsLocked: value => ipcRenderer.invoke('desktop-lyrics-locked:save', value),
  saveDesktopLyricsLines: value => ipcRenderer.invoke('desktop-lyrics-lines:save', value),
  saveDesktopLyricsColor: value => ipcRenderer.invoke('desktop-lyrics-color:save', value),
  saveDesktopLyricsOpacity: value => ipcRenderer.invoke('desktop-lyrics-opacity:save', value),
  savePopupTiming: (value, base) => ipcRenderer.invoke('ui-settings:popup-timing:save', value, ...(base === undefined ? [] : [base])),
  loadGlobalShortcuts: () => ipcRenderer.invoke('global-shortcuts:load'),
  saveGlobalShortcuts: value => ipcRenderer.invoke('global-shortcuts:save', value),
  setGlobalShortcutRecording: value => ipcRenderer.invoke('global-shortcuts:recording', value),
  onGlobalShortcutAction: callback => {
    const listener = (_event, action) => {
      if (['toggle', 'previous', 'next', 'volumeUp', 'volumeDown', 'mute'].includes(action)) callback(action);
    };
    ipcRenderer.on('global-shortcuts:action', listener);
    return () => ipcRenderer.removeListener('global-shortcuts:action', listener);
  },
  open: (query, accompaniment, requestId, provider) => ipcRenderer.invoke('source:open', query, accompaniment, requestId, ...(provider === undefined ? [] : [provider])),
  openListening: (track, requestId, showVideo, ...options) => ipcRenderer.invoke('source:open-listening', track, requestId, showVideo, ...options),
  openNetease: (track, requestId, ...options) => ipcRenderer.invoke('source:open-netease', track, requestId, ...options),
  openQQMusic: (track, requestId, ...options) => ipcRenderer.invoke('source:open-qqmusic', track, requestId, ...options),
  switchAccompaniment: (track, requestId, previousRequest, enabled, showVideo) =>
    ipcRenderer.invoke('source:switch-accompaniment', track, requestId, previousRequest, enabled, showVideo),
  resolveQQMusicLink: input => ipcRenderer.invoke('qqmusic:resolve-link', input),
  qqMusicLookup: (query, page, playlistAction) => ipcRenderer.invoke('qqmusic:lookup', query, page, playlistAction),
  followQQMusicPlaylist: (input, account) => ipcRenderer.invoke('qqmusic:follow-playlist', input, account),
  refreshQQMusicPlaylist: (id, visible) => ipcRenderer.invoke('qqmusic:refresh-playlist', id, visible),
  retryOnlineSourcesAfterReconnect: failedQQRead => ipcRenderer.invoke('online-sources:reconnected', failedQQRead),
  qqMusicAccount: details => ipcRenderer.invoke('qqmusic:account', details === true),
  qqMusicLogin: () => ipcRenderer.invoke('qqmusic:login'),
  qqMusicLogout: () => ipcRenderer.invoke('qqmusic:logout'),
  qqMusicDirectory: force => ipcRenderer.invoke('qqmusic:directory', force),
  syncQQMusicAccountPlaylists: () => ipcRenderer.invoke('qqmusic:sync-account-playlists'),
  qqMusicPreferences: account => ipcRenderer.invoke('qqmusic:preferences', account),
  saveQQMusicPreference: (field, account, values) => ipcRenderer.invoke('qqmusic:save-preference', field, account, values),
  onQQMusicPreferenceChanged: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('qqmusic:preference-changed', listener);
    return () => ipcRenderer.removeListener('qqmusic:preference-changed', listener);
  },
  qqMusicAccountPlaylist: (account, id, force) => ipcRenderer.invoke('qqmusic:account-playlist', account, id, force),
  setVisibleQQMusicPlaylist: (account, id, previewFailed) => ipcRenderer.invoke('qqmusic:visible-playlist', account, id, previewFailed),
  qqMusicManagePlaylist: input => ipcRenderer.invoke('qqmusic:manage-playlist', input),
  qqMusicChangeTracks: input => ipcRenderer.invoke('qqmusic:change-tracks', input),
  qqMusicReorderTracks: input => ipcRenderer.invoke('qqmusic:reorder-tracks', input),
  qqMusicCheckTracks: urls => ipcRenderer.invoke('qqmusic:check-tracks', urls),
  qqMusicCleanupTracks: input => ipcRenderer.invoke('qqmusic:cleanup-tracks', input),
  onQQMusicAccountChanged: callback => {
    const listener = () => callback();
    ipcRenderer.on('qqmusic:account-changed', listener);
    return () => ipcRenderer.removeListener('qqmusic:account-changed', listener);
  },
  onQQMusicDirectoryChanged: callback => {
    const listener = (_event, directory) => callback(directory);
    ipcRenderer.on('qqmusic:directory-changed', listener);
    return () => ipcRenderer.removeListener('qqmusic:directory-changed', listener);
  },
  onQQMusicPlaylistChanged: callback => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('qqmusic:playlist-changed', listener);
    return () => ipcRenderer.removeListener('qqmusic:playlist-changed', listener);
  },
  onFollowedQQMusicRefresh: callback => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('qqmusic:followed-refresh', listener);
    return () => ipcRenderer.removeListener('qqmusic:followed-refresh', listener);
  },
  qqMusicLyrics: (url, refresh) => ipcRenderer.invoke('qqmusic:lyrics', url, refresh),
  qqMusicComments: input => ipcRenderer.invoke('qqmusic:comments', input),
  bilibiliAccount: () => ipcRenderer.invoke('bilibili-account:status'),
  bilibiliLogin: () => ipcRenderer.invoke('bilibili-account:login'),
  bilibiliLogout: () => ipcRenderer.invoke('bilibili-account:logout'),
  onBilibiliAccountChanged: callback => {
    const listener = () => callback();
    ipcRenderer.on('bilibili-account:changed', listener);
    return () => ipcRenderer.removeListener('bilibili-account:changed', listener);
  },
  neteaseAccount: force => ipcRenderer.invoke('netease:account', ...(force === undefined ? [] : [force])),
  neteaseLoginStart: () => ipcRenderer.invoke('netease:login-start'),
  neteaseLoginCheck: () => ipcRenderer.invoke('netease:login-check'),
  neteaseLoginCancel: () => ipcRenderer.invoke('netease:login-cancel'),
  neteaseLogout: () => ipcRenderer.invoke('netease:logout'),
  neteaseLogoutConfirm: () => ipcRenderer.invoke('netease:logout-confirm'),
  onNeteaseAccountChanged: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('netease:account-changed', listener);
    return () => ipcRenderer.removeListener('netease:account-changed', listener);
  },
  onNeteaseMetadataChanged: callback => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('netease:metadata-changed', listener);
    return () => ipcRenderer.removeListener('netease:metadata-changed', listener);
  },
  neteasePlaylists: (page, force) => ipcRenderer.invoke('netease:playlists', page, ...(force === undefined ? [] : [force])),
  loadNeteaseOrder: accountId => ipcRenderer.invoke('netease:order:load', accountId),
  saveNeteaseOrder: (accountId, order) => ipcRenderer.invoke('netease:order:save', accountId, order),
  onNeteaseOrderChanged: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('netease:order:changed', listener);
    return () => ipcRenderer.removeListener('netease:order:changed', listener);
  },
  loadNeteaseVisibility: accountId => ipcRenderer.invoke('netease:visibility:load', accountId),
  saveNeteaseVisibility: (accountId, selected) => ipcRenderer.invoke('netease:visibility:save', accountId, selected),
  onNeteaseVisibilityChanged: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('netease:visibility:changed', listener);
    return () => ipcRenderer.removeListener('netease:visibility:changed', listener);
  },
  neteaseLocalStatus: () => ipcRenderer.invoke('netease:local:status'),
  setNeteaseLocalEnabled: enabled => ipcRenderer.invoke('netease:local:enabled', enabled),
  scanNeteaseLocal: () => ipcRenderer.invoke('netease:local:scan'),
  addNeteaseLocalDirectory: () => ipcRenderer.invoke('netease:local:add-directory'),
  removeNeteaseLocalDirectory: directory => ipcRenderer.invoke('netease:local:remove-directory', directory),
  openNeteaseLocalDirectory: directory => ipcRenderer.invoke('netease:local:open-directory', directory),
  neteaseSearch: (query, page) => ipcRenderer.invoke('netease:search', query, page),
  beginRecognition: mode => ipcRenderer.invoke('recognition:begin', mode),
  cancelRecognition: id => ipcRenderer.invoke('recognition:cancel', id),
  recognizeSong: (id, samples) => ipcRenderer.invoke('recognition:match', id, samples),
  neteasePlaylist: (input, page, all, force, pinnedUrl) => ipcRenderer.invoke('netease:playlist', input, page, all, ...(pinnedUrl ? [force, pinnedUrl] : force === undefined ? [] : [force])),
  neteaseChangeTracks: input => ipcRenderer.invoke('netease:playlist-tracks', input),
  neteaseManagePlaylist: input => ipcRenderer.invoke('netease:playlist-manage', input),
  neteaseMoveTracks: input => ipcRenderer.invoke('netease:playlist-move-tracks', input),
  neteaseReorderTracks: input => ipcRenderer.invoke('netease:playlist-reorder-tracks', input),
  neteaseLyrics: (url, refresh) => ipcRenderer.invoke('netease:lyrics', url, refresh),
  japaneseReadings: lines => ipcRenderer.invoke('lyrics:japanese-readings', lines),
  loadStudyPage: song => ipcRenderer.invoke('lyrics:study-page', song),
  saveStudyEdits: (edits, importing) => ipcRenderer.invoke('lyrics:study-edit', edits, importing),
  onStudyChanged: callback => {
    const listener = (_event, songs) => callback(songs);
    ipcRenderer.on('lyrics:study-changed', listener);
    return () => ipcRenderer.removeListener('lyrics:study-changed', listener);
  },
  lookupStudyWord: (word, language) => ipcRenderer.invoke('lyrics:study-word', word, language),
  listSystemStudyVoices: () => ipcRenderer.invoke('lyrics:study-voices'),
  readStudyWord: (word, language, voice) => ipcRenderer.invoke('lyrics:study-voice', word, language, voice),
  copyLyrics: text => ipcRenderer.invoke('lyrics:copy', text),
  neteaseComments: input => ipcRenderer.invoke('netease:comments', input),
  ensureVideo: () => ipcRenderer.invoke('source:ensure-video'),
  planAudioCache: (urls) => ipcRenderer.invoke('audio-cache:plan', urls),
  audioCacheStats: () => ipcRenderer.invoke('audio-cache:stats'),
  setAudioCacheLimit: (limitMb) => ipcRenderer.invoke('audio-cache:limit', limitMb),
  clearAudioCache: () => ipcRenderer.invoke('audio-cache:clear'),
  openLocal: (filePath, title, identity, requestId, ...options) => ipcRenderer.invoke('source:open-local', filePath, title, identity, requestId, ...options),
  importAudio: () => ipcRenderer.invoke('library:import-audio'),
  resolveDouyinLink: input => ipcRenderer.invoke('source:resolve-douyin', input),
  suggestSearch: (provider, query) => ipcRenderer.invoke('search:suggest', provider, query),
  browse: (query, provider) => ipcRenderer.invoke('source:browse', query, ...(provider === undefined ? [] : [provider])),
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
  layout: (bounds, visible, menuOverVideo, listeningVideoPage) =>
    ipcRenderer.send('source:layout', bounds, visible, menuOverVideo, listeningVideoPage),
  back: () => ipcRenderer.invoke('source:back'),
  reload: () => ipcRenderer.invoke('source:reload'),
  control: (action, value, requestId) => ipcRenderer.invoke('source:control', action, value, requestId),
  presentation: (mode, revealPlayback) => ipcRenderer.invoke('source:presentation', mode, revealPlayback),
  lyricsPresentation: mode => ipcRenderer.invoke('lyrics:presentation', mode),
  onLyricsPresentation: callback => {
    const listener = (_event, mode) => callback(mode);
    ipcRenderer.on('lyrics:presentation', listener);
    return () => ipcRenderer.removeListener('lyrics:presentation', listener);
  },
  loadRecent: () => ipcRenderer.invoke('recent:load'),
  saveRecent: (tracks) => ipcRenderer.invoke('recent:save', tracks),
  loadAudioSettings: () => ipcRenderer.invoke('audio-settings:load'),
  saveAudioSettings: (settings) => ipcRenderer.invoke('audio-settings:save', settings),
  listAudioOutputs: () => ipcRenderer.invoke('audio-outputs:list'),
  loadEqualizerDevices: () => ipcRenderer.invoke('equalizer-devices:load'),
  saveEqualizerDevice: (id, settings) => ipcRenderer.invoke('equalizer-devices:save', id, settings),
  loadLibrary: () => ipcRenderer.invoke('library:load'),
  saveLibrary: (library) => ipcRenderer.invoke('library:save', library),
  loadLibraryState: () => ipcRenderer.invoke('library:state:load'),
  playlistBindingsStatus: () => ipcRenderer.invoke('playlist-bindings:status'),
  listBindingSources: (provider, force) => ipcRenderer.invoke('playlist-bindings:list', provider, force),
  bindPlaylistSource: input => ipcRenderer.invoke('playlist-bindings:bind', input),
  removePlaylistBinding: id => ipcRenderer.invoke('playlist-bindings:remove', id),
  syncPlaylistBindings: id => ipcRenderer.invoke('playlist-bindings:sync', id),
  refreshOpenedPlaylistBindings: id => ipcRenderer.invoke('playlist-bindings:playlist-opened', id),
  syncPlaylistBinding: id => ipcRenderer.invoke('playlist-bindings:sync-source', id),
  onPlaylistBindingsChanged: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('playlist-bindings:changed', listener);
    return () => ipcRenderer.removeListener('playlist-bindings:changed', listener);
  },
  saveLibraryState: (library, base) => ipcRenderer.invoke('library:state:save', library, base),
  appendLibraryTracks: (id, tracks) => ipcRenderer.invoke('library:append-tracks', id, tracks),
  moveLibraryTracks: (source, target, urls) => ipcRenderer.invoke('library:move-tracks', source, target, urls),
  openSongPage: url => ipcRenderer.invoke('library:open-song-page', url),
  onLibraryChanged: callback => {
    const listener = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on('library:changed', listener);
    return () => ipcRenderer.removeListener('library:changed', listener);
  },
  librarySyncStatus: () => ipcRenderer.invoke('library-sync:status'),
  baiduDriveStatus: () => ipcRenderer.invoke('baidu-drive:status'),
  configureBaiduDrive: config => ipcRenderer.invoke('baidu-drive:configure', config),
  loginBaiduDrive: () => ipcRenderer.invoke('baidu-drive:login'),
  enableBaiduDrive: () => ipcRenderer.invoke('baidu-drive:enable'),
  logoutBaiduDrive: () => ipcRenderer.invoke('baidu-drive:logout'),
  onBaiduDriveStatus: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('baidu-drive:status', listener);
    return () => ipcRenderer.removeListener('baidu-drive:status', listener);
  },
  chooseLibrarySyncDirectory: () => ipcRenderer.invoke('library-sync:choose'),
  setLibrarySyncEnabled: enabled => ipcRenderer.invoke('library-sync:enabled', enabled),
  setSyncCategory: (category, enabled) => ipcRenderer.invoke('library-sync:category', category, enabled),
  setSettingsSyncEnabled: enabled => ipcRenderer.invoke('library-sync:settings-enabled', enabled),
  syncLibrary: () => ipcRenderer.invoke('library-sync:run'),
  openLibrarySyncDirectory: () => ipcRenderer.invoke('library-sync:open'),
  exportLibrary: () => ipcRenderer.invoke('library:export'),
  importLibrary: () => ipcRenderer.invoke('library:import'),
  onLibrarySyncStatus: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('library-sync:status', listener);
    return () => ipcRenderer.removeListener('library-sync:status', listener);
  },
  loadWorkspace: () => ipcRenderer.invoke('workspace:load'),
  loadSongTrims: () => ipcRenderer.invoke('song-trims:load'),
  loadAccompaniments: () => ipcRenderer.invoke('accompaniments:load'),
  saveAccompaniment: input => ipcRenderer.invoke('accompaniments:save', input),
  onAccompanimentsChanged: callback => {
    const handler = (_event, value) => callback(value);
    ipcRenderer.on('accompaniments:changed', handler);
    return () => ipcRenderer.removeListener('accompaniments:changed', handler);
  },
  saveSongTrim: input => ipcRenderer.invoke('song-trims:save', input),
  prepareSongTrimAudio: (id, track) => ipcRenderer.invoke('song-trim-audio:prepare', id, track),
  exportSongTrimAudio: input => ipcRenderer.invoke('song-trim-audio:export', input),
  releaseSongTrimAudio: id => ipcRenderer.invoke('song-trim-audio:release', id),
  onSongTrimsChanged: callback => {
    const handler = (_event, value) => callback(value);
    ipcRenderer.on('song-trims:changed', handler);
    return () => ipcRenderer.removeListener('song-trims:changed', handler);
  },
  readListeningStats: days => ipcRenderer.invoke('listening-stats:read', days),
  loadPlaylistPlayCounts: () => ipcRenderer.invoke('listening-stats:playlist-play-counts'),
  onPlaylistPlay: callback => {
    const channel = 'listening-stats:playlist-play';
    const listener = (_event, { id, plays }) => callback(id, plays);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  loadPlaybackHistory: () => ipcRenderer.invoke('playback-history:load'),
  onPlaybackHistoryChanged: callback => {
    const listener = (_event, tracks) => callback(tracks);
    ipcRenderer.on('playback-history:changed', listener);
    return () => ipcRenderer.removeListener('playback-history:changed', listener);
  },
  onWorkspaceSynced: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('workspace:synced', listener);
    return () => ipcRenderer.removeListener('workspace:synced', listener);
  },
  saveWorkspace: (state) => ipcRenderer.invoke('workspace:save', state),
  saveWorkspaceView: (view) => ipcRenderer.invoke('workspace:save-view', view),
  videoMetadata: (url) => ipcRenderer.invoke('library:metadata', url),
  checkVideo: (url) => ipcRenderer.invoke('library:check-video', url),
  checkNeteaseTracks: tracks => ipcRenderer.invoke('netease:check-tracks', tracks),
  neteaseCleanupPlaylist: target => ipcRenderer.invoke('netease:cleanup-playlist', target),
  videoComments: (input) => ipcRenderer.invoke('video:comments', input),
  douyinComments: (input) => ipcRenderer.invoke('douyin:read-comments', input),
  openDouyinVideo: url => ipcRenderer.invoke('douyin:open-video', url),
  openDouyinComments: (url) => ipcRenderer.invoke('douyin:comments', url),
  douyinAccount: () => ipcRenderer.invoke('douyin:account'),
  douyinLogin: () => ipcRenderer.invoke('douyin:login'),
  douyinLogout: () => ipcRenderer.invoke('douyin:logout'),
  onDouyinAccountChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('douyin:account-changed', listener);
    return () => ipcRenderer.removeListener('douyin:account-changed', listener);
  },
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
  revealAudio: track => ipcRenderer.invoke('audio-download:reveal', track),
  hasRevealAudio: track => ipcRenderer.invoke('audio-download:has-reveal', track),
  downloadAudio: (input) => ipcRenderer.invoke('audio-download:start', input),
  listDownloadedAudio: details => details === true ? ipcRenderer.invoke('audio-download:list', true) : ipcRenderer.invoke('audio-download:list'),
  openDownloadsFolder: () => ipcRenderer.invoke('audio-download:open-folder'),
  downloadsDirectory: () => ipcRenderer.invoke('audio-download:directory'),
  chooseDownloadsDirectory: () => ipcRenderer.invoke('audio-download:choose-directory'),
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
  updateTaskbarTime: (sourceKey, time) => ipcRenderer.send('taskbar:time', sourceKey, time),
  onTaskbarPlaylistWidget: callback => {
    const listener = (_event, open) => callback(open === true);
    ipcRenderer.on('taskbar:playlist-widget', listener);
    return () => ipcRenderer.removeListener('taskbar:playlist-widget', listener);
  },
  onProgressLevels: callback => {
    const listener = (_event, { sourceKey, levels }) => callback(sourceKey, levels);
    ipcRenderer.on('progress:levels', listener);
    return () => ipcRenderer.removeListener('progress:levels', listener);
  },
  onTaskbarAction: (callback) => {
    const listener = (_event, action) => {
      if (['previous', 'toggle', 'next'].includes(action)) callback(action);
    };
    ipcRenderer.on('taskbar:action', listener);
    return () => ipcRenderer.removeListener('taskbar:action', listener);
  },
  onTaskbarRequest: callback => {
    const listener = (_event, request) => {
      if (!request || typeof request.id !== 'string' || !['previous', 'toggle', 'next', 'seek', 'volume', 'mute', 'collect', 'playMode', 'playlist'].includes(request.action)) return;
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
    ipcRenderer.send('source:subscribe');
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
