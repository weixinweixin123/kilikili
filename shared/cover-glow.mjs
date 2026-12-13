export const coverGlowPages = /** @type {const} */ ([
  'playlist', 'history', 'netease', 'qqmusic', 'lyrics', 'study', 'inspiration', 'popup',
]);

/** @typedef {Record<typeof coverGlowPages[number], boolean>} CoverGlow */

/** @returns {CoverGlow} */
export function normalizeCoverGlow(value) {
  return Object.fromEntries(coverGlowPages.map(page => [page, value?.[page] !== false]));
}
