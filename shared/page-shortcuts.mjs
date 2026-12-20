/** @typedef {'zoomIn' | 'zoomOut'} PageShortcutAction */
/** @typedef {Record<PageShortcutAction, string>} PageShortcutBindings */

export const defaultPageShortcuts = Object.freeze({ zoomIn: 'Ctrl+Plus', zoomOut: 'Ctrl+Minus' });
export const pageScaleMin = 0.75;
export const pageScaleMax = 1.5;
export const pageScaleStep = 0.05;

export function normalizePageScale(value) {
  const scale = typeof value === 'number' && Number.isFinite(value) ? value : 1;
  return Math.round(Math.max(pageScaleMin, Math.min(pageScaleMax, scale)) * 100) / 100;
}

/** @param {number} scale @param {PageShortcutAction} action */
export function stepPageScale(scale, action) {
  return normalizePageScale(scale + (action === 'zoomIn' ? pageScaleStep : -pageScaleStep));
}

const namedKeys = new Map(Object.entries({
  Space: 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete',
}));

/** @param {{ code: string, key: string, ctrlKey: boolean, altKey: boolean, shiftKey: boolean, metaKey: boolean }} input */
export function shortcutFromKey(input, allowPageKeys = false) {
  const { code, key, ctrlKey, altKey, shiftKey, metaKey } = input;
  if (metaKey || !(ctrlKey || altKey)) return '';
  // On layouts with + above =, both gestures name the same shortcut.
  const plus = allowPageKeys && (code === 'Equal' || code === 'NumpadAdd' || key === '+' || key === '=');
  const minus = allowPageKeys && (code === 'Minus' || code === 'NumpadSubtract' || key === '-');
  let name = namedKeys.get(code);
  if (plus) name = 'Plus';
  else if (minus) name = 'Minus';
  else if (/^Key[A-Z]$/.test(code)) name = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) name = code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) name = code;
  if (!name) return '';
  return [ctrlKey && 'Ctrl', altKey && 'Alt', shiftKey && !plus && 'Shift', name].filter(Boolean).join('+');
}

const pageAccelerator = /^(?:(?:Ctrl\+(?:Alt\+)?|Alt\+)Plus|(?:Ctrl\+(?:Alt\+)?|Alt\+)(?:Shift\+)?(?:Minus|[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Left|Right|Up|Down|Home|End|PageUp|PageDown|Insert|Delete))$/;

/** @param {unknown} value @returns {value is PageShortcutBindings} */
export function isPageShortcuts(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2 ||
      !Object.hasOwn(value, 'zoomIn') || !Object.hasOwn(value, 'zoomOut')) return false;
  const { zoomIn, zoomOut } = /** @type {PageShortcutBindings} */ (value);
  return [zoomIn, zoomOut].every(binding => typeof binding === 'string' && (binding === '' || pageAccelerator.test(binding))) &&
    (zoomIn === '' || zoomIn !== zoomOut);
}

/** @param {unknown} value @returns {PageShortcutBindings} */
export function normalizePageShortcuts(value) {
  return isPageShortcuts(value) ? { zoomIn: value.zoomIn, zoomOut: value.zoomOut } : { ...defaultPageShortcuts };
}

/** @param {PageShortcutBindings} bindings @param {string} accelerator @returns {PageShortcutAction | undefined} */
export function pageShortcutAction(bindings, accelerator) {
  if (!accelerator) return;
  if (accelerator === bindings.zoomIn) return 'zoomIn';
  if (accelerator === bindings.zoomOut) return 'zoomOut';
}
