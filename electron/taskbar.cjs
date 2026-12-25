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

const lyricsTools = import('../shared/lyrics.mjs');

function lyricLineAt(lines, time) {
  let left = 0, right = lines.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (lines[middle].time <= time) left = middle + 1;
    else right = middle;
  }
  return left > 0 ? lines[left - 1] : null;
}

function taskbarLyricText(line) {
  if (!line || typeof line.text !== 'string') return '';
  return line.text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[\r\n]+/g, ' · ').trim().slice(0, 180);
}

function createTaskbarController(window, { icons, dispatch, preview, platform = process.platform, onError = console.error, dark = false,
  taskbarLyrics = false, loadLyrics }) {
  let state = { ...emptyState };
  let applied = '';
  let disposed = false;
  let appearance = dark ? 'dark' : 'light';
  let lyricsEnabled = taskbarLyrics === true;
  let lyricLines = [];
  let lyricKey = '';
  let lyricRequest = 0;
  const currentIcons = () => icons[appearance] || icons;
  const enabled = action => action === 'toggle' ? !state.locked && state.available
    : (!state.locked || isPlayMode(state.playMode)) && (action === 'previous' ? state.canPrevious : state.canNext);
  const click = (action) => () => {
    if (!disposed && !window.isDestroyed() && enabled(action)) dispatch(action);
  };
  const actions = { previous: click('previous'), toggle: click('toggle'), next: click('next') };

  const baseTitle = () => state.title ? `${state.title} - kilikili` : 'kilikili';
  const displayTitle = () => lyricsEnabled ? taskbarLyricText(lyricLineAt(lyricLines, state.time)) || baseTitle() : baseTitle();
  const currentLyricKey = () => state.available && state.sourceKey && state.lyricSongId
    ? `${state.sourceKey}\n${state.lyricSongId}` : '';

  async function loadTaskbarLyrics(key, songId, request) {
    if (typeof loadLyrics !== 'function') return;
    try {
      const value = await loadLyrics(songId);
      const source = value && typeof value === 'object' ? value : {};
      const original = typeof source.original === 'string' ? source.original : '';
      const translation = typeof source.translation === 'string' ? source.translation : '';
      const romanized = typeof source.romanized === 'string' ? source.romanized : '';
      const { prepareLyrics } = await lyricsTools;
      const lines = prepareLyrics({ original, translation, romanized }).lines;
      if (disposed || request !== lyricRequest || key !== currentLyricKey()) return;
      lyricLines = lines;
      apply(true);
    } catch {
      if (!disposed && request === lyricRequest && key === currentLyricKey()) apply(true);
    }
  }

  function syncLyrics() {
    const key = currentLyricKey();
    if (!lyricsEnabled || !key || typeof loadLyrics !== 'function') {
      lyricRequest++;
      lyricKey = '';
      lyricLines = [];
      return;
    }
    if (key === lyricKey) return;
    lyricKey = key;
    lyricLines = [];
    const request = ++lyricRequest;
    void loadTaskbarLyrics(key, state.lyricSongId, request);
  }

  function apply(force = false) {
    if (disposed || window.isDestroyed()) return;
    const taskbarTitle = displayTitle();
    const title = baseTitle();
    const key = JSON.stringify([title, taskbarTitle, state.cover, state.playing, enabled('previous'), enabled('toggle'), enabled('next')]);
    if (!force && key === applied) return;
    window.setTitle(taskbarTitle);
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
    update(input) {
      state = normalizeTaskbarState(input);
      syncLyrics();
      apply();
    },
    updateTime(sourceKey, time) {
      if (!state.sourceKey || state.sourceKey !== sourceKey || !Number.isFinite(time)) return;
      const next = Math.min(state.duration, Math.max(0, time));
      if (state.time === next) return;
      state.time = next;
      apply();
    },
    setLyricsEnabled(value) {
      const next = value === true;
      if (next === lyricsEnabled) return;
      lyricsEnabled = next;
      lyricRequest++;
      lyricKey = '';
      lyricLines = [];
      syncLyrics();
      apply(true);
    },
    setSystemTheme(theme) {
      if (theme !== 'light' && theme !== 'dark' || theme === appearance) return;
      appearance = theme;
      applied = '';
      apply(true);
    },
    reset(loading = false) {
      const { canPrevious, canNext, playMode } = state;
      lyricRequest++;
      lyricKey = '';
      lyricLines = [];
      state = loading ? { ...emptyState, canPrevious, canNext, playMode, loading, locked: true } : { ...emptyState };
      apply();
    },
    dispose() {
      disposed = true;
      lyricRequest++;
      lyricKey = '';
      lyricLines = [];
      preview?.dispose();
      window.removeListener('show', refresh);
      window.removeListener('ready-to-show', refresh);
    },
  };
}

module.exports = { createTaskbarController, normalizeTaskbarState, safeCover, taskbarCover, isPlayMode, isTaskbarPlaylistId };
