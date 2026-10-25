import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readMedia, controlMedia } = require('../electron/media.cjs');
const makeMedia = (overrides = {}) => ({
  duration: 240, currentTime: 12, paused: true, volume: 0.7, muted: false, playbackRate: 1, ended: false,
  play() { this.paused = false; return Promise.resolve(); },
  pause() { this.paused = true; },
  ...overrides,
});
const context = (elements) => ({
  document: { querySelectorAll: () => elements, querySelector: () => ({ textContent: '测试伴奏' }), title: 'B站' },
  navigator: {},
  location: { href: 'https://www.bilibili.com/video/BV1xx411c7mD/' },
});

test('reads the playing media and ignores unloaded/live elements', () => {
  const elements = [makeMedia({ duration: NaN }), makeMedia({ duration: Infinity }), makeMedia(), makeMedia({ duration: 120, paused: false })];
  const state = runInNewContext(readMedia, context(elements));
  assert.equal(state.duration, 120);
  assert.equal(state.paused, false);
  assert.equal(state.title, '测试伴奏');
  assert.equal(runInNewContext(readMedia, context([])), null);
});

test('player controls clamp seeks and volume, support pause and loop', async () => {
  const media = makeMedia();
  const ctx = context([media]);
  runInNewContext(controlMedia('seek', 9999), ctx);
  assert.equal(media.currentTime, 240);
  runInNewContext(controlMedia('seek', -30), ctx);
  assert.equal(media.currentTime, 0);
  runInNewContext(controlMedia('volume', 4), ctx);
  assert.equal(media.volume, 1);
  runInNewContext(controlMedia('loop', true), ctx);
  assert.equal(media.loop, true);
  assert.equal(await runInNewContext(controlMedia('toggle'), ctx), true);
  assert.equal(media.paused, false);
  runInNewContext(controlMedia('toggle'), ctx);
  assert.equal(media.paused, true);
  assert.equal(runInNewContext(controlMedia('seek', 10), context([])), false);
});

test('failed platform playback is reported instead of pretending success', async () => {
  const media = makeMedia({ play: () => Promise.reject(new Error('not allowed')) });
  assert.equal(await runInNewContext(controlMedia('toggle'), context([media])), false);
});
