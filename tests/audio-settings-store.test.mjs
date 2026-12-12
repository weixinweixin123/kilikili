import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { normalizeEqualizer } from '../shared/equalizer.mjs';

const equalizer = normalizeEqualizer(null);

const { createAudioSettingsStore } = createRequire(import.meta.url)('../electron/audio-settings-store.cjs');

async function fixture(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-settings-'));
  const file = path.join(directory, 'audio-settings.json');
  try { await run(file); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('volume and mute survive restart without losing the unmuted volume', () => fixture(async (file) => {
  const store = createAudioSettingsStore(file);
  assert.deepEqual(await store.load(), { volume: 0.75, muted: false, volumeLeveling: false, pauseOnLeaveVideo: false, equalizer });
  await store.save({ volume: 0.23, muted: true });
  assert.deepEqual(await createAudioSettingsStore(file).load(), { volume: 0.23, muted: true, volumeLeveling: false, pauseOnLeaveVideo: false, equalizer });
  await store.save({ volume: 0, muted: false });
  assert.deepEqual(await createAudioSettingsStore(file).load(), { volume: 0, muted: false, volumeLeveling: false, pauseOnLeaveVideo: false, equalizer });
}));

test('invalid settings are normalized and corrupt files use defaults', () => fixture(async (file) => {
  const store = createAudioSettingsStore(file);
  assert.deepEqual(await store.save({ volume: 5, muted: true }), { volume: 1, muted: true, volumeLeveling: false, pauseOnLeaveVideo: false, equalizer });
  assert.deepEqual(await store.save({ volume: -1 }), { volume: 0, muted: false, volumeLeveling: false, pauseOnLeaveVideo: false, equalizer });
  for (const value of [null, {}, { volume: NaN, muted: 'false' }, { volume: Infinity }, { volume: '0.5' }]) {
    assert.deepEqual(await store.save(value), { volume: 0.75, muted: false, volumeLeveling: false, pauseOnLeaveVideo: false, equalizer });
  }
  await fs.writeFile(file, '{bad json', 'utf8');
  assert.deepEqual(await store.load(), { volume: 0.75, muted: false, volumeLeveling: false, pauseOnLeaveVideo: false, equalizer });
}));

test('rapid changes are saved in order and flushed before shutdown', () => fixture(async (file) => {
  const store = createAudioSettingsStore(file);
  const writes = Array.from({ length: 20 }, (_, i) => store.save({ volume: i / 100, muted: i === 19 }));
  await store.flush();
  await Promise.all(writes);
  assert.deepEqual(await createAudioSettingsStore(file).load(), { volume: 0.19, muted: true, volumeLeveling: false, pauseOnLeaveVideo: false, equalizer });
}));

test('volume leveling migrates older settings, persists and accepts only booleans', () => fixture(async file => {
  const store = createAudioSettingsStore(file);
  await fs.writeFile(file, JSON.stringify({ volume: 0.4, muted: true }));
  assert.deepEqual(await store.load(), { volume: 0.4, muted: true, volumeLeveling: false, pauseOnLeaveVideo: false, equalizer });
  await store.save({ volume: 0.4, muted: true, volumeLeveling: true });
  assert.deepEqual(await createAudioSettingsStore(file).load(), { volume: 0.4, muted: true, volumeLeveling: true, pauseOnLeaveVideo: false, equalizer });
  for (const volumeLeveling of ['true', 1, null, false]) {
    assert.equal((await store.save({ volumeLeveling })).volumeLeveling, false);
  }
}));

test('pause on leaving video migrates, survives restart and preserves other audio preferences', () => fixture(async file => {
  const store = createAudioSettingsStore(file);
  await fs.writeFile(file, JSON.stringify({ volume: 0.3, muted: true, volumeLeveling: true }));
  assert.equal((await store.load()).pauseOnLeaveVideo, false);
  const settings = { volume: 0.3, muted: true, volumeLeveling: true, pauseOnLeaveVideo: true, equalizer };
  await store.save(settings);
  assert.deepEqual(await createAudioSettingsStore(file).load(), settings);
  for (const pauseOnLeaveVideo of ['true', 1, null, false]) {
    assert.equal((await store.save({ ...settings, pauseOnLeaveVideo })).pauseOnLeaveVideo, false);
  }
}));
