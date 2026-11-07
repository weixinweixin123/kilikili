import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

const { createUiSettingsStore, normalizeFontScale, normalizePageScale } = createRequire(import.meta.url)('../electron/ui-settings-store.cjs');

async function fixture(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-ui-settings-'));
  const file = path.join(directory, 'ui-settings.json');
  try { await run(file); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('font scale persists and is clamped to the supported range', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadFontScale(), 1);
  assert.equal(await store.saveFontScale(1.2), 1.2);
  assert.equal(await createUiSettingsStore(file).loadFontScale(), 1.2);
  assert.equal(normalizeFontScale(2), 1.3);
  assert.equal(normalizeFontScale(0.2), 0.8);
  assert.equal(normalizeFontScale('1.1'), 1);
}));

test('rapid font changes flush in order and corrupt data falls back to default', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  const saves = Array.from({ length: 12 }, (_, index) => store.saveFontScale(0.85 + index * 0.025));
  await store.flush();
  await Promise.all(saves);
  assert.equal(await createUiSettingsStore(file).loadFontScale(), 1.13);
  await fs.writeFile(file, '{invalid', 'utf8');
  assert.equal(await store.loadFontScale(), 1);
}));

test('web appearance defaults to follow app and saves independently from font scale', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadWebTheme(), 'app');
  await fs.writeFile(file, JSON.stringify({ fontScale: 1.25 }), 'utf8');
  assert.equal(await store.loadWebTheme(), 'app', 'old font-only files remain compatible');
  await Promise.all([store.saveWebTheme('dark'), store.saveFontScale(1.1), store.saveWebTheme('light')]);
  await store.flush();
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadWebTheme(), 'light');
  assert.equal(await reopened.loadFontScale(), 1.1);
  await assert.rejects(store.saveWebTheme('invalid'));
  assert.equal(await reopened.loadWebTheme(), 'light');
  await store.saveWebTheme('app');
  assert.equal(await reopened.loadWebTheme(), 'app');
}));

test('page scale persists independently, normalizes invalid values and migrates old settings', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadPageScale(), 1);
  await fs.writeFile(file, JSON.stringify({ fontScale: 1.25, webTheme: 'dark' }), 'utf8');
  assert.equal(await store.loadPageScale(), 1);
  await Promise.all([store.savePageScale(0.8), store.saveFontScale(1.1), store.saveWebTheme('light'), store.savePageScale(1.45)]);
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadPageScale(), 1.45);
  assert.equal(await reopened.loadFontScale(), 1.1);
  assert.equal(await reopened.loadWebTheme(), 'light');
  for (const input of [undefined, null, '1.2', NaN, Infinity]) assert.equal(normalizePageScale(input), 1);
  assert.equal(normalizePageScale(0.1), 0.75);
  assert.equal(normalizePageScale(9), 1.5);
  await fs.writeFile(file, '{invalid', 'utf8');
  assert.equal(await reopened.loadPageScale(), 1);
}));
