import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const { createTaskbarPopup, popupBounds, normalizePopupAction } = createRequire(import.meta.url)('../electron/taskbar-popup.cjs');
const state = { sourceKey: 'song:1', available: true, duration: 200, time: 10, volume: .75,
  audioReady: true, canPrevious: true, canNext: true, canCollect: true };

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

test('collect requires a ready library, available unlocked song and matching source identity', () => {
  const request = { action: 'collect', sourceKey: 'song:1' };
  assert.deepEqual(normalizePopupAction(request, state), request);
  for (const override of [{ canCollect: false }, { canCollect: undefined }, { available: false },
    { locked: true }, { sourceKey: '' }, { sourceKey: 'song:2' }]) {
    assert.equal(normalizePopupAction(request, { ...state, ...override }), null);
  }
  assert.equal(normalizePopupAction({ action: 'collect' }, state), null);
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

function fixture(t, options = {}) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 10000 });
  let closeRequests = 0;
  const host = { isDestroyed: () => false, close: () => { closeRequests++; } };
  const requests = [], windows = [], errors = [];
  let invalidations = 0, snapshots = 0;
  let blockers = [], dismissals = 0;
  let failure, factoryAttempts = 0, pauses = 0, resets = 0;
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
    showInactive() { this.visible = true; this.emit('show'); }
    hide() { this.visible = false; }
    setBackgroundColor(color) { this.color = color; }
    destroy() { this.dead = true; this.emit('closed'); }
  }
  const probe = {
    snapshot: () => { snapshots++; if (failure) throw failure; return desktop; },
    pause: () => { pauses++; },
    reset: () => { resets++; },
  };
  const controller = createTaskbarPopup({
    host, BrowserWindow: Window, url: 'file:///app#taskbar-popup', preload: '/preload',
    timing: options.timing, platform: options.platform || 'win32',
    ...(options.factoryFailures ? { createProbe: () => {
      if (++factoryAttempts <= options.factoryFailures) throw new Error('native initialization failed');
      return probe;
    } } : { probe }),
    preview: { invalidate: () => { invalidations++; } },
    order: { protectFromPeek: () => {}, occlusion: () => blockers, dismissPreviews: () => { dismissals++; } },
    screen: { screenToDipPoint: value => value, screenToDipRect: (_host, value) => value,
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1600, height: 850 } }) },
    dispatch: request => requests.push(request), onError: (...error) => errors.push(error),
  });
  t.after(() => controller.dispose());
  controller.update(state);
  return { controller, host, desktop, requests, windows, errors, closeRequests: () => closeRequests, invalidations: () => invalidations,
    snapshots: () => snapshots, factoryAttempts: () => factoryAttempts, pauses: () => pauses, resets: () => resets,
    fail(value = true) { failure = value ? new Error('temporary desktop failure') : undefined; },
    block() { blockers = [{ className: 'TaskListThumbnailWnd' }]; }, dismissals: () => dismissals,
    advance: time => { while (time > 0) { const step = Math.min(40, time); t.mock.timers.tick(step); time -= step; } },
    ready() { controller.prepare(); windows.at(-1).webContents.emit('did-finish-load'); } };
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

test('font changes reach visible popup and remain in hidden snapshots without changing playback', t => {
  const f = fixture(t);
  f.ready();
  f.controller.setFontFamily('SimSun');
  assert.equal(f.controller.snapshot().fontFamily, 'SimSun');
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(f.windows[0].messages.at(-1)[1].fontFamily, 'SimSun');
  f.controller.setFontFamily('KaiTi');
  assert.equal(f.windows[0].messages.at(-1)[1].fontFamily, 'KaiTi');
  assert.equal(f.controller.snapshot().time, state.time);
  assert.equal(f.controller.snapshot().sourceKey, state.sourceKey);
  f.controller.setFontFamily('');
  assert.equal(f.controller.snapshot().fontFamily, '');
});

test('disabled startup never prepares a window, scans hover or accepts popup actions', async t => {
  const f = fixture(t, { timing: { enabled: false, showDelay: 400, hideDelay: 800 } });
  f.controller.prepare(); f.controller.thumbnailRequested(); f.advance(5000);
  assert.equal(f.windows.length, 0);
  assert.equal(f.snapshots(), 0);
  assert.equal(f.invalidations(), 0);
  assert.equal(await f.controller.request({ action: 'volume', value: .3 }), false);
  f.controller.setTiming({ enabled: true, showDelay: 400, hideDelay: 800 });
  assert.equal(f.windows.length, 1, 'enabling prewarms a popup');
  f.ready(); f.controller.thumbnailRequested(); f.advance(400);
  assert.equal(f.windows[0].visible, false, 'preserved dwell still applies');
  f.advance(40); assert.equal(f.windows[0].visible, true);
});

test('disabling immediately hides popup, cancels pending actions and stops native detection until re-enabled', async t => {
  const f = fixture(t);
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.ready(); f.advance(120);
  assert.equal(f.windows[0].visible, true);
  const pending = f.controller.request({ action: 'seek', value: 100, sourceKey: 'song:1' });
  const id = f.requests.at(-1).id;
  f.controller.setTiming({ enabled: false, showDelay: 400, hideDelay: 800 });
  assert.equal(f.windows[0].visible, false);
  assert.equal(await pending, false);
  f.controller.acknowledge(id, true);
  const snapshots = f.snapshots(), invalidations = f.invalidations(), dismissals = f.dismissals();
  f.controller.thumbnailRequested(); f.controller.prepare(); f.block(); f.advance(5000);
  assert.equal(f.snapshots(), snapshots); assert.equal(f.invalidations(), invalidations);
  assert.equal(f.dismissals(), dismissals, 'disabled popup leaves native previews alone');
  assert.equal(f.windows[0].visible, false);
  assert.equal(await f.controller.request({ action: 'toggle', sourceKey: 'song:1' }), false);
  f.controller.update({ ...state, time: 45 });
  f.controller.setTiming({ enabled: true, showDelay: 400, hideDelay: 800 });
  f.advance(400); assert.equal(f.windows[0].visible, false);
  f.advance(40); assert.equal(f.windows[0].visible, true, 'old dismissal cannot prevent re-enabled hover');
  assert.equal(f.windows[0].messages.at(-1)[1].time, 45);
  assert.equal(f.windows.length, 1, 'existing isolated popup is reused');
  f.controller.dispose();
  const afterDispose = f.snapshots();
  f.controller.setTiming({ enabled: false });
  f.controller.setTiming({ enabled: true });
  f.advance(5000);
  assert.equal(f.snapshots(), afterDispose);
  assert.equal(f.windows.length, 1);
});

test('unsupported platforms remain inert, but temporary failures no longer permanently disable Windows hover', async t => {
  await t.test('unsupported platform', t => {
    const f = fixture(t, { platform: 'linux' });
    f.controller.setTiming({ enabled: false }); f.controller.setTiming({ enabled: true });
    f.controller.prepare(); f.advance(5000);
    assert.equal(f.windows.length, 0); assert.equal(f.snapshots(), 0);
  });
  await t.test('native probe failure', t => {
    const f = fixture(t);
    f.fail(); f.advance(40);
    assert.equal(f.errors.length, 1);
    f.fail(false);
    f.controller.setTiming({ enabled: false }); f.controller.setTiming({ enabled: true });
    assert.equal(f.pauses(), 1); assert.equal(f.resets(), 1);
    f.ready();
    f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
    f.advance(120);
    assert.ok(f.snapshots() > 1);
    assert.equal(f.windows[0].visible, true);
  });
});

test('transient cursor error recovers automatically, resets hover dismissal and preserves playback', t => {
  const f = fixture(t);
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.ready(); f.advance(120);
  assert.equal(f.windows[0].visible, true);
  f.fail(); f.advance(40);
  assert.equal(f.windows[0].visible, false);
  const snapshots = f.snapshots();
  f.fail(false); f.advance(240);
  assert.equal(f.snapshots(), snapshots, 'native calls stop during recovery delay');
  f.advance(160);
  assert.equal(f.windows[0].visible, true, 'same hovered icon reopens without leaving it');
  assert.equal(f.controller.snapshot().time, state.time);
  assert.equal(f.controller.snapshot().sourceKey, state.sourceKey);
});

test('native initialization can retry instead of permanently selecting an unsupported platform', t => {
  const f = fixture(t, { factoryFailures: 2 });
  f.ready();
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.advance(1200);
  assert.equal(f.factoryAttempts(), 3);
  assert.equal(f.windows[0].visible, true);
  assert.equal(f.errors.length, 1, 'failure logging is throttled');
});

test('repeated failures back off, and disabling or disposal cancels all recovery work', t => {
  const f = fixture(t);
  f.ready(); f.fail();
  f.advance(15000);
  assert.ok(f.snapshots() < 10, 'no native calls at 25Hz during a persistent failure');
  assert.equal(f.errors.length, 1);
  f.controller.setTiming({ enabled: false });
  const snapshots = f.snapshots();
  f.advance(10000);
  assert.equal(f.snapshots(), snapshots);
  f.controller.setTiming({ enabled: true });
  f.fail(false); f.advance(120);
  assert.ok(f.snapshots() > snapshots);
  f.fail(); f.advance(40);
  f.controller.dispose();
  const disposed = f.snapshots();
  f.advance(10000);
  assert.equal(f.snapshots(), disposed);
});

test('a crashed popup renderer is recreated with current state and theme', t => {
  const f = fixture(t);
  f.ready(); f.controller.setSystemTheme('dark'); f.controller.setFontFamily('SimSun');
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.advance(120);
  f.windows[0].webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.equal(f.windows[0].dead, true);
  f.advance(320);
  assert.equal(f.windows.length, 2);
  f.ready(); f.advance(120);
  assert.equal(f.windows[1].visible, true);
  assert.equal(f.windows[1].messages.at(-1)[1].fontFamily, 'SimSun');
  assert.equal(f.windows[1].messages.at(-1)[1].theme, 'dark');
  assert.equal(f.windows[1].messages.at(-1)[1].sourceKey, state.sourceKey);
});

test('prewarmed hidden popup caches state, theme and reset without sending or becoming visible', t => {
  const f = fixture(t);
  f.ready();
  const window = f.windows[0];
  f.controller.update({ ...state, time: 35, volume: .4 });
  assert.equal(f.controller.snapshot().time, 35);
  assert.equal(f.controller.snapshot().volume, .4);
  f.controller.setSystemTheme('dark');
  assert.equal(f.controller.snapshot().theme, 'dark');
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(window.visible, true);
  assert.equal(window.messages.length, 1);
  assert.equal(window.messages.at(-1)[1].time, 35);
  assert.equal(window.messages.at(-1)[1].volume, .4);
  assert.equal(window.messages.at(-1)[1].theme, 'dark');
  f.controller.update({ ...state, time: 36 });
  assert.equal(window.messages.at(-1)[1].time, 36, 'visible updates remain immediate');
  const sent = window.messages.length;
  f.controller.reset();
  assert.equal(f.controller.snapshot().audioReady, false);
  assert.equal(f.controller.snapshot().sourceKey, '');
  assert.equal(window.visible, false);
  assert.equal(window.messages.length, sent);
  f.controller.update({ ...state, sourceKey: 'song:2', time: 50 });
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(window.messages.at(-1)[1].sourceKey, 'song:2');
  assert.equal(window.messages.at(-1)[1].time, 50, 'reopening publishes current song rather than stale hidden state');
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
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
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
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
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

test('popup exit uses the host close flow without a playable track and rejects other senders', t => {
  const f = fixture(t);
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
  const wc = f.windows[0].webContents;
  const trusted = { sender: wc, senderFrame: wc.mainFrame };
  for (const event of [{ sender: {}, senderFrame: wc.mainFrame },
    { sender: wc, senderFrame: { url: wc.mainFrame.url } }]) {
    assert.equal(f.controller.closeApp(event), false);
  }
  const url = wc.mainFrame.url;
  wc.mainFrame.url = 'https://example.com/';
  assert.equal(f.controller.closeApp(trusted), false);
  wc.mainFrame.url = url;
  assert.equal(f.closeRequests(), 0);
  assert.equal(f.windows[0].visible, true);
  f.controller.update({ available: false, locked: true, sourceKey: '' });
  assert.equal(f.controller.closeApp(trusted), true);
  assert.equal(f.closeRequests(), 1);
  assert.equal(f.windows[0].visible, false);
  assert.deepEqual(f.requests, [], 'exit does not depend on renderer playback acknowledgements');
  f.host.isDestroyed = () => true;
  assert.equal(f.controller.closeApp(trusted), false);
  f.controller.dispose();
  assert.equal(f.controller.closeApp(trusted), false);
  assert.equal(f.closeRequests(), 1);
});

test('collect acknowledgement rejects failures and invalidates pending requests when the song changes', async t => {
  const f = fixture(t);
  const request = { action: 'collect', sourceKey: 'song:1' };
  const failed = f.controller.request(request);
  f.controller.acknowledge(f.requests.at(-1).id, false);
  assert.equal(await failed, false);
  const pending = f.controller.request(request);
  const obsoleteId = f.requests.at(-1).id;
  f.controller.update({ ...state, sourceKey: 'song:2' });
  f.controller.acknowledge(obsoleteId, true);
  assert.equal(await pending, false);
  assert.equal(await f.controller.request(request), false);
  const accepted = f.controller.request({ ...request, sourceKey: 'song:2' });
  f.controller.acknowledge(f.requests.at(-1).id, true);
  assert.equal(await accepted, true);
});

test('configured delays apply equally to native button and thumbnail hover, including zero and live changes', async t => {
  for (const button of [true, false]) await t.test(button ? 'button' : 'thumbnail', t => {
    const f = fixture(t);
    f.ready();
    f.controller.setTiming({ showDelay: 400, hideDelay: 1000 });
    if (button) f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
    else f.controller.thumbnailRequested();
    f.advance(400);
    assert.equal(f.windows[0].visible, false);
    f.advance(40);
    assert.equal(f.windows[0].visible, true);
    f.desktop.cursor = { x: 50, y: 50 };
    f.advance(1000);
    assert.equal(f.windows[0].visible, true);
    f.advance(40);
    assert.equal(f.windows[0].visible, false);
    f.controller.setTiming({ showDelay: 0, hideDelay: 0 });
    f.advance(40);
    f.desktop.cursor = { x: 700, y: 880 };
    if (!button) f.controller.thumbnailRequested();
    f.advance(40);
    assert.equal(f.windows[0].visible, true);
    f.desktop.cursor = { x: 50, y: 50 };
    f.advance(40);
    assert.equal(f.windows[0].visible, false);
  });
});

test('long configured dwell is not bypassed or indefinitely reset by repeated DWM messages', t => {
  const f = fixture(t);
  f.ready();
  f.controller.setTiming({ showDelay: 2000, hideDelay: 260 });
  for (let i = 0; i < 10; i++) { f.controller.thumbnailRequested(); f.advance(200); }
  assert.equal(f.windows[0].visible, false);
  f.advance(40);
  assert.equal(f.windows[0].visible, true);
});

test('an expired thumbnail request does not prevent the next genuine hover', t => {
  const f = fixture(t);
  f.ready();
  f.desktop.cursor = { x: 50, y: 50 };
  f.controller.thumbnailRequested(); f.advance(2000);
  assert.equal(f.windows[0].visible, false);
  f.desktop.cursor = { x: 700, y: 880 };
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(f.windows[0].visible, true);
});
