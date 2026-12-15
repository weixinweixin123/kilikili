export const accents = /** @type {const} */ (['bilibili', 'netease', 'qqmusic', 'douyin']);
/** @typedef {typeof accents[number]} Accent */
/** @param {unknown} value @returns {value is Accent} */
export function isAccent(value) {
  return accents.some(accent => accent === value);
}
/** @param {unknown} value @returns {Accent} */
export function normalizeAccent(value) {
  return isAccent(value) ? value : 'bilibili';
}
