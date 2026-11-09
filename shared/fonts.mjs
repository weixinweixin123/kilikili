export const defaultFontStack = '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';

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
