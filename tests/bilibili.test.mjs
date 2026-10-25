import test from 'node:test';
import assert from 'node:assert/strict';
import { isBilibiliUrl, sourceUrl, songQuery, formatTime } from '../shared/bilibili.mjs';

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

test('cleans video titles for display', () => {
  assert.equal(songQuery('周杰伦《晴天》高品质伴奏_哔哩哔哩_bilibili'), '晴天');
  assert.equal(songQuery('【4K】 晴天 伴奏 动态歌词 - 哔哩哔哩'), '晴天');
  assert.equal(songQuery('周杰伦-晴天（伴奏）'), '周杰伦 晴天');
});

test('time display handles nonfinite and negative times', () => {
  assert.equal(formatTime(Infinity), '00:00');
  assert.equal(formatTime(-10), '00:00');
  assert.equal(formatTime(239.9), '03:59');
});
