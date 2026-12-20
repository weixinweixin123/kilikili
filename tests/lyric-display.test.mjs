import test from 'node:test';
import assert from 'node:assert/strict';
import { findLyricMatches, lyricCopyText, lyricLayouts, lyricStyles, normalizeLyricDisplay, normalizeLyricLayout } from '../shared/lyric-display.mjs';

test('lyric display preferences validate saved data and clamp font size', () => {
  const defaults = { translation: true, romanized: false, size: 24, alignment: 'center', style: 'classic' };
  for (const value of [null, undefined, {}, 'invalid', []]) assert.deepEqual(normalizeLyricDisplay(value), defaults);
  assert.deepEqual(normalizeLyricDisplay({ translation: false, romanized: true, size: 99, alignment: 'left' }),
    { translation: false, romanized: true, size: 36, alignment: 'left', style: 'classic' });
  assert.equal(normalizeLyricDisplay({ size: -5 }).size, 18);
  assert.equal(normalizeLyricDisplay({ size: 23.5 }).size, 24);
  assert.deepEqual(normalizeLyricDisplay({ translation: 'false', romanized: 1, size: '20', alignment: '<script>' }), defaults);
});

test('lyric styles migrate existing preferences and only accept named styles', () => {
  assert.deepEqual(lyricStyles.map(style => style.id), ['classic', 'immersive', 'vinyl', 'focus', 'custom']);
  assert.deepEqual(normalizeLyricDisplay({ style: 'paper', size: 32, romanized: true }),
    { style: 'classic', size: 32, translation: true, romanized: true, alignment: 'center' });
  for (const { id: style } of lyricStyles) {
    assert.deepEqual(normalizeLyricDisplay({ style, size: 30, alignment: 'left', romanized: true }),
      { style, size: 30, alignment: 'left', romanized: true, translation: true });
  }
  for (const style of [undefined, null, false, 'unknown', '<img>', {}, 1]) {
    assert.equal(normalizeLyricDisplay({ style }).style, 'classic');
  }
});

test('lyric layouts accept each preset and default to standard for old or invalid settings', () => {
  const layouts = ['standard', 'parallel', 'spotlight', 'compact', 'staggered', 'depth'];
  assert.deepEqual(lyricLayouts.map(layout => layout.id), layouts);
  for (const layout of layouts) assert.equal(normalizeLyricLayout(layout), layout);
  for (const invalid of [undefined, null, 'focus', 'unknown', ['compact'], {}]) {
    assert.equal(normalizeLyricLayout(invalid), 'standard');
  }
});

const lines = [
  { text: '夜空 ABC', translation: 'Night sky', romanized: 'Yozora' },
  { text: '明天', translation: 'Tomorrow', romanized: 'Ashita' },
  { text: '<script>文字</script>', translation: '', romanized: '' },
];
test('lyric search matches all words across languages without interpreting markup', () => {
  assert.deepEqual(findLyricMatches(lines, 'ＡＢＣ night'), [0]);
  assert.deepEqual(findLyricMatches(lines, ' aSHITA '), [1]);
  assert.deepEqual(findLyricMatches(lines, '文字'), [2]);
  assert.deepEqual(findLyricMatches(lines, 'night tomorrow'), []);
  assert.deepEqual(findLyricMatches(lines, ' \n '), []);
  assert.deepEqual(findLyricMatches([], 'song'), []);
});
test('lyric copying respects language choices, plain fallback and duplicate lines', () => {
  const parsed = { lines, plain: '' };
  assert.equal(lyricCopyText(parsed, { translation: false, romanized: false }), '夜空 ABC\n\n明天\n\n<script>文字</script>');
  assert.equal(lyricCopyText(parsed, { translation: true, romanized: true }),
    '夜空 ABC\nYozora\nNight sky\n\n明天\nAshita\nTomorrow\n\n<script>文字</script>');
  assert.equal(lyricCopyText({ lines: [{ text: 'same', translation: 'same', romanized: 'same' }], plain: '' },
    { translation: true, romanized: true }), 'same');
  assert.equal(lyricCopyText({ lines: [], plain: 'plain\nlyrics' }, {}), 'plain\nlyrics');
});
