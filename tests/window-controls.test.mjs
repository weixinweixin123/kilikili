import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');

function fixture() {
  let bridge;
  const calls = [];
  const listeners = new Map();
  const ipcRenderer = {
    send: (channel, ...args) => { calls.push([channel, ...args]); },
    invoke: (channel, ...args) => {
      calls.push([channel, ...args]);
      return Promise.resolve(channel === 'window:is-maximized');
    },
    on: (channel, callback) => listeners.set(channel, callback),
    removeListener: (channel, callback) => {
      if (listeners.get(channel) === callback) listeners.delete(channel);
    },
  };
  runInNewContext(preload, {
    process: { argv: ['electron', '--kilikili-theme=dark'] },
    require: () => ({ ipcRenderer, contextBridge: {
      exposeInMainWorld: (_name, value) => { bridge = value; },
    } }),
  });
  return { bridge, calls, listeners };
}

test('window controls expose only named commands and query initial maximized state', async () => {
  const { bridge, calls } = fixture();
  await bridge.minimizeWindow();
  await bridge.toggleMaximizeWindow();
  await bridge.closeWindow();
  assert.equal(await bridge.isWindowMaximized(), true);
  assert.deepEqual(calls, [
    ['window:minimize'], ['window:toggle-maximize'], ['window:close'], ['window:is-maximized'],
  ]);
});

test('appearance bridge exposes initial theme and narrow persistence commands', async () => {
  const { bridge, calls } = fixture();
  assert.equal(bridge.initialTheme, 'dark');
  await bridge.loadTheme();
  await bridge.saveTheme('light');
  assert.deepEqual(calls, [['appearance:load'], ['appearance:save', 'light']]);
});
test('web appearance bridge exposes only named load/save commands', async () => {
  const { bridge, calls } = fixture();
  await bridge.loadWebTheme();
  await bridge.saveWebTheme('dark');
  assert.deepEqual(calls, [['ui-settings:web-theme:load'], ['ui-settings:web-theme:save', 'dark']]);
});
test('workspace bridge exposes only workspace load and save commands', async () => {
  const { bridge, calls } = fixture();
  const state = { version: 1, mode: 'listen', queue: null };
  await bridge.loadWorkspace();
  await bridge.saveWorkspace(state);
  assert.deepEqual(calls, [['workspace:load'], ['workspace:save', state]]);
});
test('video metadata and restart playback use narrow named bridge commands', async () => {
  const { bridge, calls } = fixture();
  await bridge.videoMetadata('BV1xx411c7mD');
  await bridge.checkVideo('https://www.bilibili.com/video/av1/');
  await bridge.control('restart', undefined, 'queue-token');
  assert.deepEqual(calls, [['library:metadata', 'BV1xx411c7mD'], ['library:check-video', 'https://www.bilibili.com/video/av1/'], ['source:control', 'restart', undefined, 'queue-token']]);
});
test('comments expose a read-only named request without arbitrary API access', async () => {
  const { bridge, calls } = fixture();
  const input = { url: 'https://www.bilibili.com/video/av1/', sort: 'new', page: 1 };
  await bridge.videoComments(input);
  assert.deepEqual(calls, [['video:comments', input]]);
  assert.equal(bridge.fetch, undefined);
});
test('NetEase exposes only named account, search, collection and logical playback methods', async () => {
  const { bridge, calls } = fixture();
  const track = { url: 'kilikili-netease:1', kind: 'netease' };
  await bridge.neteaseAccount();
  await bridge.neteaseLoginStart();
  await bridge.neteaseLoginCheck();
  await bridge.neteaseLoginCancel();
  await bridge.neteaseLogout();
  await bridge.neteasePlaylists(2);
  await bridge.neteaseSearch('test', 3);
  await bridge.neteasePlaylist('99', 1, true);
  await bridge.openNetease(track, 'request-id');
  assert.deepEqual(calls, [['netease:account'], ['netease:login-start'], ['netease:login-check'],
    ['netease:login-cancel'], ['netease:logout'], ['netease:playlists', 2], ['netease:search', 'test', 3],
    ['netease:playlist', '99', 1, true], ['source:open-netease', track, 'request-id']]);
  assert.equal(bridge.neteaseApi, undefined);
  assert.equal(bridge.neteaseCookie, undefined);
  assert.equal(bridge.neteaseStream, undefined);
});

test('window state listeners hide the IPC event and unsubscribe cleanly', () => {
  const { bridge, listeners } = fixture();
  const states = [];
  const off = bridge.onWindowState((...args) => states.push(args));
  listeners.get('window:state')({ sender: 'private' }, true);
  listeners.get('window:state')({ sender: 'private' }, false);
  assert.deepEqual(states, [[true], [false]]);
  off();
  assert.equal(listeners.has('window:state'), false);
});
test('browsing bridge has dedicated commands and strips internal event objects', async () => {
  const { bridge, calls, listeners } = fixture();
  await bridge.browse('下一首');
  await bridge.setMode('listen');
  assert.deepEqual(calls, [['source:browse', '下一首'], ['source:mode', 'listen']]);
  const states = [], selections = [];
  const offState = bridge.onBrowserState(state => states.push(state));
  const offSelection = bridge.onVideoSelected(url => selections.push(url));
  listeners.get('browser:state')({ private: true }, { active: true });
  listeners.get('source:selected')({ private: true }, 'https://www.bilibili.com/video/av1/');
  assert.deepEqual(states, [{ active: true }]);
  assert.deepEqual(selections, ['https://www.bilibili.com/video/av1/']);
  offState(); offSelection();
  assert.equal(listeners.size, 0);
});
test('source completion listeners hide IPC events and unsubscribe', () => {
  const { bridge, listeners } = fixture();
  const states = [];
  const off = bridge.onEnded(state => states.push(state));
  const state = { requestId: 'track', url: 'https://www.bilibili.com/video/av101/' };
  listeners.get('source:ended')({ private: true }, state);
  assert.deepEqual(states, [state]);
  off();
  assert.equal(listeners.has('source:ended'), false);
});

test('taskbar bridge restricts actions and unsubscribes without exposing native IPC events', () => {
  const { bridge, calls, listeners } = fixture();
  const actions = [];
  const off = bridge.onTaskbarAction((...args) => actions.push(args));
  const listener = listeners.get('taskbar:action');
  for (const action of ['previous', 'toggle', 'next', 'other']) listener({ private: true }, action);
  assert.deepEqual(actions, [['previous'], ['toggle'], ['next']]);
  bridge.updateTaskbar({ available: false });
  assert.equal(calls[0][0], 'taskbar:state');
  off();
  assert.equal(listeners.has('taskbar:action'), false);
});

test('audio download bridge exposes identities and strips private IPC events from progress', async () => {
  const { bridge, calls, listeners } = fixture();
  const input = { id: 'download-1', url: 'https://www.bilibili.com/video/av1/', title: 'Song' };
  await bridge.downloadAudio(input);
  await bridge.cancelAudioDownload(input.id);
  await bridge.listDownloadedAudio();
  await bridge.openDownloadsFolder();
  assert.deepEqual(calls, [['audio-download:start', input], ['audio-download:cancel', input.id], ['audio-download:list'], ['audio-download:open-folder']]);
  const events = [];
  const off = bridge.onAudioDownloadProgress((...args) => events.push(args));
  const state = { id: input.id, phase: 'downloading', received: 20, total: 100 };
  listeners.get('audio-download:progress')({ private: true }, state);
  assert.deepEqual(events, [[state]]);
  off();
  const changes = [];
  const offChange = bridge.onDownloadedAudioChanged((...args) => changes.push(args));
  listeners.get('audio-download:changed')({ private: true });
  assert.deepEqual(changes, [[]]);
  offChange();
  assert.equal(listeners.size, 0);
  assert.equal(bridge.saveAudioExport, undefined);
});

test('popup relay hides IPC events, allows only named actions and acknowledges async success and failure', async () => {
  const { bridge, calls, listeners } = fixture();
  const received = [];
  const off = bridge.onTaskbarRequest(async request => { received.push(request); return request.action === 'seek'; });
  const listener = listeners.get('taskbar:request');
  const seek = { id: 'seek-1', action: 'seek', value: 30, sourceKey: 'song:1' };
  listener({ private: true }, seek);
  listener({ private: true }, { id: 'bad', action: 'eval' });
  listener({ private: true }, { action: 'seek' });
  listener({ private: true }, { id: 'volume-1', action: 'volume', value: .4 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(received, [seek, { id: 'volume-1', action: 'volume', value: .4 }]);
  assert.deepEqual(calls, [['taskbar:acknowledge', 'seek-1', true], ['taskbar:acknowledge', 'volume-1', false]]);
  off();
  assert.equal(listeners.has('taskbar:request'), false);
});
