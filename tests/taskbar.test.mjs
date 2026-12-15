import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const { createTaskbarController, normalizeTaskbarState } = createRequire(import.meta.url)('../electron/taskbar.cjs');
const { getTaskbarTheme, resolvePopupTheme } = createRequire(import.meta.url)('../electron/windows-theme.cjs');
function fixture(platform = 'win32') {
  const window = new EventEmitter();
  const calls = [], actions = [];
  let destroyed = false;
  window.isDestroyed = () => destroyed;
  window.setTitle = title => { window.title = title; };
  window.setThumbnailToolTip = title => { window.tooltip = title; };
  window.setThumbarButtons = buttons => { calls.push(buttons); return true; };
  const icons = {
    light: { previous: 'light-back', next: 'light-next', play: 'light-play', pause: 'light-pause' },
    dark: { previous: 'dark-back', next: 'dark-next', play: 'dark-play', pause: 'dark-pause' },
  };
  const controller = createTaskbarController(window, { platform, icons, dispatch: action => actions.push(action) });
  return { window, calls, actions, controller, destroy: () => { destroyed = true; } };
}

test('idle taskbar has disabled controls and playback state supplies title and pause button', () => {
  const { window, calls, actions, controller } = fixture();
  assert.equal(window.title, 'kilikili');
  assert.ok(calls[0].every(button => button.flags.includes('disabled')));
  controller.update({ title: '我的歌名', available: true, playing: true, canPrevious: true, canNext: true });
  assert.equal(window.title, '我的歌名 - kilikili');
  assert.equal(window.tooltip, window.title);
  const buttons = calls.at(-1);
  assert.equal(buttons[1].icon, 'light-pause');
  assert.ok(buttons.every(button => button.flags.length === 0));
  for (const button of buttons) button.click();
  assert.deepEqual(actions, ['previous', 'toggle', 'next']);
});

test('native callbacks consult current locks, reset state and disposal rather than stale state', () => {
  const { calls, actions, controller } = fixture();
  controller.update({ available: true, canPrevious: true, canNext: true });
  const oldButtons = calls.at(-1);
  controller.update({ available: true, canPrevious: true, canNext: true, locked: true });
  oldButtons.forEach(button => button.click());
  controller.reset();
  oldButtons.forEach(button => button.click());
  assert.deepEqual(actions, []);
  controller.update({ available: true });
  controller.dispose();
  calls.at(-1)[1].click();
  assert.deepEqual(actions, []);
});

test('Windows skip buttons keep working between loading and audio capture readiness', () => {
  const { calls, actions, controller } = fixture();
  controller.update({ playMode: 'order', locked: true, canPrevious: true, canNext: true });
  for (const button of calls.at(-1)) button.click();
  controller.reset(true);
  for (const button of calls.at(-1)) button.click();
  assert.deepEqual(actions, ['previous', 'next', 'previous', 'next']);
});

test('deduplicates timeline polling updates but refreshes after window show', () => {
  const { window, calls, controller } = fixture();
  controller.update({ title: 'One', available: true });
  const count = calls.length;
  controller.update({ title: 'One', available: true, time: 20, duration: 180, volume: 0.4, muted: true, sourceKey: 'new' });
  assert.equal(calls.length, count);
  window.emit('show');
  assert.equal(calls.length, count + 1);
  controller.update({ title: 'Renamed', available: true });
  assert.equal(window.title, 'Renamed - kilikili');
});

test('normalizes untrusted payloads, is inert after destruction and skips Windows APIs elsewhere', () => {
  assert.deepEqual(normalizeTaskbarState(null), {
    title: '', cover: '', playing: false, available: false, canPrevious: false, canNext: false, canCollect: false, locked: false,
    artist: '', time: 0, duration: 0, volume: 0.75, muted: false, audioReady: false, sourceKey: '', playMode: null, playlists: [], playlistId: '', lyricSongId: '',
  });
  const normalized = normalizeTaskbarState({ title: 'a\nb\u0000', available: 'true' });
  assert.equal(normalized.title, 'a b');
  assert.equal(normalized.available, false);
  assert.equal(normalizeTaskbarState({ canCollect: 'true' }).canCollect, false);
  assert.equal(normalizeTaskbarState({ canCollect: true }).canCollect, true);
  const { window, calls, controller, destroy } = fixture('linux');
  controller.update({ title: 'Track' });
  assert.equal(window.title, 'Track - kilikili');
  assert.equal(calls.length, 0);
  destroy();
  controller.update({ title: 'Ignored' });
  assert.equal(window.title, 'Track - kilikili');
});

test('popup timeline and volume are finite, bounded and strictly typed', () => {
  const state = normalizeTaskbarState({ duration: 100, time: 300, volume: -1, muted: 'true', audioReady: true, artist: 'A\nB' });
  assert.equal(state.time, 100);
  assert.equal(state.volume, 0);
  assert.equal(state.muted, false);
  assert.equal(state.audioReady, true);
  assert.equal(state.artist, 'A B');
  const invalid = normalizeTaskbarState({ duration: Infinity, time: NaN, volume: Infinity, sourceKey: {} });
  assert.equal(invalid.duration, 0);
  assert.equal(invalid.time, 0);
  assert.equal(invalid.volume, 0.75);
  assert.equal(invalid.sourceKey, '');
});

test('retries toolbar registration after Windows taskbar becomes ready', () => {
  const { window, calls, controller } = fixture();
  window.setThumbarButtons = buttons => { calls.push(buttons); return false; };
  controller.update({ available: true });
  const count = calls.length;
  controller.update({ available: true });
  assert.equal(calls.length, count + 1);
});

test('taskbar transport icons follow Windows appearance independently of playback state', () => {
  const { calls, controller } = fixture();
  controller.update({ available: true });
  controller.setSystemTheme('dark');
  assert.equal(calls.at(-1)[0].icon, 'dark-back');
  assert.equal(calls.at(-1)[1].icon, 'dark-play');
  controller.update({ available: true, playing: true });
  assert.equal(calls.at(-1)[1].icon, 'dark-pause');
  controller.setSystemTheme('light');
  assert.equal(calls.at(-1)[0].icon, 'light-back');
  assert.equal(calls.at(-1)[1].icon, 'light-pause');
});

test('reads system-integrated Windows theme independently from the app override', () => {
  assert.equal(getTaskbarTheme({ shouldUseDarkColorsForSystemIntegratedUI: true }, { platform: 'win32' }), 'dark');
  assert.equal(getTaskbarTheme({ shouldUseDarkColorsForSystemIntegratedUI: false }, { platform: 'win32' }), 'light');
  assert.equal(getTaskbarTheme({ shouldUseDarkColors: true }, { platform: 'win32' }), 'light');
  assert.equal(getTaskbarTheme({ shouldUseDarkColorsForSystemIntegratedUI: true }, { platform: 'linux' }), 'light');
});

test('popup theme can follow the system, follow the app or override both', () => {
  assert.equal(resolvePopupTheme('system', 'light', 'dark'), 'dark');
  assert.equal(resolvePopupTheme('app', 'light', 'dark'), 'light');
  assert.equal(resolvePopupTheme('app', 'dark', 'light'), 'dark');
  assert.equal(resolvePopupTheme('light', 'dark', 'dark'), 'light');
  assert.equal(resolvePopupTheme('dark', 'light', 'light'), 'dark');
});
