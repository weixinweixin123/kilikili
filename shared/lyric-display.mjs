export const lyricStyles = /** @type {const} */ ([
  { id: 'classic', name: '经典', detail: '封面与歌词，恰到好处' },
  { id: 'immersive', name: '封面沉浸', detail: '让音乐的颜色铺满视野' },
  { id: 'vinyl', name: '黑胶夜曲', detail: '一张唱片，一首心事' },
  { id: 'focus', name: '极简留白', detail: '只留下文字与旋律' },
  { id: 'custom', name: '自定义背景', detail: '使用自己的图片作为歌词背景' },
]);

/** @typedef {typeof lyricStyles[number]['id']} LyricStyle */

/** @param {unknown} value @returns {value is LyricStyle} */
export function isLyricStyle(value) {
  return lyricStyles.some(style => style.id === value);
}

export const lyricLayouts = /** @type {const} */ ([
  { id: 'standard', name: '标准', detail: '原文在上，读音和译文在下' },
  { id: 'parallel', name: '双栏对照', detail: '原文和译文并排，窗口较窄时上下排列' },
  { id: 'spotlight', name: '逐句聚焦', detail: '放大正在播放的一句，淡化前后歌词' },
  { id: 'compact', name: '紧凑列表', detail: '缩小行间距，一屏看到更多歌词' },
  { id: 'staggered', name: '错落排版', detail: '相邻歌词左右交错排列' },
  { id: 'depth', name: '3D 倾斜', detail: '整列歌词沿同一个倾斜平面滚动，右侧更靠近视线' },
]);

/** @typedef {typeof lyricLayouts[number]['id']} LyricLayout */
export const defaultLyricLayout = lyricLayouts[0].id;

/** @param {unknown} value @returns {value is LyricLayout} */
export function isLyricLayout(value) {
  return lyricLayouts.some(layout => layout.id === value);
}

/** @param {unknown} value @returns {LyricLayout} */
export function normalizeLyricLayout(value) {
  return isLyricLayout(value) ? value : defaultLyricLayout;
}

export function normalizeLyricDisplay(value) {
  /** @type {LyricStyle} */
  const style = isLyricStyle(value?.style) ? value.style : 'classic';
  return {
    translation: typeof value?.translation === 'boolean' ? value.translation : true,
    romanized: typeof value?.romanized === 'boolean' ? value.romanized : false,
    size: Number.isInteger(value?.size) ? Math.max(18, Math.min(36, value.size)) : 24,
    alignment: value?.alignment === 'left' ? 'left' : 'center',
    style,
  };
}

/** @param {{text: string, translation: string, romanized: string}[]} lines @param {string} query */
export function findLyricMatches(lines, query) {
  const words = query.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return lines.flatMap((line, index) => {
    const text = `${line.text} ${line.translation} ${line.romanized}`.normalize('NFKC').toLowerCase();
    return words.every(word => text.includes(word)) ? [index] : [];
  });
}

/** @param {{lines: {text: string, translation: string, romanized: string}[], plain: string}} lyrics
 * @param {{translation: boolean, romanized: boolean}} display */
export function lyricCopyText(lyrics, display) {
  return lyrics.lines.length ? lyrics.lines.map(line => [line.text,
    display.romanized && line.romanized !== line.text ? line.romanized : '',
    display.translation && line.translation !== line.text ? line.translation : ''].filter(Boolean).join('\n')).join('\n\n') : lyrics.plain;
}
