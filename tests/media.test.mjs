import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readMedia, controlMedia, requestPlayerFullscreen } = require('../electron/media.cjs');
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

test('buffer ahead reflects the range containing playback rather than unrelated seek ranges', () => {
  const media = makeMedia({ currentTime: 12, buffered: { length: 2, start: index => [0, 10][index], end: index => [5, 28][index] } });
  assert.equal(runInNewContext(readMedia, context([media])).buffered, 16);
  media.currentTime = 7;
  assert.equal(runInNewContext(readMedia, context([media])).buffered, 0);
});

test('cover follows the current video data and rejects stale SPA metadata', () => {
  const ctx = context([makeMedia({ poster: 'https://i0.hdslb.com/poster.jpg' })]);
  ctx.location.pathname = '/video/BV1xx411c7mD/';
  ctx.__INITIAL_STATE__ = { videoData: { bvid: 'BV1xx411c7mD', pic: 'https://i0.hdslb.com/current.jpg' } };
  ctx.navigator.mediaSession = { metadata: { artwork: [{ src: 'https://i0.hdslb.com/session.jpg' }] } };
  assert.equal(runInNewContext(readMedia, ctx).cover, 'https://i0.hdslb.com/current.jpg');
  ctx.__INITIAL_STATE__.videoData.bvid = 'BV0xx411c7mD';
  assert.equal(runInNewContext(readMedia, ctx).cover, 'https://i0.hdslb.com/session.jpg');
  ctx.navigator = {};
  assert.equal(runInNewContext(readMedia, ctx).cover, 'https://i0.hdslb.com/poster.jpg');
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

test('fractional speed updates preserve pitch, pause state and position', () => {
  const media = makeMedia({ defaultPlaybackRate: 1, preservesPitch: false });
  const ctx = context([media]);
  assert.equal(runInNewContext(controlMedia('rate', 1.37), ctx), true);
  assert.equal(media.playbackRate, 1.37);
  assert.equal(media.defaultPlaybackRate, 1.37);
  assert.equal(media.currentTime, 12);
  assert.equal(media.paused, true);
  const state = runInNewContext(readMedia, ctx);
  assert.equal(state.rate, 1.37);
  assert.equal(state.preservesPitch, true);

  for (const invalid of [undefined, true, '1.5', NaN, Infinity]) {
    assert.equal(runInNewContext(controlMedia('rate', invalid), ctx), false);
    assert.equal(media.playbackRate, 1.37);
  }
  for (const [requested, expected] of [[0.2, 0.5], [3, 2], [1, 1]]) {
    assert.equal(runInNewContext(controlMedia('rate', requested), ctx), true);
    assert.equal(media.playbackRate, expected);
  }
});

test('failed platform playback is reported instead of pretending success', async () => {
  const media = makeMedia({ play: () => Promise.reject(new Error('not allowed')) });
  assert.equal(await runInNewContext(controlMedia('toggle'), context([media])), false);
  assert.equal(await runInNewContext(controlMedia('play'), context([media])), false);
});

test('recording transport uses idempotent play and pause independent of stale polled state', async () => {
  const media = makeMedia();
  const ctx = context([media]);
  for (let i = 0; i < 2; i++) assert.equal(await runInNewContext(controlMedia('play'), ctx), true);
  assert.equal(media.paused, false);
  for (let i = 0; i < 2; i++) assert.equal(runInNewContext(controlMedia('pause'), ctx), true);
  assert.equal(media.paused, true);
  assert.equal(await runInNewContext(controlMedia('play'), ctx), true);
  assert.equal(media.paused, false);
});
test('listening restart clears watched progress before and after playback begins', async () => {
  const events = [];
  const media = makeMedia({
    currentTime: 130,
    play() {
      events.push(['play', this.currentTime]);
      this.currentTime = 130;
      this.paused = false;
      return Promise.resolve();
    },
    pause() { events.push(['pause', this.currentTime]); this.paused = true; },
  });
  assert.equal(await runInNewContext(controlMedia('restart'), context([media])), true);
  assert.deepEqual(events, [['pause', 130], ['play', 0]]);
  assert.equal(media.currentTime, 0);
  assert.equal(media.paused, false);
});
test('ordinary resume retains progress and restart reports unavailable or blocked playback', async () => {
  const media = makeMedia({ currentTime: 80 });
  assert.equal(await runInNewContext(controlMedia('play'), context([media])), true);
  assert.equal(media.currentTime, 80);
  assert.equal(await runInNewContext(controlMedia('restart'), context([])), false);
  media.play = () => Promise.reject(new Error('blocked'));
  assert.equal(await runInNewContext(controlMedia('restart'), context([media])), false);
});
test('presentation reuses current HTML fullscreen without toggling the player', async () => {
  const ctx = { document: { fullscreenElement: {}, querySelector: () => { throw new Error('must not toggle'); } } };
  assert.equal(await runInNewContext(requestPlayerFullscreen, ctx), true);
});

test('presentation prefers the Bilibili fullscreen button and falls back to player media', async () => {
  const doc = { fullscreenElement: null, querySelectorAll: () => [], querySelector: () => ({ click: () => { doc.fullscreenElement = {}; } }) };
  const location = { hostname: 'www.bilibili.com' };
  assert.equal(await runInNewContext(requestPlayerFullscreen, { document: doc, location }), true);
  let requested = 0;
  const media = makeMedia({
    closest: () => null, requestFullscreen: () => { requested++; return Promise.resolve(); },
  });
  const ctx = { document: { fullscreenElement: null, querySelector: () => null, querySelectorAll: () => [media] }, location };
  assert.equal(await runInNewContext(requestPlayerFullscreen, ctx), true);
  assert.equal(requested, 1);
  ctx.document.querySelectorAll = () => [];
  await assert.rejects(runInNewContext(requestPlayerFullscreen, ctx), /No video/);
});

test('Douyin fullscreen uses its active player controls or the complete player container', async () => {
  let nativeClicks = 0;
  let fallbackCalls = 0;
  const button = { click() { nativeClicks++; doc.fullscreenElement = player; } };
  const player = {
    querySelector(selector) { assert.equal(selector, '.xgplayer-fullscreen'); return button; },
    async requestFullscreen() { fallbackCalls++; doc.fullscreenElement = player; },
  };
  const media = makeMedia({ closest(selector) { assert.equal(selector, '.xgplayer'); return player; } });
  const doc = { fullscreenElement: null, querySelectorAll: () => [media], querySelector: () => null };
  const ctx = { document: doc, location: { hostname: 'open.douyin.com' } };
  assert.equal(await runInNewContext(requestPlayerFullscreen, ctx), true);
  assert.equal(nativeClicks, 1);
  assert.equal(fallbackCalls, 0);

  player.querySelector = () => null;
  doc.fullscreenElement = null;
  assert.equal(await runInNewContext(requestPlayerFullscreen, ctx), true);
  assert.equal(fallbackCalls, 1);
  assert.equal(doc.fullscreenElement, player);
});
