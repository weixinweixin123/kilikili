import test from 'node:test';
import assert from 'node:assert/strict';
import { bindSongTrim, normalizeSongTrim, songTrimRange } from '../shared/song-trim.mjs';

test('song trim rounds to tenths and rejects ranges shorter than a second', () => {
  const trim = normalizeSongTrim({ head: 30.04, tail: 30.05 });
  assert.deepEqual(trim, { head: 30, tail: 30.1 });
  assert.deepEqual(songTrimRange(trim, 300), { start: 30, end: 269.9 });
  assert.equal(songTrimRange(trim, 61), null);
  assert.equal(normalizeSongTrim({ head: -1, tail: 0 }), null);
  assert.equal(normalizeSongTrim({ head: 0, tail: 0 }), null);
});

test('playback clamps seeks, ends once, loops at the retained start, and can restore the full track', t => {
  t.mock.method(globalThis, 'setTimeout', () => 1);
  t.mock.method(globalThis, 'clearTimeout', () => {});
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { href: 'https://example.test/' } });
  t.after(() => { delete globalThis.location; });
  const media = Object.assign(new EventTarget(), { isConnected: true, currentTime: 0, paused: true, loop: false,
    playbackRate: 1, pause() { this.paused = true; } });
  let ends = 0;
  const binding = bindSongTrim(media, { start: 30, end: 270 }, () => { ends++; });
  const fire = name => media.dispatchEvent(new Event(name));
  assert.equal(media.currentTime, 30);
  media.currentTime = 299;
  fire('seeking');
  assert.equal(media.currentTime, 270);
  assert.equal(ends, 0);
  media.paused = false;
  fire('play');
  assert.equal(media.currentTime, 30);
  media.currentTime = 270;
  fire('timeupdate');
  fire('ended');
  assert.equal(ends, 1);
  assert.equal(media.paused, true);
  media.paused = false;
  media.loop = true;
  fire('play');
  media.currentTime = 270;
  fire('timeupdate');
  assert.equal(media.currentTime, 30);
  assert.equal(media.paused, false);
  binding.dispose();
  media.currentTime = 0;
  fire('seeking');
  assert.equal(media.currentTime, 0);
});
