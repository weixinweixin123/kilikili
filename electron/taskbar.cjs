const emptyState = { title: '', artist: '', cover: '', playing: false, available: false, canPrevious: false, canNext: false, canCollect: false, locked: false,
  time: 0, duration: 0, volume: 0.75, muted: false, audioReady: false, sourceKey: '', playMode: null, playlists: [], playlistId: '', lyricSongId: '' };
const isPlayMode = value => ['order', 'loop', 'single', 'shuffle'].includes(value);
const isTaskbarPlaylistId = value => typeof value === 'string' && /^(?:[a-zA-Z0-9_-]{1,80}|netease:[0-9]{1,30})$/.test(value);

function safeCover(input) {
  if (typeof input !== 'string' || input.length > 2000) return '';
  try {
    const url = new URL(input.startsWith('//') ? `https:${input}` : input);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname.endsWith('.hdslb.com') || url.hostname.endsWith('.biliimg.com') || url.hostname.endsWith('.music.126.net')) ? url.href : '';
  } catch { return ''; }
}

function normalizeTaskbarState(input) {
  const state = input && typeof input === 'object' ? input : {};
  const finite = (value, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const duration = Math.max(0, finite(state.duration));
  const playlists = Array.isArray(state.playlists) ? state.playlists.slice(0, 10000)
    .filter(list => list && isTaskbarPlaylistId(list.id) && typeof list.name === 'string')
    .map(({ id, name, count }) => ({ id, name: name.slice(0, 80), count: Math.max(0, Math.min(10000, Math.floor(finite(count)))) })) : [];
  return {
    title: typeof state.title === 'string' ? state.title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300) : '',
    cover: safeCover(state.cover),
    playing: state.playing === true,
    available: state.available === true,
    canPrevious: state.canPrevious === true,
    canNext: state.canNext === true,
    canCollect: state.canCollect === true,
    locked: state.locked === true,
    ...(state.loading === true ? { loading: true } : {}),
    artist: typeof state.artist === 'string' ? state.artist.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300) : '',
    time: Math.max(0, Math.min(duration, finite(state.time))),
    duration,
    ...(finite(state.lyricTimeOffset) > 0 ? { lyricTimeOffset: Math.min(86400, state.lyricTimeOffset) } : {}),
    volume: Math.max(0, Math.min(1, finite(state.volume, 0.75))),
    muted: state.muted === true,
    audioReady: state.audioReady === true,
    sourceKey: typeof state.sourceKey === 'string' ? state.sourceKey.slice(0, 2400) : '',
    playMode: isPlayMode(state.playMode) ? state.playMode : null,
    playlists,
    playlistId: playlists.some(list => list.id === state.playlistId) ? state.playlistId : '',
    lyricSongId: state.available === true && typeof state.lyricSongId === 'string' && /^[1-9]\d{0,16}$/.test(state.lyricSongId) &&
      Number.isSafeInteger(Number(state.lyricSongId)) ? state.lyricSongId : '',
  };
}

function createTaskbarController(window, { icons, dispatch, preview, platform = process.platform, onError = console.error, dark = false }) {
  let state = { ...emptyState };
  let applied = '';
  let disposed = false;
  let appearance = dark ? 'dark' : 'light';
  const currentIcons = () => icons[appearance] || icons;
  const enabled = (action) => !state.locked && (action === 'toggle'
    ? state.available : action === 'previous' ? state.canPrevious : state.canNext);
  const click = (action) => () => {
    if (!disposed && !window.isDestroyed() && enabled(action)) dispatch(action);
  };
  const actions = { previous: click('previous'), toggle: click('toggle'), next: click('next') };

  function apply(force = false) {
    if (disposed || window.isDestroyed()) return;
    const { title: name, cover, playing, available, canPrevious, canNext, locked } = state;
    const key = JSON.stringify({ title: name, cover, playing, available, canPrevious, canNext, locked });
    if (!force && key === applied) return;
    const title = state.title ? `${state.title} - kilikili` : 'kilikili';
    window.setTitle(title);
    if (platform !== 'win32') { applied = key; return; }
    try {
      preview?.update(state.available ? state.cover : '');
      window.setThumbnailToolTip(title);
      const button = (action, tooltip, icon) => ({
        icon: currentIcons()[icon], tooltip, click: actions[action],
        // Electron's native parser uses an empty flag list for THBF_ENABLED.
        flags: enabled(action) ? [] : ['disabled'],
      });
      const success = window.setThumbarButtons([
        button('previous', '上一首', 'previous'),
        button('toggle', state.playing ? '暂停' : '播放', state.playing ? 'pause' : 'play'),
        button('next', '下一首', 'next'),
      ]);
      // Windows may reject registration before its taskbar button exists. Retry on show.
      if (success) applied = key;
    } catch (error) { onError('Failed to update taskbar controls:', error); }
  }
  const refresh = () => apply(true);
  window.on('show', refresh);
  window.on('ready-to-show', refresh);
  apply();
  return {
    update(input) { state = normalizeTaskbarState(input); apply(); },
    setSystemTheme(theme) {
      if (theme !== 'light' && theme !== 'dark' || theme === appearance) return;
      appearance = theme;
      applied = '';
      apply(true);
    },
    reset() { state = { ...emptyState }; apply(); },
    dispose() {
      disposed = true;
      preview?.dispose();
      window.removeListener('show', refresh);
      window.removeListener('ready-to-show', refresh);
    },
  };
}

module.exports = { createTaskbarController, normalizeTaskbarState, safeCover, isPlayMode, isTaskbarPlaylistId };
