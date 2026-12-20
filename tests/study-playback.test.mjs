import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';
import { phraseCharacters, phraseTools, stripPhraseMarks, studyLineRange, togglePhraseMark } from '../shared/study-phrasing.mjs';

const { readMedia, controlMedia, configureSongTrim } = createRequire(import.meta.url)('../electron/media.cjs');

function fixture() {
  const attrs = new Set();
  let serial = 0;
  const timers = new Map();
  const media = Object.assign(new EventTarget(), {
    paused: true, loop: false, currentTime: 4, duration: 90, isConnected: true, playbackRate: 1, ended: false,
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
    setAttribute: name => attrs.add(name), removeAttribute: name => attrs.delete(name), hasAttribute: name => attrs.has(name),
  });
  const context = createContext({
    document: { querySelectorAll: () => [media], querySelector: () => null }, navigator: {}, location: { href: 'file:///player.html' },
    AbortController,
    setTimeout: (fn, delay) => { timers.set(++serial, { fn, delay }); return serial; },
    clearTimeout: id => { timers.delete(id); },
  });
  return { media, timers, context,
    read: () => runInContext(readMedia, context),
    control: (action, value) => runInContext(controlMedia(action, value), context),
    emit: name => media.dispatchEvent(new Event(name)),
    trim: (start, end) => runInContext(configureSongTrim({ start, end }, 'test'), context),
  };
}

test('audition uses the next distinct timed boundary, including an interlude, and no invented plain timestamps', () => {
  const lines = [{ time: 0 }, { time: 0 }, { time: 3.7, text: '' }, { time: 8 }];
  assert.deepEqual(studyLineRange(lines, 0), { start: 0, end: 3.7 });
  assert.deepEqual(studyLineRange(lines, 3), { start: 8, end: null });
  assert.equal(studyLineRange([{ time: null }], 0), null);
  assert.equal(studyLineRange(lines, 8), null);
});

test('word-internal markers are reversible, including graphemes containing combining kana and emoji', () => {
  const phrase = '時代か\u3099🎧光';
  assert.deepEqual(phraseCharacters(phrase).map(c => c.index), [0, 1, 2, 4, 6]);
  assert.equal(togglePhraseMark(phrase, 1), '時｜代か\u3099🎧光');
  assert.equal(togglePhraseMark(togglePhraseMark(phrase, 1), 2), phrase);
  assert.equal(togglePhraseMark(togglePhraseMark(phrase, 6), 6), phrase);
  assert.equal(togglePhraseMark('a'.repeat(6000), 1).length, 6000);
});

test('a sustain and a break at the same grapheme boundary can be toggled independently', () => {
  const lyric = 'か\u3099ー🎧光—~';
  const boundary = phraseCharacters(lyric)[1].index;
  const sustain = phraseTools.sustain.mark;
  const held = togglePhraseMark(lyric, boundary, 'sustain');
  const separated = togglePhraseMark(lyric, boundary);
  const both = togglePhraseMark(held, boundary, 'break');
  assert.equal(held, `か\u3099${sustain}ー🎧光—~`);
  assert.equal(both, `か\u3099${sustain}｜ー🎧光—~`);
  assert.equal(togglePhraseMark(separated, boundary + 1, 'sustain'), both);
  assert.equal(togglePhraseMark(both, boundary + 2, 'sustain'), separated);
  assert.equal(togglePhraseMark(both, boundary, 'break'), held);
  assert.equal(stripPhraseMarks(both), lyric);
});

test('line preview starts from pause, waits through buffering, adapts to speed and stops near the end', async () => {
  const f = fixture();
  assert.equal(await f.control('playLine', { start: 5, end: 8 }), true);
  assert.equal(f.media.currentTime, 5);
  assert.equal(f.read().studyLine, 5);
  assert.equal(f.media.paused, false);
  f.timers.values().next().value.fn();
  assert.equal(f.media.paused, false);
  f.control('rate', 2);
  f.emit('ratechange');
  assert.equal(f.timers.size, 1);
  assert.ok(Math.abs(f.timers.values().next().value.delay - 1500) < 10);
  f.media.currentTime = 8.06;
  f.emit('timeupdate');
  assert.ok(f.media.currentTime < 8 && f.media.currentTime > 7.98);
  assert.equal(f.media.paused, true);
  assert.equal(f.read().studyLine, undefined);
  assert.equal(f.read().ended, false);
  assert.equal(f.timers.size, 0);
});

test('another line supersedes the previous clock and a late play rejection cannot interrupt it', async () => {
  const f = fixture();
  let reject;
  const play = f.media.play;
  f.media.play = () => new Promise((_, fail) => { reject = fail; });
  const first = f.control('playLine', { start: 0, end: 5 });
  f.media.play = play;
  assert.equal(await f.control('playLine', { start: 10, end: 18 }), true);
  reject(Error('interrupted'));
  assert.equal(await first, false);
  assert.equal(f.read().studyLine, 10);
  assert.equal(f.timers.size, 1);
  assert.equal(f.media.paused, false);
  f.control('stopLine');
  assert.equal(f.media.paused, true);
  assert.equal(f.timers.size, 0);
});

test('manual transport releases the line guard and changing loop mode during preview persists', async () => {
  for (const action of ['pause', 'toggle', 'play', 'restart', 'seek']) {
    const f = fixture();
    await f.control('playLine', { start: 10, end: 18 });
    f.control('loop', true);
    assert.equal(f.read().loop, true);
    assert.equal(f.media.loop, false);
    await f.control(action, 40);
    assert.equal(f.media.loop, true);
    assert.equal(f.timers.size, 0);
    assert.equal(f.read().studyLine, undefined);
    await f.control('play');
    f.control('stopLine');
    assert.equal(f.media.paused, false);
  }
});

test('trims cap both edges, last line pauses without completing the queue even with single-track repeat', async () => {
  for (const loop of [true, false]) {
    const f = fixture();
    f.media.loop = loop;
    f.trim(3, 85);
    assert.equal(await f.control('playLine', { start: 0, end: 1 }), false);
    assert.equal(await f.control('playLine', { start: 0, end: 6 }), true);
    assert.equal(f.media.currentTime, 3);
    assert.equal(await f.control('playLine', { start: 82, end: null }), true);
    f.media.currentTime = 85.1;
    f.emit('timeupdate');
    assert.equal(f.media.paused, true);
    assert.equal(f.read().ended, false);
    assert.equal(f.media.loop, loop);
    assert.ok(f.media.currentTime < 85 && f.media.currentTime > 84.98);
    await f.control('play');
    f.media.currentTime = 85.2;
    f.emit('timeupdate');
    assert.equal(f.read().ended, !loop);
    assert.equal(f.media.currentTime, loop ? 3 : 85);
  }
});

test('line controls reject bad ranges, and failed or emptied streams release the temporary playback policy', async () => {
  const f = fixture();
  for (const bad of [{ start: -1, end: 1 }, { start: 5, end: 5 }, { start: 100, end: null }, {}, null]) {
    assert.equal(await f.control('playLine', bad), false);
  }
  f.media.loop = true;
  await f.control('playLine', { start: 2, end: null });
  f.emit('emptied');
  assert.equal(f.read().studyLine, undefined);
  f.media.play = () => Promise.reject(Error('offline'));
  assert.equal(await f.control('playLine', { start: 2, end: 3 }), false);
  assert.equal(f.media.loop, true);
  assert.equal(f.timers.size, 0);
});
