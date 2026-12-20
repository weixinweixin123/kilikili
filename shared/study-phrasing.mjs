export const phraseTools = /** @type {const} */ ({
  break: { label: '断句', mark: '｜' },
  sustain: { label: '拖音', mark: '⏤' },
});
/** @typedef {keyof typeof phraseTools} PhraseTool */
export const phraseMarkPattern = new RegExp(`([${phraseTools.break.mark}${phraseTools.sustain.mark}])`, 'g');
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** @param {string} segment @returns {PhraseTool | undefined} */
export function phraseMarkKind(segment) {
  if (segment === phraseTools.break.mark) return 'break';
  if (segment === phraseTools.sustain.mark) return 'sustain';
}

/** @param {string} text */
export function stripPhraseMarks(text) {
  return text.replace(phraseMarkPattern, '');
}

/** @param {string} text */
export function phraseCharacters(text) {
  return Array.from(graphemes.segment(text), ({ segment, index }) => ({ segment, index }));
}

/** Positions come from grapheme boundaries, including combined kana and emoji.
 * @param {string} text @param {number} position @param {PhraseTool} [tool] */
export function togglePhraseMark(text, position, tool = 'break') {
  if (!Number.isInteger(position) || position < 0 || position > text.length) return text;
  let start = position, end = position;
  while (start > 0 && phraseMarkKind(text[start - 1])) start--;
  while (end < text.length && phraseMarkKind(text[end])) end++;
  const mark = phraseTools[tool].mark;
  const existing = text.indexOf(mark, start);
  if (existing !== -1 && existing < end) return text.slice(0, existing) + text.slice(existing + 1);
  if (text.length >= 6000 || !text.trim()) return text;
  // At a shared boundary the note is held before the pause.
  const insertion = tool === 'sustain' ? start : end;
  return text.slice(0, insertion) + mark + text.slice(insertion);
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
