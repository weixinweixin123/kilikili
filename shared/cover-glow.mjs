export const coverGlowPages = /** @type {const} */ ([
  'playlist', 'history', 'netease', 'qqmusic', 'lyrics', 'study', 'inspiration', 'popup',
]);

export const defaultGlowStrength = 100;
export const maxGlowStrength = 200;

export function isGlowStrength(value) {
  return Number.isInteger(value) && value >= 0 && value <= maxGlowStrength;
}

/** @returns {number} */
export function normalizeGlowStrength(value) {
  return isGlowStrength(value) ? value : defaultGlowStrength;
}

/** @typedef {Record<typeof coverGlowPages[number], boolean>} CoverGlow */

/** @returns {CoverGlow} */
export function normalizeCoverGlow(value) {
  return Object.fromEntries(coverGlowPages.map(page => [page, value?.[page] !== false]));
}
