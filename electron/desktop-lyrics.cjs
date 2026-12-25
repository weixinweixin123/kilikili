const { normalizeTaskbarState } = require('./taskbar.cjs');
const { normalizeDesktopLyricsLayout, minWidth, minHeight, maxWidth, maxHeight } = require('./desktop-lyrics-layout.cjs');

const lyricsTools = import('../shared/lyrics.mjs');

const defaultLyricsScale = 1.2;
const minLyricsScale = 0.75;
const maxLyricsScale = 1.75;
const scaleStep = 0.05;
const defaultLyricLayout = 'standard';
const defaultAccent = 'bilibili';
const lyricStyles = new Set(['classic', 'immersive', 'vinyl', 'focus', 'custom']);
const lyricLayouts = new Set(['standard', 'parallel', 'spotlight', 'compact', 'staggered', 'depth']);
const lyricLineModes = new Set(['one', 'two', 'multi']);
const defaultLyricLineMode = 'multi';
const defaultLyricColor = '#ffffff';
const defaultLyricOpacity = 100;

function normalizeLyricsScale(value) {
  const scale = typeof value === 'number' && Number.isFinite(value) ? value : defaultLyricsScale;
  return Math.round((Math.round(Math.max(minLyricsScale, Math.min(maxLyricsScale, scale)) / scaleStep) * scaleStep) * 100) / 100;
}

function normalizeVisualSettings(value) {
  const settings = value && typeof value === 'object' ? value : {};
  const appearance = settings.lyricAppearance && typeof settings.lyricAppearance === 'object' ? settings.lyricAppearance : {};
  const pageFonts = settings.pageFonts && typeof settings.pageFonts === 'object' ? settings.pageFonts : {};
  const lyricFont = pageFonts.lyrics && typeof pageFonts.lyrics === 'object'
    ? pageFonts.lyrics : settings.lyricFont && typeof settings.lyricFont === 'object' ? settings.lyricFont : {};
  return {
    theme: settings.theme === 'dark' ? 'dark' : 'light',
    accent: ['bilibili', 'netease', 'qqmusic', 'douyin'].includes(settings.accent) ? settings.accent : defaultAccent,
    lyricLayout: lyricLayouts.has(settings.lyricLayout) ? settings.lyricLayout : defaultLyricLayout,
    lyricAppearance: {
      style: lyricStyles.has(appearance.style) ? appearance.style : null,
      image: typeof appearance.image === 'string' && appearance.image.length <= 768 * 1024 ? appearance.image : '',
      blur: Number.isFinite(appearance.blur) ? Math.max(0, Math.min(36, Math.round(appearance.blur))) : 5,
      brightness: Number.isFinite(appearance.brightness) ? Math.max(35, Math.min(115, Math.round(appearance.brightness))) : 92,
      shade: Number.isFinite(appearance.shade) ? Math.max(25, Math.min(92, Math.round(appearance.shade))) : 66,
    },
    fontFamily: typeof settings.fontFamily === 'string' ? settings.fontFamily.slice(0, 128) : '',
    fontScale: Number.isFinite(settings.fontScale) ? Math.max(.8, Math.min(1.3, settings.fontScale)) : 1,
    fontWeight: Number.isInteger(settings.fontWeight) ? Math.max(300, Math.min(800, settings.fontWeight)) : 400,
    lyricFont: {
      family: typeof lyricFont.family === 'string' ? lyricFont.family.slice(0, 128) : '',
      scale: Number.isFinite(lyricFont.scale) ? Math.max(.8, Math.min(1.3, lyricFont.scale)) : undefined,
      weight: Number.isInteger(lyricFont.weight) ? Math.max(300, Math.min(800, lyricFont.weight)) : undefined,
    },
    desktopLyricsLocked: settings.desktopLyricsLocked !== false,
    desktopLyricsLines: lyricLineModes.has(settings.desktopLyricsLines) ? settings.desktopLyricsLines : defaultLyricLineMode,
    desktopLyricsColor: typeof settings.desktopLyricsColor === 'string' && /^#[0-9a-f]{6}$/i.test(settings.desktopLyricsColor)
      ? settings.desktopLyricsColor.toLowerCase() : defaultLyricColor,
    desktopLyricsOpacity: Number.isFinite(settings.desktopLyricsOpacity)
      ? Math.max(25, Math.min(100, Math.round(settings.desktopLyricsOpacity / 5) * 5)) : defaultLyricOpacity,
  };
}

const emptyState = normalizeTaskbarState(null);

function safeLine(line) {
  if (!line || typeof line !== 'object') return null;
  const time = typeof line.time === 'number' && Number.isFinite(line.time) ? Math.max(0, line.time) : 0;
  const text = typeof line.text === 'string' ? line.text.slice(0, 2000) : '';
  const translation = typeof line.translation === 'string' ? line.translation.slice(0, 2000) : '';
  const romanized = typeof line.romanized === 'string' ? line.romanized.slice(0, 2000) : '';
  return { time, text, translation, romanized };
}

function createDesktopLyricsController({ BrowserWindow, screen, host, appUrl, preload, loadLyrics,
  enabled = false, scale = defaultLyricsScale, layout, saveLayout, settings, platform = process.platform, onError = console.error }) {
  let state = { ...emptyState };
  let lyricsEnabled = enabled === true;
  let lyricsScale = normalizeLyricsScale(scale);
  let visualSettings = normalizeVisualSettings(settings);
  let savedLayout = normalizeDesktopLyricsLayout(layout).bounds;
  let lines = [];
  let plain = '';
  let lyricKey = '';
  let request = 0;
  let windowRef;
  let ready = false;
  let disposed = false;
  let saveTimer;

  function display() {
    try { return screen.getDisplayMatching(host.getBounds()); }
    catch { return { workArea: { x: 0, y: 0, width: 1280, height: 720 } }; }
  }

  function desktopWorkArea() {
    try {
      const displays = typeof screen.getAllDisplays === 'function' ? screen.getAllDisplays() : [];
      const areas = displays.map(item => item?.workArea).filter(area => area &&
        Number.isFinite(area.x) && Number.isFinite(area.y) && Number.isFinite(area.width) && Number.isFinite(area.height));
      if (areas.length) {
        const left = Math.min(...areas.map(area => area.x));
        const top = Math.min(...areas.map(area => area.y));
        const right = Math.max(...areas.map(area => area.x + area.width));
        const bottom = Math.max(...areas.map(area => area.y + area.height));
        return { x: left, y: top, width: right - left, height: bottom - top };
      }
    } catch { /* Fall back to the display containing the main window. */ }
    return display().workArea;
  }

  function minimumLyricsHeight() {
    const count = visualSettings.desktopLyricsLines === 'one' ? 1 : visualSettings.desktopLyricsLines === 'two' ? 2 : 6;
    return Math.max(minHeight, Math.round((44 + count * 30) * Math.max(1, lyricsScale)));
  }

  function defaultBounds() {
    const area = display().workArea;
    const width = Math.min(Math.max(minWidth, Math.min(960, area.width - 80)), Math.max(minWidth, area.width - 24));
    const height = Math.min(Math.max(minimumLyricsHeight(), Math.round(190 * lyricsScale)), Math.max(minimumLyricsHeight(), area.height - 24));
    return {
      width,
      height,
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.max(area.y + 12, area.y + area.height - height - 28),
    };
  }

  function fitBounds(value) {
    const area = desktopWorkArea();
    const fallback = defaultBounds();
    const source = value && typeof value === 'object' ? value : fallback;
    const width = Math.min(Math.max(minWidth, Math.round(Number.isFinite(source.width) ? source.width : fallback.width)),
      Math.max(minWidth, area.width - 12));
    const minimumHeight = minimumLyricsHeight();
    const height = Math.min(Math.max(minimumHeight, Math.round(Number.isFinite(source.height) ? source.height : fallback.height)),
      Math.max(minimumHeight, area.height - 12));
    return {
      width: Math.min(maxWidth, width),
      height: Math.min(maxHeight, height),
      x: Math.round(Math.max(area.x, Math.min(Number.isFinite(source.x) ? source.x : fallback.x, area.x + area.width - width))),
      y: Math.round(Math.max(area.y, Math.min(Number.isFinite(source.y) ? source.y : fallback.y, area.y + area.height - height))),
    };
  }

  function currentBounds() {
    if (windowRef && !windowRef.isDestroyed() && typeof windowRef.getBounds === 'function') return fitBounds(windowRef.getBounds());
    return fitBounds(savedLayout || defaultBounds());
  }

  function scheduleSave() {
    if (typeof saveLayout !== 'function') return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      void saveLayout({ version: 1, bounds: currentBounds() }).catch(error => onError('Failed to save desktop lyrics layout:', error));
    }, 180);
  }

  function snapshot() {
    return {
      available: state.available,
      playing: state.playing,
      title: state.title,
      artist: state.artist,
      cover: state.cover,
      time: state.time,
      duration: state.duration,
      scale: lyricsScale,
      lines,
      plain,
    };
  }

  function configSnapshot() {
    return { ...visualSettings, scale: lyricsScale, bounds: currentBounds() };
  }

  function send() {
    if (!ready || !windowRef || windowRef.isDestroyed()) return;
    windowRef.webContents.send('desktop-lyrics:state', snapshot());
  }

  function sendConfig() {
    if (!ready || !windowRef || windowRef.isDestroyed()) return;
    windowRef.webContents.send('desktop-lyrics:config', configSnapshot());
  }

  function sendTime() {
    if (!ready || !windowRef || windowRef.isDestroyed()) return;
    windowRef.webContents.send('desktop-lyrics:time', state.time);
  }

  function hide() {
    if (windowRef && !windowRef.isDestroyed() && typeof windowRef.hide === 'function') windowRef.hide();
  }

  function applyInteractionMode() {
    if (!windowRef || windowRef.isDestroyed() || typeof windowRef.setIgnoreMouseEvents !== 'function') return;
    try { windowRef.setIgnoreMouseEvents(visualSettings.desktopLyricsLocked); }
    catch { /* Some platforms do not expose click-through control. */ }
  }

  function ensureWindow() {
    if (disposed || !lyricsEnabled) return;
    if (windowRef && !windowRef.isDestroyed()) return;
    const bounds = fitBounds(savedLayout || defaultBounds());
    windowRef = new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      title: 'kilikili 桌面歌词',
      backgroundColor: '#00000000',
      webPreferences: {
        preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    applyInteractionMode();
    if (platform === 'win32' && typeof windowRef.setAlwaysOnTop === 'function') windowRef.setAlwaysOnTop(true, 'floating');
    const schedule = () => { savedLayout = currentBounds(); scheduleSave(); sendConfig(); };
    windowRef.on('move', schedule);
    windowRef.on('resize', schedule);
    const loaded = () => { ready = true; sendConfig(); send(); };
    windowRef.webContents.once('did-finish-load', loaded);
    windowRef.on('closed', () => { ready = false; windowRef = undefined; });
    void windowRef.loadURL(`${appUrl}#desktop-lyrics`).catch(error => onError('Failed to open desktop lyrics:', error));
  }

  function currentKey() {
    return state.available && state.sourceKey && state.lyricSongId
      ? `${state.sourceKey}\n${state.lyricSongId}` : '';
  }

  async function load(key, songId, id) {
    if (typeof loadLyrics !== 'function') return;
    try {
      const value = await loadLyrics(songId);
      const source = value && typeof value === 'object' ? value : {};
      const original = typeof source.original === 'string' ? source.original : '';
      const translation = typeof source.translation === 'string' ? source.translation : '';
      const romanized = typeof source.romanized === 'string' ? source.romanized : '';
      const { prepareLyrics } = await lyricsTools;
      const parsed = prepareLyrics({ original, translation, romanized });
      if (disposed || id !== request || key !== currentKey()) return;
      lines = parsed.lines.map(safeLine).filter(Boolean).slice(0, 4000);
      plain = parsed.plain.slice(0, 200000);
      if (lines.length || plain) {
        ensureWindow();
        if (windowRef && !windowRef.isDestroyed() && typeof windowRef.showInactive === 'function') windowRef.showInactive();
      } else hide();
      send();
    } catch {
      if (!disposed && id === request && key === currentKey()) {
        lines = []; plain = ''; hide(); send();
      }
    }
  }

  function syncLyrics() {
    const key = currentKey();
    if (!lyricsEnabled || !key || typeof loadLyrics !== 'function') {
      request++;
      lyricKey = '';
      lines = [];
      plain = '';
      hide();
      send();
      return;
    }
    if (key === lyricKey) {
      if (lines.length || plain) {
        ensureWindow();
        if (windowRef && !windowRef.isDestroyed() && typeof windowRef.showInactive === 'function') windowRef.showInactive();
      }
      send();
      return;
    }
    lyricKey = key;
    lines = [];
    plain = '';
    hide();
    const id = ++request;
    ensureWindow();
    send();
    void load(key, state.lyricSongId, id);
  }

  function update(input) {
    state = normalizeTaskbarState(input);
    syncLyrics();
  }

  function updateTime(sourceKey, time) {
    if (!state.sourceKey || state.sourceKey !== sourceKey || !Number.isFinite(time)) return;
    const next = Math.min(state.duration, Math.max(0, time));
    if (state.time === next) return;
    state.time = next;
    sendTime();
  }

  function setEnabled(value) {
    const next = value === true;
    if (next === lyricsEnabled) return;
    lyricsEnabled = next;
    request++;
    lyricKey = '';
    lines = [];
    plain = '';
    if (!next) hide();
    else syncLyrics();
  }

  function setScale(value) {
    const next = normalizeLyricsScale(value);
    if (next === lyricsScale) return;
    lyricsScale = next;
    if (windowRef && !windowRef.isDestroyed() && typeof windowRef.setBounds === 'function') {
      const fitted = fitBounds(currentBounds());
      windowRef.setBounds(fitted);
      savedLayout = fitted;
      scheduleSave();
    }
    sendConfig();
  }

  function setSettings(value) {
    visualSettings = normalizeVisualSettings({ ...visualSettings, ...(value && typeof value === 'object' ? value : {}) });
    applyInteractionMode();
    if (windowRef && !windowRef.isDestroyed() && typeof windowRef.setBounds === 'function') {
      const fitted = fitBounds(currentBounds());
      windowRef.setBounds(fitted);
      savedLayout = fitted;
      scheduleSave();
    }
    sendConfig();
  }

  function setBounds(value) {
    if (visualSettings.desktopLyricsLocked || !windowRef || windowRef.isDestroyed() || typeof windowRef.setBounds !== 'function') return false;
    const next = fitBounds(value);
    windowRef.setBounds(next);
    savedLayout = next;
    scheduleSave();
    sendConfig();
    return true;
  }

  function isTrusted(event) {
    return Boolean(windowRef && !windowRef.isDestroyed() && event?.sender === windowRef.webContents &&
      event.senderFrame === event.sender.mainFrame);
  }

  function reset() {
    request++;
    lyricKey = '';
    lines = [];
    plain = '';
    state = { ...emptyState };
    hide();
    send();
  }

  function dispose() {
    disposed = true;
    request++;
    clearTimeout(saveTimer);
    if (windowRef && !windowRef.isDestroyed()) {
      savedLayout = currentBounds();
      if (typeof saveLayout === 'function') void saveLayout({ version: 1, bounds: savedLayout }).catch(() => {});
      windowRef.close();
    }
    windowRef = undefined;
    ready = false;
  }

  function flush() {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (typeof saveLayout !== 'function') return Promise.resolve();
    return saveLayout({ version: 1, bounds: currentBounds() });
  }

  if (lyricsEnabled) syncLyrics();
  return { update, updateTime, setEnabled, setScale, setSettings, setBounds, isTrusted, reset, flush, dispose };
}

module.exports = { createDesktopLyricsController, safeLine, normalizeVisualSettings };
