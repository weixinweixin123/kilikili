export const desktopLyricsScaleMin = 0.75;
export const desktopLyricsScaleMax = 1.75;
export const desktopLyricsScaleStep = 0.05;
export const defaultDesktopLyricsScale = 1.2;

export const desktopLyricsLineModes = /** @type {const} */ (['one', 'two', 'multi']);
/** @typedef {'one'|'two'|'multi'} DesktopLyricsLineMode */
export const defaultDesktopLyricsLines = 'multi';
export const desktopLyricsOpacityMin = 25;
export const desktopLyricsOpacityMax = 100;
export const desktopLyricsOpacityStep = 5;
export const defaultDesktopLyricsOpacity = 100;
export const defaultDesktopLyricsColor = '#ffffff';
export const defaultDesktopLyricsLocked = true;

export function normalizeDesktopLyricsScale(value) {
  const scale = typeof value === 'number' && Number.isFinite(value) ? value : defaultDesktopLyricsScale;
  return Math.round((Math.round(Math.max(desktopLyricsScaleMin, Math.min(desktopLyricsScaleMax, scale)) / desktopLyricsScaleStep) * desktopLyricsScaleStep) * 100) / 100;
}

export function isDesktopLyricsScale(value) {
  return typeof value === 'number' && Number.isFinite(value) &&
    value >= desktopLyricsScaleMin && value <= desktopLyricsScaleMax &&
    Math.abs(value / desktopLyricsScaleStep - Math.round(value / desktopLyricsScaleStep)) < 1e-7;
}

export function normalizeDesktopLyricsLines(value) {
  return desktopLyricsLineModes.includes(value) ? value : defaultDesktopLyricsLines;
}

export function isDesktopLyricsLines(value) {
  return desktopLyricsLineModes.includes(value);
}

export function normalizeDesktopLyricsOpacity(value) {
  const opacity = typeof value === 'number' && Number.isFinite(value) ? value : defaultDesktopLyricsOpacity;
  return Math.round(Math.max(desktopLyricsOpacityMin, Math.min(desktopLyricsOpacityMax, opacity)) / desktopLyricsOpacityStep) * desktopLyricsOpacityStep;
}

export function isDesktopLyricsOpacity(value) {
  return typeof value === 'number' && Number.isFinite(value) &&
    value >= desktopLyricsOpacityMin && value <= desktopLyricsOpacityMax &&
    Math.abs(value / desktopLyricsOpacityStep - Math.round(value / desktopLyricsOpacityStep)) < 1e-7;
}

export function normalizeDesktopLyricsColor(value) {
  if (typeof value !== 'string') return defaultDesktopLyricsColor;
  const color = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(color)) {
    return '#' + [...color.slice(1)].map(part => part + part).join('').toLowerCase();
  }
  return defaultDesktopLyricsColor;
}

export function isDesktopLyricsColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}
