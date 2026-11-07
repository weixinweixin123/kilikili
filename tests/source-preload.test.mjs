import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const preload = readFileSync(new URL('../electron/source-preload.cjs', import.meta.url), 'utf8');
function fixture() {
  const handlers = new Map(), ipc = new Map(), sent = [];
  class Media {
    constructor(values = {}) { Object.assign(this, { duration: 20, paused: true, ended: true, loop: false }, values); }
    pause() { this.paused = true; }
  }
  const media = new Media();
  const elements = [media];
  const url = 'https://www.bilibili.com/video/av101/';
  runInNewContext(preload, {
    require: () => ({ ipcRenderer: { on: (name, listener) => ipc.set(name, listener), send: (...args) => sent.push(args) } }),
    window: { addEventListener: (name, listener, capture) => { assert.equal(capture, true); handlers.set(name, listener); } },
    HTMLMediaElement: Media, document: { querySelectorAll: () => elements }, location: { href: url },
  });
  function policy(active = true, requestId = 'first', hold = false) { ipc.get('source:playback-policy')({}, { active, requestId, hold }); }
  function emit(name, target = media, values = {}) {
    const event = { target, isTrusted: true, stopped: false, stopImmediatePropagation() { this.stopped = true; }, ...values };
    handlers.get(name)(event);
    return event;
  }
  return { media, elements, Media, sent, emit, policy, url };
}

test('video handoff holds site autoplay until progress restoration can begin', () => {
  const f = fixture();
  f.media.paused = false;
  f.policy(true, 'first', true);
  assert.equal(f.media.paused, true);
  f.media.paused = false;
  f.emit('play');
  assert.equal(f.media.paused, true);
  f.policy(true, 'first', false);
  f.media.paused = false;
  f.emit('play');
  assert.equal(f.media.paused, false);
});
test('managed media ends before site listeners, notifies once, and supports replay of the same video', () => {
  const f = fixture();
  assert.deepEqual(f.sent, [['source:media-ready']]);
  f.policy();
  assert.equal(f.emit('ended').stopped, true);
  assert.equal(f.emit('ended').stopped, true);
  const ends = () => f.sent.filter(([channel]) => channel === 'source:media-ended');
  assert.equal(ends().length, 1);
  assert.equal(ends()[0][1].requestId, 'first');
  assert.equal(ends()[0][1].url, f.url);
  f.emit('playing');
  f.emit('ended');
  assert.equal(ends().length, 2);
  f.policy(true, 'second');
  f.emit('ended');
  assert.equal(ends().at(-1)[1].requestId, 'second');
});

test('karaoke, looped media, synthetic events, unfinished clips and other media retain ordinary behavior', () => {
  const f = fixture();
  assert.equal(f.emit('ended').stopped, false);
  f.policy();
  assert.equal(f.emit('ended', f.media, { isTrusted: false }).stopped, false);
  f.media.loop = true;
  assert.equal(f.emit('ended').stopped, false);
  f.media.loop = false; f.media.ended = false;
  assert.equal(f.emit('ended').stopped, false);
  f.media.ended = true;
  const shorter = new f.Media({ duration: 2 });
  f.elements.push(shorter);
  assert.equal(f.emit('ended', shorter).stopped, false);
  f.policy(false);
  assert.equal(f.emit('ended').stopped, false);
  assert.equal(f.sent.filter(([channel]) => channel === 'source:media-ended').length, 0);
});

test('only native click and activation keys authorize managed source navigation', () => {
  const f = fixture();
  f.emit('click');
  f.policy();
  f.emit('click', f.media, { isTrusted: false });
  f.emit('keydown', f.media, { key: 'ArrowRight' });
  assert.equal(f.sent.length, 1);
  f.emit('click');
  f.emit('keydown', f.media, { key: 'Enter' });
  f.emit('keydown', f.media, { key: ' ' });
  assert.equal(f.sent.filter(([channel]) => channel === 'source:media-gesture').length, 3);
});
