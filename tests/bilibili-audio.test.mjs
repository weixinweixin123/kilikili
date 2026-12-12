import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const { createBilibiliAudioSource } = createRequire(import.meta.url)('../electron/bilibili-audio.cjs');

test('Bilibili audio streams byte ranges using a validated backup CDN and stops the previous stream on skip', async () => {
  const requests = [];
  const audio = createBilibiliAudioSource(async (url, options) => {
    requests.push({ url, ...options });
    return url.includes('backup')
      ? new Response(Uint8Array.of(1, 2), { status: 206, headers: {
        'Content-Type': 'video/mp4', 'Content-Range': 'bytes 10-11/100', 'Content-Length': '2',
      } })
      : new Response(null, { status: 503 });
  });
  const first = audio.open(['https://unrelated.invalid/file', 'https://main.bilivideo.com/a', 'https://backup.bilivideo.cn/a']);
  const response = await audio.handle(new Request(first, { headers: { Range: 'bytes=10-11' } }));
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-type'), 'audio/mp4');
  assert.equal(response.headers.get('content-range'), 'bytes 10-11/100');
  assert.deepEqual(await response.bytes(), Uint8Array.of(1, 2));
  assert.deepEqual(requests.map(item => [item.url, item.headers.Range, item.credentials, item.redirect]), [
    ['https://main.bilivideo.com/a', 'bytes=10-11', 'omit', 'error'],
    ['https://backup.bilivideo.cn/a', 'bytes=10-11', 'omit', 'error'],
  ]);
  const second = audio.open(['https://backup.bilivideo.cn/b']);
  assert.ok(requests.every(item => item.signal.aborted));
  assert.equal((await audio.handle(new Request(first))).status, 404);
  assert.equal((await audio.handle(new Request(second, { headers: { Range: 'bytes=0-1,20-21' } }))).status, 416);
  assert.equal(requests.length, 2);
});

test('a CDN that stalls before sending headers gives way to a backup', async () => {
  let primary;
  const audio = createBilibiliAudioSource(async (url, { signal }) => {
    if (url.includes('primary')) {
      primary = signal;
      await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }
    return new Response(Uint8Array.of(1, 2), { headers: { 'Content-Type': 'audio/mp4' } });
  }, { fallbackMs: 10 });
  const url = audio.open(['https://primary.bilivideo.com/a', 'https://backup.bilivideo.cn/a']);
  const response = await audio.handle(new Request(url));
  assert.equal(response.status, 200);
  assert.equal(primary.aborted, true);
  assert.deepEqual(await response.bytes(), Uint8Array.of(1, 2));
});
