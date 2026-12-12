import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');

test('the production content policy covers the theme bootstrap and disallows other inline scripts', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
  const bootstrap = /<script>([\s\S]+?)<\/script>/.exec(html);
  assert.ok(policy.index < bootstrap.index);
  const hash = createHash('sha256').update(bootstrap[1]).digest('base64');
  assert.match(policy[1], /(?:^|; )script-src 'self' 'sha256-[^']+';/);
  assert.ok(policy[1].includes(`'sha256-${hash}'`));
  assert.ok(policy[1].includes("form-action 'none'"));
});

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

test('song recognition exposes scoped begin, cancel and bounded PCM commands only', async () => {
  const { bridge, calls } = fixture();
  const samples = new ArrayBuffer(256000);
  await bridge.beginRecognition('system');
  await bridge.recognizeSong('job', samples);
  await bridge.cancelRecognition('job');
  assert.deepEqual(calls, [
    ['recognition:begin', 'system'], ['recognition:match', 'job', samples], ['recognition:cancel', 'job'],
  ]);
  assert.equal(bridge.send, undefined);
  assert.equal(bridge.invoke, undefined);
});

test('source subscriptions request fresh state, hide the IPC event and unsubscribe cleanly', () => {
  const { bridge, calls, listeners } = fixture(), received = [];
  const off = bridge.onState(state => received.push(state));
  assert.deepEqual(calls, [['source:subscribe']]);
  const state = { available: true, paused: true, time: 23 };
  listeners.get('source:state')({ sender: 'private' }, state);
  assert.deepEqual(received, [state]);
  off();
  assert.equal(listeners.has('source:state'), false);
  bridge.onState(() => {});
  assert.deepEqual(calls, [['source:subscribe'], ['source:subscribe']], 'remount requests state even while paused');
});

test('appearance bridge exposes initial theme and narrow persistence commands', async () => {
  const { bridge, calls } = fixture();
  assert.equal(bridge.initialTheme, 'dark');
  await bridge.loadTheme();
  await bridge.saveTheme('light');
  assert.deepEqual(calls, [['appearance:load'], ['appearance:save', 'light']]);
});
test('font family bridge exposes only named preference commands', async () => {
  const { bridge, calls } = fixture();
  await bridge.loadFontFamily();
  await bridge.saveFontFamily('SimSun');
  assert.deepEqual(calls, [['ui-settings:font-family:load'], ['ui-settings:font-family:save', 'SimSun']]);
});
test('global shortcuts expose narrow settings/recording commands and whitelist actions without exposing IPC events', async () => {
  const { bridge, calls, listeners } = fixture();
  const value = { enabled: false, bindings: {} };
  await bridge.loadGlobalShortcuts(); await bridge.saveGlobalShortcuts(value);
  await bridge.setGlobalShortcutRecording(true); await bridge.setGlobalShortcutRecording(false);
  assert.deepEqual(calls, [['global-shortcuts:load'], ['global-shortcuts:save', value],
    ['global-shortcuts:recording', true], ['global-shortcuts:recording', false]]);
  const received = [];
  const off = bridge.onGlobalShortcutAction((...args) => received.push(args));
  for (const action of ['toggle', 'previous', 'next', 'volumeUp', 'volumeDown', 'mute', 'seek', 'evil', {}]) {
    listeners.get('global-shortcuts:action')({ sender: 'private' }, action);
  }
  assert.deepEqual(received, ['toggle', 'previous', 'next', 'volumeUp', 'volumeDown', 'mute'].map(action => [action]));
  off(); assert.equal(listeners.has('global-shortcuts:action'), false);
});
test('web appearance bridge exposes only named load/save commands', async () => {
  const { bridge, calls } = fixture();
  await bridge.loadWebTheme();
  await bridge.saveWebTheme('dark');
  assert.deepEqual(calls, [['ui-settings:web-theme:load'], ['ui-settings:web-theme:save', 'dark']]);
});
test('playlist display bridge exposes only named load/save commands', async () => {
  const { bridge, calls } = fixture();
  const value = { local: 'tile', netease: 'list' };
  await bridge.loadPlaylistDisplay();
  await bridge.savePlaylistDisplay(value);
  assert.deepEqual(calls, [['ui-settings:playlist-display:load'], ['ui-settings:playlist-display:save', value]]);
});
test('song indicator bridge exposes only named load/save commands', async () => {
  const { bridge, calls } = fixture();
  const value = { source: false, download: true };
  await bridge.loadTrackIndicators();
  await bridge.saveTrackIndicators(value);
  assert.deepEqual(calls, [['ui-settings:track-indicators:load'], ['ui-settings:track-indicators:save', value]]);
});
test('track location selection exposes only named boolean preference commands', async () => {
  const { bridge, calls } = fixture();
  await bridge.loadTrackLocateSelection();
  await bridge.saveTrackLocateSelection(true);
  await bridge.saveTrackLocateSelection(false);
  assert.deepEqual(calls, [['ui-settings:track-locate-selection:load'], ['ui-settings:track-locate-selection:save', true],
    ['ui-settings:track-locate-selection:save', false]]);
});
test('reorder animation exposes only narrow preference commands', async () => {
  const { bridge, calls } = fixture();
  await bridge.loadReorderAnimation();
  await bridge.saveReorderAnimation(false);
  assert.deepEqual(calls, [['ui-settings:reorder-animation:load'], ['ui-settings:reorder-animation:save', false]]);
});
test('NetEase refresh uses narrow settings, forced reads and metadata update subscription', async () => {
  const { bridge, calls, listeners } = fixture();
  await bridge.loadNeteaseRefreshMinutes(); await bridge.saveNeteaseRefreshMinutes(45);
  await bridge.neteaseAccount(true); await bridge.neteasePlaylists(2, true);
  await bridge.neteasePlaylist('99', 1, false, true);
  assert.deepEqual(calls, [['ui-settings:netease-refresh:load'], ['ui-settings:netease-refresh:save', 45],
    ['netease:account', true], ['netease:playlists', 2, true], ['netease:playlist', '99', 1, false, true]]);
  const events = [];
  const off = bridge.onNeteaseMetadataChanged((...args) => events.push(args));
  const value = { kind: 'playlist', account: '42', result: {} };
  listeners.get('netease:metadata-changed')({ sender: 'private' }, value);
  assert.deepEqual(events, [[value]]);
  off(); assert.equal(listeners.has('netease:metadata-changed'), false);
});
test('workspace bridge exposes only workspace load and save commands', async () => {
  const { bridge, calls } = fixture();
  const state = { version: 1, mode: 'listen', queue: null };
  await bridge.loadWorkspace();
  await bridge.saveWorkspace(state);
  const view = { listenPage: 'playlist', selectedPlaylistId: 'favorites' };
  await bridge.saveWorkspaceView(view);
  assert.deepEqual(calls, [['workspace:load'], ['workspace:save', state], ['workspace:save-view', view]]);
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

test('NetEase cloud editing exposes one account-scoped track command, never arbitrary endpoints', async () => {
  const { bridge, calls } = fixture();
  const input = { account: '42', id: '99', operation: 'add', urls: ['kilikili-netease:1'] };
  await bridge.neteaseChangeTracks(input);
  assert.deepEqual(calls, [['netease:playlist-tracks', input]]);
  assert.equal(bridge.neteaseApi, undefined);
  assert.equal(bridge.neteaseCookie, undefined);
});

test('cloud playlist management, moves and ordering expose only dedicated identity-based commands', async () => {
  const { bridge, calls } = fixture();
  const manage = { account: '42', id: '99', operation: 'rename', name: 'QA' };
  const move = { account: '42', source: '99', target: '100', urls: ['kilikili-netease:1'] };
  const order = { account: '42', id: '99', url: 'kilikili-netease:1', direction: -1 };
  await bridge.neteaseManagePlaylist(manage);
  await bridge.neteaseMoveTracks(move);
  await bridge.neteaseReorderTracks(order);
  assert.deepEqual(calls, [['netease:playlist-manage', manage], ['netease:playlist-move-tracks', move], ['netease:playlist-reorder-tracks', order]]);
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
test('account controls expose named commands and sanitized event payloads only', async () => {
  const { bridge, calls, listeners } = fixture();
  await bridge.bilibiliAccount(); await bridge.bilibiliLogin(); await bridge.bilibiliLogout();
  await bridge.neteaseLogoutConfirm();
  assert.deepEqual(calls, [['bilibili-account:status'], ['bilibili-account:login'], ['bilibili-account:logout'], ['netease:logout-confirm']]);
  const events = [];
  const offB = bridge.onBilibiliAccountChanged((...args) => events.push(args));
  const offN = bridge.onNeteaseAccountChanged((...args) => events.push(args));
  listeners.get('bilibili-account:changed')({ private: true });
  listeners.get('netease:account-changed')({ private: true }, { profile: null });
  assert.deepEqual(events, [[], [{ profile: null }]]);
  offB(); offN(); assert.equal(listeners.size, 0);
  for (const key of ['cookies', 'session', 'bilibiliCookie', 'fetch']) assert.equal(bridge[key], undefined);
});
test('the binding directory retry flag reaches the desktop provider', async () => {
  const { bridge, calls } = fixture();
  await bridge.listBindingSources('qqmusic', true);
  assert.deepEqual(calls, [['playlist-bindings:list', 'qqmusic', true]]);
});
test('NetEase ordering bridge exposes only account-scoped load and save commands', async () => {
  const { bridge, calls } = fixture();
  await bridge.loadNeteaseOrder('42');
  await bridge.saveNeteaseOrder('42', ['3', '1', '2']);
  assert.deepEqual(calls, [['netease:order:load', '42'], ['netease:order:save', '42', ['3', '1', '2']]]);
});
test('NetEase visibility bridge exposes account-scoped selection without collapsing empty arrays', async () => {
  const { bridge, calls } = fixture();
  await bridge.loadNeteaseVisibility('42');
  await bridge.saveNeteaseVisibility('42', []);
  await bridge.saveNeteaseVisibility('43', ['3', '1']);
  assert.deepEqual(calls, [['netease:visibility:load', '42'], ['netease:visibility:save', '42', []],
    ['netease:visibility:save', '43', ['3', '1']]]);
});
test('NetEase and QQ Music lyrics and comments use narrow read-only bridge methods', async () => {
  const { bridge, calls } = fixture();
  await bridge.neteaseLyrics('kilikili-netease:1', true);
  const input = { url: 'kilikili-netease:1', sort: 'new', page: 2, cursor: 1700000000123 };
  await bridge.neteaseComments(input);
  const qqUrl = 'https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV';
  await bridge.qqMusicLyrics(qqUrl, true);
  assert.deepEqual(calls, [['netease:lyrics', 'kilikili-netease:1', true], ['netease:comments', input],
    ['qqmusic:lyrics', qqUrl, true]]);
  assert.equal(bridge.neteaseRequest, undefined);
  assert.equal(bridge.neteasePostComment, undefined);
});
test('lyrics clipboard bridge exposes only a text-write command', async () => {
  const { bridge, calls } = fixture();
  await bridge.copyLyrics('Original\nTranslation');
  assert.deepEqual(calls, [['lyrics:copy', 'Original\nTranslation']]);
  assert.equal(bridge.readClipboard, undefined);
  assert.equal(bridge.clipboard, undefined);
});
test('lyrics presentation uses a separate named bridge and hides native event objects', async () => {
  const { bridge, calls, listeners } = fixture();
  for (const mode of ['page', 'stage', 'screen']) await bridge.lyricsPresentation(mode);
  assert.deepEqual(calls, [['lyrics:presentation', 'page'], ['lyrics:presentation', 'stage'], ['lyrics:presentation', 'screen']]);
  const received = [];
  const off = bridge.onLyricsPresentation((...args) => received.push(args));
  listeners.get('lyrics:presentation')({ private: true }, 'stage');
  assert.deepEqual(received, [['stage']]);
  off();
  assert.equal(listeners.size, 0);
  assert.equal(bridge.setFullScreen, undefined);
});
test('NetEase local library bridge exposes folder picker and indexed directory commands, never arbitrary paths for playback', async () => {
  const { bridge, calls } = fixture();
  await bridge.neteaseLocalStatus();
  await bridge.setNeteaseLocalEnabled(false);
  await bridge.scanNeteaseLocal();
  await bridge.addNeteaseLocalDirectory();
  await bridge.removeNeteaseLocalDirectory('C:\\Music');
  await bridge.openNeteaseLocalDirectory('C:\\Music');
  assert.deepEqual(calls, [['netease:local:status'], ['netease:local:enabled', false], ['netease:local:scan'],
    ['netease:local:add-directory'], ['netease:local:remove-directory', 'C:\\Music'], ['netease:local:open-directory', 'C:\\Music']]);
  assert.equal(bridge.openNeteaseFile, undefined);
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
  await bridge.downloadsDirectory();
  await bridge.chooseDownloadsDirectory();
  assert.deepEqual(calls, [['audio-download:start', input], ['audio-download:cancel', input.id], ['audio-download:list'],
    ['audio-download:open-folder'], ['audio-download:directory'], ['audio-download:choose-directory']]);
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

test('popup timing bridge exposes only named settings methods', async () => {
  const { bridge, calls } = fixture();
  await bridge.loadPopupTiming();
  await bridge.savePopupTiming({ enabled: false, showDelay: 200, hideDelay: 1000 });
  assert.deepEqual(calls, [['ui-settings:popup-timing:load'], ['ui-settings:popup-timing:save', { enabled: false, showDelay: 200, hideDelay: 1000 }]]);
});

test('popup relay hides IPC events, allows only named actions and acknowledges async success and failure', async () => {
  const { bridge, calls, listeners } = fixture();
  const received = [];
  const off = bridge.onTaskbarRequest(async request => { received.push(request); return ['seek', 'collect', 'playMode'].includes(request.action); });
  const listener = listeners.get('taskbar:request');
  const seek = { id: 'seek-1', action: 'seek', value: 30, sourceKey: 'song:1' };
  listener({ private: true }, seek);
  listener({ private: true }, { id: 'bad', action: 'eval' });
  listener({ private: true }, { action: 'seek' });
  listener({ private: true }, { id: 'volume-1', action: 'volume', value: .4 });
  const collect = { id: 'collect-1', action: 'collect', sourceKey: 'song:1' };
  listener({ private: true }, collect);
  const playMode = { id: 'mode-1', action: 'playMode', value: 'shuffle' };
  listener({ private: true }, playMode);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(received, [seek, { id: 'volume-1', action: 'volume', value: .4 }, collect, playMode]);
  assert.deepEqual(calls, [['taskbar:acknowledge', 'seek-1', true], ['taskbar:acknowledge', 'volume-1', false],
    ['taskbar:acknowledge', 'collect-1', true], ['taskbar:acknowledge', 'mode-1', true]]);
  off();
  assert.equal(listeners.has('taskbar:request'), false);
});
