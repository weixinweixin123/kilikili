import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { searchSuggestionQuery } from '../shared/search-suggestions.mjs';

const { createSearchSuggestions } = createRequire(import.meta.url)('../electron/search-suggestions.cjs');

test('link and identifier inputs never reach a suggestion provider', async () => {
  let calls = 0;
  const suggest = createSearchSuggestions({ fetch() { calls++; return Response.json(null); } });
  for (const input of [null, 'x', 'x'.repeat(81), '分享链接 https://v.douyin.com/abc', 'b23.tv/ABC',
    'BV1xx411c7mD', 'av1234', 'kilikili-netease:1', '艺\n术']) {
    assert.equal(searchSuggestionQuery(input), '');
    assert.deepEqual(await suggest('bilibili', input), []);
  }
  assert.equal(searchSuggestionQuery(' 周 '), '周');
  assert.equal(searchSuggestionQuery('  ac/dc '), 'ac/dc');
  assert.deepEqual(await suggest('douyin', '苏打绿'), []);
  assert.deepEqual(await suggest('__proto__', '苏打绿'), []);
  assert.equal(calls, 0);
});

test('providers return only bounded plain suggestions and use anonymous requests', async () => {
  const fixtures = new Map([
    ['s.search.bilibili.com', { code: 0, result: { tag: [
      { value: '苏打绿现场', name: '<em>苏打绿</em>现场' }, { value: '苏打绿现场' },
      { value: 'https://example.com/invalid' },
    ] } }],
    ['music.163.com', { code: 200, result: {
      artists: [{ name: '苏打绿', secret: 'ignore' }], order: ['artists', 'songs'],
      songs: [{ name: '小情歌', artists: [{ name: '苏打绿' }] }],
    } }],
    ['c.y.qq.com', { code: 0, data: {
      song: { itemlist: [{ name: '小情歌', singer: '苏打绿' }] },
      singer: { itemlist: [{ name: '苏打绿' }] },
    } }],
  ]);
  const suggest = createSearchSuggestions({ fetch(url, options) {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.ok([...url.searchParams.values()].includes('苏打'));
    return Response.json(fixtures.get(url.hostname));
  } });
  const song = { text: '小情歌', detail: '苏打绿', kind: 'song', query: '小情歌 苏打绿' };
  const artist = { text: '苏打绿', kind: 'artist' };
  assert.deepEqual(await suggest('bilibili', '苏打'), [{ text: '苏打绿现场', kind: 'keyword' }]);
  assert.deepEqual(await suggest('netease', '苏打'), [artist, song]);
  assert.deepEqual(await suggest('qqmusic', '苏打'), [song, artist]);
});

test('new lookups cancel older ones and a limited provider backs off independently', async () => {
  let currentTime = 0;
  const calls = [];
  let sendOld;
  const suggest = createSearchSuggestions({ now: () => currentTime, fetch(url, { signal }) {
    calls.push(url);
    if (url.searchParams.get('term') === '苏打') {
      assert.equal(signal.aborted, false);
      return new Promise(resolve => { sendOld = resolve; });
    }
    return url.hostname === 's.search.bilibili.com'
      ? new Response(null, { status: 429 })
      : Response.json({ code: 0, data: { singer: { itemlist: [{ name: '苏打绿' }] } } });
  } });
  const old = suggest('bilibili', '苏打');
  assert.deepEqual(await suggest('bilibili', '苏打绿'), []);
  sendOld(Response.json({ code: 0, result: { tag: [{ value: '苏打饼干' }] } }));
  assert.deepEqual(await old, []);
  assert.deepEqual(await suggest('bilibili', '苏打绿演唱会'), []);
  assert.equal(calls.length, 2);
  assert.deepEqual(await suggest('qqmusic', '苏打绿'), [{ text: '苏打绿', kind: 'artist' }]);
  currentTime += 60001;
  assert.deepEqual(await suggest('bilibili', '苏打绿演唱会'), []);
  assert.equal(calls.length, 4);
});
