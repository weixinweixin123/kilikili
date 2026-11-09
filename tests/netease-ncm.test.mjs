import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ncmFixture } from './fixtures/ncm.mjs';

const { readNcmMetadata, createNcmAudioSource } = createRequire(import.meta.url)('../electron/netease-ncm.cjs');
async function fixture(run) {
  const directory = await mkdtemp(path.join(tmpdir(), 'kilikili-ncm-'));
  const audio = Buffer.alloc(200003);
  audio.write('fLaC');
  for (let index = 4; index < audio.length; index++) audio[index] = index % 251;
  const bytes = ncmFixture(audio), file = path.join(directory, 'owned.ncm');
  await writeFile(file, bytes);
  const source = createNcmAudioSource();
  try { await run({ directory, file, audio, bytes, source }); }
  finally { await source.dispose(); await rm(directory, { recursive: true, force: true }); }
}
const request = (url, range, method = 'GET') => new Request(url, { method, headers: range ? { Range: range } : {} });
const contents = async response => Buffer.from(await response.arrayBuffer());

test('NCM metadata is read without changing downloads or creating decoded files', () => fixture(async ({ directory, file, bytes }) => {
  assert.deepEqual(await readNcmMetadata(file), { id: '99', title: 'Song (Live)', artists: ['Artist'], duration: 2 });
  assert.deepEqual(await readFile(file), bytes);
  assert.deepEqual(await readdir(directory), ['owned.ncm']);
}));

test('NCM streaming matches original audio over chunk boundaries and non-aligned seeks', () => fixture(async ({ file, audio, source }) => {
  const url = await source.open(file);
  assert.ok(url.startsWith('kilikili-ncm://audio/'));
  const full = await source.handle(request(url));
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'audio/flac');
  assert.deepEqual(await contents(full), audio);
  for (const [range, start, end] of [['bytes=257-197777', 257, 197777], ['bytes=65535-', 65535, audio.length - 1],
    ['bytes=-513', audio.length - 513, audio.length - 1], ['bytes=0-0', 0, 0], ['bytes=4-9999999', 4, audio.length - 1]]) {
    const response = await source.handle(request(url, range));
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${audio.length}`);
    assert.deepEqual(await contents(response), audio.subarray(start, end + 1));
  }
}));

test('NCM protocol rejects unknown URLs, unsupported methods and invalid ranges', () => fixture(async ({ file, audio, source }) => {
  const url = await source.open(file);
  assert.equal((await source.handle(request(url + '/other'))).status, 404);
  assert.equal((await source.handle(request(url + '?file=C:/private'))).status, 404);
  assert.equal((await source.handle(request(url, null, 'POST'))).status, 405);
  for (const range of ['bytes=9-8', 'bytes=-0', 'bytes=9999999-', 'bytes=0-1,4-5', 'bytes=-', 'bytes=1e3-',
    'bytes=9007199254740992-', 'seconds=0-2']) {
    const response = await source.handle(request(url, range));
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get('content-range'), `bytes */${audio.length}`);
  }
  const head = await source.handle(request(url, 'bytes=1-2', 'HEAD'));
  assert.equal(head.status, 206);
  assert.equal(head.headers.get('content-length'), '2');
  assert.equal((await contents(head)).length, 0);
}));

test('switching tracks revokes old tokens and cancels streams; stale opens cannot replace playback', () => fixture(async ({ file, source }) => {
  const old = await source.open(file);
  const response = await source.handle(request(old));
  const reader = response.body.getReader();
  await reader.read();
  const next = await source.open(file);
  await assert.rejects(reader.read(), /取消/);
  assert.equal((await source.handle(request(old))).status, 404);
  assert.equal(await source.open(file, () => false), null);
  const head = await source.handle(request(next, null, 'HEAD'));
  assert.equal(head.status, 200);
  await source.clear();
  assert.equal((await source.handle(request(next))).status, 404);
  await source.dispose();
  assert.equal(await source.open(file), null);
}));

test('aborted requests and changed sources stop reading safely', () => fixture(async ({ file, source, bytes }) => {
  const url = await source.open(file);
  const controller = new AbortController();
  const response = await source.handle(new Request(url, { signal: controller.signal }));
  const reader = response.body.getReader();
  await reader.read();
  controller.abort();
  await assert.rejects(reader.read(), /取消/);
  await writeFile(file, Buffer.concat([bytes, Buffer.from('changed')]));
  assert.equal((await source.handle(request(url))).status, 410);
}));

test('concurrent range requests are bounded and cancelled readers release capacity', () => fixture(async ({ file, source }) => {
  const url = await source.open(file);
  const responses = await Promise.all(Array.from({ length: 12 }, () => source.handle(request(url))));
  assert.equal(responses.filter(response => response.status === 200).length, 8);
  assert.equal(responses.filter(response => response.status === 503).length, 4);
  await Promise.all(responses.filter(response => response.status === 200).map(response => response.body.cancel()));
  const next = await source.handle(request(url));
  assert.equal(next.status, 200);
  await next.body.cancel();
}));

test('malformed lengths, metadata and truncated NCM never allocate unbounded buffers or become playable', () => fixture(async ({ file, bytes, source }) => {
  const oversizedKey = Buffer.from(bytes); oversizedKey.writeUInt32LE(0xffffffff, 10);
  const oversizedMetadata = Buffer.from(bytes);
  oversizedMetadata.writeUInt32LE(0xffffffff, 14 + bytes.readUInt32LE(10));
  const brokenKey = Buffer.from(bytes); brokenKey.fill(0, 14, 30);
  for (const malformed of [Buffer.from('not ncm'), bytes.subarray(0, 90), oversizedKey, oversizedMetadata, brokenKey]) {
    await writeFile(file, malformed);
    await assert.rejects(readNcmMetadata(file));
    await assert.rejects(source.open(file));
  }
}));
