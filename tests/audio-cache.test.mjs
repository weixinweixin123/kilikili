import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, readdir, writeFile, rm, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalVideoUrl } from '../shared/library.mjs';
const require = createRequire(import.meta.url);
const { createAudioCache } = require('../electron/audio-cache.cjs');
const MB = 1024 * 1024;
const url = index => `https://www.bilibili.com/video/av${index}/`;
async function fixture(options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'kilikili-cache-test-'));
  const downloads = [];
  let time = 0;
  const transfer = {
    async resolve(url, task) {
      downloads.push(url);
      if (options.resolve) await options.resolve(url, task);
      return { urls: [url] };
    },
    async save(audio, destination, task) {
      task.controller.signal.throwIfAborted();
      const bytes = await options.sizeFor?.(audio.urls[0], task) ?? options.bytes ?? 20;
      await writeFile(destination, Buffer.alloc(bytes, audio.urls[0].length));
    },
  };
  const make = () => createAudioCache({ directory, canonicalVideoUrl, transfer, limitBytes: options.limitBytes ?? 60, now: () => ++time, shouldSkip: options.shouldSkip });
  const service = make();
  return { directory, downloads, service, make,
    async close() { await service.dispose(); await rm(directory, { recursive: true, force: true }); } };
}
async function idle(service) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (!(await service.stats()).active) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('cache did not become idle');
}

test('canonical cache hits deduplicate downloads, preserve part identity and survive restart', async () => {
  const f = await fixture();
  try {
    f.service.plan([`${url(1)}?t=4`, url(1)]);
    await idle(f.service);
    assert.equal(f.downloads.length, 1);
    const first = await f.service.acquire(url(1));
    assert.ok(first.endsWith('.m4a'));
    f.service.plan([url(1), `${url(1)}?p=2`]);
    await idle(f.service);
    assert.equal(f.downloads.length, 2);
    assert.notEqual(await f.service.acquire(`${url(1)}?p=2`), first);
    await f.service.dispose();
    const restored = f.make();
    try {
      assert.equal((await restored.stats()).count, 2);
      assert.equal(await restored.acquire(url(1)), first);
    } finally { await restored.dispose(); }
  } finally { await f.close(); }
});

test('LRU eviction respects recently used and currently pinned songs', async () => {
  const f = await fixture();
  try {
    f.service.plan([url(1), url(2)]);
    await idle(f.service);
    await f.service.acquire(url(1));
    f.service.plan([url(3), url(4)]);
    await idle(f.service);
    assert.equal((await f.service.stats()).bytes, 60);
    assert.equal(await f.service.acquire(url(2)), null);
    assert.ok(await f.service.acquire(url(1)));
    assert.ok(await f.service.acquire(url(4)));
  } finally { await f.close(); }
});

test('changing the cache limit trims oldest files, preserves playback and persists across clear and restart', async () => {
  const f = await fixture({ bytes: 2 * MB, limitBytes: 8 * MB });
  try {
    f.service.plan([url(1), url(2)]);
    await idle(f.service);
    f.service.plan([url(3)]);
    await idle(f.service);
    await assert.rejects(f.service.setLimitMb(0), /缓存上限/);
    await assert.rejects(f.service.setLimitMb(2.5), /缓存上限/);
    assert.equal((await f.service.stats()).limitBytes, 8 * MB);
    const playing = await f.service.acquire(url(2));
    assert.equal((await f.service.setLimitMb(4)).bytes, 4 * MB);
    assert.equal(await f.service.acquire(url(1)), null);
    const reduced = await f.service.setLimitMb(1);
    assert.deepEqual(reduced, { bytes: 2 * MB, count: 1, limitBytes: MB, active: '' });
    assert.equal((await stat(playing)).size, 2 * MB);
    await f.service.release();
    assert.equal((await f.service.clear()).limitBytes, MB);
    await assert.rejects(stat(playing), { code: 'ENOENT' });
    await f.service.dispose();
    const restored = f.make();
    try { assert.deepEqual(await restored.stats(), { bytes: 0, count: 0, limitBytes: MB, active: '' }); }
    finally { await restored.dispose(); }
  } finally { await f.close(); }
});

test('lowering the limit during a transfer drops an oversized result without evicting valid cached audio', async () => {
  let finishTransfer, signalStarted;
  const started = new Promise(resolve => { signalStarted = resolve; });
  const transferMayFinish = new Promise(resolve => { finishTransfer = resolve; });
  let transferLimit;
  const f = await fixture({ bytes: MB, limitBytes: 4 * MB, sizeFor: async (input, task) => {
    if (input !== url(2)) return;
    transferLimit = task.limitBytes;
    signalStarted();
    await transferMayFinish;
    return 2 * MB;
  } });
  try {
    f.service.plan([url(1)]);
    await idle(f.service);
    f.service.plan([url(2)]);
    await started;
    assert.equal(transferLimit, 4 * MB);
    await f.service.setLimitMb(1);
    finishTransfer();
    await idle(f.service);
    assert.ok(await f.service.acquire(url(1)));
    assert.equal(await f.service.acquire(url(2)), null);
  } finally { finishTransfer(); await f.close(); }
});

test('clear preserves playing file, rejects new work during clear and removes file after release', async () => {
  const f = await fixture();
  try {
    f.service.plan([url(1), url(2)]);
    await idle(f.service);
    const playing = await f.service.acquire(url(1));
    const clearing = f.service.clear();
    f.service.plan([url(3)]);
    assert.equal((await clearing).count, 1);
    assert.equal((await readFile(playing)).length, 20);
    assert.equal(await f.service.acquire(url(1)), null, 'cleared active entry is not reused');
    await f.service.release();
    assert.equal((await f.service.stats()).count, 0);
    assert.deepEqual(await readdir(f.directory), ['index.json']);
  } finally { await f.close(); }
});

test('obsolete prefetch and clearing abort in-flight transfers without adding a cache hit', async () => {
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const f = await fixture({ resolve: async (input, task) => {
    if (input !== url(1)) return;
    started();
    await new Promise((resolve, reject) => task.controller.signal.addEventListener('abort', () =>
      reject(new DOMException('Aborted', 'AbortError')), { once: true }));
  } });
  try {
    f.service.plan([url(1)]);
    await ready;
    f.service.plan([url(2)]);
    await idle(f.service);
    assert.equal(await f.service.acquire(url(1)), null);
    assert.ok(await f.service.acquire(url(2)));
    assert.equal((await f.service.clear()).count, 1);
    await f.service.release();
    assert.equal((await f.service.stats()).count, 0);
  } finally { await f.close(); }
});

test('missing and corrupt entries fall back, invalidation removes stale file and permits fresh download', async () => {
  const f = await fixture();
  try {
    f.service.plan([url(1)]);
    await idle(f.service);
    const file = await f.service.acquire(url(1));
    await f.service.invalidate(url(1));
    assert.equal(await f.service.acquire(url(1)), null);
    await f.service.release();
    f.service.plan([url(1)]);
    await idle(f.service);
    assert.ok(await f.service.acquire(url(1)));
    await writeFile(file, 'truncated');
    assert.equal(await f.service.acquire(url(1)), null);
  } finally { await f.close(); }
});

test('startup drops invalid index entries and partial or orphan cache files, not unrelated files', async () => {
  const f = await fixture();
  try {
    await f.service.stats();
    await f.service.dispose();
    await writeFile(path.join(f.directory, 'index.json'), JSON.stringify({ entries: [
      { url: 'file:///secret', used: 1, bytes: 20 }, { url: url(1), used: 2, bytes: 20 },
    ] }));
    await writeFile(path.join(f.directory, `${'a'.repeat(64)}.m4a.task.part`), 'partial');
    await writeFile(path.join(f.directory, `${'b'.repeat(64)}.m4a`), 'orphan');
    await writeFile(path.join(f.directory, 'untouched.txt'), 'user file');
    const restored = f.make();
    try {
      assert.equal((await restored.stats()).count, 0);
      assert.deepEqual((await readdir(f.directory)).sort(), ['index.json', 'untouched.txt']);
    } finally { await restored.dispose(); }
  } finally { await f.close(); }
});

test('failed resolutions are suppressed temporarily and never block another song', async () => {
  const f = await fixture({ resolve: async input => { if (input === url(1)) throw new Error('restricted'); } });
  try {
    f.service.plan([url(1), url(2)]);
    await idle(f.service);
    f.service.plan([url(1), url(2)]);
    await idle(f.service);
    assert.equal(f.downloads.filter(input => input === url(1)).length, 1);
    assert.ok(await f.service.acquire(url(2)));
  } finally { await f.close(); }
});

test('clear intent survives shutdown while the active entry is still pinned', async () => {
  const f = await fixture();
  try {
    f.service.plan([url(1)]);
    await idle(f.service);
    await f.service.acquire(url(1));
    await f.service.clear();
    await f.service.dispose();
    const restored = f.make();
    try {
      assert.equal((await restored.stats()).count, 0);
      assert.deepEqual(await readdir(f.directory), ['index.json']);
    } finally { await restored.dispose(); }
  } finally { await f.close(); }
});

test('finishing a cached-to-cached transition removes a previously cleared playing file', async () => {
  const f = await fixture();
  try {
    f.service.plan([url(1)]);
    await idle(f.service);
    const first = await f.service.acquire(url(1));
    await f.service.clear();
    f.service.plan([url(2)]);
    await idle(f.service);
    assert.ok(await f.service.acquire(url(2)));
    await f.service.sweep();
    assert.equal((await f.service.stats()).count, 1);
    await assert.rejects(readFile(first), { code: 'ENOENT' });
  } finally { await f.close(); }
});

test('managed downloads skip cache requests and completion aborts redundant in-flight prefetch', async () => {
  const downloaded = new Set([url(1)]);
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const f = await fixture({ shouldSkip: async input => downloaded.has(input), resolve: async (input, task) => {
    if (input !== url(2)) return;
    started();
    await new Promise((resolve, reject) => task.controller.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  } });
  try {
    f.service.plan([url(1), url(2)]);
    await ready;
    assert.deepEqual(f.downloads, [url(2)]);
    downloaded.add(url(2));
    f.service.exclude([...downloaded]);
    await idle(f.service);
    assert.equal((await f.service.stats()).count, 0);
    f.service.plan([url(2), url(3)]);
    await idle(f.service);
    assert.deepEqual(f.downloads, [url(2), url(3)]);
  } finally { await f.close(); }
});

test('no-op releases, sweeps and absent invalidations do not rewrite the cache index', async () => {
  const f = await fixture();
  try {
    f.service.plan([url(1)]);
    await idle(f.service);
    await f.service.acquire(url(1));
    const index = path.join(f.directory, 'index.json');
    await utimes(index, 1000, 1000);
    const before = await stat(index);
    await f.service.sweep();
    await f.service.release();
    await f.service.release();
    await f.service.invalidate(url(999));
    assert.equal((await stat(index)).mtimeMs, before.mtimeMs);
    await f.service.invalidate(url(1));
    assert.notEqual((await stat(index)).mtimeMs, before.mtimeMs, 'real eviction still persists');
    assert.equal(JSON.parse(await readFile(index, 'utf8')).entries.length, 0);
  } finally { await f.close(); }
});

test('invalidating a pinned file persists discard before any later release', async () => {
  const f = await fixture();
  try {
    f.service.plan([url(1)]);
    await idle(f.service);
    const playing = await f.service.acquire(url(1));
    await f.service.invalidate(url(1));
    const index = path.join(f.directory, 'index.json');
    assert.equal(JSON.parse(await readFile(index, 'utf8')).entries[0].discard, true);
    await f.service.sweep();
    assert.equal((await readFile(playing)).length, 20);
    await f.service.release();
    assert.equal(JSON.parse(await readFile(index, 'utf8')).entries.length, 0);
    await assert.rejects(readFile(playing), { code: 'ENOENT' });
  } finally { await f.close(); }
});
