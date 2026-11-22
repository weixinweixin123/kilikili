import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshNeteaseCollections } from '../shared/netease-directory.mjs';

const result = (page, hasMore = false) => ({ page, hasMore, items: [{ id: String(page), name: `Page ${page}` }] });
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test('default sidebar refresh reads only the visible page, even if unseen later pages are unavailable', async () => {
  const calls = [];
  const snapshot = await refreshNeteaseCollections(async page => {
    calls.push(page);
    if (page !== 1) throw new Error('Later page offline');
    return result(page, true);
  });
  assert.deepEqual(calls, [1]);
  assert.deepEqual(snapshot, { current: result(1, true), directory: null });
});

test('selected playlists use one full directory read and reuse its visible page', async () => {
  const calls = [];
  const snapshot = await refreshNeteaseCollections(async page => {
    calls.push(page); return result(page, page < 3);
  }, { all: true, page: 2 });
  assert.deepEqual(calls, [1, 2, 3]);
  assert.deepEqual(snapshot.current, result(2, true));
  assert.deepEqual(snapshot.directory.map(item => item.id), ['1', '2', '3']);
  const smaller = await refreshNeteaseCollections(async page => result(page), { all: true, page: 9 });
  assert.equal(smaller.current.page, 1);
});

test('manual recovery supersedes an earlier failed post-write read', async () => {
  const old = deferred(); let revision = 1;
  const earlier = refreshNeteaseCollections(() => old.promise, { isCurrent: () => revision === 1 });
  revision++;
  const recovered = await refreshNeteaseCollections(async page => result(page), { isCurrent: () => revision === 2 });
  assert.deepEqual(recovered.current, result(1));
  old.reject(new Error('Old network failure'));
  assert.equal(await earlier, null, 'late failure cannot overwrite recovered UI or restore its old error');
});

test('account changes cancel full-directory pagination and late successes', async () => {
  const first = deferred(); let active = true, calls = 0;
  const pending = refreshNeteaseCollections(() => { calls++; return first.promise; }, { all: true, isCurrent: () => active });
  active = false; first.resolve(result(1, true));
  assert.equal(await pending, null); assert.equal(calls, 1);
  assert.equal(await refreshNeteaseCollections(() => { throw new Error('must not fetch'); }, { isCurrent: () => false }), null);
});

test('a failed full read leaves the last complete snapshot available for retry', async () => {
  const previous = { current: result(1), directory: [{ id: 'old' }] };
  let displayed = previous;
  await assert.rejects(async () => {
    const refreshed = await refreshNeteaseCollections(async page => {
      if (page === 2) throw new Error('offline');
      return result(1, true);
    }, { all: true });
    if (refreshed) displayed = refreshed;
  }, /offline/);
  assert.strictEqual(displayed, previous);
  const recovered = await refreshNeteaseCollections(async page => result(page, page < 2), { all: true });
  assert.equal(recovered.directory.length, 2);
});
