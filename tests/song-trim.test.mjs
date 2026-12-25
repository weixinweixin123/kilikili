import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindSongTrim, normalizeSongTrim, songTrimRange } from '../shared/song-trim.mjs';
import { downloadFormats } from '../shared/download-format.mjs';

const { createSongTrimAudio } = createRequire(import.meta.url)('../electron/song-trim-audio.cjs');
const ffmpeg = fileURLToPath(new URL('../node_modules/@seankit/ffmpeg-win32-x64/bin/ffmpeg.exe', import.meta.url));

test('song trim rounds to tenths and rejects ranges shorter than a second', () => {
  const trim = normalizeSongTrim({ head: 30.04, tail: 30.05 });
  assert.deepEqual(trim, { head: 30, tail: 30.1 });
  assert.deepEqual(songTrimRange(trim, 300), { start: 30, end: 269.9 });
  assert.equal(songTrimRange(trim, 61), null);
  assert.deepEqual(songTrimRange({ head: 0.4, tail: 0 }, 1.4), { start: 0.4, end: 1.4 });
  assert.equal(normalizeSongTrim({ head: -1, tail: 0 }), null);
  assert.equal(normalizeSongTrim({ head: 0, tail: 0 }), null);
});

test('playback clamps seeks, ends once, loops at the retained start, and can restore the full track', t => {
  t.mock.method(globalThis, 'setTimeout', () => 1);
  t.mock.method(globalThis, 'clearTimeout', () => {});
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { href: 'https://example.test/' } });
  t.after(() => { delete globalThis.location; });
  const media = Object.assign(new EventTarget(), { isConnected: true, currentTime: 0, paused: true, loop: false,
    playbackRate: 1, pause() { this.paused = true; } });
  let ends = 0;
  const binding = bindSongTrim(media, { start: 30, end: 270 }, () => { ends++; });
  const fire = name => media.dispatchEvent(new Event(name));
  assert.equal(media.currentTime, 30);
  media.currentTime = 29.999999;
  fire('seeked');
  assert.equal(media.currentTime, 29.999999);
  media.currentTime = 299;
  fire('seeking');
  assert.equal(media.currentTime, 270);
  assert.equal(ends, 0);
  media.paused = false;
  fire('play');
  assert.equal(media.currentTime, 30);
  media.currentTime = 270;
  fire('timeupdate');
  fire('ended');
  assert.equal(ends, 1);
  assert.equal(media.paused, true);
  media.paused = false;
  media.loop = true;
  fire('play');
  media.currentTime = 270;
  fire('timeupdate');
  assert.equal(media.currentTime, 30);
  assert.equal(media.paused, false);
  binding.dispose();
  media.currentTime = 0;
  fire('seeking');
  assert.equal(media.currentTime, 0);
});

test('the trim preview serves seekable byte ranges until the editor closes', async () => {
  const bytes = Buffer.from('0123456789abcdef');
  let file;
  const service = createSongTrimAudio({ normalizeTrack: track => track,
    async resolveSource(_track, temporaryFile) {
      file = await temporaryFile();
      await writeFile(file, bytes);
      return { file, type: 'audio/wav' };
    },
  });
  try {
    const url = await service.prepare('edit', { url: 'track' });
    assert.equal((await service.serve(new Request(url + '/other'))).status, 404);
    const response = await service.serve(new Request(url, { headers: { Range: 'bytes=4-7' } }));
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), 'bytes 4-7/16');
    assert.equal(await response.text(), '4567');
    await service.release('edit');
    assert.equal((await service.serve(new Request(url))).status, 404);
    assert.equal(existsSync(file), false);
  } finally { await service.dispose(); }
});

test('exports only the retained audio in each format and protects the original', { skip: !existsSync(ffmpeg) }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kilikili-trim-formats-'));
  const file = path.join(directory, 'original.wav');
  let chooseOriginal = false;
  const service = createSongTrimAudio({ normalizeTrack: track => track,
    resolveSource: async () => ({ file, type: 'audio/wav' }),
    choosePath: async (filename) => ({ filePath: chooseOriginal ? file : path.join(directory, filename) }),
  });
  function ffmpegRun(args) { return execFileSync(ffmpeg, ['-nostdin', '-v', 'error', ...args], { windowsHide: true }); }
  try {
    ffmpegRun(['-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '5', file]);
    const original = await readFile(file);
    await service.prepare('edit', { url: 'track', title: '试听' });
    const cut = { id: 'edit', start: 1.2, end: 3.4 };
    for (const format of downloadFormats) {
      const result = await service.exportClip({ ...cut, format });
      assert.equal(path.extname(result), `.${format}`);
      const samples = ffmpegRun(['-i', path.join(directory, result), '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1']);
      assert.ok(Math.abs(samples.length / 32000 - 2.2) < .075, `duration of ${format}`);
    }
    chooseOriginal = true;
    await assert.rejects(service.exportClip({ ...cut, format: 'wav' }), /保留原始音频/);
    assert.deepEqual(await readFile(file), original);
    assert.equal((await readdir(directory)).some(name => name.endsWith('.part')), false);
  } finally {
    await service.dispose();
    await rm(directory, { recursive: true, force: true, maxRetries: 4 });
  }
});
