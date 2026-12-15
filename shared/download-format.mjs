export const downloadFormats = /** @type {const} */ (['m4a', 'mp3', 'flac', 'wav']);
/** @typedef {typeof downloadFormats[number]} DownloadFormat */
/** @param {unknown} value @returns {value is DownloadFormat} */
export function isDownloadFormat(value) {
  return downloadFormats.some(format => format === value);
}
/** @param {unknown} value */
export function normalizeDownloadFormat(value) {
  return isDownloadFormat(value) ? value : 'm4a';
}
