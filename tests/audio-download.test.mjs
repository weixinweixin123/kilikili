import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalVideoUrl } from '../shared/library.mjs';
const require = createRequire(import.meta.url);
const { createAudioDownloader, createAudioTransfer, audioFilename, audioUrl, MAX_AUDIO_BYTES } = require('../electron/audio-download.cjs');
const url = 'https://www.bilibili.com/video/av170001/';
const cdn = 'https://upos.example.bilivideo.com/audio.m4a';
const bytes = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypM4A '), Buffer.alloc(2048, 0x20)]);
const payload = { id: 'download-1', url, title: 'My song' };
const view = { aid: 170001, title: 'Original', pages: [{ page: 1, cid: 41 }, { page: 2, cid: 42, part: 'Part two' }] };
const audio = { mimeType: 'audio/mp4', codecs: 'mp4a.40.2', baseUrl: cdn, bandwidth: 128000 };
const playback = { dash: { audio: [audio] } };
function json(data, code = 0) { return Response.json({ code, data }); }
function media(data = bytes, options = {}) {
  return new Response(data, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(data.length) }, ...options });
}
async function fixture(options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'kilikili-download-test-'));
  const filePath = path.join(directory, 'song.m4a');
  const calls = [], progress = [], paths = [];
  const service = createAudioDownloader({ canonicalVideoUrl,
    fetch: async (input, init) => {
      calls.push({ input, init });
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.Referer, 'https://www.bilibili.com/');
      if (input.includes('/x/web-interface/view')) return json(options.view || view, options.code ?? 0);
      if (input.includes('/x/player/playurl')) return json(options.playback || playback);
      return options.fetchMedia ? options.fetchMedia(input, init) : media();
    },
    choosePath: async filename => { paths.push(filename); return options.choosePath ? options.choosePath(filename) : { filePath }; },
    onProgress: event => progress.push(event),
    idleMs: options.idleMs || 2000,
  });
  return { service, directory, filePath, calls, progress, paths,
    async close() { await service.dispose(); await rm(directory, { recursive: true, force: true }); } };
}

test('direct download resolves exact part, picks highest AAC, streams to M4A and never exposes signed URLs', async () => {
  const f = await fixture({ playback: { dash: { audio: [
    { ...audio, bandwidth: 64000, baseUrl: `${cdn}?low` }, { ...audio, bandwidth: 192000, base_url: cdn, baseUrl: undefined },
  ] } } });
  try {
    const result = await f.service.download({ ...payload, url: `${url}?p=2` });
    assert.deepEqual(result, { canceled: false, filePath: f.filePath });
    assert.deepEqual(await readFile(f.filePath), bytes);
    assert.equal(new URL(f.calls[1].input).searchParams.get('cid'), '42');
    assert.equal(f.calls[2].input, cdn);
    assert.equal(f.calls[0].init.credentials, 'include');
    assert.equal(f.calls[2].init.credentials, 'omit');
    assert.deepEqual(f.paths, ['My song.m4a']);
    assert.deepEqual(await readdir(f.directory), ['song.m4a']);
    assert.equal(f.progress.at(-1).phase, 'saving');
    assert.equal(f.progress.findLast(item => item.phase === 'downloading').received, bytes.length);
    assert.ok(f.progress.every(item => Object.keys(item).every(key => ['id', 'phase', 'received', 'total'].includes(key))));
  } finally { await f.close(); }
});

test('invalid identities, wrong video, missing parts, permissions and protected audio fail before saving', async () => {
  const cases = [
    { input: { ...payload, url: 'file:///secret' } },
    { input: { ...payload, id: '../bad' } },
    { options: { view: { ...view, aid: 99 } } },
    { input: { ...payload, url: `${url}?p=99` } },
    { options: { code: -403 } },
    { options: { playback: { ...playback, is_preview: 1 } } },
    { options: { playback: { ...playback, drm_tech_type: 2 } } },
    { options: { playback: { dash: { audio: [{ ...audio, baseUrl: 'https://evil.test/a' }] } } } },
    { options: { playback: { dash: { audio: [{ ...audio, codecs: 'unknown' }] } } } },
  ];
  for (const item of cases) {
    const f = await fixture(item.options);
    try { await assert.rejects(f.service.download(item.input || payload)); assert.equal(f.paths.length, 0); }
    finally { await f.close(); }
  }
  assert.equal(audioUrl('http://audio.bilivideo.cn/a'), 'https://audio.bilivideo.cn/a');
  for (const value of ['https://evilbilivideo.com/a', 'https://bilivideo.com.evil.test/a', 'https://user@x.bilivideo.com/a',
    'https://x.bilivideo.com:999/a', 'https://127.0.0.1/a', 'file:///a']) assert.equal(audioUrl(value), '');
  assert.equal(audioFilename('CON'), '_CON.m4a');
  assert.equal(audioFilename('a:/?*'), 'a____.m4a');
});

test('save cancellation and wrong extension never fetch media or alter existing files', async () => {
  for (const choosePath of [async () => ({ canceled: true }), async () => ({ filePath: 'song.mp3' })]) {
    const f = await fixture({ choosePath });
    try {
      await writeFile(f.filePath, 'old');
      const result = await f.service.download(payload).catch(error => error);
      assert.ok(result.canceled || result instanceof Error);
      assert.equal(f.calls.length, 2);
      assert.equal(await readFile(f.filePath, 'utf8'), 'old');
    } finally { await f.close(); }
  }
});

test('backup CDN retries replace partial attempts and preserve destination on failure', async () => {
  let attempt = 0;
  const f = await fixture({ playback: { dash: { audio: [{ ...audio, backupUrl: [`${cdn}?backup`] }] } },
    fetchMedia: () => ++attempt === 1 ? media(Buffer.from('not audio')) : media() });
  try {
    await writeFile(f.filePath, 'old');
    await f.service.download(payload);
    assert.equal(attempt, 2);
    assert.deepEqual(await readFile(f.filePath), bytes);
    assert.deepEqual(await readdir(f.directory), ['song.m4a']);
  } finally { await f.close(); }
  for (const response of [
    () => media(Buffer.from('not audio')),
    () => media(bytes, { headers: { 'content-type': 'text/html' } }),
    () => media(bytes, { headers: { 'content-type': 'audio/mp4', 'content-length': String(bytes.length + 100) } }),
    () => media(bytes, { headers: { 'content-type': 'audio/mp4', 'content-length': String(MAX_AUDIO_BYTES + 1) } }),
  ]) {
    const f = await fixture({ fetchMedia: response });
    try {
      await writeFile(f.filePath, 'old');
      await assert.rejects(f.service.download(payload));
      assert.equal(await readFile(f.filePath, 'utf8'), 'old');
      assert.deepEqual(await readdir(f.directory), ['song.m4a']);
    } finally { await f.close(); }
  }
});

test('only the matching id can cancel, concurrent exports are rejected, partial files are removed', async () => {
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const f = await fixture({ fetchMedia: (_url, init) => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        init.signal.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')), { once: true });
        started();
      },
    });
    return new Response(stream, { headers: { 'content-type': 'audio/mp4' } });
  } });
  try {
    await writeFile(f.filePath, 'original');
    const pending = f.service.download(payload);
    await ready;
    await assert.rejects(f.service.download({ ...payload, id: 'another' }), /已有/);
    f.service.cancel('stale-id');
    f.service.cancel(payload.id);
    assert.deepEqual(await pending, { canceled: true });
    assert.equal(await readFile(f.filePath, 'utf8'), 'original');
    assert.deepEqual(await readdir(f.directory), ['song.m4a']);
    await f.service.dispose();
    await f.service.dispose();
  } finally { await f.close(); }
});

test('stalled CDN requests time out and leave no partial file', async () => {
  const f = await fixture({ idleMs: 30, fetchMedia: (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }) });
  try { await assert.rejects(f.service.download(payload), /下载失败/); assert.deepEqual(await readdir(f.directory), []); }
  finally { await f.close(); }
});

test('unwritable destination fails without replacing its contents', async () => {
  const f = await fixture();
  try {
    // A directory at the confirmed file path simulates an unavailable destination.
    await (await import('node:fs/promises')).mkdir(f.filePath);
    await assert.rejects(f.service.download(payload));
    assert.deepEqual(await readdir(f.directory), ['song.m4a']);
    assert.deepEqual(await readdir(f.filePath), []);
  } finally { await f.close(); }
});

test('background transfer applies the cache byte limit and removes partial data', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kilikili-transfer-limit-'));
  const destination = path.join(directory, 'cache.m4a');
  const transfer = createAudioTransfer({ fetch: async () => media() });
  try {
    await assert.rejects(transfer.save({ urls: [cdn] }, destination, { controller: new AbortController(), limitBytes: 64 }));
    assert.deepEqual(await readdir(directory), []);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
