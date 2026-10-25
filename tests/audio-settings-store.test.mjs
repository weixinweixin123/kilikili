import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

const { createAudioSettingsStore } = createRequire(import.meta.url)('../electron/audio-settings-store.cjs');

async function fixture(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-settings-'));
  const file = path.join(directory, 'audio-settings.json');
  try { await run(file); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('volume and mute survive restart without losing the unmuted volume', () => fixture(async (file) => {
  const store = createAudioSettingsStore(file);
  assert.deepEqual(await store.load(), { volume: 0.75, muted: false });
  await store.save({ volume: 0.23, muted: true });
  assert.deepEqual(await createAudioSettingsStore(file).load(), { volume: 0.23, muted: true });
  await store.save({ volume: 0, muted: false });
  assert.deepEqual(await createAudioSettingsStore(file).load(), { volume: 0, muted: false });
}));

test('invalid settings are normalized and corrupt files use defaults', () => fixture(async (file) => {
  const store = createAudioSettingsStore(file);
  assert.deepEqual(await store.save({ volume: 5, muted: true }), { volume: 1, muted: true });
  assert.deepEqual(await store.save({ volume: -1 }), { volume: 0, muted: false });
  for (const value of [null, {}, { volume: NaN, muted: 'false' }, { volume: Infinity }, { volume: '0.5' }]) {
    assert.deepEqual(await store.save(value), { volume: 0.75, muted: false });
  }
  await fs.writeFile(file, '{bad json', 'utf8');
  assert.deepEqual(await store.load(), { volume: 0.75, muted: false });
}));

test('rapid changes are saved in order and flushed before shutdown', () => fixture(async (file) => {
  const store = createAudioSettingsStore(file);
  const writes = Array.from({ length: 20 }, (_, i) => store.save({ volume: i / 100, muted: i === 19 }));
  await store.flush();
  await Promise.all(writes);
  assert.deepEqual(await createAudioSettingsStore(file).load(), { volume: 0.19, muted: true });
}));
