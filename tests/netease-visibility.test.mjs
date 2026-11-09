import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadNeteaseDirectory } from '../shared/netease-directory.mjs';

const { createNeteaseVisibilityStore } = createRequire(import.meta.url)('../electron/netease-visibility-store.cjs');
const temporaryStore = async () => path.join(await mkdtemp(path.join(tmpdir(), 'kilikili-visibility-')), 'visibility.json');

test('visibility distinguishes untouched defaults from explicitly hiding all playlists', async () => {
  const file = await temporaryStore();
  const store = createNeteaseVisibilityStore(file);
  assert.equal(await store.load('42'), null);
  await store.save('42', []);
  await store.flush();
  assert.deepEqual(await createNeteaseVisibilityStore(file).load('42'), []);
  assert.equal(await store.load('43'), null);
});
test('visibility persists isolated account selections, off-page IDs and serialized writes', async () => {
  const file = await temporaryStore();
  const store = createNeteaseVisibilityStore(file);
  await Promise.all([store.save('42', ['1', '99']), store.save('43', ['2']), store.save('42', ['99', '3', '99'])]);
  await store.flush();
  const restored = createNeteaseVisibilityStore(file);
  assert.deepEqual(await restored.load('42'), ['99', '3']);
  assert.deepEqual(await restored.load('43'), ['2']);
  assert.equal(await restored.load('44'), null);
});
test('visibility rejects malformed inputs and bounds stored accounts', async () => {
  const store = createNeteaseVisibilityStore(await temporaryStore());
  for (const id of ['', '0', '01', '__proto__', 42, '9007199254740992']) await assert.rejects(store.load(id));
  for (const ids of [null, ['invalid'], Array(10001).fill('1')]) await assert.rejects(store.save('42', ids));
  for (let id = 1; id <= 51; id++) await store.save(String(id), ['2']);
  assert.equal(await store.load('1'), null);
  assert.deepEqual(await store.load('51'), ['2']);
});
test('visibility preserves corrupted, malformed-selection and future files', async () => {
  for (const contents of ['{invalid', '{"version":2,"accounts":[]}', '{"version":1,"accounts":[{"id":"42","selected":null}]}']) {
    const file = await temporaryStore();
    await writeFile(file, contents);
    const store = createNeteaseVisibilityStore(file);
    await assert.rejects(store.load('42'));
    await assert.rejects(store.save('42', []));
    assert.equal(await readFile(file, 'utf8'), contents);
  }
});
test('directory loads all metadata pages and deduplicates without song requests', async () => {
  const pages = [];
  const items = await loadNeteaseDirectory(async page => {
    pages.push(page);
    return { page, hasMore: page === 1, items: (page === 1 ? ['1', '2'] : ['2', '3']).map(id => ({ id })) };
  });
  assert.deepEqual(pages, [1, 2]);
  assert.deepEqual(items, [{ id: '1' }, { id: '2' }, { id: '3' }]);
});
test('directory aborts stale accounts and rejects incomplete or looping pagination', async () => {
  let current = true;
  let calls = 0;
  assert.equal(await loadNeteaseDirectory(async page => {
    calls++; current = false;
    return { page, items: [{ id: '1' }], hasMore: true };
  }, () => current), null);
  assert.equal(calls, 1);
  await assert.rejects(loadNeteaseDirectory(async page => ({ page, items: [], hasMore: true })));
  await assert.rejects(loadNeteaseDirectory(async page => ({ page: page + 1, items: [{ id: '1' }], hasMore: true })));
  await assert.rejects(loadNeteaseDirectory(async page => {
    if (page > 1) throw new Error('offline');
    return { page, items: [{ id: '1' }], hasMore: true };
  }), /offline/);
});
