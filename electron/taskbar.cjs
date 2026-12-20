const emptyState = { title: '', artist: '', cover: '', playing: false, available: false, canPrevious: false, canNext: false, canCollect: false, locked: false,
  time: 0, duration: 0, volume: 0.75, muted: false, audioReady: false, sourceKey: '', playMode: null, playlists: [], playlistId: '', lyricSongId: '' };
const isPlayMode = value => ['order', 'loop', 'single', 'shuffle'].includes(value);
const isTaskbarPlaylistId = value => typeof value === 'string' && /^(?:[a-zA-Z0-9_-]{1,80}|netease:[0-9]{1,30})$/.test(value);

function taskbarCover(input) {
  if (typeof input !== 'string' || input.length > 2000) return null;
  try {
    const url = new URL(input.startsWith('//') ? `https:${input}` : input);
    if (url.protocol === 'http:') url.protocol = 'https:';
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const { hostname, pathname } = url;
    const artwork = { url: url.href };
    if (/\.(?:hdslb\.com|biliimg\.com)$/.test(hostname)) return { ...artwork, referer: 'https://www.bilibili.com/' };
    if (hostname.endsWith('.music.126.net')) return { ...artwork, referer: 'https://music.163.com/' };
    if (/\.(?:douyinpic\.com|douyincdn\.com|byteimg\.com)$/.test(hostname)) return { ...artwork, referer: 'https://www.douyin.com/' };
    if (hostname === 'y.gtimg.cn' && pathname.startsWith('/music/photo_new/')) return { ...artwork, referer: 'https://y.qq.com/' };
  } catch { /* Invalid URL. */ }
  return null;
}

const safeCover = input => taskbarCover(input)?.url ?? '';

function normalizeTaskbarState(input) {
  const state = input && typeof input === 'object' ? input : {};
  const finite = (value, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const duration = Math.max(0, finite(state.duration));
  const playlists = Array.isArray(state.playlists) ? state.playlists.slice(0, 10000)
    .filter(list => list && isTaskbarPlaylistId(list.id) && typeof list.name === 'string')
    .map(({ id, name, count }) => ({ id, name: name.slice(0, 80),
      ...(count === undefined ? {} : { count: Math.max(0, Math.min(10000, Math.floor(finite(count)))) }) })) : [];
  return {
    title: typeof state.title === 'string' ? state.title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300) : '',
    cover: safeCover(state.cover),
    playing: state.playing === true,
    available: state.available === true,
    canPrevious: state.canPrevious === true,
    canNext: state.canNext === true,
    canCollect: state.canCollect === true,
    locked: state.locked === true,
    ...(Number.isInteger(state.musicMotionStrength) && state.musicMotionStrength >= 0 && state.musicMotionStrength <= 250
      ? { musicMotionStrength: state.musicMotionStrength } : {}),
    ...(state.progressSpectrum === true ? { progressSpectrum: true } : {}),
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
    lyricSongId: state.available === true && typeof state.lyricSongId === 'string' &&
      (/^qqmusic:[A-Za-z0-9]{14}$/.test(state.lyricSongId) ||
        /^[1-9]\d{0,16}$/.test(state.lyricSongId) && Number.isSafeInteger(Number(state.lyricSongId))) ? state.lyricSongId : '',
  };
}

function createTaskbarController(window, { icons, dispatch, preview, platform = process.platform, onError = console.error, dark = false }) {
  let state = { ...emptyState };
  let applied = '';
  let disposed = false;
  let appearance = dark ? 'dark' : 'light';
  const currentIcons = () => icons[appearance] || icons;
  const enabled = action => action === 'toggle' ? !state.locked && state.available
    : (!state.locked || isPlayMode(state.playMode)) && (action === 'previous' ? state.canPrevious : state.canNext);
  const click = (action) => () => {
    if (!disposed && !window.isDestroyed() && enabled(action)) dispatch(action);
  };
  const actions = { previous: click('previous'), toggle: click('toggle'), next: click('next') };

  function apply(force = false) {
    if (disposed || window.isDestroyed()) return;
    const key = JSON.stringify([state.title, state.cover, state.playing, enabled('previous'), enabled('toggle'), enabled('next')]);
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
    reset(loading = false) {
      const { canPrevious, canNext, playMode } = state;
      state = loading ? { ...emptyState, canPrevious, canNext, playMode, loading, locked: true } : { ...emptyState };
      apply();
    },
    dispose() {
      disposed = true;
      preview?.dispose();
      window.removeListener('show', refresh);
      window.removeListener('ready-to-show', refresh);
    },
  };
}

module.exports = { createTaskbarController, normalizeTaskbarState, safeCover, taskbarCover, isPlayMode, isTaskbarPlaylistId };
