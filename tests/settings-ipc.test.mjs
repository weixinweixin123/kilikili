import assert from 'node:assert/strict';
import test from 'node:test';
import settingsIpc from '../electron/settings-ipc.cjs';

test('desktop startup reads interface settings once and sends only the renderer preferences', async () => {
  const handlers = new Map();
  let reads = 0;
  const expectedUi = {
    fontScale: 1.15, fontFamily: 'Inter', playlistDisplay: { local: 'minimal', netease: 'list' },
    playlistIconButtons: true, neteaseFullPlaylist: true, shufflePlaylistTracks: true,
    trackIndicators: { source: false, download: true }, selectOnTrackLocate: true, reorderAnimation: false,
    trackHoverStyle: 'bounce', recentPlaylistsFirst: true, skipUnavailable: true, wheelControls: false,
    shufflePrevious: 'random', playlistScrollbar: 'auto',
  };
  const appearance = { theme: 'dark', pageScale: 1.25, webTheme: 'light' };
  settingsIpc.registerSettingsIpc({
    handle: (channel, run, options) => handlers.set(channel, { run, options }),
    ui: {
      snapshot: async () => {
        reads++;
        return { ...expectedUi, downloadsDirectory: 'C:\\local', taskbarHiddenPlaylists: ['favorites'] };
      },
    },
    audio: {}, shortcuts: {}, runtime: { appearance: () => appearance },
  });
  assert.deepEqual(await handlers.get('settings:startup').run(), { ...appearance, ...expectedUi });
  assert.equal(reads, 1);
  assert.equal(handlers.get('ui-settings:font-scale:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:track-hover-style:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:playlist-scrollbar:save').options.syncSettings, true);
  assert.equal(handlers.get('shuffle-previous:save').options.syncSettings, true);
});
