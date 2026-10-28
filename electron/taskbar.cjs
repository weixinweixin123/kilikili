const emptyState = { title: '', playing: false, available: false, canPrevious: false, canNext: false, locked: false };

function normalizeTaskbarState(input) {
  const state = input && typeof input === 'object' ? input : {};
  return {
    title: typeof state.title === 'string' ? state.title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300) : '',
    playing: state.playing === true,
    available: state.available === true,
    canPrevious: state.canPrevious === true,
    canNext: state.canNext === true,
    locked: state.locked === true,
  };
}

function createTaskbarController(window, { icons, dispatch, platform = process.platform, onError = console.error, dark = false }) {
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
    const key = JSON.stringify(state);
    if (!force && key === applied) return;
    const title = state.title ? `${state.title} - kilikili` : 'kilikili';
    window.setTitle(title);
    if (platform !== 'win32') { applied = key; return; }
    try {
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
      window.removeListener('show', refresh);
      window.removeListener('ready-to-show', refresh);
    },
  };
}

module.exports = { createTaskbarController, normalizeTaskbarState };
