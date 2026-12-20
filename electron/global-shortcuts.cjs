const definitions = require('../shared/shortcuts.json');

function normalizeAccelerator(value) {
  if (value === '') return '';
  if (typeof value !== 'string' || value.length > 80) throw new Error('无效的快捷键');
  const parts = value.split('+').map(part => part.trim().toLowerCase());
  const aliases = { ctrl: 'Ctrl', control: 'Ctrl', alt: 'Alt', shift: 'Shift' };
  const modifiers = parts.slice(0, -1).map(part => aliases[part]);
  if (!modifiers.length || modifiers.some(part => !part) || new Set(modifiers).size !== modifiers.length ||
      !modifiers.some(part => part === 'Ctrl' || part === 'Alt')) {
    throw new Error('快捷键须包含 Ctrl 或 Alt');
  }
  const keys = ['Space', 'Left', 'Right', 'Up', 'Down', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete',
    ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`)];
  const key = keys.find(key => key.toLowerCase() === parts.at(-1)) ||
    (/^[a-z0-9]$/.test(parts.at(-1)) ? parts.at(-1).toUpperCase() : '');
  if (!key) throw new Error('不支持的快捷键');
  return [...['Ctrl', 'Alt', 'Shift'].filter(modifier => modifiers.includes(modifier)), key].join('+');
}

function normalizeGlobalShortcuts(value, strict = false) {
  const result = { enabled: typeof value?.enabled === 'boolean' ? value.enabled : true, bindings: {} };
  if (strict && (typeof value?.enabled !== 'boolean' || !value.bindings || typeof value.bindings !== 'object')) {
    throw new Error('无效的全局快捷键设置');
  }
  const seen = new Set();
  for (const { action, label, accelerator } of definitions) {
    let binding = accelerator;
    try {
      binding = normalizeAccelerator(value?.bindings?.[action] ?? (strict ? null : accelerator));
      if (binding && seen.has(binding)) throw new Error(`${label}与其他快捷键重复`);
    } catch (error) {
      if (strict) throw error;
      binding = seen.has(accelerator) ? '' : accelerator;
    }
    result.bindings[action] = binding;
    if (binding) seen.add(binding);
  }
  return result;
}

function createGlobalShortcutController({ api, load, save, dispatch, onError = console.error }) {
  let settings = normalizeGlobalShortcuts(null), errors = {}, error = '';
  let recording = false, disposed = false, pending = Promise.resolve();
  const owned = new Set(), lastActionAt = new Map();
  const snapshot = () => ({ settings: { enabled: settings.enabled, bindings: { ...settings.bindings } },
    errors: { ...errors }, error, recording });
  const serial = fn => {
    const result = pending.then(() => {
      if (disposed) throw new Error('应用正在退出');
      return fn();
    });
    pending = result.catch(() => {});
    return result;
  };
  function unregister(accelerator) {
    api.unregister(accelerator);
    owned.delete(accelerator);
  }
  function release() { for (const accelerator of [...owned]) unregister(accelerator); }
  function register(accelerator) {
    if (owned.has(accelerator)) return true;
    try {
      if (!api.register(accelerator, () => {
        if (disposed || recording || !settings.enabled) return;
        const action = definitions.find(item => settings.bindings[item.action] === accelerator)?.action;
        if (!action) return;
        const now = Date.now(), delay = action.startsWith('volume') ? 80 : 300;
        if (now - (lastActionAt.get(action) ?? -Infinity) < delay) return;
        lastActionAt.set(action, now);
        dispatch(action);
      })) return false;
      owned.add(accelerator);
      return true;
    } catch { return false; }
  }
  function activate() {
    errors = {};
    if (disposed || recording || !settings.enabled) return;
    for (const { action } of definitions) {
      const accelerator = settings.bindings[action];
      if (accelerator && !register(accelerator)) errors[action] = '快捷键已被占用或系统不允许';
    }
  }
  return {
    snapshot,
    isRecording: () => recording,
    reload: () => serial(async () => {
      const next = normalizeGlobalShortcuts(await load());
      if (JSON.stringify(next) !== JSON.stringify(settings)) {
        release(); settings = next; lastActionAt.clear(); error = ''; activate();
      }
      return snapshot();
    }),
    initialize: () => serial(async () => {
      try { settings = normalizeGlobalShortcuts(await load()); }
      catch (cause) {
        settings.enabled = false;
        error = '无法读取快捷键设置';
        onError('Failed to load global shortcuts:', cause);
      }
      if (!disposed) activate();
      return snapshot();
    }),
    save: input => serial(async () => {
      const next = normalizeGlobalShortcuts(input, true);
      const acquired = [];
      try {
        // Reserve new bindings before persisting; an unsuccessful edit keeps old bindings intact.
        if (next.enabled && !recording) for (const { action, label } of definitions) {
          const accelerator = next.bindings[action];
          if (!accelerator || owned.has(accelerator)) continue;
          if (!register(accelerator)) throw new Error(`${label}：${accelerator} 已被占用或系统不允许`);
          acquired.push(accelerator);
        }
        await save(next);
      } catch (cause) {
        for (const accelerator of acquired) unregister(accelerator);
        throw cause;
      }
      settings = next; error = ''; errors = {}; lastActionAt.clear();
      const wanted = new Set(next.enabled && !recording ? Object.values(next.bindings).filter(Boolean) : []);
      for (const accelerator of [...owned]) if (!wanted.has(accelerator)) unregister(accelerator);
      if (disposed) release();
      return snapshot();
    }),
    setRecording: value => serial(() => {
      if (typeof value !== 'boolean') throw new Error('无效的快捷键录制状态');
      if (recording !== value) {
        recording = value; lastActionAt.clear();
        if (recording) release(); else activate();
      }
      return snapshot();
    }),
    dispose() { disposed = true; recording = false; release(); },
  };
}

module.exports = { normalizeAccelerator, normalizeGlobalShortcuts, createGlobalShortcutController };
