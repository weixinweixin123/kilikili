import { isLyricStyle } from './lyric-display.mjs';
import { isWebpDataUrl } from './webp-image.mjs';

/** @typedef {{style: import('./lyric-display.mjs').LyricStyle | null, image: string, blur: number, brightness: number, shade: number}} LyricAppearance */

export const maxLyricImageLength = 768 * 1024;
export const lyricAdjustments = /** @type {const} */ ({
  blur: { min: 0, max: 36 },
  brightness: { min: 35, max: 115 },
  shade: { min: 25, max: 92 },
});

/** @type {Readonly<LyricAppearance>} */
export const defaultLyricAppearance = Object.freeze({ style: null, image: '', blur: 5, brightness: 92, shade: 66 });

/** @param {keyof typeof lyricAdjustments} key */
function adjustmentInRange(key, value) {
  const { min, max } = lyricAdjustments[key];
  return Number.isInteger(value) && value >= min && value <= max;
}

export const lyricAppearanceFields = {
  style: value => value === null || isLyricStyle(value),
  image: value => value === '' || isWebpDataUrl(value, maxLyricImageLength),
  blur: value => adjustmentInRange('blur', value),
  brightness: value => adjustmentInRange('brightness', value),
  shade: value => adjustmentInRange('shade', value),
};

/** @returns {LyricAppearance} */
export function normalizeLyricAppearance(value) {
  const adjustment = (key) => {
    const { min, max } = lyricAdjustments[key];
    return Number.isFinite(value?.[key]) ? Math.max(min, Math.min(max, Math.round(value[key]))) : defaultLyricAppearance[key];
  };
  return {
    style: isLyricStyle(value?.style) ? value.style : null,
    image: lyricAppearanceFields.image(value?.image) ? value.image : '',
    blur: adjustment('blur'), brightness: adjustment('brightness'), shade: adjustment('shade'),
  };
}
