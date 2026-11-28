import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { normalizeWorkspace } from '../shared/listening.mjs';
const { createWorkspaceStore, normalizeWindowState, fitWindowBounds } = createRequire(import.meta.url)('../electron/workspace-store.cjs');

test('workspace preferences, queue and playback position survive serialized saves and store recreation', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'kilikili-workspace-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'workspace.json');
  const store = createWorkspaceStore(file, normalizeWorkspace);
  assert.equal((await store.load()).mode, 'karaoke');
  const track = { url: 'https://www.bilibili.com/video/av1/', title: 'Saved song', customTitle: true, artist: 'Saved artist', customArtist: true, duration: 180 };
  await Promise.all(['karaoke', 'listen'].map(mode => store.save({
    mode, queue: { tracks: [track], index: 0 }, playback: { track, time: 37.5 },
  })));
  await store.flush();
  const restored = await createWorkspaceStore(file, normalizeWorkspace).load();
  assert.equal(restored.mode, 'listen');
  assert.equal(restored.queue.tracks[0].customArtist, true);
  assert.equal(restored.playback.track.url, track.url);
  assert.equal(restored.playback.time, 37.5);
  assert.deepEqual(await readdir(dir), ['workspace.json']);
});

test('damaged and future workspace files are preserved and cannot be overwritten after failed load', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'kilikili-workspace-damage-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'workspace.json');
  for (const contents of ['{broken', '{"version":2,"mode":"future"}']) {
    await writeFile(file, contents);
    const store = createWorkspaceStore(file, normalizeWorkspace);
    await assert.rejects(store.load());
    await assert.rejects(store.save(null), /原文件已保留/);
    assert.equal(await readFile(file, 'utf8'), contents);
  }
});

test('window state rejects invalid geometry and clamps remembered placement onto available displays', () => {
  const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }, { workArea: { x: -1280, y: 0, width: 1280, height: 720 } }];
  const state = normalizeWindowState({ maximized: true, bounds: { x: -1200, y: 40, width: 1000, height: 600 } });
  assert.equal(state.maximized, true);
  assert.deepEqual(fitWindowBounds(state.bounds, displays), state.bounds);
  assert.deepEqual(fitWindowBounds({ x: 9000, y: -3000, width: 3000, height: 2000 }, displays), { x: 0, y: 0, width: 1920, height: 1040 });
  assert.equal(normalizeWindowState({ bounds: { x: NaN, y: 2, width: 800, height: 600 } }).bounds, null);
  assert.equal(normalizeWindowState({ bounds: { x: 0, y: 0, width: 10, height: 10 } }).bounds, null);
});
