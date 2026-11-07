import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { canonicalVideoUrl, videoCover } from '../shared/library.mjs';
const { createVideoCommentsService } = createRequire(import.meta.url)('../electron/video-comments.cjs');
const url = 'https://www.bilibili.com/video/BV1xx411c7mD/';
const comment = (id = '9007199254740993123') => ({
  rpid_str: id, member: { uname: '听歌的人', avatar: 'http://i0.hdslb.com/avatar.jpg' },
  content: { message: '好听[喜欢]\n<script>alert(1)</script>', emote: {
    '[喜欢]': { url: 'https://i0.hdslb.com/emote.png' }, '[不安全]': { url: 'https://evil.test/track.png' },
  } }, like: 12, ctime: 1700000000, rcount: 24, replies: [],
});
const ok = data => ({ ok: true, json: async () => ({ code: 0, data }) });
const mainPage = (items = [comment()], mode = 3, next = 2) => ({
  cursor: { mode, next, is_end: false, all_count: 64 }, replies: items,
});
function fixture(reply = async () => ok(mainPage())) {
  const calls = [];
  let clock = 0;
  const service = createVideoCommentsService({ canonicalVideoUrl, videoCover, now: () => clock,
    fetch: async (url, options) => {
      const endpoint = new URL(url);
      calls.push({ endpoint, options });
      return endpoint.pathname === '/x/web-interface/view'
        ? ok({ aid: 170001, bvid: 'BV1xx411c7mD' }) : reply(endpoint);
    } });
  return { service, calls, advance: value => { clock += value; } };
}
test('comments reuse authenticated fixed-host requests, canonical parts and concurrent cache', async () => {
  const { service, calls, advance } = fixture();
  const request = { url, sort: 'hot', page: 1 };
  const [first, second] = await Promise.all([service.get(request), service.get({ ...request, url: `${url}?p=2&from=share` })]);
  assert.deepEqual(first, second);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].endpoint.href, 'https://api.bilibili.com/x/web-interface/view?bvid=BV1xx411c7mD');
  assert.equal(calls[1].endpoint.pathname, '/x/v2/reply/main');
  assert.equal(calls[1].endpoint.searchParams.get('mode'), '3');
  assert.equal(calls[1].endpoint.searchParams.get('oid'), '170001');
  for (const { options, endpoint } of calls) {
    assert.equal(endpoint.hostname, 'api.bilibili.com');
    assert.equal(options.credentials, 'include');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
  }
  await service.get(request);
  assert.equal(calls.length, 2);
  await service.get({ ...request, refresh: true });
  assert.equal(calls.length, 3, 'refresh bypasses page cache');
  advance(31000);
  await service.get(request);
  assert.equal(calls.length, 4, 'pages expire without repeating aid resolution');
});
test('comments preserve string IDs, plain text, safe image allowlists and pinned deduplication', async () => {
  const pinned = { ...comment(), replies: Array.from({ length: 5 }, (_, i) => comment(String(i + 1))) };
  const { service } = fixture(async () => ok({ ...mainPage([pinned, comment('2'), { rpid: 1 }]), upper: { top: pinned } }));
  const result = await service.get({ url });
  assert.equal(result.items.length, 2);
  const first = result.items[0];
  assert.equal(first.id, '9007199254740993123');
  assert.equal(first.pinned, true);
  assert.equal(first.avatar, 'https://i0.hdslb.com/avatar.jpg');
  assert.equal(first.message, '好听[喜欢]\n<script>alert(1)</script>');
  assert.deepEqual(first.emotes, [{ text: '[喜欢]', url: 'https://i0.hdslb.com/emote.png' }]);
  assert.equal(first.replies.length, 3);
  assert.equal(first.replies[0].replies.length, 0);
});
test('latest comments use verified time ordering and opaque next cursor, not legacy sort', async () => {
  const { service, calls } = fixture(async endpoint => ok(mainPage([comment()], Number(endpoint.searchParams.get('mode')), 160591)));
  const first = await service.get({ url, sort: 'new', page: 1 });
  assert.equal(first.nextCursor, 160591);
  assert.equal(first.hasMore, true);
  await service.get({ url, sort: 'new', page: 2, cursor: first.nextCursor });
  assert.equal(calls.at(-1).endpoint.searchParams.get('mode'), '2');
  assert.equal(calls.at(-1).endpoint.searchParams.get('next'), '160591');
  assert.equal(calls.at(-1).endpoint.searchParams.has('sort'), false);
});
test('nested replies validate root strings and use independent numbered pagination', async () => {
  const { service, calls } = fixture(async () => ok({ page: { num: 2, size: 20, count: 45 }, replies: [comment('12')] }));
  const result = await service.get({ url, root: '9007199254740993123', page: 2 });
  assert.equal(calls.at(-1).endpoint.pathname, '/x/v2/reply/reply');
  assert.equal(calls.at(-1).endpoint.searchParams.get('root'), '9007199254740993123');
  assert.equal(calls.at(-1).endpoint.searchParams.get('pn'), '2');
  assert.equal(result.hasMore, true);
});
test('invalid comment inputs never reach network', async () => {
  const { service, calls } = fixture();
  for (const input of [
    undefined, { url: 'file:///secret' }, { url: 'https://evil.test/video/av1/' }, { url: 'kilikili-local:abc' },
    { url, page: 0 }, { url, page: '2' }, { url, page: 10001 }, { url, sort: 'invalid' },
    { url, root: '' }, { url, root: '1&oid=2' }, { url, root: 9007199254740992 }, { url, cursor: -1 }, { url, cursor: Infinity },
  ]) await assert.rejects(service.get(input), /无效/);
  assert.equal(calls.length, 0);
});
test('aid identity mismatch never queries unrelated comments and AV URLs resolve safely', async () => {
  const calls = [];
  const service = createVideoCommentsService({ canonicalVideoUrl, videoCover, fetch: async endpoint => {
    calls.push(endpoint);
    return ok({ aid: 170001, bvid: 'BVxxxxxxxxxx' });
  } });
  await assert.rejects(service.get({ url }), /无法确认/);
  assert.equal(calls.length, 1);
  const { service: avService, calls: avCalls } = fixture();
  await avService.get({ url: 'https://www.bilibili.com/video/av170001/' });
  assert.equal(avCalls[0].endpoint.searchParams.get('aid'), '170001');
});
test('restrictions, closed comments, malformed pagination and empty comments are distinct', async () => {
  for (const [body, expected] of [
    [{ code: 12002 }, /已关闭/], [{ code: -101 }, /登录/], [{ code: -352 }, /限制/],
    [{ code: -404 }, /暂时无法/], [{ code: 0, data: { page: { num: 0, size: 0 } } }, /暂时未返回/],
    [{ code: 0, data: mainPage([], 2) }, /暂时未返回/],
  ]) {
    const { service } = fixture(async () => ({ ok: true, json: async () => body }));
    await assert.rejects(service.get({ url }), expected);
  }
  const { service } = fixture(async () => ok({ cursor: { mode: 3, next: 0, is_end: true, all_count: 0 }, replies: null }));
  assert.deepEqual(await service.get({ url }), { items: [], total: 0, page: 1, hasMore: false, nextCursor: 0 });
});
test('failed requests can retry, network failures do not create unhandled rejections or cached errors', async () => {
  let failed = true;
  const { service } = fixture(async () => {
    if (failed) throw new TypeError('fetch failed');
    return ok(mainPage());
  });
  await assert.rejects(service.get({ url }), /检查网络/);
  failed = false;
  assert.equal((await service.get({ url })).items.length, 1);
  for (const status of [412, 429, 500]) {
    const { service } = fixture(async () => ({ ok: false, status }));
    await assert.rejects(service.get({ url }), status === 500 ? /检查网络/ : /过于频繁/);
  }
});
