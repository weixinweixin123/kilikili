export const lyricStyles = [
  { id: 'classic', name: '经典', detail: '封面与歌词，恰到好处' },
  { id: 'immersive', name: '封面沉浸', detail: '让音乐的颜色铺满视野' },
  { id: 'vinyl', name: '黑胶夜曲', detail: '一张唱片，一首心事' },
  { id: 'focus', name: '极简留白', detail: '只留下文字与旋律' },
  { id: 'paper', name: '暖纸手记', detail: '把每句歌词写在纸上' },
];

export function normalizeLyricDisplay(value) {
  return {
    translation: typeof value?.translation === 'boolean' ? value.translation : true,
    romanized: typeof value?.romanized === 'boolean' ? value.romanized : false,
    size: Number.isInteger(value?.size) ? Math.max(18, Math.min(36, value.size)) : 24,
    alignment: value?.alignment === 'left' ? 'left' : 'center',
    style: lyricStyles.some(style => style.id === value?.style) ? value.style : 'classic',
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
