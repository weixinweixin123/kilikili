import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

const { createAppearanceStore } = createRequire(import.meta.url)('../electron/appearance-store.cjs');

async function fixture(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-appearance-'));
  const file = path.join(directory, 'appearance.json');
  try { await run(file, directory); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('appearance defaults to system until chosen and persists both themes across restarts', () => fixture(async (file) => {
  const store = createAppearanceStore(file);
  assert.equal(await store.load(), null);
  await store.save('dark');
  assert.equal(await createAppearanceStore(file).load(), 'dark');
  await store.save('light');
  assert.equal(await createAppearanceStore(file).load(), 'light');
}));

test('invalid appearance requests are rejected without changing saved settings', () => fixture(async (file) => {
  const store = createAppearanceStore(file);
  await store.save('dark');
  for (const value of [null, {}, 'system', 'DARK', 1]) {
    await assert.rejects(store.save(value), /无效的主题/);
  }
  assert.equal(await store.load(), 'dark');
  for (const value of ['{bad', 'null', '{}', '{"theme":"invalid"}']) {
    await fs.writeFile(file, value);
    assert.equal(await store.load(), null);
  }
}));

test('appearance writes are ordered, load waits for saves, and temporary files are cleaned', () => fixture(async (file, directory) => {
  const store = createAppearanceStore(file);
  const writes = Array.from({ length: 20 }, (_, i) => store.save(i % 2 ? 'dark' : 'light'));
  assert.equal(await store.load(), 'dark');
  await store.flush();
  await Promise.all(writes);
  assert.equal(await createAppearanceStore(file).load(), 'dark');
  assert.deepEqual(await fs.readdir(directory), ['appearance.json']);
}));

test('appearance read errors propagate instead of being treated as an absent preference', () => fixture(async (file) => {
  await fs.mkdir(file);
  await assert.rejects(createAppearanceStore(file).load());
}));
