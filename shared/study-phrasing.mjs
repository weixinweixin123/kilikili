export const phraseMark = '｜';
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** @param {string} text */
export function phraseCharacters(text) {
  return Array.from(graphemes.segment(text), ({ segment, index }) => ({ segment, index }));
}

/** Positions come from grapheme boundaries, including combined kana and emoji.
 * @param {string} text @param {number} position */
export function togglePhraseMark(text, position) {
  if (!Number.isInteger(position) || position < 0 || position > text.length) return text;
  const index = text[position] === phraseMark ? position : position - 1;
  if (text[index] === phraseMark) return text.slice(0, index) + text.slice(index + 1);
  if (text.length >= 6000 || !text.trim()) return text;
  return text.slice(0, position) + phraseMark + text.slice(position);
}

export function studyLineRange(lines, index) {
  const start = lines[index]?.time;
  if (!Number.isFinite(start) || start < 0) return null;
  for (let i = index + 1; i < lines.length; i++) {
    const end = lines[i].time;
    if (Number.isFinite(end) && end > start) return { start, end };
  }
  return { start, end: null };
}
