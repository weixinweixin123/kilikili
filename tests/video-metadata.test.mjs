import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { canonicalVideoUrl, normalizeTrack } from '../shared/library.mjs';
const { createVideoMetadataService, createVideoAvailabilityService } = createRequire(import.meta.url)('../electron/video-metadata.cjs');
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
  assert.deepEqual(a.aliases, ['https://www.bilibili.com/video/av1/']);
  assert.equal(a.duration, 120);
  assert.deepEqual(a, b);
  assert.equal((await service.get(`${url}?p=2`)).title, '第二首');
  assert.equal((await service.get(`${url}?p=2`)).duration, 180);
  assert.deepEqual((await service.get(`${url}?p=2`)).aliases, ['https://www.bilibili.com/video/av1/?p=2']);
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

test('availability checks only confirmed not-found or verified missing parts as invalid', async () => {
  const check = body => createVideoAvailabilityService({ canonicalVideoUrl, delay: 0, fetch: async () => ({
    ok: true, json: async () => body,
  }) });
  const valid = { ...data, state: 0 };
  assert.deepEqual(await check({ code: 0, data: valid }).check(url), { status: 'valid', reason: 'available' });
  assert.deepEqual(await check({ code: -404 }).check(url), { status: 'invalid', reason: 'not-found' });
  assert.deepEqual(await check({ code: 0, data: valid }).check(`${url}?p=3`), { status: 'invalid', reason: 'missing-part' });
  for (const body of [
    { code: -101 }, { code: -403 }, { code: -62002 }, { code: -500 }, {},
    { code: 0, data: { ...valid, bvid: 'BVxxxxxxxxxx' } },
    { code: 0, data: { ...valid, state: -4 } },
    { code: 0, data: { ...valid, state: undefined } },
    { code: 0, data: { ...valid, pages: undefined } },
    { code: 0, data: { ...valid, pages: [] } },
    { code: 0, data: { ...valid, pages: [{ page: '1' }] } },
  ]) assert.equal((await check(body).check(url)).status, 'unknown', JSON.stringify(body));
  for (const code of [-412, -799, -352]) assert.deepEqual(await check({ code }).check(url), { status: 'unknown', reason: 'rate-limited' });
});

test('availability uses authenticated fixed endpoint and fresh serialized checks without stale caching', async () => {
  const calls = [];
  let result = response({ ...data, state: 0 });
  const service = createVideoAvailabilityService({ canonicalVideoUrl, delay: 0, fetch: async (...args) => { calls.push(args); return result; } });
  await Promise.all([service.check(url), service.check(`${url}?from=share`)]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], `https://api.bilibili.com/x/web-interface/view?bvid=${id}`);
  assert.equal(calls[0][1].credentials, 'include');
  assert.equal(calls[0][1].redirect, 'error');
  assert.ok(calls[0][1].signal instanceof AbortSignal);
  result = response(null, -404);
  assert.equal((await service.check(url)).status, 'invalid');
  assert.equal(calls.length, 2);
  await service.check('https://www.bilibili.com/video/av1/');
  assert.equal(calls.at(-1)[0], 'https://api.bilibili.com/x/web-interface/view?aid=1');
  for (const value of ['file:///secret', 'https://evil.test/', 'https://api.bilibili.com/', 'kilikili-local:test', null]) {
    assert.equal((await service.check(value)).status, 'unknown');
  }
  assert.equal(calls.length, 3);
});

test('availability preserves songs on network, HTTP, redirects and malformed response failures', async () => {
  for (const fetch of [
    async () => { throw new Error('offline or redirect'); },
    async () => ({ ok: false, status: 404 }),
    async () => ({ ok: false, status: 500 }),
    async () => ({ ok: true, json: async () => { throw new Error('not JSON'); } }),
  ]) {
    const service = createVideoAvailabilityService({ canonicalVideoUrl, delay: 0, fetch });
    assert.deepEqual(await service.check(url), { status: 'unknown', reason: 'network' });
  }
  const service = createVideoAvailabilityService({ canonicalVideoUrl, delay: 0, fetch: async () => ({ ok: false, status: 429 }) });
  assert.deepEqual(await service.check(url), { status: 'unknown', reason: 'rate-limited' });
});
