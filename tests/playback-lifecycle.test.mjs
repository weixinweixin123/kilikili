import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPlaybackWorkspace } from '../electron/playback-workspace.cjs';
import { openMusicStream } from '../electron/music-stream.cjs';
import { normalizeWorkspace } from '../shared/listening.mjs';
import { portableWorkspace, samePlayback } from '../shared/playback-sync.mjs';

const tracks = [1, 2].map(id => ({ kind: 'netease', url: 'kilikili-netease:' + id, title: String(id), duration: 120 }));

async function openWorkspace(t, options = {}) {
  const folder = await mkdtemp(path.join(tmpdir(), 'kilikili-playback-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const workspace = createPlaybackWorkspace({
    filePath: path.join(folder, 'workspace.json'), normalizeWorkspace, portableWorkspace, samePlayback,
    onChange() {}, onSynced() {}, isClosing: () => false, hasRequest: () => false, ...options,
  });
  await workspace.load();
  return workspace;
}

test('browsing during cloud sync keeps the new queue, sends the update and persists the local page', async t => {
  let changes = 0;
  const updates = [];
  const workspace = await openWorkspace(t, {
    onChange: () => changes++, onSynced: value => updates.push(value),
  });
  await workspace.save({ mode: 'listen', listenPage: 'qqmusic',
    qqAccountPlaylist: { accountId: '123', playlistId: '456' }, queue: { tracks, index: 0 } });
  const remote = portableWorkspace(normalizeWorkspace({ mode: 'listen', playMode: 'shuffle', rate: 1.25,
    queue: { tracks, index: 1 }, playback: { track: tracks[1], time: 13 } }));
  const updatedAt = workspace.sync.updatedAt();
  await Promise.all([
    workspace.sync.apply(remote, workspace.sync.snapshot()),
    workspace.saveView({ listenPage: 'playlist', selectedPlaylistId: 'list-2', queue: null, mode: 'karaoke' }),
  ]);
  assert.deepEqual(updates, [remote]);
  assert.equal(changes, 1);
  assert.equal(workspace.sync.updatedAt(), updatedAt);
  const saved = await workspace.load();
  assert.equal(saved.listenPage, 'playlist');
  assert.equal(saved.selectedPlaylistId, 'list-2');
  assert.equal(saved.qqAccountPlaylist, undefined);
  assert.equal(saved.mode, 'listen');
  assert.deepEqual(workspace.sync.snapshot(), remote);
});

test('a newer local playback choice supersedes an in-flight cloud update', async t => {
  const updates = [];
  const workspace = await openWorkspace(t, { onSynced: value => updates.push(value) });
  const local = { mode: 'listen', queue: { tracks, index: 0 } };
  await workspace.save(local);
  const remote = portableWorkspace(normalizeWorkspace({ mode: 'listen', queue: { tracks, index: 1 } }));
  await Promise.all([
    workspace.sync.apply(remote, workspace.sync.snapshot()),
    workspace.save({ ...local, playMode: 'single' }),
  ]);
  assert.deepEqual(updates, []);
  const saved = await workspace.load();
  assert.equal(saved.playMode, 'single');
  assert.equal(saved.queue.index, 0);
});

test('closing during a song change preserves the new selection and ignores the previous sample', async t => {
  const workspace = await openWorkspace(t);
  const state = index => ({ mode: 'listen', queue: { tracks, index } });
  await workspace.save(state(0));
  workspace.record('listen', tracks[0], 34, true);
  assert.equal(workspace.sync.snapshot().playback.time, 34);
  await workspace.save(state(1));
  await workspace.flush();
  const next = await workspace.load();
  assert.equal(next.queue.index, 1);
  assert.equal(next.playback, null);
  assert.equal(workspace.sync.snapshot().playback.track.url, tracks[1].url);
  workspace.record('listen', tracks[1], 11, true);
  await workspace.flush();
  assert.equal((await workspace.load()).playback.time, 11);
});

test('superseded local opens cannot reject the file or fall through to an online provider', async () => {
  let current = true;
  const rejected = [];
  const result = await openMusicStream({
    track: tracks[0], localLibrary: { find: async () => 'song.ncm', reject: file => rejected.push(file) },
    ncmAudio: { async open() { current = false; throw new Error('cancelled'); } },
    isCurrent: () => current,
  });
  assert.equal(result, false);
  assert.deepEqual(rejected, []);
});

test('an unreadable local song falls back online without rebuilding the player', async () => {
  let file = 'song.flac', prepared = 0;
  const timeouts = [];
  const result = await openMusicStream({
    track: tracks[0], isCurrent: () => true,
    localLibrary: { find: async () => file, reject() { file = null; } },
    netease: { stream: async () => 'online' },
    prepare() { prepared++; return true; },
    load(url, timeout) { timeouts.push(timeout); return url === 'online'; },
  });
  assert.deepEqual(result, { loaded: true, localFile: false });
  assert.equal(prepared, 1);
  assert.deepEqual(timeouts, [4000, 12000]);
});

test('a stale QQ response cannot replace a newer stream', async () => {
  let current = true, opened = false;
  const result = await openMusicStream({
    track: { kind: 'qqmusic', url: 'https://y.qq.com/n/ryqq/songDetail/123456' },
    localLibrary: { find: async () => null }, isCurrent: () => current,
    qqMusic: {
      async resolvePlayback() { current = false; return { sources: ['old'] }; },
      open() { opened = true; },
    },
  });
  assert.equal(result, false);
  assert.equal(opened, false);
});
