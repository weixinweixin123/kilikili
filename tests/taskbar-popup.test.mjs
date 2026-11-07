import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const { createTaskbarPopup, popupBounds, normalizePopupAction } = createRequire(import.meta.url)('../electron/taskbar-popup.cjs');
const state = { sourceKey: 'song:1', available: true, duration: 200, time: 10, volume: .75,
  audioReady: true, canPrevious: true, canNext: true };

test('popup only accepts finite named actions with current source identity and independent output readiness', () => {
  assert.deepEqual(normalizePopupAction({ action: 'seek', value: 900, sourceKey: 'song:1' }, state), { action: 'seek', value: 200, sourceKey: 'song:1' });
  assert.deepEqual(normalizePopupAction({ action: 'volume', value: -2 }, state), { action: 'volume', value: 0 });
  assert.deepEqual(normalizePopupAction({ action: 'mute', value: true }, state), { action: 'mute', value: true });
  for (const input of [null, {}, { action: 'reload' }, { action: 'seek', value: NaN, sourceKey: 'song:1' },
    { action: 'seek', value: 2, sourceKey: 'song:0' }, { action: 'volume', value: '1' }, { action: 'mute', value: 1 }]) {
    assert.equal(normalizePopupAction(input, state), null);
  }
  assert.equal(normalizePopupAction({ action: 'toggle', sourceKey: 'song:1' }, { ...state, locked: true }), null);
  assert.equal(normalizePopupAction({ action: 'volume', value: .5 }, { ...state, audioReady: false }), null);
  assert.deepEqual(normalizePopupAction({ action: 'volume', value: .5 }, { ...state, locked: true }), { action: 'volume', value: .5 });
});

test('popup positions inside work area across bottom, top, side taskbars and negative-origin monitors', () => {
  const thumbnail = { x: 500, y: 650, width: 300, height: 200 };
  const bottom = popupBounds(thumbnail, { x: 0, y: 850, width: 1600, height: 50 }, { x: 0, y: 0, width: 1600, height: 850 });
  assert.equal(bottom.y, 614);
  assert.equal(bottom.width, 360);
  const top = popupBounds(thumbnail, { x: 0, y: 0, width: 1600, height: 50 }, { x: 0, y: 50, width: 1600, height: 850 });
  assert.equal(top.y, 58);
  const left = popupBounds(thumbnail, { x: -1600, y: 0, width: 50, height: 900 }, { x: -1550, y: 0, width: 1550, height: 900 });
  assert.ok(left.x >= -1550 && left.x + left.width <= 0);
  const tiny = popupBounds(thumbnail, { x: 0, y: 180, width: 320, height: 40 }, { x: 0, y: 0, width: 320, height: 180 });
  assert.deepEqual(tiny, { x: 0, y: 0, width: 320, height: 180 });
});

function fixture(t) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 10000 });
  const host = { isDestroyed: () => false };
  const requests = [], windows = [], errors = [];
  let invalidations = 0;
  let blockers = [], dismissals = 0;
  const desktop = { cursor: { x: 700, y: 880 }, pressed: false,
    taskbars: [{ x: 0, y: 850, width: 1600, height: 50 }],
    thumbnails: [{ x: 550, y: 620, width: 300, height: 220 }] };
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.visible = false; this.dead = false; this.messages = [];
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, { mainFrame: { url: 'file:///app#taskbar-popup' },
        setWindowOpenHandler() {}, send: (...message) => this.messages.push(message) });
      windows.push(this);
    }
    isDestroyed() { return this.dead; }
    isVisible() { return this.visible; }
    async loadURL() {}
    setBounds(bounds) { this.bounds = bounds; }
    setAlwaysOnTop(...value) { this.level = value; }
    getNativeWindowHandle() { return Buffer.alloc(8); }
    moveTop() { this.raises = (this.raises || 0) + 1; blockers = []; }
    getBounds() { return this.bounds; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    setBackgroundColor(color) { this.color = color; }
    destroy() { this.dead = true; this.emit('closed'); }
  }
  const controller = createTaskbarPopup({
    host, BrowserWindow: Window, platform: 'win32', url: 'file:///app#taskbar-popup', preload: '/preload',
    probe: { snapshot: () => desktop }, preview: { invalidate: () => { invalidations++; } },
    order: { protectFromPeek: () => {}, occlusion: () => blockers, dismissPreviews: () => { dismissals++; } },
    screen: { screenToDipPoint: value => value, screenToDipRect: (_host, value) => value,
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1600, height: 850 } }) },
    dispatch: request => requests.push(request), onError: (...error) => errors.push(error),
  });
  t.after(() => controller.dispose());
  controller.update(state);
  return { controller, desktop, requests, windows, errors, invalidations: () => invalidations,
    block() { blockers = [{ className: 'TaskListThumbnailWnd' }]; }, dismissals: () => dismissals,
    advance: time => t.mock.timers.tick(time), ready() { controller.prepare(); windows[0].webContents.emit('did-finish-load'); } };
}

test('hover needs both this app native request and taskbar proximity; timeline changes never reopen it', t => {
  const f = fixture(t);
  f.ready();
  f.advance(120);
  assert.equal(f.windows[0].visible, false);
  assert.equal(f.invalidations(), 1);
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(f.windows[0].visible, true);
  assert.equal(f.windows[0].options.skipTaskbar, true);
  f.desktop.cursor = { x: 100, y: 100 };
  f.advance(120); f.advance(400);
  assert.equal(f.windows[0].visible, false);
  f.controller.update({ ...state, time: 15 });
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(f.windows[0].visible, false, 'background DWM invalidation cannot open over another app');
  assert.deepEqual(f.errors, []);
});

test('prewarmed hidden popup receives current state, theme and reset without becoming visible', t => {
  const f = fixture(t);
  f.ready();
  const window = f.windows[0];
  f.controller.update({ ...state, time: 35, volume: .4 });
  assert.equal(window.messages.at(-1)[1].time, 35);
  assert.equal(window.messages.at(-1)[1].volume, .4);
  f.controller.setSystemTheme('dark');
  assert.equal(window.messages.at(-1)[1].theme, 'dark');
  f.controller.reset();
  assert.equal(window.messages.at(-1)[1].audioReady, false);
  assert.equal(window.messages.at(-1)[1].sourceKey, '');
  assert.equal(window.visible, false);
});

test('identified taskbar button opens after dwell without any DWM request or system thumbnail', t => {
  const f = fixture(t);
  f.desktop.thumbnails = [];
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.ready();
  f.advance(40);
  f.advance(40);
  assert.equal(f.windows[0].visible, false, 'short passes do not open popup');
  f.advance(40);
  assert.equal(f.windows[0].visible, true);
  assert.equal(f.windows[0].bounds.y, 614);
  f.controller.hide();
  f.advance(1000);
  assert.equal(f.windows[0].visible, false, 'explicit dismissal lasts until pointer leaves button');
  f.desktop.cursor = { x: 100, y: 100 };
  f.advance(120);
  f.desktop.cursor = { x: 700, y: 880 };
  f.advance(120); f.advance(480);
  assert.equal(f.windows[0].visible, true, 'returning to button permits a new hover');
});

test('taskbar button dwell cancels on pointer leave or mouse press', t => {
  const f = fixture(t);
  f.desktop.thumbnails = [];
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.ready(); f.advance(40); f.advance(40);
  f.desktop.cursor = { x: 100, y: 880 };
  f.advance(120);
  f.desktop.cursor = { x: 700, y: 880 };
  f.desktop.pressed = true;
  f.advance(1000);
  assert.equal(f.windows[0].visible, false);
  f.desktop.pressed = false;
  f.advance(120); f.advance(480);
  assert.equal(f.windows[0].visible, true);
});

test('popup uses topmost controls and raises again when a late native preview covers it without taking focus', t => {
  const f = fixture(t);
  f.ready(); f.controller.thumbnailRequested(); f.advance(40);
  const window = f.windows[0];
  assert.deepEqual(window.level, [true, 'screen-saver']);
  const raises = window.raises;
  f.block(); f.advance(40);
  assert.equal(window.raises, raises + 1);
  assert.equal(f.dismissals(), 1);
  f.advance(80);
  assert.equal(window.raises, raises + 1, 'unobscured popup is not continually reordered');
  f.controller.thumbnailRequested(); f.advance(40);
  assert.equal(window.raises, raises + 2);
});

test('moving onto another taskbar icon never dismisses that app preview', t => {
  const f = fixture(t);
  f.ready(); f.controller.thumbnailRequested(); f.advance(40);
  f.desktop.cursor = { x: 100, y: 880 };
  f.block(); f.advance(80);
  assert.equal(f.dismissals(), 0);
});

test('popup retains interaction across native thumbnail disappearance and out-of-window dragging', t => {
  const f = fixture(t);
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
  f.desktop.thumbnails = [];
  f.desktop.cursor = { x: 700, y: 700 };
  f.advance(600);
  assert.equal(f.windows[0].visible, true);
  f.controller.setInteracting(true); f.desktop.pressed = true; f.desktop.cursor = { x: 50, y: 50 };
  f.advance(600);
  assert.equal(f.windows[0].visible, true);
  f.desktop.pressed = false; f.controller.setInteracting(false);
  f.advance(120); f.advance(400);
  assert.equal(f.windows[0].visible, false);
});

test('requests acknowledge once, reject stale tracks, time out and clean up on reset or destruction', async t => {
  const f = fixture(t);
  const seek = f.controller.request({ action: 'seek', value: 100, sourceKey: 'song:1' });
  assert.equal(f.requests.length, 1);
  f.controller.acknowledge(f.requests[0].id, true);
  assert.equal(await seek, true);
  assert.equal(await f.controller.request({ action: 'seek', value: 100, sourceKey: 'old' }), false);
  const timed = f.controller.request({ action: 'volume', value: .3 });
  f.advance(4501);
  assert.equal(await timed, false);
  const obsolete = f.controller.request({ action: 'seek', value: 100, sourceKey: 'song:1' });
  f.controller.update({ ...state, sourceKey: 'song:2' });
  assert.equal(await obsolete, false);
  const reset = f.controller.request({ action: 'mute', value: true });
  f.controller.reset();
  assert.equal(await reset, false);
  f.controller.update(state);
  const disposed = f.controller.request({ action: 'mute', value: true });
  f.controller.dispose();
  assert.equal(await disposed, false);
});

test('popup bridge trust is limited to its own top frame and navigation URL', t => {
  const f = fixture(t);
  f.ready();
  const wc = f.windows[0].webContents;
  assert.equal(f.controller.isTrusted({ sender: wc, senderFrame: wc.mainFrame }), true);
  assert.equal(f.controller.isTrusted({ sender: {}, senderFrame: wc.mainFrame }), false);
  assert.equal(f.controller.isTrusted({ sender: wc, senderFrame: { url: wc.mainFrame.url } }), false);
  wc.mainFrame.url = 'https://example.com/';
  assert.equal(f.controller.isTrusted({ sender: wc, senderFrame: wc.mainFrame }), false);
});
