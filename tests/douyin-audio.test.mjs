import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { canonicalDouyinUrl } from '../shared/douyin.mjs';
import audio from '../electron/douyin-audio.cjs';
import cache from '../electron/audio-cache.cjs';
import transferModule from '../electron/audio-download.cjs';
import downloads from '../electron/song-downloads.cjs';

const { BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource,
  FilePathSource, Input, MP4, Mp4OutputFormat, Output } = createRequire(import.meta.url)('mediabunny');
const url = 'https://www.douyin.com/video/7471234567890123456';
const sample = Buffer.from('211004608c1c', 'hex');

async function videoFixture(withAudio = true) {
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const video = new EncodedVideoPacketSource('avc');
  const sound = new EncodedAudioPacketSource('aac');
  output.addVideoTrack(video);
  if (withAudio) output.addAudioTrack(sound);
  await output.start();
  const videoConfig = { codec: 'avc1.42001e', codedWidth: 128, codedHeight: 96,
    description: Buffer.from('0142001effe100096742001e95a141936201000468ce3880', 'hex') };
  await video.add(new EncodedPacket(Buffer.from('0000000165', 'hex'), 'key', 0, 1 / 30), { decoderConfig: videoConfig });
  if (withAudio) {
    const audioConfig = { codec: 'mp4a.40.2', numberOfChannels: 2, sampleRate: 44100, description: Buffer.from('1210', 'hex') };
    await sound.add(new EncodedPacket(sample, 'key', 0, 1024 / 44100), { decoderConfig: audioConfig });
    await sound.add(new EncodedPacket(sample, 'key', 1024 / 44100, 1024 / 44100));
  }
  await output.finalize();
  return Buffer.from(target.buffer);
}

async function fixture(t, video, onExtract = audio.extractDouyinAudio) {
  const directory = await mkdtemp(path.join(tmpdir(), 'kilikili-douyin-audio-'));
  let requests = 0;
  const make = () => downloads.createSongDownloads({ directory, canonicalVideoUrl: value => canonicalDouyinUrl(value) || '',
    acceptsLegacyVideo: value => Boolean(canonicalDouyinUrl(value)), transfer: transferModule.createAudioTransfer({
      resolveDouyin: async () => ({ source: 'https://example.douyinvod.com/song.mp4', title: '测试歌曲' }), extractDouyinAudio: onExtract,
      fetch: async () => { requests++; return new Response(video, { headers: { 'content-type': 'video/mp4', 'content-length': String(video.length) } }); },
    }),
  });
  const services = [];
  t.after(async () => {
    await Promise.all(services.map(service => service.dispose()));
    await rm(directory, { recursive: true, force: true });
  });
  return { directory, make: () => { const service = make(); services.push(service); return service; }, requests: () => requests };
}

test('抖音下载保存独立 M4A，保留原始 AAC 音频包', async t => {
  const f = await fixture(t, await videoFixture());
  const service = f.make();
  const { filePath } = await service.download({ id: 'fresh', url });
  assert.equal(path.extname(filePath), '.m4a');
  assert.deepEqual(await service.list(true), { urls: [url], videoUrls: [] });
  const input = new Input({ formats: [MP4], source: new FilePathSource(filePath) });
  try {
    assert.equal((await input.getVideoTracks()).length, 0);
    const tracks = await input.getAudioTracks();
    assert.equal(tracks.length, 1);
    assert.equal(await tracks[0].getCodec(), 'aac');
    const packets = [];
    for await (const packet of new EncodedPacketSink(tracks[0]).packets()) packets.push(Buffer.from(packet.data));
    assert.deepEqual(packets, [sample, sample]);
  } finally { input.dispose(); }
  assert.equal(f.requests(), 1);
  assert.equal(await f.make().find(url), filePath);
});

test('抖音缓存读取旧版 MP4，重新缓存后跨重启使用独立 M4A', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kilikili-douyin-cache-'));
  const video = await videoFixture();
  const hash = createHash('sha256').update(url).digest('hex');
  const previous = path.join(directory, `${hash}.mp4`);
  const leftover = `${hash}.m4a.abcd.part.m4a`;
  const services = [];
  const make = () => {
    const service = cache.createAudioCache({ directory, canonicalVideoUrl: canonicalDouyinUrl,
      acceptsLegacyVideo: value => Boolean(canonicalDouyinUrl(value)),
      transfer: transferModule.createAudioTransfer({
        resolveDouyin: async () => ({ source: 'https://example.douyinvod.com/song.mp4' }),
        extractDouyinAudio: audio.extractDouyinAudio,
        fetch: async () => new Response(video, { headers: { 'content-type': 'video/mp4' } }),
      }),
    });
    services.push(service);
    return service;
  };
  t.after(async () => {
    await Promise.all(services.map(service => service.dispose()));
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(previous, video);
  await writeFile(path.join(directory, leftover), 'incomplete');
  await writeFile(path.join(directory, 'index.json'), JSON.stringify({ version: 1,
    entries: [{ url, bytes: video.length, used: Date.now() }] }));

  const service = make();
  assert.equal(await service.acquire(url), previous);
  assert.ok(!(await readdir(directory)).includes(leftover));
  await service.invalidate(url);
  await service.release();
  service.plan([url]);
  for (let attempt = 0; attempt < 200 && (await service.stats()).active; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const filePath = path.join(directory, `${hash}.m4a`);
  assert.equal(await service.acquire(url), filePath);
  assert.ok(!(await readdir(directory)).includes(`${hash}.mp4`));
  await service.dispose();

  assert.equal(await make().acquire(url), filePath);
  const input = new Input({ formats: [MP4], source: new FilePathSource(filePath) });
  try {
    assert.equal((await input.getVideoTracks()).length, 0);
    const tracks = await input.getAudioTracks();
    assert.equal(tracks.length, 1);
    assert.equal(await tracks[0].getCodec(), 'aac');
  } finally { input.dispose(); }
});

test('旧版抖音 MP4 可以离线提取，并在成功后优先播放 M4A', async t => {
  const video = await videoFixture();
  const f = await fixture(t, video);
  const token = '12345678-1234-1234-1234-123456789012';
  const hash = createHash('sha256').update(url).digest('hex').slice(0, 16);
  const filename = `旧版下载--${hash}-${token}.mp4`;
  const original = path.join(f.directory, filename);
  await writeFile(original, video);
  await writeFile(path.join(f.directory, '.downloads.json'), JSON.stringify({ version: 1,
    entries: [{ url, token, filename, bytes: video.length, aliases: [] }] }));
  const service = f.make();
  assert.equal(await service.find(url), original);
  assert.deepEqual(await service.list(true), { urls: [url], videoUrls: [url] });
  const { filePath } = await service.download({ id: 'conversion', url });
  assert.equal(path.extname(filePath), '.m4a');
  assert.equal(f.requests(), 0);
  assert.deepEqual(await readFile(original), video);
  assert.equal(await f.make().find(url), filePath);
});

test('无音轨与提取阶段取消时不会登记歌曲或保留临时文件', async t => {
  const noAudio = await fixture(t, await videoFixture(false));
  const service = noAudio.make();
  await assert.rejects(service.download({ id: 'silent', url }), /没有音轨/);
  assert.deepEqual(await readdir(noAudio.directory), []);

  let canceledService;
  const canceled = await fixture(t, await videoFixture(), async (_source, destination, signal) => {
    await writeFile(destination, sample);
    canceledService.cancel('cancel');
    signal.throwIfAborted();
  });
  canceledService = canceled.make();
  assert.deepEqual(await canceledService.download({ id: 'cancel', url }), { canceled: true });
  assert.deepEqual(await readdir(canceled.directory), []);
});
