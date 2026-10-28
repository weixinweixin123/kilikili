import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { canonicalVideoUrl, normalizeTrack } from '../shared/library.mjs';
const { createVideoMetadataService } = createRequire(import.meta.url)('../electron/video-metadata.cjs');
const id = 'BV1xx411c7mD';
const url = `https://www.bilibili.com/video/${id}/`;
const data = { bvid: id, aid: 1, title: '视频标题', owner: { name: '自动UP主' }, duration: 300,
  pic: 'https://i0.hdslb.com/a.jpg', pages: [{ page: 1, duration: 120 }, { page: 2, part: '第二首', duration: 180 }] };
const response = (data, code = 0) => ({ ok: true, json: async () => ({ code, data }) });
test('metadata requests use only the fixed API and cache concurrent canonical identities', async () => {
  const calls = [];
  const service = createVideoMetadataService({ canonicalVideoUrl, normalizeTrack, fetch: async (...args) => { calls.push(args); return response(data); } });
  const [a, b] = await Promise.all([service.get(url), service.get(`${url}?from=share`)]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], `https://api.bilibili.com/x/web-interface/view?bvid=${id}`);
  assert.equal(calls[0][1].redirect, 'error');
  assert.equal(a.artist, '自动UP主');
  assert.equal(a.duration, 120);
  assert.deepEqual(a, b);
  assert.equal((await service.get(`${url}?p=2`)).title, '第二首');
  assert.equal((await service.get(`${url}?p=2`)).duration, 180);
  for (const input of ['https://evil.test/', 'file:///secret', 'https://b23.tv/abc']) assert.equal(await service.get(input), null);
  assert.equal(calls.length, 2);
});
test('metadata failures missing parts mismatched ids and API errors return no fabricated metadata', async () => {
  for (const fetch of [async () => { throw new Error('offline'); }, async () => response(data, -404), async () => response({ ...data, bvid: 'BVxxxxxxxxxx' }), async () => ({ ok: false })]) {
    const service = createVideoMetadataService({ canonicalVideoUrl, normalizeTrack, fetch });
    assert.equal(await service.get(url), null);
  }
  const service = createVideoMetadataService({ canonicalVideoUrl, normalizeTrack, fetch: async () => response(data) });
  assert.equal(await service.get(`${url}?p=3`), null);
});
