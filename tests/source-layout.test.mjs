import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { createSourceLayout } = createRequire(import.meta.url)('../electron/source-layout.cjs');

function fixture(initialFullscreen = false) {
  const state = { size: [1200, 800], fullscreen: initialFullscreen, bounds: null, visible: false };
  const window = {
    isDestroyed: () => false, getContentSize: () => state.size,
    isFullScreen: () => state.fullscreen, setFullScreen: (value) => { state.fullscreen = value; },
  };
  const view = { setBounds: (value) => { state.bounds = value; }, setVisible: (value) => { state.visible = value; } };
  return { state, layout: createSourceLayout(window, () => view) };
}

test('fullscreen fills host and restores latest normal layout after resize', () => {
  const { layout, state } = fixture();
  layout.update({ x: 250, y: 220, width: 650, height: 400 }, true);
  layout.enter('screen');
  state.size = [1920, 1080];
  layout.apply();
  layout.update({ x: 300, y: 240, width: 1000, height: 600 }, false);
  assert.deepEqual(state.bounds, { x: 0, y: 0, width: 1920, height: 1080 });
  assert.equal(state.visible, true);
  layout.enter('screen');
  layout.leave();
  assert.equal(state.fullscreen, false);
  assert.deepEqual(state.bounds, { x: 300, y: 240, width: 1000, height: 600 });
  assert.equal(state.visible, false);
});

test('exit preserves pre-existing window fullscreen and is idempotent', () => {
  const { layout, state } = fixture(true);
  layout.enter('screen');
  layout.exit();
  layout.exit();
  assert.equal(state.fullscreen, true);
});

test('first fullscreen stays inside stage and keeps native window unchanged', () => {
  const { layout, state } = fixture();
  const bounds = { x: 248, y: 60, width: 928, height: 522 };
  layout.update(bounds, true);
  layout.enter();
  assert.equal(layout.mode, 'stage');
  assert.equal(state.fullscreen, false);
  assert.deepEqual(state.bounds, bounds);
  layout.update({ ...bounds, width: 800, height: 450 }, true);
  assert.deepEqual(state.bounds, { ...bounds, width: 800, height: 450 });
});
test('minimized zero-sized native content does not erase the visible view geometry', () => {
  const { layout, state } = fixture();
  const bounds = { x: 220, y: 54, width: 800, height: 600 };
  layout.update(bounds, true);
  state.size = [0, 0];
  layout.apply();
  assert.deepEqual(state.bounds, bounds);
  state.size = [1200, 800];
  layout.apply();
  assert.deepEqual(state.bounds, bounds);
  assert.equal(state.visible, true);
});

test('screen downgrades to stage without exiting HTML fullscreen', () => {
  const { layout, state } = fixture();
  const bounds = { x: 220, y: 30, width: 960, height: 540 };
  layout.update(bounds, true);
  layout.enter('stage');
  layout.enter('screen');
  assert.equal(layout.mode, 'screen');
  assert.equal(state.fullscreen, true);
  layout.enter('stage');
  assert.equal(layout.mode, 'stage');
  assert.equal(state.fullscreen, false);
  assert.deepEqual(state.bounds, bounds);
  layout.exit();
  assert.equal(layout.mode, 'page');
});

test('native fullscreen exit downgrades to stage and broadcasts transitions once', () => {
  const { state } = fixture();
  const changes = [];
  const host = {
    isDestroyed: () => false, getContentSize: () => state.size,
    isFullScreen: () => state.fullscreen,
    setFullScreen: (value) => { state.fullscreen = value; },
  };
  const layout = createSourceLayout(host, () => undefined, (mode) => changes.push(mode));
  layout.enter();
  layout.enter();
  layout.enter('screen');
  state.fullscreen = false;
  layout.nativeLeave();
  layout.nativeLeave();
  assert.equal(layout.mode, 'stage');
  assert.equal(state.fullscreen, false);
  layout.leave();
  assert.deepEqual(changes, ['stage', 'screen', 'stage', 'page']);
});

test('normal bounds are rounded, clamped and hidden when empty', () => {
  const { layout, state } = fixture();
  layout.update({ x: -10, y: 790.6, width: 1400, height: 100 }, true);
  assert.deepEqual(state.bounds, { x: 0, y: 791, width: 1200, height: 9 });
  layout.update({ x: 1400, y: 0, width: 10, height: 10 }, true);
  assert.equal(state.visible, false);
});

test('layout sent before view creation is retained', () => {
  let view;
  let applied;
  const layout = createSourceLayout({ isDestroyed: () => false, getContentSize: () => [1200, 800] }, () => view);
  layout.update({ x: 200, y: 100, width: 800, height: 500 }, true);
  view = { setBounds: (bounds) => { applied = bounds; }, setVisible() {} };
  layout.apply();
  assert.deepEqual(applied, { x: 200, y: 100, width: 800, height: 500 });
});

test('renderer CSS bounds follow native page zoom without scaling screen fullscreen twice', () => {
  let scale = 1.25, applied;
  const host = { isDestroyed: () => false, getContentSize: () => [1200, 800],
    webContents: { getZoomFactor: () => scale }, isFullScreen: () => false, setFullScreen() {} };
  const view = { setBounds: bounds => { applied = bounds; }, setVisible() {} };
  const layout = createSourceLayout(host, () => view);
  layout.update({ x: 200, y: 40, width: 600, height: 400 }, true);
  assert.deepEqual(applied, { x: 250, y: 50, width: 750, height: 500 });
  scale = 0.8;
  layout.apply();
  assert.deepEqual(applied, { x: 160, y: 32, width: 480, height: 320 });
  layout.enter('screen');
  assert.deepEqual(applied, { x: 0, y: 0, width: 1200, height: 800 });
});
