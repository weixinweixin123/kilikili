import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { prepareLyrics, activeLyricIndex } from '../shared/lyrics.mjs';
const require = createRequire(import.meta.url);
const { createNeteaseService } = require('../electron/netease.cjs');
const ok = body => ({ body: { code: 200, ...body } });
const url = 'kilikili-netease:186016';
const comment = (id, time = 1700000000123) => ({ commentId: id, time, content: '网易云评论 <script>literal</script>',
  user: { nickname: '听歌的人', avatarUrl: 'http://p1.music.126.net/avatar.jpg' }, likedCount: 12 });
function fixture(overrides = {}) {
  const calls = [];
  const api = new Proxy(overrides, { get: (target, name) => async input => {
    calls.push({ name, input });
    return target[name] ? target[name](input) : ok({});
  } });
  return { service: createNeteaseService({ api, auth: { load: async () => 'MUSIC_U=private',
    save: async () => {}, flush: async () => {} }, timeout: 1000 }), calls };
}
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('LRC library parses repeated timestamps, offsets, millisecond translations and duplicate lines', () => {
  const { lines } = prepareLyrics({
    original: '[ti:歌曲]\n[offset:500]\n[00:01.25][00:05.000]第一句\n[00:01.250]第二声部\n[00:01.250]第一句\n[00:08.123]末句',
    translation: '[offset:500]\n[00:01.250]First line\n[00:08.123]Last line',
    romanized: '[offset:500]\n[00:01.250]di yi ju',
  });
  assert.deepEqual(lines.map(line => line.time), [1.75, 5.5, 8.623]);
  assert.equal(lines[0].text, '第一句\n第二声部');
  assert.equal(lines[0].translation, 'First line');
  assert.equal(lines[0].romanized, 'di yi ju');
  assert.equal(activeLyricIndex(lines, 0), -1);
  assert.equal(activeLyricIndex(lines, 1.75), 0);
  assert.equal(activeLyricIndex(lines, 7), 1);
  assert.equal(activeLyricIndex(lines, 999), 2);
  assert.equal(activeLyricIndex([], 999), -1);
  assert.equal(prepareLyrics({ original: '[ar:artist]\n没有时间标签的歌词\n第二行', translation: '', romanized: '' }).plain,
    '没有时间标签的歌词\n第二行');
});
test('lyrics return only bounded content, deduplicate requests, cache and force refresh independently', async () => {
  const gate = deferred();
  let loads = 0;
  const { service, calls } = fixture({ lyric: async () => {
    loads++; await gate.promise;
    return ok({ lrc: { lyric: '[00:01.00]歌词' }, tlyric: { lyric: '[00:01.00]Lyrics' }, cookie: 'private' });
  } });
  const first = service.lyrics(url), second = service.lyrics(url);
  gate.resolve();
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(a, b);
  assert.deepEqual(a, { original: '[00:01.00]歌词', translation: '[00:01.00]Lyrics', romanized: '', instrumental: false });
  assert.equal(loads, 1);
  assert.equal(calls[0].input.id, '186016');
  assert.equal(calls[0].input.cookie, 'MUSIC_U=private');
  await service.lyrics(url);
  assert.equal(loads, 1);
  await service.lyrics(url, true);
  assert.equal(loads, 2);
  const instrumental = fixture({ lyric: () => ok({ nolyric: true }) });
  assert.equal((await instrumental.service.lyrics(url)).instrumental, true);
  const huge = fixture({ lyric: () => ok({ lrc: { lyric: 'x'.repeat(200001) } }) });
  await assert.rejects(huge.service.lyrics(url), /数据异常/);
});
test('content rejects forged song identities, malformed pages, roots and cursors without network access', async () => {
  const { service, calls } = fixture();
  for (const bad of ['186016', 'kilikili-netease:01', 'https://music.163.com.evil.test/song?id=1', 'file:///music.mp3']) {
    await assert.rejects(service.lyrics(bad), /无效/);
    await assert.rejects(service.comments({ url: bad }), /无效/);
  }
  for (const input of [{ page: 0 }, { page: 1.5 }, { sort: 'all' }, { cursor: -1 }, { cursor: '123' }, { root: '1;eval' },
    { root: 9007199254740992 }, { page: 2, sort: 'new' }, { root: '123', page: 2 }, { refresh: 'true' }]) {
    await assert.rejects(service.comments({ url, ...input }), /无效/);
  }
  await assert.rejects(service.lyrics(url, 'true'), /无效/);
  assert.equal(calls.length, 0);
});
test('NetEase comments normalize exact IDs, avatars, previews, hot/latest pagination and reply time cursors', async () => {
  const bigId = '9007199254740993123';
  const { service, calls } = fixture({
    comment_new: () => ok({ data: { totalCount: 120, hasMore: true, comments: [
      { ...comment(bigId), replyCount: 32, showFloorComment: { comments: [comment('2')] } },
      comment(bigId), { ...comment('3', 1700000000000), user: { avatarUrl: 'https://evil.test/a' } }, comment(9007199254740992),
    ] } }),
    comment_floor: () => ok({ data: { comments: [comment('4')], totalCount: 32, hasMore: true, time: 1700000000123 } }),
  });
  const hot = await service.comments({ url, page: 1, sort: 'hot' });
  assert.deepEqual(hot.items.map(item => item.id), [bigId, '3']);
  assert.equal(hot.items[0].created, 1700000000);
  assert.equal(hot.items[0].avatar, 'https://p1.music.126.net/avatar.jpg');
  assert.equal(hot.items[1].avatar, '');
  assert.equal(hot.items[0].replies[0].id, '2');
  assert.equal(hot.items[0].replyCount, 32);
  assert.equal(hot.hasMore, true);
  assert.equal(hot.nextCursor, 1700000000123);
  assert.equal(calls[0].input.type, 0);
  assert.equal(calls[0].input.sortType, 2);
  const latest = await service.comments({ url, page: 1, sort: 'new' });
  await service.comments({ url, page: 2, sort: 'new', cursor: latest.nextCursor });
  assert.equal(calls.at(-1).input.sortType, 3);
  assert.equal(calls.at(-1).input.cursor, latest.nextCursor);
  const reply = await service.comments({ url, page: 1, sort: 'hot', root: bigId });
  assert.equal(calls.at(-1).input.parentCommentId, bigId);
  assert.equal(calls.at(-1).input.time, -1);
  await service.comments({ url, page: 2, sort: 'hot', root: bigId, cursor: reply.nextCursor });
  assert.equal(calls.at(-1).input.time, 1700000000123);
  const before = calls.length;
  await service.comments({ url, page: 1, sort: 'hot' });
  assert.equal(calls.length, before, 'same page cached');
  await service.comments({ url, page: 1, sort: 'hot', refresh: true });
  assert.equal(calls.length, before + 1);
  assert.ok(!JSON.stringify(hot).includes('MUSIC_U'));
});
test('missing/unchanged reply cursors cannot make an infinite next-page loop; malformed and failed responses retry', async () => {
  const { service } = fixture({ comment_floor: () => ok({ data: { comments: [comment('1')], totalCount: 100, hasMore: true, time: 7 } }) });
  const result = await service.comments({ url, root: '123', page: 2, cursor: 7 });
  assert.equal(result.hasMore, false);
  let failures = true;
  const { service: retry, calls } = fixture({ comment_new: () => {
    if (failures) throw new Error('MUSIC_U=private');
    return ok({ data: { hasMore: false, totalCount: 0, comments: [] } });
  } });
  await assert.rejects(retry.comments({ url }), error => /网易云/.test(error.message) && !error.message.includes('private'));
  failures = false;
  assert.equal((await retry.comments({ url })).items.length, 0);
  assert.equal(calls.length, 2);
  await assert.rejects(fixture({ comment_new: () => ok({ data: {} }) }).service.comments({ url }), /未返回评论/);
});
test('logout and account changes clear content cache and reject late responses', async () => {
  const gate = deferred(), entered = deferred();
  const { service, calls } = fixture({ lyric: async () => { entered.resolve(); await gate.promise; return ok({ lrc: { lyric: 'old' } }); },
    comment_new: () => ok({ data: { hasMore: false, totalCount: 0, comments: [] } }),
    login_status: () => ok({ data: { profile: { userId: 42 } } }),
  });
  await service.comments({ url });
  const pending = service.lyrics(url);
  await entered.promise;
  await service.logout();
  gate.resolve();
  await assert.rejects(pending, /账号已变更/);
  await service.lyrics(url);
  assert.equal(calls.filter(call => call.name === 'lyric').length, 2);
  await service.comments({ url });
  assert.equal(calls.filter(call => call.name === 'comment_new').length, 2);
  await service.account();
  await service.comments({ url });
  assert.equal(calls.filter(call => call.name === 'comment_new').length, 3);
});
