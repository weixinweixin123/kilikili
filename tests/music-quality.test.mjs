import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import * as links from '../shared/qqmusic.mjs';
import { streamQualityTier } from '../shared/music-quality.mjs';
import { createUiSettingsStore } from '../electron/ui-settings-store.cjs';
import { createNeteaseService } from '../electron/netease.cjs';
import { createQQMusic } from '../electron/qqmusic.cjs';
import { openMusicStream } from '../electron/music-stream.cjs';
import { captureSettingsEdits, materializeSettings } from '../shared/settings-sync.mjs';
import { emptySyncDocument, mergeSyncDocuments } from '../shared/library-sync.mjs';
import { filterSyncDocument, normalizeSyncCategories } from '../shared/sync-categories.mjs';

const netTrack = { kind: 'netease', url: 'kilikili-netease:123' };
test('player icons follow the actual stream even when a higher tier fell back', () => {
  assert.deepEqual(['320 kbps', '极高', '128 kbps', '192 kbps', '超清母带', 'Hi-Res', '无损', 'FLAC', 'AAC', '标准', undefined].map(streamQualityTier),
    ['exhigh', 'exhigh', 'standard', 'standard', 'jymaster', 'hires', 'lossless', 'lossless', 'auto', 'standard', 'auto']);
});
const mid = '004dPfPq4VgCmz', media = '004dPfPq4VgCmy';
const qqTrack = { kind: 'qqmusic', url: links.qqMusicSongUrl(mid) };
const play = (track, quality, providers) => openMusicStream({ track, quality, localLibrary: { find: async () => null },
  isCurrent: () => true, prepare: async () => true, load: async () => true, ...providers });

test('quality preferences save independently and reject unexpected levels', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'kili-quality-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'ui.json');
  const ui = createUiSettingsStore(file);
  assert.equal((await ui.defaults()).neteaseQuality, 'standard');
  assert.equal((await ui.defaults()).qqMusicQuality, 'auto');
  await Promise.all([ui.saveNeteaseQuality('hires'), ui.saveQQMusicQuality('lossless')]);
  const settings = await createUiSettingsStore(file).snapshot();
  assert.equal(settings.neteaseQuality, 'hires');
  assert.equal(settings.qqMusicQuality, 'lossless');
  assert.equal(await ui.saveQQMusicQuality('hires'), 'auto');
  assert.equal(await ui.saveNeteaseQuality('invalid'), 'standard');
});

test('quality choices merge per provider and honor settings opt-out', () => {
  const base = { neteaseQuality: 'standard', qqMusicQuality: 'auto' };
  const changes = (id, patch) => captureSettingsEdits(emptySyncDocument(id.repeat(36)), base, { ...base, ...patch });
  const a = changes('a', { neteaseQuality: 'jymaster' }), b = changes('b', { qqMusicQuality: 'exhigh' });
  const merged = mergeSyncDocuments(a, [b]);
  assert.deepEqual(materializeSettings(merged, base), { neteaseQuality: 'jymaster', qqMusicQuality: 'exhigh' });
  assert.equal(filterSyncDocument(merged, normalizeSyncCategories({ settings: false })).musicQualitySettings, undefined);
});

function netFixture(reply) {
  const levels = [];
  const netease = createNeteaseService({ auth: { load: async () => '' }, api: {
    song_url_v1: async ({ level, id }) => {
      levels.push(level);
      return { body: { code: 200, data: [{ id, code: 200, url: 'https://m701.music.126.net/test.mp3', ...reply(level) }] } };
    },
  } });
  return { levels, netease };
}

test('NetEase sends the selected tier, respects the actual bitrate, and falls back once for trial-only high quality', async () => {
  const a = netFixture(() => ({ level: 'standard', br: 128000 }));
  assert.equal((await play(netTrack, 'hires', a)).streamQuality, '128 kbps');
  assert.deepEqual(a.levels, ['hires']);
  const b = netFixture(level => level === 'standard' ? { level } : { freeTrialInfo: { start: 0, end: 30 } });
  assert.equal((await play(netTrack, 'lossless', b)).streamQuality, '标准');
  assert.deepEqual(b.levels, ['lossless', 'standard']);
  const c = netFixture(() => ({ freeTrialInfo: { start: 0, end: 30 } }));
  assert.equal((await play(netTrack, 'exhigh', c)).unavailable, true);
});

test('a restricted request or stale song never starts another quality request', async () => {
  const a = netFixture(() => ({ code: 429, url: null }));
  await assert.rejects(play(netTrack, 'exhigh', a), /限制/);
  assert.deepEqual(a.levels, ['exhigh']);
  let current = true;
  const b = netFixture(() => { current = false; return { url: null }; });
  assert.equal(await play(netTrack, 'hires', { ...b, isCurrent: () => current }), false);
  assert.deepEqual(b.levels, ['hires']);
});

function qqFixture(answer) {
  const filenames = [];
  const qqMusic = createQQMusic({ links, fetch: async address => {
    const url = new URL(address);
    if (url.hostname === 'c.y.qq.com') return Response.json({ code: 0, data: [{ mid, file: { media_mid: media } }] });
    if (url.hostname === 'aqqmusic.tc.qq.com') return new Response('audio', { headers: { 'Content-Type': 'application/octet-stream' } });
    const { param } = JSON.parse(url.searchParams.get('data')).req;
    assert.deepEqual(param.songmid, [mid]);
    const filename = param.filename?.[0];
    filenames.push(filename);
    return Response.json({ code: 0, req: { code: 0, data: { sip: ['https://aqqmusic.tc.qq.com/'],
      midurlinfo: [{ songmid: mid, purl: answer(filename) }] } } });
  } });
  return { qqMusic, filenames };
}

test('QQ Music requests the media ID for each quality and serves FLAC with the correct type', async () => {
  for (const [quality, filename, expected] of [['standard', 'M500' + media + '.mp3', '128 kbps'],
    ['exhigh', 'M800' + media + '.mp3', '320 kbps'], ['lossless', 'F000' + media + '.flac', '无损']]) {
    const fixture = qqFixture(name => name);
    let stream;
    const result = await play(qqTrack, quality, { ...fixture, load: async url => { stream = url; return true; } });
    assert.equal(result.streamQuality, expected);
    assert.deepEqual(fixture.filenames, [filename]);
    const response = await fixture.qqMusic.handle(new Request(stream));
    assert.equal(response.headers.get('content-type'), quality === 'lossless' ? 'audio/flac' : 'audio/mpeg');
  }
});

test('QQ Music missing lossless source falls back to original provider choice without assuming FLAC', async () => {
  const fixture = qqFixture(name => name ? '' : 'C400' + media + '.m4a');
  assert.equal((await play(qqTrack, 'lossless', fixture)).streamQuality, 'AAC');
  assert.deepEqual(fixture.filenames, ['F000' + media + '.flac', undefined]);
});

test('QQ Music falls back on missing file metadata but never retries a throttled request', async () => {
  for (const code of [503, 429]) {
    let requests = 0;
    const qqMusic = createQQMusic({ links, fetch: async address => {
      if (new URL(address).hostname === 'c.y.qq.com') return new Response(null, { status: code });
      requests++;
      return Response.json({ code: 0, req: { code: 0, data: { sip: ['https://aqqmusic.tc.qq.com/'],
        midurlinfo: [{ songmid: mid, purl: 'C400' + media + '.m4a' }] } } });
    } });
    const result = play(qqTrack, 'lossless', { qqMusic });
    if (code === 429) await assert.rejects(result, /限制/);
    else assert.equal((await result).streamQuality, 'AAC');
    assert.equal(requests, code === 429 ? 0 : 1);
  }
});

test('skipping releases unresolved opens immediately and only the latest choice can load', async () => {
  const played = [], pending = [];
  const start = (id, signal) => play({ ...netTrack, url: 'kilikili-netease:' + id }, 'hires', {
    signal,
    netease: { stream: url => new Promise(resolve => pending.push(() => resolve(url))) },
    load: url => { played.push(url); return true; },
  });
  const first = new AbortController(), second = new AbortController();
  const a = start(1, first.signal);
  await new Promise(resolve => setImmediate(resolve));
  first.abort();
  const b = start(2, second.signal);
  await new Promise(resolve => setImmediate(resolve));
  second.abort();
  const c = start(3);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 3);
  assert.deepEqual(await Promise.all([a, b]), [false, false]);
  pending[2]();
  assert.ok((await c).loaded);
  pending[1](); pending[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(played, ['kilikili-netease:3']);
});

test('QQ Music cancels metadata, stream lookup and audio downloads on skip', async () => {
  const signals = [];
  const qqMusic = createQQMusic({ links, fetch: (_url, { signal }) => new Promise((_, reject) => {
    signals.push(signal);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }) });
  for (const quality of ['lossless', 'auto']) {
    const controller = new AbortController();
    const result = play(qqTrack, quality, { qqMusic, signal: controller.signal });
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    assert.equal(await result, false);
    assert.ok(signals.at(-1).aborted);
  }
  const request = qqMusic.handle(new Request(qqMusic.open(['https://aqqmusic.tc.qq.com/M500' + media + '.mp3'])));
  qqMusic.clear();
  await request;
  assert.equal(signals.length, 3);
  assert.ok(signals[2].aborted);
});

test('failed high quality loads reuse the player and a local match takes priority', async () => {
  const a = netFixture(level => ({ level }));
  let prepares = 0, attempts = 0;
  const result = await play(netTrack, 'hires', { ...a, prepare: () => ++prepares, load: () => ++attempts === 2 });
  assert.equal(prepares, 1);
  assert.equal(result.streamQuality, '标准');
  assert.deepEqual(a.levels, ['hires', 'standard']);
  const local = await play(qqTrack, 'lossless', { localLibrary: { find: async () => 'song.mp3' } });
  assert.deepEqual(local, { loaded: true, localFile: true });
});
