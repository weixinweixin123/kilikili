import test from 'node:test';
import assert from 'node:assert/strict';
import { createMetadataPageCache } from '../shared/metadata-page-cache.mjs';

test('metadata cache retains stale data for immediate display and bounds least-recently-used pages', async () => {
  let now = 0;
  const cache = createMetadataPageCache({ maxPages: 2, ttlMs: 100, now: () => now });
  await cache.load('one', async () => ['first']);
  await cache.load('two', async () => ['second']);
  assert.deepEqual(cache.peek('one'), { value: ['first'], fresh: true });
  await cache.load('three', async () => ['third']);
  assert.equal(cache.peek('two'), undefined);
  now = 100;
  assert.deepEqual(cache.peek('one'), { value: ['first'], fresh: false });
  await cache.load('one', async () => ['updated']);
  assert.deepEqual(cache.peek('one'), { value: ['updated'], fresh: true });
});

test('metadata cache shares in-flight work but retries failures without losing cached rows', async () => {
  const cache = createMetadataPageCache({});
  let finish, calls = 0;
  const loader = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const first = cache.load('page', loader), second = cache.load('page', loader);
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(calls, 1);
  finish(['song']);
  await first;
  await assert.rejects(cache.load('page', async () => { throw new Error('offline'); }), /offline/);
  assert.deepEqual(cache.peek('page').value, ['song']);
  await cache.load('page', async () => ['retry']);
  assert.deepEqual(cache.peek('page').value, ['retry']);
});

test('clearing account metadata prevents late old-account requests from refilling or clearing new work', async () => {
  const cache = createMetadataPageCache({});
  let oldFinish, newFinish;
  const old = cache.load('page', () => new Promise(resolve => { oldFinish = resolve; }));
  await Promise.resolve();
  cache.clear();
  const next = cache.load('page', () => new Promise(resolve => { newFinish = resolve; }));
  await Promise.resolve();
  oldFinish(['private old account']);
  await old;
  assert.equal(cache.peek('page'), undefined);
  assert.equal(cache.load('page', async () => []), next);
  newFinish(['new account']);
  await next;
  assert.deepEqual(cache.peek('page').value, ['new account']);
});

test('background updates seed fresh rows without an old pending response overwriting them or clearing other pages', async () => {
  const cache = createMetadataPageCache({});
  let finish;
  await cache.load('other', async () => ['retained']);
  const old = cache.load('page', () => new Promise(resolve => { finish = resolve; }));
  await Promise.resolve();
  cache.set('page', ['background update']);
  finish(['outdated']);
  await old;
  assert.deepEqual(cache.peek('page'), { value: ['background update'], fresh: true });
  assert.deepEqual(cache.peek('other').value, ['retained']);
  await assert.rejects(cache.load('page', async () => { throw new Error('offline'); }));
  assert.deepEqual(cache.peek('page').value, ['background update']);
});
