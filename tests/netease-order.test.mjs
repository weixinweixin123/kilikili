import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { moveNeteaseCollection, sortNeteaseCollections } from '../shared/netease-order.mjs';

const { createNeteaseOrderStore } = createRequire(import.meta.url)('../electron/netease-order-store.cjs');
const temporaryStore = async () => path.join(await mkdtemp(path.join(tmpdir(), 'kilikili-order-')), 'order.json');

test('collection rank is stable for new or missing IDs and does not mutate API results', () => {
  const items = [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }];
  assert.deepEqual(sortNeteaseCollections(items, ['9', '3', '1']).map(item => item.id), ['3', '1', '2', '4']);
  assert.deepEqual(items.map(item => item.id), ['1', '2', '3', '4']);
  assert.deepEqual(sortNeteaseCollections(items, []), items);
});
test('collection moves before and after targets, including cross-row destinations', () => {
  const visible = ['1', '2', '3', '4', '5', '6'];
  assert.deepEqual(moveNeteaseCollection([], visible, '1', '6', true), ['2', '3', '4', '5', '6', '1']);
  assert.deepEqual(moveNeteaseCollection([], visible, '6', '2', false), ['1', '6', '2', '3', '4', '5']);
});
test('collection moves retain invisible pages and deleted IDs, appending new IDs in API order', () => {
  const order = ['1', '8', '3', '9', '2'];
  const visible = ['1', '2', '3', '4'];
  const result = moveNeteaseCollection(order, visible, '4', '3', false);
  assert.deepEqual(result, ['1', '8', '4', '9', '3', '2']);
  assert.deepEqual(order, ['1', '8', '3', '9', '2']);
  assert.deepEqual(visible, ['1', '2', '3', '4']);
  assert.deepEqual(sortNeteaseCollections(visible.map(id => ({ id })), result).map(item => item.id), ['1', '4', '3', '2']);
});
test('invalid, stale and self drops do not alter the saved order', () => {
  const order = ['2', '1'];
  for (const [from, target] of [['1', '1'], ['3', '1'], ['1', '3']]) {
    assert.equal(moveNeteaseCollection(order, ['1', '2'], from, target, true), order);
  }
});
test('order store persists per account across recreation and serializes concurrent saves', async () => {
  const file = await temporaryStore();
  const store = createNeteaseOrderStore(file);
  assert.deepEqual(await store.load('42'), []);
  await Promise.all([store.save('42', ['3', '1', '2']), store.save('43', ['2', '1']), store.save('42', ['2', '3', '1'])]);
  await store.flush();
  const restored = createNeteaseOrderStore(file);
  assert.deepEqual(await restored.load('42'), ['2', '3', '1']);
  assert.deepEqual(await restored.load('43'), ['2', '1']);
  assert.deepEqual(await restored.load('44'), []);
});
test('order store validates IDs, deduplicates and bounds stored accounts', async () => {
  const file = await temporaryStore();
  const store = createNeteaseOrderStore(file);
  await store.save('42', ['1', '1', '2']);
  assert.deepEqual(await store.load('42'), ['1', '2']);
  for (const id of ['__proto__', '', '0', '01', '9007199254740992', 42]) await assert.rejects(store.load(id));
  for (const ids of [null, ['invalid'], Array(10001).fill('1')]) await assert.rejects(store.save('42', ids));
  await writeFile(file, JSON.stringify({ version: 1, accounts: Array.from({ length: 55 }, (_, i) => ({
    id: String(i + 1), order: ['2', '2', '', '1', 'invalid'],
  })) }));
  assert.deepEqual(await store.load('1'), []);
  assert.deepEqual(await store.load('55'), ['2', '1']);
  await store.save('99', ['3']);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).accounts.length, 50);
});
test('corrupt and future order files cannot be overwritten by a subsequent save', async () => {
  for (const contents of ['{invalid', '{"version":2,"accounts":[]}']) {
    const file = await temporaryStore();
    await writeFile(file, contents);
    const store = createNeteaseOrderStore(file);
    await assert.rejects(store.load('42'));
    await assert.rejects(store.save('42', ['1']));
    assert.equal(await readFile(file, 'utf8'), contents);
  }
});
