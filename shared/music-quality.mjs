// The first option keeps the provider's original playback request.
export const neteaseQualities = /** @type {const} */ (['standard', 'exhigh', 'lossless', 'hires', 'jymaster']);
export const qqMusicQualities = /** @type {const} */ (['auto', 'standard', 'exhigh', 'lossless']);
/** @typedef {typeof neteaseQualities[number]} NeteaseQuality */
/** @typedef {typeof qqMusicQualities[number]} QQMusicQuality */

export const qualityLabels = {
  auto: '平台默认', standard: '标准', exhigh: '极高 · 320 kbps', lossless: '无损 · FLAC', hires: 'Hi-Res', jymaster: '超清母带',
};

/** @param {unknown} value @returns {value is NeteaseQuality} */
export function isNeteaseQuality(value) {
  return neteaseQualities.some(option => option === value);
}
/** @param {unknown} value @returns {value is QQMusicQuality} */
export function isQQMusicQuality(value) {
  return qqMusicQualities.some(option => option === value);
}

export const neteaseQuality = value => isNeteaseQuality(value) ? value : neteaseQualities[0];
export const qqMusicQuality = value => isQQMusicQuality(value) ? value : qqMusicQualities[0];
