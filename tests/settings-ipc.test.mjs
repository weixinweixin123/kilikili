import { normalizeInspiration } from '../shared/inspiration.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import settingsIpc from '../electron/settings-ipc.cjs';
import { normalizeCoverGlow } from '../shared/cover-glow.mjs';

test('desktop startup reads interface settings once and sends only the renderer preferences', async () => {
  const handlers = new Map();
  let reads = 0;
  const expectedUi = {
    fontScale: 1.15, fontFamily: 'Inter', fontWeight: 500, pageFonts: { study: { weight: 600 } },
    playlistDisplay: { local: 'minimal', netease: 'list' },
    playlistSections: { netease: false, qqmusic: true, first: 'qqmusic' },
    playlistIconButtons: true, neteaseFullPlaylist: true, shufflePlaylistTracks: true,
    trackIndicators: { source: false, download: true }, selectOnTrackLocate: true, reorderAnimation: false,
    trackHoverStyle: 'bounce', recentPlaylistsFirst: true, skipUnavailable: true, wheelControls: false,
    shufflePrevious: 'random', vinylRotation: false, vinylEffect: 'wave', progressMotion: 'pulse', playlistScrollbar: 'auto', trackDividers: false, coverGlow: normalizeCoverGlow({ study: false }),
    neteaseQuality: 'hires', qqMusicQuality: 'exhigh',
    downloadFormat: 'mp3', coverPresentation: { lyrics: 'stage', video: 'screen' }, coverGlowStrength: 0, accent: 'qqmusic', inspiration: normalizeInspiration(null),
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
  assert.equal(handlers.get('ui-settings:netease-quality:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:qqmusic-quality:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:cover-presentation:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:font-scale:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:track-hover-style:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:vinyl-effect:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:vinyl-rotation:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:progress-motion:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:playlist-scrollbar:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:playlist-sections:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:track-dividers:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:cover-glow:save').options.syncSettings, true);
  assert.equal(handlers.get('ui-settings:cover-glow-strength:save').options.syncSettings, true);
  assert.equal(handlers.get('shuffle-previous:save').options.syncSettings, true);
});

test('editing a glow preference preserves concurrent edits and applies the popup setting immediately', async () => {
  const handlers = new Map(), updates = [];
  const base = normalizeCoverGlow(null);
  settingsIpc.registerSettingsIpc({
    handle: (channel, run) => handlers.set(channel, run),
    ui: {
      snapshot: async () => ({ coverGlow: { ...base, history: false } }),
      saveCoverGlow: async value => value,
      saveCoverGlowStrength: async value => value,
    },
    popup: { setCoverGlow: value => updates.push(value), setCoverGlowStrength: value => updates.push(value) },
    audio: {}, shortcuts: {}, runtime: {},
  });
  const saved = await handlers.get('ui-settings:cover-glow:save')({ ...base, popup: false }, base);
  assert.deepEqual(saved, { ...base, history: false, popup: false });
  assert.equal(await handlers.get('ui-settings:cover-glow-strength:save')(132), 132);
  assert.deepEqual(updates, [false, 132]);
});
