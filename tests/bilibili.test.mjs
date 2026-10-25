import test from 'node:test';
import assert from 'node:assert/strict';
import { isBilibiliUrl, sourceUrl, songQuery, rankLyrics, formatTime } from '../shared/bilibili.mjs';
import { Lrc, Runner } from 'lrc-kit';

test('accepts Bilibili and short links, rejects impostors and unsafe schemes', () => {
  for (const url of ['https://www.bilibili.com/video/BV1xx411c7mD/', 'https://search.bilibili.com/all', 'https://b23.tv/hello']) assert.equal(isBilibiliUrl(url), true);
  for (const url of ['http://bilibili.com', 'file:///C:/secret', 'javascript:alert(1)', 'https://bilibili.com.evil.test', 'https://evilbilibili.com', 'https://user@bilibili.com', 'https://bilibili.com:9999/']) assert.equal(isBilibiliUrl(url), false);
});

test('search adds accompaniment keywords, preserves direct video links', () => {
  assert.equal(new URL(sourceUrl('晴天')).searchParams.get('keyword'), '晴天 伴奏 动态歌词');
  assert.equal(new URL(sourceUrl('晴天 伴奏')).searchParams.get('keyword'), '晴天 伴奏');
  assert.equal(sourceUrl('BV1xx411c7mD'), 'https://www.bilibili.com/video/BV1xx411c7mD/');
  assert.equal(sourceUrl('https://b23.tv/hello'), 'https://b23.tv/hello');
  assert.throws(() => sourceUrl('https://example.com/'));
  assert.throws(() => sourceUrl(''));
});

test('extracts a useful lyric query from video titles', () => {
  assert.equal(songQuery('周杰伦《晴天》高品质伴奏_哔哩哔哩_bilibili'), '晴天');
  assert.equal(songQuery('【4K】 晴天 伴奏 动态歌词 - 哔哩哔哩'), '晴天');
  assert.equal(songQuery('周杰伦-晴天（伴奏）'), '周杰伦 晴天');
});

test('only auto-matches an exact title and close duration', () => {
  const records = [
    { id: 1, trackName: '晴天 (现场版)', syncedLyrics: '[00:01]唱', duration: 240 },
    { id: 2, trackName: '晴天', syncedLyrics: '[00:01]唱', duration: 269 },
    { id: 3, trackName: '晴天', syncedLyrics: '', duration: 240 },
    { id: 4, trackName: '晴天', syncedLyrics: '[00:01]唱', duration: 241 },
  ];
  const result = rankLyrics(records, '晴天', 240);
  assert.equal(result[0].id, 4);
  assert.equal(result[0].confident, true);
  assert.equal(result.find((r) => r.id === 2).confident, false);
  assert.equal(result.length, 3);
  assert.equal(rankLyrics(records, '晴天', 0).every((r) => !r.confident), true);
  assert.equal(rankLyrics([{ trackName: '晴天', artistName: '周杰伦', syncedLyrics: '[00:01]唱', duration: 240 }], '周杰伦 晴天', 240)[0].confident, true);
});

test('LRC supports multiple timestamps, offsets, seeking and prelude', () => {
  const runner = new Runner(Lrc.parse('[offset:500]\n[00:02.00][00:08.00]一句歌词\n[00:05.50]第二句'));
  runner.timeUpdate(0);
  assert.equal(runner.curIndex(), -1);
  runner.timeUpdate(3);
  assert.equal(runner.curLyric().content, '一句歌词');
  runner.timeUpdate(6);
  assert.equal(runner.curLyric().content, '第二句');
  runner.timeUpdate(3);
  assert.equal(runner.curLyric().content, '一句歌词');
  runner.timeUpdate(9);
  assert.equal(runner.curLyric().content, '一句歌词');
});

test('time display handles nonfinite and negative times', () => {
  assert.equal(formatTime(Infinity), '00:00');
  assert.equal(formatTime(-10), '00:00');
  assert.equal(formatTime(239.9), '03:59');
});
