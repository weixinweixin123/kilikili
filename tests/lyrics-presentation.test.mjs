import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { createLyricsPresentation } = createRequire(import.meta.url)('../electron/lyrics-presentation.cjs');

function fixture(fullscreen = false) {
  const state = { fullscreen, destroyed: false, writes: [], events: [] };
  const controller = createLyricsPresentation({
    isDestroyed: () => state.destroyed,
    isFullScreen: () => state.fullscreen,
    setFullScreen: value => { state.fullscreen = value; state.writes.push(value); },
  }, mode => state.events.push(mode));
  return { state, controller };
}

test('ordinary and window-filled lyrics never alter native fullscreen or require a video view', () => {
  const { state, controller } = fixture();
  assert.equal(controller.change('stage'), 'stage');
  assert.equal(controller.change('page'), 'page');
  assert.deepEqual(state.writes, []);
});

test('lyrics screen fullscreen is idempotent and restores original native state', () => {
  for (const original of [false, true]) {
    const { state, controller } = fixture(original);
    controller.change('screen'); controller.change('screen');
    assert.equal(state.fullscreen, true);
    controller.change('stage'); controller.change('page'); controller.change('page');
    assert.equal(state.fullscreen, original);
    assert.deepEqual(state.writes, [true, original]);
  }
});

test('native fullscreen exit downgrades lyrics once without reentering fullscreen', () => {
  const { state, controller } = fixture(true);
  controller.change('screen');
  state.fullscreen = false;
  controller.nativeLeave(); controller.nativeLeave();
  assert.equal(controller.mode, 'stage');
  assert.deepEqual(state.events, ['stage']);
  controller.change('page');
  assert.equal(state.fullscreen, false);
  assert.deepEqual(state.writes, [true]);
});

test('intentional fullscreen exit cannot be mistaken for a native exit', () => {
  const { state, controller } = fixture();
  controller.change('screen'); controller.change('page'); controller.nativeLeave();
  assert.equal(controller.mode, 'page');
  assert.deepEqual(state.events, []);
});
test('a stale native leave event cannot undo a newly entered fullscreen mode', () => {
  const { state, controller } = fixture();
  controller.change('screen'); controller.change('stage'); controller.change('screen');
  controller.nativeLeave();
  assert.equal(controller.mode, 'screen');
  assert.equal(state.fullscreen, true);
  assert.deepEqual(state.events, []);
});

test('lyrics presentation validates modes and ignores destroyed windows', () => {
  const { state, controller } = fixture();
  for (const value of ['other', null, undefined, {}, 42]) assert.throws(() => controller.change(value));
  assert.equal(controller.mode, 'page');
  state.destroyed = true;
  assert.equal(controller.change('screen'), 'page');
  assert.deepEqual(state.writes, []);
});
