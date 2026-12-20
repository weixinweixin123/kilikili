import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const { createTaskbarPopup, popupBounds, normalizePopupAction } = createRequire(import.meta.url)('../electron/taskbar-popup.cjs');
const state = { sourceKey: 'song:1', available: true, duration: 200, time: 10, volume: .75,
  audioReady: true, canPrevious: true, canNext: true, canCollect: true };
const systemPreview = { handle: '1', className: 'TaskListThumbnailWnd', bounds: { x: 550, y: 620, width: 300, height: 220 } };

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

test('queue skips survive stale popup keys and audio capture setup while source actions remain locked', () => {
  const connecting = { ...state, playMode: 'shuffle', locked: true };
  for (const action of ['previous', 'next']) {
    assert.deepEqual(normalizePopupAction({ action, sourceKey: 'old' }, connecting), { action });
    assert.equal(normalizePopupAction({ action }, { ...connecting, canNext: false, canPrevious: false }), null);
  }
  assert.equal(normalizePopupAction({ action: 'toggle', sourceKey: state.sourceKey }, connecting), null);
  assert.equal(normalizePopupAction({ action: 'seek', value: 4, sourceKey: state.sourceKey }, connecting), null);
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
  assert.equal(bottom.y, 636);
  assert.equal(bottom.width, 360);
  const top = popupBounds(thumbnail, { x: 0, y: 0, width: 1600, height: 50 }, { x: 0, y: 50, width: 1600, height: 850 });
  assert.equal(top.y, 58);
  const left = popupBounds(thumbnail, { x: -1600, y: 0, width: 50, height: 900 }, { x: -1550, y: 0, width: 1550, height: 900 });
  assert.ok(left.x >= -1550 && left.x + left.width <= 0);
  assert.equal(left.y, 647, 'side taskbar preview is centered on its target');
  assert.equal(popupBounds(thumbnail, { x: 0, y: 0, width: 1600, height: 50 },
    { x: 0, y: 0, width: 1600, height: 900 }).y, 58, 'auto-hidden top taskbar still opens downward');
  const tiny = popupBounds(thumbnail, { x: 0, y: 180, width: 320, height: 40 }, { x: 0, y: 0, width: 320, height: 180 });
  assert.deepEqual(tiny, { x: 0, y: 0, width: 320, height: 180 });
});

function fixture(t, options = {}) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 10000 });
  let closeRequests = 0;
  const host = { isDestroyed: () => false, close: () => { closeRequests++; } };
  const requests = [], windows = [], errors = [], layouts = [];
  const display = { bounds: { x: 0, y: 0, width: 1600, height: 900 }, workArea: { x: 0, y: 0, width: 1600, height: 850 } };
  let invalidations = 0, snapshots = 0;
  let blockers = [];
  const dismissed = [], dismissedFlyouts = [];
  let failure, factoryAttempts = 0, pauses = 0, resets = 0;
  const desktop = { cursor: { x: 700, y: 880 }, pressed: false,
    taskbars: [{ x: 0, y: 850, width: 1600, height: 50 }],
    thumbnails: [systemPreview] };
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.visible = false; this.dead = false; this.messages = [];
      this.bounds = { x: 0, y: 0, width: options.width, height: options.height };
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, { mainFrame: { url: 'file:///app#taskbar-popup' },
        setWindowOpenHandler() {}, send: (...message) => this.messages.push(message),
        executeJavaScript: async () => true });
      windows.push(this);
    }
    isDestroyed() { return this.dead; }
    isVisible() { return this.visible; }
    async loadURL() {}
    setBounds(bounds) { this.bounds = bounds; this.emit('resize'); }
    setMinimumSize(width, height) { this.minimumSize = { width, height }; }
    setMaximumSize(width, height) { this.maximumSize = { width, height }; }
    setAlwaysOnTop(...value) { this.level = value; }
    setMovable(value) { this.movable = value; }
    getNativeWindowHandle() { return Buffer.alloc(8); }
    moveTop() { this.raises = (this.raises || 0) + 1; blockers = []; }
    getBounds() { return this.bounds; }
    setOpacity(value) { this.opacity = value; (this.samples ??= []).push(value); }
    showInactive() { this.showOpacity = this.opacity; this.visible = true; this.emit('show'); }
    hide() { this.visible = false; }
    setBackgroundColor(color) { this.color = color; }
    destroy() { this.dead = true; this.emit('closed'); }
  }
  const probe = {
    snapshot: () => { snapshots++; if (failure) throw failure; return desktop; },
    getHoverDelay: () => options.windowsDelay,
    pause: () => { pauses++; },
    reset: () => { resets++; },
  };
  const controller = createTaskbarPopup({
    host, BrowserWindow: Window, url: 'file:///app#taskbar-popup', preload: '/preload',
    timing: { followWindows: false, ...options.timing }, motionEnabled: options.motionEnabled ?? (() => false),
    layout: options.layout, hiddenPlaylists: options.hiddenPlaylists, coverGlow: options.coverGlow,
    coverGlowStrength: options.coverGlowStrength,
    getAudioFrame: options.getAudioFrame, loadLyrics: options.loadLyrics, platform: options.platform || 'win32',
    saveLayout: async value => { layouts.push(value); },
    ...(options.factoryFailures ? { createProbe: () => {
      if (++factoryAttempts <= options.factoryFailures) throw new Error('native initialization failed');
      return probe;
    } } : { probe }),
    preview: { invalidate: () => { invalidations++; } },
    order: { protectFromPeek: () => {}, occlusion: () => blockers, unwatchFlyouts: () => {},
      movePopupBy: (_handle, dx, dy) => {
        const window = windows.at(-1);
        window.bounds = { ...window.bounds, x: window.bounds.x + dx, y: window.bounds.y + dy };
        return true;
      },
      watchTaskbarFlyout: (handle, button) => { if (handle && button) dismissedFlyouts.push(handle); }, dismissPreviews: previews => {
      const handles = [...previews].map(preview => preview.handle);
      dismissed.push(handles);
      desktop.thumbnails = desktop.thumbnails.filter(preview => !handles.includes(preview.handle));
    } },
    screen: { screenToDipPoint: value => value, screenToDipRect: (_host, value) => value,
      getDisplayNearestPoint: () => display, getAllDisplays: () => [display], getCursorScreenPoint: () => desktop.cursor },
    dispatch: request => requests.push(request), onError: (...error) => errors.push(error),
  });
  t.after(() => controller.dispose());
  controller.update(state);
  return { controller, host, desktop, requests, windows, errors, layouts, closeRequests: () => closeRequests, invalidations: () => invalidations,
    snapshots: () => snapshots, factoryAttempts: () => factoryAttempts, pauses: () => pauses, resets: () => resets,
    fail(value = true) { failure = value ? new Error('temporary desktop failure') : undefined; },
    block(className = 'TaskListThumbnailWnd', bounds = { x: 550, y: 620, width: 300, height: 220 }) {
      blockers = [{ handle: '99', className, bounds }];
    },
    dismissed, dismissedFlyouts, dismissals: () => dismissed.length,
    advance: time => { while (time > 0) { const step = Math.min(40, time); t.mock.timers.tick(step); time -= step; } },
    ready() { controller.prepare(); windows.at(-1).webContents.emit('did-finish-load'); } };
}

test('whole popup slides and fades once, reversing smoothly when the pointer returns', t => {
  const f = fixture(t, { timing: { showDelay: 0, hideDelay: 280 }, motionEnabled: () => true });
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.ready(); f.advance(40);
  const window = f.windows[0];
  assert.equal(window.showOpacity, 0);
  assert.equal(window.bounds.y, 642);
  f.advance(80);
  assert.ok(window.opacity > 0 && window.opacity < 1);
  f.controller.update({ ...state, sourceKey: 'song:2' });
  f.advance(120);
  assert.equal(window.opacity, 1);
  assert.equal(window.bounds.y, 636);
  const bounds = { ...window.bounds };
  assert.ok(window.samples.every((value, index) => !index || window.samples[index - 1] <= value));
  f.desktop.cursor = { x: 10, y: 10 };
  f.advance(280);
  const intermediate = window.opacity;
  assert.ok(intermediate > 0 && intermediate < 1);
  assert.ok(window.bounds.y > bounds.y);
  f.desktop.cursor = { x: 700, y: 700 };
  f.advance(40);
  assert.equal(window.visible, true);
  f.advance(160);
  assert.equal(window.opacity, 1);
  assert.deepEqual(window.bounds, bounds);
  f.desktop.cursor = { x: 10, y: 10 };
  f.advance(320);
  assert.equal(window.visible, false);
  assert.equal(window.opacity, 1);
  assert.deepEqual(window.bounds, bounds);
});

test('explicit hide cancels pending fades, system reduced motion bypasses them on the next show', t => {
  let enabled = true;
  const f = fixture(t, { motionEnabled: () => enabled });
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.ready(); f.advance(160);
  const window = f.windows[0];
  assert.ok(window.opacity > 0 && window.opacity < 1);
  f.controller.hide();
  const count = window.samples.length;
  f.desktop.cursor = { x: 50, y: 100 };
  f.advance(240);
  enabled = false;
  f.desktop.cursor = { x: 700, y: 880 };
  f.advance(360);
  assert.equal(window.visible, true);
  assert.equal(window.showOpacity, 1);
  assert.equal(window.samples.length, count);
  assert.equal(window.bounds.y, 636);
});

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

test('popup accent is independent of light and dark mode and survives track updates', t => {
  const f = fixture(t);
  f.ready();
  assert.equal(f.controller.snapshot().accent, 'bilibili');
  f.controller.setAccent('qqmusic');
  assert.equal(f.windows[0].messages.at(-1)[1].accent, 'qqmusic');
  f.controller.update(state);
  assert.equal(f.controller.snapshot().accent, 'qqmusic');
});

test('popup glow follows the preference across visibility and song changes without hiding the artwork', t => {
  const f = fixture(t, { coverGlow: false, coverGlowStrength: 71 });
  f.ready();
  const cover = 'https://p1.music.126.net/blue.jpg';
  f.controller.update({ ...state, cover });
  assert.equal(f.controller.snapshot().coverGlow, false);
  assert.equal(f.controller.snapshot().coverGlowStrength, 71);
  f.controller.setCoverGlowStrength(0);
  assert.equal(f.windows[0].messages.at(-1)[1].coverGlowStrength, 0);
  f.controller.setCoverGlow(true);
  assert.equal(f.windows[0].messages.at(-1)[1].coverGlow, true);
  assert.equal(f.windows[0].visible, false);
  f.controller.thumbnailRequested(); f.advance(120);
  f.controller.setCoverGlowStrength(200);
  assert.equal(f.windows[0].messages.at(-1)[1].coverGlowStrength, 200);
  f.controller.setCoverGlow(false);
  const updated = f.windows[0].messages.at(-1)[1];
  assert.equal(updated.coverGlow, false);
  assert.equal(updated.cover, cover);
  assert.equal(updated.time, state.time);
  f.controller.update({ ...state, sourceKey: 'song:2', cover: 'https://p1.music.126.net/green.jpg' });
  assert.equal(f.controller.snapshot().coverGlow, false);
  assert.equal(f.controller.snapshot().coverGlowStrength, 200);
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

test('playback mode survives source resets and updates the open popup without a song', async t => {
  const f = fixture(t);
  f.controller.update({ ...state, playMode: 'order' });
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
  const popup = f.windows[0];
  assert.equal(popup.messages.at(-1)[1].playMode, 'order');
  f.controller.resetSource();
  assert.equal(popup.messages.at(-1)[1].playMode, 'order');
  assert.equal(f.controller.snapshot().sourceKey, '');
  for (const value of ['shuffle', 'loop', 'single', 'order']) {
    const selection = f.controller.request({ action: 'playMode', value });
    const { id, ...request } = f.requests.at(-1);
    assert.deepEqual(request, { action: 'playMode', value });
    f.controller.resetSource();
    f.controller.update({ playMode: value });
    f.controller.acknowledge(id, true);
    assert.equal(await selection, true);
    assert.equal(popup.messages.at(-1)[1].playMode, value);
    assert.equal(popup.visible, true);
  }
  assert.equal(await f.controller.request({ action: 'playMode', value: 'invalid' }), false);
  f.controller.update({ playMode: null });
  assert.equal(await f.controller.request({ action: 'playMode', value: 'shuffle' }), false);
  assert.equal(popup.messages.at(-1)[1].playMode, null);
});

test('detached popup stays visible, remembers resized geometry, and returns to taskbar hover', async t => {
  const f = fixture(t, { layout: { width: 420, height: 300, widget: 'playlists', position: { x: 1800, y: 100 } } });
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
  const popup = f.windows[0];
  assert.equal(popup.options.resizable, true);
  assert.equal(popup.options.roundedCorners, true);
  assert.equal(popup.bounds.width, 420);
  assert.equal(f.controller.snapshot().widget, 'playlists');
  assert.equal(f.controller.setDetached(true), true);
  assert.deepEqual(popup.bounds, { x: 1180, y: 100, width: 420, height: 300 });
  assert.equal(popup.movable, true);
  f.desktop.cursor = { x: 40, y: 50 };
  f.advance(3000);
  f.controller.resetSource();
  assert.equal(popup.visible, true);
  popup.setBounds({ x: 150, y: 200, width: 495, height: 355 });
  popup.emit('resized');
  popup.emit('move');
  assert.equal(f.controller.setWidget('none'), true);
  assert.deepEqual(popup.bounds, { x: 150, y: 200, width: 495, height: 172 });
  assert.deepEqual(f.layouts.at(-1), { version: 1, width: 495, heights: { none: 172, visualizer: 300, playlists: 355, lyrics: 232 },
    position: { x: 150, y: 200 }, widget: 'none' });
  assert.equal(f.controller.setWidget('unknown'), false);
  assert.equal(f.controller.setDetached(false), true);
  assert.equal(popup.visible, false);
  assert.equal(popup.movable, false);
  f.desktop.cursor = { x: 700, y: 880 };
  f.desktop.thumbnails = [systemPreview];
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(popup.visible, true);
  assert.equal(popup.bounds.width, 495);
  assert.equal(popup.bounds.height, 172);
  assert.equal(f.controller.snapshot().detached, false);
});

test('changing widgets keeps the bottom taskbar anchor and restores each manually resized height', t => {
  const f = fixture(t, { layout: { height: 284, widget: 'none' } });
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
  const popup = f.windows[0];
  assert.equal(popup.bounds.height, 172);
  const bottom = popup.bounds.y + popup.bounds.height;
  f.controller.setWidget('visualizer');
  assert.equal(popup.bounds.height, 206);
  assert.equal(popup.bounds.y + popup.bounds.height, bottom);
  assert.equal(popup.minimumSize.height, 180);

  popup.setBounds({ ...popup.bounds, y: bottom - 250, height: 250 });
  popup.emit('resized');
  f.controller.setWidget('playlists');
  assert.equal(popup.bounds.height, 284);
  assert.equal(popup.bounds.y + popup.bounds.height, bottom);
  f.controller.setWidget('visualizer');
  assert.equal(popup.bounds.height, 250);
  f.controller.setWidget('none');
  assert.equal(popup.bounds.height, 172);
  assert.equal(popup.maximumSize.height, 208);
  assert.equal(popup.bounds.y + popup.bounds.height, bottom);
});

test('lyrics widget remembers its layout and loads lyrics only for its current visible source', async t => {
  const loaded = [];
  const f = fixture(t, { layout: { heights: { lyrics: 260 } }, loadLyrics: songId => {
    loaded.push(songId);
    return { original: '[00:10.00]Test lyric' };
  } });
  f.ready();
  const sender = f.windows[0].webContents;
  const event = { sender, senderFrame: sender.mainFrame };
  f.controller.update({ ...state, lyricSongId: '123' });
  f.controller.thumbnailRequested(); f.advance(120);
  await assert.rejects(f.controller.requestLyrics(event, state.sourceKey, '123'));
  assert.equal(f.controller.setWidget('lyrics'), true);
  assert.equal(f.windows[0].bounds.height, 260);
  assert.equal(f.layouts.at(-1).widget, 'lyrics');
  await assert.rejects(f.controller.requestLyrics(event, 'old-song', '123'));
  await assert.rejects(f.controller.requestLyrics(event, state.sourceKey, '456'));
  await assert.rejects(f.controller.requestLyrics({ ...event, senderFrame: {} }, state.sourceKey, '123'));
  assert.equal((await f.controller.requestLyrics(event, state.sourceKey, '123')).original, '[00:10.00]Test lyric');
  f.controller.update({ ...state, time: 32, lyricSongId: '9007199254740992' });
  assert.equal(f.controller.snapshot().time, 32);
  assert.equal(f.controller.snapshot().lyricSongId, '');
  f.controller.update({ ...state, lyricSongId: '123' });
  f.controller.hide();
  await assert.rejects(f.controller.requestLyrics(event, state.sourceKey, '123'));
  assert.deepEqual(loaded, ['123']);
});

test('playlist switching is restricted to playable lists and survives a source change', async t => {
  const f = fixture(t);
  const qqUnknown = { id: 'qqmusic-42', name: 'QQ 歌单' };
  const qqEmpty = { id: 'qqmusic-43', name: 'QQ 空歌单', count: 0 };
  const playlists = [{ id: 'mix', name: 'Mix', count: 3 }, { id: 'empty', name: 'Empty', count: 0 }, qqUnknown, qqEmpty];
  f.controller.update({ playMode: 'order', playlists });
  const request = f.controller.request({ action: 'playlist', value: 'mix' });
  const { id, ...payload } = f.requests.at(-1);
  assert.deepEqual(payload, { action: 'playlist', value: 'mix' });
  f.controller.resetSource();
  assert.deepEqual(f.controller.snapshot().playlists, playlists);
  f.controller.acknowledge(id, true);
  assert.equal(await request, true);
  const qqRequest = f.controller.request({ action: 'playlist', value: qqUnknown.id });
  assert.equal(f.requests.at(-1).value, qqUnknown.id);
  f.controller.acknowledge(f.requests.at(-1).id, true);
  assert.equal(await qqRequest, true);
  assert.equal(await f.controller.request({ action: 'playlist', value: qqEmpty.id }), false);
  assert.equal(await f.controller.request({ action: 'playlist', value: 'empty' }), false);
  assert.equal(await f.controller.request({ action: 'playlist', value: 'missing' }), false);
  f.controller.update({ playMode: 'order', playlists, locked: true });
  assert.equal(await f.controller.request({ action: 'playlist', value: 'mix' }), false);
});

test('taskbar playlist switching allows the same loading time for QQ Music and NetEase', async t => {
  const f = fixture(t);
  const ids = ['qqmusic-2180241470', 'netease:123', 'local'];
  f.controller.update({ playMode: 'order', playlists: ids.map(id => ({ id, name: id, count: 1 })) });
  const requests = ids.map(value => f.controller.request({ action: 'playlist', value }));
  const [qq, netease, local] = f.requests;
  f.advance(5000);
  for (const { id } of [qq, netease, local]) f.controller.acknowledge(id, true);
  assert.deepEqual(await Promise.all(requests), [true, true, false]);

  const expired = f.controller.request({ action: 'playlist', value: ids[0] });
  f.advance(30000);
  f.controller.acknowledge(f.requests.at(-1).id, true);
  assert.equal(await expired, false);
});

test('playlist visibility filters the live widget and its actions without changing the playing playlist', async t => {
  const lists = [{ id: 'mix', name: 'Mix', count: 3 }, { id: 'netease:123', name: 'Cloud', count: 2 }];
  const f = fixture(t, { hiddenPlaylists: ['netease:123'], layout: { widget: 'playlists' } });
  f.controller.update({ ...state, playMode: 'order', playlistId: 'netease:123', playlists: lists });
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
  const popup = f.windows[0];
  assert.deepEqual(popup.messages.at(-1)[1].playlists, [lists[0]]);
  assert.equal(popup.messages.at(-1)[1].playlistId, 'netease:123');
  assert.equal(await f.controller.request({ action: 'playlist', value: 'netease:123' }), false);
  assert.deepEqual(f.requests, []);
  f.controller.setHiddenPlaylists(['mix', 'netease:123']);
  assert.deepEqual(popup.messages.at(-1)[1].playlists, []);
  f.controller.setHiddenPlaylists([]);
  assert.deepEqual(popup.messages.at(-1)[1].playlists, lists);
  const playable = f.controller.request({ action: 'playlist', value: 'netease:123' });
  f.controller.acknowledge(f.requests.at(-1).id, true);
  assert.equal(await playable, true);
  assert.equal(popup.visible, true);
});

test('skipping updates the visible popup in place and keeps the normal pointer dismissal', async t => {
  const f = fixture(t);
  const queueState = { ...state, playMode: 'order' };
  f.controller.update({ ...queueState, title: 'Song 1', artist: 'Artist' });
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
  const popup = f.windows[0];
  f.desktop.cursor = { x: popup.bounds.x + 100, y: popup.bounds.y + 180 };
  for (const [from, to] of [[1, 2], [2, 3], [3, 2]]) {
    const sourceKey = `song:${from}`;
    const seek = f.controller.request({ action: 'seek', sourceKey, value: 100 });
    const skip = f.controller.request({ action: to > from ? 'next' : 'previous', sourceKey });
    const { id } = f.requests.at(-1);
    f.controller.resetSource(true);
    f.controller.resetSource(true); // Opening the track and navigating the playback page both reset it.
    assert.equal(await seek, false);
    assert.equal(popup.visible, true);
    assert.equal(popup.messages.at(-1)[1].sourceKey, '');
    assert.equal(popup.messages.at(-1)[1].title, `Song ${from}`);
    assert.equal(popup.messages.at(-1)[1].loading, true);
    assert.equal(popup.messages.at(-1)[1].locked, true);
    assert.equal(popup.messages.at(-1)[1].volume, state.volume);
    assert.equal(popup.messages.at(-1)[1].audioReady, true);
    assert.equal(await f.controller.request({ action: 'seek', sourceKey, value: 10 }), false);
    const skipWhileLoading = f.controller.request({ action: 'next', sourceKey: '' });
    assert.equal(f.requests.at(-1).action, 'next');
    f.controller.acknowledge(f.requests.at(-1).id, true);
    assert.equal(await skipWhileLoading, true);
    f.advance(600);
    f.controller.update({ ...queueState, sourceKey: `song:${to}`, title: `Song ${to}` });
    f.controller.acknowledge(id, true);
    assert.equal(await skip, true);
    assert.equal(popup.visible, true);
    assert.equal(popup.messages.at(-1)[1].title, `Song ${to}`);
  }
  assert.equal(f.windows.length, 1);
  f.desktop.cursor = { x: 50, y: 50 };
  f.controller.resetSource();
  assert.equal(f.controller.snapshot().title, '');
  f.advance(400);
  assert.equal(popup.visible, false);
  f.controller.resetSource();
  f.controller.update(state);
  assert.equal(popup.visible, false);
});

test('disabled startup never prepares a window, scans hover or accepts popup actions', async t => {
  const f = fixture(t, { timing: { enabled: false, showDelay: 400, hideDelay: 800 } });
  f.controller.prepare(); f.controller.thumbnailRequested(); f.advance(5000);
  assert.equal(f.windows.length, 0);
  assert.equal(f.snapshots(), 0);
  assert.equal(f.invalidations(), 0);
  assert.equal(await f.controller.request({ action: 'volume', value: .3 }), false);
  f.controller.setTiming({ enabled: true, followWindows: false, showDelay: 400, hideDelay: 800 });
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
  f.controller.setTiming({ enabled: true, followWindows: false, showDelay: 400, hideDelay: 800 });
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
    f.advance(440);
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
  f.ready(); f.controller.setTheme('dark'); f.controller.setFontFamily('SimSun');
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.advance(120);
  f.windows[0].webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.equal(f.windows[0].dead, true);
  f.advance(320);
  assert.equal(f.windows.length, 2);
  f.ready(); f.advance(120);
  assert.equal(f.windows[1].visible, true);
  assert.equal(f.windows[1].options.backgroundColor, '#19191f');
  assert.equal(f.windows[1].messages.at(-1)[1].fontFamily, 'SimSun');
  assert.equal(f.windows[1].messages.at(-1)[1].theme, 'dark');
  assert.equal(f.windows[1].messages.at(-1)[1].sourceKey, state.sourceKey);
});

test('time updates preserve the directory, ignore stale tracks and reach only visible popups', t => {
  const f = fixture(t);
  f.ready();
  const window = f.windows[0];
  const playlists = [{ id: 'favorites', name: 'Favorites', count: 20 }];
  f.controller.update({ ...state, playlists });
  const initial = window.messages.length;
  f.controller.updateTime(state.sourceKey, 24);
  f.controller.updateTime('previous', 70);
  f.controller.updateTime(state.sourceKey, NaN);
  assert.equal(window.messages.length, initial);
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(window.messages.at(-1)[1].time, 24);
  assert.deepEqual(window.messages.at(-1)[1].playlists, playlists);
  f.controller.updateTime(state.sourceKey, 25);
  assert.equal(window.messages.at(-1)[0], 'taskbar-popup:time');
  f.controller.updateTime(state.sourceKey, 300);
  assert.equal(f.controller.snapshot().time, state.duration);
});

test('prewarmed popup announces hiding once, then caches updates until reopened', t => {
  const f = fixture(t);
  f.ready();
  const window = f.windows[0];
  f.controller.update({ ...state, time: 35, volume: .4 });
  assert.equal(f.controller.snapshot().time, 35);
  assert.equal(f.controller.snapshot().volume, .4);
  f.controller.setTheme('dark');
  assert.equal(window.color, '#19191f');
  assert.equal(f.controller.snapshot().theme, 'dark');
  assert.equal(window.messages.at(-1)[1].theme, 'dark', 'prewarmed renderer updates before showing');
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(window.visible, true);
  assert.equal(window.messages.length, 2);
  assert.equal(window.messages.at(-1)[1].time, 35);
  assert.equal(window.messages.at(-1)[1].volume, .4);
  assert.equal(window.messages.at(-1)[1].theme, 'dark');
  f.controller.setTheme('light');
  assert.equal(window.color, '#ffffff');
  assert.equal(window.messages.at(-1)[1].theme, 'light');
  f.controller.update({ ...state, time: 36 });
  assert.equal(window.messages.at(-1)[1].time, 36, 'visible updates remain immediate');
  const sent = window.messages.length;
  f.controller.reset();
  assert.equal(f.controller.snapshot().audioReady, false);
  assert.equal(f.controller.snapshot().sourceKey, '');
  assert.equal(window.visible, false);
  assert.equal(window.messages.length, sent + 1);
  assert.equal(window.messages.at(-1)[1].visible, false);
  f.controller.update({ ...state, sourceKey: 'song:2', time: 50 });
  assert.equal(window.messages.length, sent + 1);
  f.desktop.thumbnails = [systemPreview];
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(window.messages.at(-1)[1].sourceKey, 'song:2');
  assert.equal(window.messages.at(-1)[1].visible, true);
  assert.equal(window.messages.at(-1)[1].time, 50, 'reopening publishes current song rather than stale hidden state');
});

test('progress can share the analyser with any widget without showing or enabling the popup', async t => {
  const f = fixture(t, { timing: { enabled: false }, layout: { widget: 'lyrics' }, getAudioFrame: () => ({}) });
  const playing = { ...state, playing: true, progressSpectrum: true };
  f.controller.update(playing);
  const win = f.windows[0];
  const sender = win.webContents;
  sender.emit('did-finish-load');
  const event = { sender, senderFrame: sender.mainFrame };
  const accepts = (levels = [0, .3, 1]) => f.controller.acceptsProgress(event, state.sourceKey, levels);
  assert.equal(win.visible, false);
  assert.equal(f.controller.snapshot().spectrumSourceKey, state.sourceKey);
  assert.ok(accepts());
  assert.ok(!f.controller.acceptsProgress(event, 'stale', [0, 0, 0]));
  assert.ok(!f.controller.acceptsProgress({ ...event, senderFrame: {} }, state.sourceKey, [0, 0, 0]));
  for (const levels of [[0], [1, Infinity, 0], ['a', 0, 0], [0, 0, -1]]) assert.ok(!accepts(levels));
  f.controller.update({ ...playing, musicMotionStrength: 200 });
  assert.equal(f.controller.snapshot().musicMotionStrength, 200);
  assert.ok(accepts());
  for (const change of [{ musicMotionStrength: 0 }, { muted: true }, { volume: 0 }, { playing: false }, { progressSpectrum: false }]) {
    f.controller.update({ ...playing, ...change });
    assert.ok(!accepts());
    assert.equal(f.controller.snapshot().spectrumSourceKey, '');
  }
});

test('spectrum warms up while hidden and grants one local-echo capture for the current source only', async t => {
  let audio = {};
  const f = fixture(t, { getAudioFrame: () => audio });
  f.ready();
  const sender = f.windows[0].webContents;
  const event = { sender, senderFrame: sender.mainFrame };
  const request = { frame: sender.mainFrame, audioRequested: true, videoRequested: true, userGesture: true };
  const grant = input => { let result; f.controller.grantSpectrum(input, value => { result = value; }); return result; };
  f.controller.update({ ...state, playing: true });
  assert.equal(f.controller.snapshot().visible, false);
  assert.equal(await f.controller.startSpectrum(event, state.sourceKey, 1), true);
  assert.deepEqual(grant(request), { video: request.frame, audio, enableLocalEcho: true });
  f.controller.thumbnailRequested(); f.advance(120);
  assert.equal(await f.controller.startSpectrum(event, 'old-song', 1), false);
  assert.equal(await f.controller.startSpectrum({ ...event, senderFrame: {} }, state.sourceKey, 1), false);
  assert.equal(await f.controller.startSpectrum(event, state.sourceKey, 2), true);
  assert.equal(grant({ ...request, frame: {} }), null);
  assert.deepEqual(grant(request), { video: request.frame, audio, enableLocalEcho: true });
  assert.equal(grant(request), null);
  assert.equal(await f.controller.startSpectrum(event, state.sourceKey, 3), true);
  audio = {};
  assert.equal(grant(request), null);
  assert.equal(await f.controller.startSpectrum(event, state.sourceKey, 4), true);
  f.controller.setWidget('playlists');
  assert.equal(grant(request), null);
  f.controller.setWidget('visualizer');
  assert.equal(await f.controller.startSpectrum(event, state.sourceKey, 5), true);
  f.controller.hide();
  assert.equal(f.controller.snapshot().spectrumSourceKey, state.sourceKey);
  f.controller.update({ ...state, playing: false });
  assert.equal(f.controller.snapshot().spectrumSourceKey, '');
  assert.equal(grant(request), null);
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
  assert.equal(f.windows[0].bounds.y, 636);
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

test('the default hover follows Windows timing and yields to a taskbar button click', t => {
  const f = fixture(t, { timing: { followWindows: undefined, showDelay: 100, hideDelay: 100 }, windowsDelay: 480 });
  f.desktop.thumbnails = [];
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.ready();
  f.advance(480);
  assert.equal(f.windows[0].visible, false);
  f.advance(40);
  assert.equal(f.windows[0].visible, true);
  f.desktop.pressed = true;
  f.advance(40);
  assert.equal(f.windows[0].visible, false);
  f.desktop.pressed = false;
  f.advance(600);
  assert.equal(f.windows[0].visible, false, 'one click dismisses this hover');
});

test('Windows mode uses the owned preview trigger without adding a second dwell', t => {
  const f = fixture(t, { timing: { followWindows: true, showDelay: 1000 }, windowsDelay: 480 });
  f.ready();
  f.advance(40);
  assert.equal(f.windows[0].visible, false);
  f.controller.thumbnailRequested();
  f.advance(40);
  assert.equal(f.windows[0].visible, true);
  assert.deepEqual(f.dismissed, [['1']]);
});

test('popup uses topmost controls and raises again when a late native preview covers it without taking focus', t => {
  const f = fixture(t);
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
  const window = f.windows[0];
  assert.deepEqual(window.level, [true, 'screen-saver']);
  const raises = window.raises;
  const dismissals = f.dismissals();
  f.block(); f.advance(40);
  assert.equal(window.raises, raises + 1);
  assert.equal(f.dismissals(), dismissals + 1);
  f.advance(80);
  assert.equal(window.raises, raises + 1, 'unobscured popup is not continually reordered');
  f.controller.thumbnailRequested(); f.advance(40);
  assert.equal(window.raises, raises + 2);
});

test('a matching preview is dismissed during the dwell and its disappearance does not cancel fallback hover', t => {
  const f = fixture(t);
  f.ready();
  f.controller.thumbnailRequested();
  f.advance(40);
  assert.equal(f.windows[0].visible, false);
  assert.deepEqual(f.dismissed, [['1']]);
  assert.equal(f.desktop.thumbnails.length, 0);
  f.advance(80);
  assert.equal(f.windows[0].visible, true);
  assert.equal(f.dismissals(), 1);
});

test('the identified XAML thumbnail replaces an expired DWM request when button lookup is unavailable', t => {
  const f = fixture(t);
  f.desktop.thumbnails = [];
  f.ready();
  f.controller.thumbnailRequested();
  f.advance(1600);
  assert.equal(f.windows[0].visible, false);

  const owned = { ...systemPreview, handle: '2', className: 'Xaml_WindowedPopupClass', verified: true };
  const neighbor = { ...owned, handle: '3', verified: false };
  f.desktop.thumbnails = [neighbor, owned];
  f.advance(40);
  assert.deepEqual(f.dismissed, [['2']]);
  assert.deepEqual(f.desktop.thumbnails, [neighbor]);
  f.advance(80);
  assert.equal(f.windows[0].visible, true);

  f.controller.hide();
  f.desktop.thumbnails.push(owned);
  f.advance(120);
  assert.equal(f.windows[0].visible, false);
  assert.deepEqual(f.dismissed, [['2'], ['2']]);
});

test('an unrelated XAML panel does not open or get dismissed by the taskbar popup', t => {
  const f = fixture(t);
  f.ready();
  const panel = { x: 400, y: 100, width: 800, height: 500 };
  f.desktop.thumbnails = [{ handle: '2', className: 'XamlExplorerHostIslandWindow', bounds: panel }];
  f.controller.thumbnailRequested();
  f.advance(160);
  assert.equal(f.windows[0].visible, false);
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.block('XamlExplorerHostIslandWindow', panel);
  f.advance(120);
  assert.equal(f.windows[0].visible, true);
  assert.equal(f.dismissals(), 0);
});

test('transient loss of button recognition preserves the hover without waiting for the Windows preview', t => {
  const f = fixture(t);
  f.ready();
  f.desktop.thumbnails = [];
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.advance(80);
  f.desktop.button = undefined;
  f.advance(40);
  assert.equal(f.windows[0].visible, true);
});

test('fallback hover rejects a stale DWM request after moving to a neighboring icon', t => {
  const f = fixture(t);
  f.ready();
  f.controller.thumbnailRequested();
  f.advance(80);
  f.desktop.cursor = { x: 732, y: 880 };
  f.advance(400);
  assert.equal(f.windows[0].visible, false);
});

test('native previews that appear alongside the popup are dismissed during the whole hover', t => {
  const f = fixture(t);
  f.desktop.thumbnails = [];
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.ready(); f.advance(120);
  f.desktop.cursor = { x: 700, y: 800 };
  f.desktop.thumbnails = [
    { handle: '2', className: 'Xaml_WindowedPopupClass', verified: true, bounds: { x: 698, y: 650, width: 350, height: 190 } },
    { handle: '3', className: 'TaskListThumbnailWnd', bounds: { x: 1050, y: 650, width: 300, height: 190 } },
  ];
  f.advance(40);
  assert.deepEqual(f.dismissed, [['2']]);
  assert.deepEqual(f.desktop.thumbnails.map(preview => preview.handle), ['3']);
  f.desktop.thumbnails.push({ handle: '4', className: 'TaskListThumbnailWnd', bounds: { x: 590, y: 645, width: 300, height: 190 } });
  f.advance(40);
  assert.deepEqual(f.dismissed, [['2'], ['4']]);
  assert.equal(f.windows[0].visible, true);
});

test('a verified Windows thumbnail is dismissed even when the XAML host rectangle misses the hover', t => {
  const f = fixture(t);
  f.ready();
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  const bounds = { x: 0, y: 0, width: 1600, height: 900 };
  const shellPanel = { handle: '2', className: 'XamlExplorerHostIslandWindow', bounds };
  const preview = { handle: '3', className: 'Xaml_WindowedPopupClass', bounds, verified: true };
  f.desktop.thumbnails = [shellPanel, preview];
  f.advance(120);
  assert.deepEqual(f.dismissed, [['3']]);
  assert.deepEqual(f.desktop.thumbnails, [shellPanel]);
  assert.equal(f.windows[0].visible, true);
});

test('the native thumbnail stays hidden when hovering over the taskbar button with the player detached', t => {
  const f = fixture(t, { layout: { position: { x: 100, y: 100 } } });
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.ready(); f.advance(120);
  const popup = f.windows[0];
  assert.equal(f.controller.setDetached(true), true);
  const pinnedBounds = popup.bounds;
  const unrelated = { ...systemPreview, handle: '2', bounds: { ...systemPreview.bounds, x: 950 } };
  f.desktop.thumbnails = [systemPreview, unrelated];
  f.advance(40);
  assert.deepEqual(f.desktop.thumbnails, [unrelated]);
  assert.deepEqual(popup.bounds, pinnedBounds);
  assert.equal(popup.visible, true);
});

test('the DWM request is bound to the pointer position when it was received', t => {
  const f = fixture(t);
  f.ready(); f.controller.thumbnailRequested();
  f.desktop.cursor = { x: 732, y: 880 };
  f.advance(200);
  assert.equal(f.windows[0].visible, false);
  assert.deepEqual(f.dismissed, []);
});

test('moving onto another taskbar icon never dismisses that app preview', t => {
  const f = fixture(t);
  f.ready(); f.controller.thumbnailRequested(); f.advance(120);
  const dismissals = f.dismissals();
  f.desktop.cursor = { x: 726, y: 880 };
  f.block(); f.advance(80);
  assert.equal(f.dismissals(), dismissals);
});

test('a recognized button dismisses the XAML flyout even when the desktop scan reports no preview', t => {
  const f = fixture(t, { timing: { showDelay: 400, hideDelay: 600 } });
  f.desktop.taskbars[0].handle = '20';
  f.desktop.thumbnails = [];
  f.desktop.button = { x: 680, y: 850, width: 44, height: 50 };
  f.ready(); f.advance(40);
  assert.equal(f.windows[0].visible, false);
  assert.deepEqual(f.dismissedFlyouts, ['20']);
  f.advance(400);
  assert.equal(f.windows[0].visible, true);

  f.desktop.cursor = { x: 730, y: 880 };
  f.desktop.button = undefined;
  const count = f.dismissedFlyouts.length;
  f.advance(200);
  assert.equal(f.windows[0].visible, true);
  assert.equal(f.dismissedFlyouts.length, count);
  f.advance(600);
  assert.equal(f.windows[0].visible, false);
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
    f.controller.setTiming({ followWindows: false, showDelay: 400, hideDelay: 1000 });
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
    f.controller.setTiming({ followWindows: false, showDelay: 0, hideDelay: 0 });
    f.advance(40);
    f.desktop.cursor = { x: 700, y: 880 };
    if (!button) {
      f.desktop.thumbnails = [systemPreview];
      f.controller.thumbnailRequested();
    }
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
  f.controller.setTiming({ followWindows: false, showDelay: 2000, hideDelay: 260 });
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
