import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createRecentStore } = require('../electron/recent-store.cjs');
const isBilibiliUrl = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'bilibili.com' || url.hostname.endsWith('.bilibili.com'));
  } catch { return false; }
};

test('recent history survives store recreation and validates stored links', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-recent-'));
  const file = path.join(directory, 'recent.json');
  try {
    const store = createRecentStore(file);
    assert.equal(await store.load(isBilibiliUrl), null);
    const saved = await store.save([
      { title: ' 晴天 ', url: 'https://www.bilibili.com/video/BV1xx411c7mD/' },
      { title: 'Duplicate', url: 'https://www.bilibili.com/video/BV1xx411c7mD/' },
      { title: 'Unsafe', url: 'https://example.com/video/1' },
      { title: '', url: 'https://www.bilibili.com/video/BV2xx411c7mD/' },
    ], isBilibiliUrl);
    assert.deepEqual(saved, [{ title: '晴天', url: 'https://www.bilibili.com/video/BV1xx411c7mD/' }]);

    const reopened = createRecentStore(file);
    assert.deepEqual(await reopened.load(isBilibiliUrl), saved);
    await reopened.save([], isBilibiliUrl);
    assert.deepEqual(await store.load(isBilibiliUrl), []);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('recent history keeps at most twelve valid tracks', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-recent-'));
  try {
    const store = createRecentStore(path.join(directory, 'recent.json'));
    const tracks = Array.from({ length: 14 }, (_, index) => ({
      title: `Track ${index}`,
      url: `https://www.bilibili.com/video/BV${index}xx411c7mD/`,
    }));
    assert.equal((await store.save(tracks, isBilibiliUrl)).length, 12);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('queued writes finish in order before shutdown flush', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-recent-'));
  try {
    const store = createRecentStore(path.join(directory, 'recent.json'));
    const writes = [];
    for (let index = 0; index < 20; index++) {
      writes.push(store.save([{
        title: `Track ${index}`,
        url: `https://www.bilibili.com/video/BV${index}/`,
      }], isBilibiliUrl));
    }
    await store.flush();
    await Promise.all(writes);
    assert.equal((await store.load(isBilibiliUrl))[0].title, 'Track 19');
    await store.save([], isBilibiliUrl);
    assert.deepEqual(await createRecentStore(path.join(directory, 'recent.json')).load(isBilibiliUrl), []);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
