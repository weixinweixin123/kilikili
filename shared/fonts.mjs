export const defaultFontStack = '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';

export const fontPages = /** @type {const} */ (['playlist', 'history', 'netease', 'qqmusic', 'stats', 'video',
  'lyrics', 'study', 'inspiration', 'karaoke', 'recording', 'sidebar', 'player', 'queue', 'comments', 'popup', 'settings']);
/** @typedef {typeof fontPages[number]} FontPage */
/** @typedef {{family?: string, weight?: number, scale?: number}} PageFont */
/** @typedef {Record<FontPage, PageFont>} PageFonts */

export const isFontWeight = value => Number.isInteger(value) && value >= 300 && value <= 800 && value % 100 === 0;
export const normalizeFontWeight = value => isFontWeight(value) ? value : 400;
const isScale = value => typeof value === 'number' && value >= .8 && value <= 1.3 &&
  Math.abs(Math.round(value * 100) - value * 100) < 1e-7;

export function isPageFont(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key =>
    key === 'family' ? normalizeFontFamily(value.family) === value.family :
    key === 'weight' ? isFontWeight(value.weight) : key === 'scale' && isScale(value.scale)));
}

/** Missing fields inherit independently. Empty entries allow resets to sync. @returns {PageFonts} */
export function normalizePageFonts(input) {
  return /** @type {PageFonts} */ (Object.fromEntries(fontPages.map(page => {
    const value = input?.[page];
    return [page, {
      ...(typeof value?.family === 'string' && normalizeFontFamily(value.family) === value.family ? { family: value.family } : {}),
      ...(isFontWeight(value?.weight) ? { weight: value.weight } : {}),
      ...(isScale(value?.scale) ? { scale: value.scale } : {}),
    }];
  })));
}

/** @param {{fontFamily?: string, fontScale?: number, fontWeight?: number, pageFonts?: Partial<PageFonts>}} settings
 * @param {FontPage | 'global'} page */
export function resolveFont(settings, page) {
  const local = page === 'global' ? undefined : settings.pageFonts?.[page];
  return { family: local?.family ?? settings.fontFamily ?? '', scale: local?.scale ?? settings.fontScale ?? 1,
    weight: local?.weight ?? settings.fontWeight ?? 400 };
}

export function normalizeFontFamily(value) {
  return typeof value === 'string' && value.trim().length <= 128 && !/[\u0000-\u001f\u007f]/.test(value)
    ? value.trim() : '';
}

export function fontStack(value) {
  const family = normalizeFontFamily(value);
  if (!family) return defaultFontStack;
  const escaped = family.replace(/["\\]/g, character => `\\${character.codePointAt(0).toString(16)} `);
  return `"${escaped}", ${defaultFontStack}`;
}

const commonFonts = [
  ['Microsoft YaHei', '微软雅黑'], ['Microsoft YaHei UI', '微软雅黑 UI'], ['DengXian', '等线'],
  ['SimSun', '宋体'], ['SimHei', '黑体'], ['KaiTi', '楷体'], ['FangSong', '仿宋'],
  ['Segoe UI', 'Segoe UI'], ['Arial', 'Arial'],
];

export function fontChoices(installed, selected = '') {
  const names = [...new Set((installed ?? commonFonts.map(([value]) => value)).map(normalizeFontFamily).filter(Boolean))];
  const aliases = new Map(commonFonts);
  const selectedFamily = normalizeFontFamily(selected);
  if (selectedFamily && !names.includes(selectedFamily)) names.push(selectedFamily);
  names.sort((a, b) => {
    const ai = commonFonts.findIndex(([value]) => value === a), bi = commonFonts.findIndex(([value]) => value === b);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.localeCompare(b, 'zh-CN');
  });
  return [{ value: '', label: '跟随系统' }, ...names.map(value => ({ value, label: aliases.get(value) || value }))];
}
