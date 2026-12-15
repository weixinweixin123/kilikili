import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, readdir, writeFile, unlink, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalVideoUrl } from '../shared/library.mjs';
const require = createRequire(import.meta.url);
const { createSongDownloads } = require('../electron/song-downloads.cjs');
const url = aid => `https://www.bilibili.com/video/av${aid}/`;
const bytes = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypM4A '), Buffer.alloc(2048)]);
async function fixture(options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'kilikili-download-test-'));
  const requests = [], events = [];
  const transfer = {
    async resolve(input, task) {
      requests.push(input);
      await options.resolve?.(input, task);
      return { title: 'song', aliases: options.aliases || [] };
    },
    async save(audio, destination, task) {
      task.controller.signal.throwIfAborted();
      if (options.save) await options.save(destination, task);
      else await writeFile(destination, bytes);
    },
  };
  const make = () => createSongDownloads({ directory, canonicalVideoUrl, transfer, convert: options.convert, saveDirectory: options.saveDirectory,
    onProgress: event => events.push(event), onChange: () => events.push('changed') });
  const service = make();
  return { directory, service, make, requests, events, download: (id, input = url(1), title = 'song') => service.download({ id, url: input, title }),
    async close() { await service.dispose(); await rm(directory, { recursive: true, force: true }); } };
}

test('managed downloads use one folder, reuse identities across rename/restart and retain verified aliases', async () => {
  const alias = 'https://www.bilibili.com/video/BV1xx411c7mD/';
  const f = await fixture({ aliases: [alias] });
  try {
    const first = await f.download('first', `${url(1)}?t=10`, '../unsafe: song');
    assert.equal(path.dirname(first.filePath), f.directory);
    assert.ok(!path.basename(first.filePath).includes(':'));
    assert.equal((await readFile(first.filePath)).equals(bytes), true);
    assert.equal((await f.download('again', alias, 'renamed')).filePath, first.filePath);
    assert.equal(f.requests.length, 1);
    assert.deepEqual(await f.service.list(), [url(1), alias]);
    await f.service.dispose();
    const restored = f.make();
    try {
      assert.equal(await restored.find(alias), first.filePath);
      assert.equal((await restored.download({ id: 'restart', url: url(1) })).filePath, first.filePath);
      assert.equal(f.requests.length, 1);
    } finally { await restored.dispose(); }
  } finally { await f.close(); }
});

test('same titles and different video parts never collide or overwrite files', async () => {
  const f = await fixture();
  try {
    const first = await f.download('a');
    const second = await f.download('b', url(2));
    const part = await f.download('c', `${url(1)}?p=2`);
    assert.equal(new Set([first.filePath, second.filePath, part.filePath]).size, 3);
    assert.equal((await f.service.list()).length, 3);
  } finally { await f.close(); }
});

test('missing, truncated or invalid headers lose status, and decode invalidation preserves user files', async () => {
  const f = await fixture();
  try {
    const first = await f.download('a');
    await unlink(first.filePath);
    assert.deepEqual(await f.service.list(), []);
    const second = await f.download('b');
    await writeFile(second.filePath, Buffer.alloc(bytes.length));
    assert.equal(await f.service.find(url(1)), null);
    assert.equal((await readFile(second.filePath)).length, bytes.length);
    const third = await f.download('c');
    await f.service.invalidate(url(1));
    assert.equal(await f.service.find(url(1)), null);
    assert.equal((await readFile(third.filePath)).equals(bytes), true);
    const fourth = await f.download('d');
    await writeFile(fourth.filePath, 'truncated');
    assert.deepEqual(await f.service.list(), []);
  } finally { await f.close(); }
});

test('cancellation rejects concurrent work, ignores unrelated ids and publishes no incomplete downloads', async () => {
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const f = await fixture({ resolve: async (_, task) => {
    started();
    await new Promise((resolve, reject) => task.controller.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  } });
  try {
    const running = f.download('active');
    await ready;
    f.service.cancel('other');
    await assert.rejects(f.download('concurrent'), /已有歌曲/);
    assert.deepEqual(await f.service.list(), []);
    f.service.cancel('active');
    assert.deepEqual(await running, { canceled: true });
    assert.deepEqual(await readdir(f.directory), []);
    assert.deepEqual(f.events.filter(event => event === 'changed'), []);
  } finally { await f.close(); }
});

test('failed or canceled completed transfers clean only their own uncommitted file', async () => {
  const f = await fixture({ save: async (file, task) => { await writeFile(file, bytes); task.controller.abort(); } });
  try {
    await writeFile(path.join(f.directory, 'user-song.m4a'), 'user data');
    assert.deepEqual(await f.download('cancel'), { canceled: true });
    assert.deepEqual(await readdir(f.directory), ['user-song.m4a']);
    assert.deepEqual(await f.service.list(), []);
    await assert.rejects(f.download('bad', 'file:///secret'), /有效/);
  } finally { await f.close(); }
});

test('untrusted index paths are ignored and a damaged index cannot be overwritten', async () => {
  const f = await fixture();
  try {
    await f.service.list();
    await f.service.dispose();
    const index = path.join(f.directory, '.downloads.json');
    await writeFile(index, JSON.stringify({ version: 1, entries: [
      { url: url(1), filename: '../outside.m4a', token: 'a'.repeat(36), bytes: 20 },
    ] }));
    const restored = f.make();
    try { assert.deepEqual(await restored.list(), []); } finally { await restored.dispose(); }
    await writeFile(index, 'broken');
    const broken = f.make();
    try {
      await assert.rejects(broken.download({ id: 'a', url: url(1) }), /读取失败/);
      assert.equal(await readFile(index, 'utf8'), 'broken');
    } finally { await broken.dispose(); }
  } finally { await f.close(); }
});

test('switching folders preserves original files and restores the destination index without redownloading', async () => {
  const saved = [];
  const f = await fixture({ saveDirectory: async folder => { saved.push(folder); } });
  try {
    const first = await f.download('original');
    const next = path.join(f.directory, 'chosen');
    await f.service.setDirectory(next);
    assert.equal(f.service.directory, next);
    assert.deepEqual(await f.service.list(), []);
    const second = await f.download('second', url(2));
    assert.equal(path.dirname(second.filePath), next);
    assert.equal((await readFile(first.filePath)).equals(bytes), true);
    await f.service.setDirectory(f.directory);
    assert.deepEqual(await f.service.list(), [url(1)]);
    assert.equal((await f.download('reuse')).filePath, first.filePath);
    await f.service.setDirectory(next);
    assert.equal(await f.service.find(url(2)), second.filePath);
    assert.deepEqual(saved, [next, f.directory, next]);
    assert.equal(f.requests.length, 2);
  } finally { await f.close(); }
});

test('failed directory validation or settings persistence never changes the active folder or old index', async () => {
  const f = await fixture({ saveDirectory: async () => { throw new Error('save failed'); } });
  try {
    const first = await f.download('original');
    const bad = path.join(f.directory, 'bad');
    await writeFile(bad, 'not a directory');
    await assert.rejects(f.service.setDirectory(bad));
    await assert.rejects(f.service.setDirectory('../relative'), /有效/);
    const next = path.join(f.directory, 'chosen');
    await assert.rejects(f.service.setDirectory(next), /save failed/);
    assert.equal(f.service.directory, f.directory);
    assert.equal(await f.service.find(url(1)), first.filePath);
    await writeFile(path.join(next, '.downloads.json'), 'broken');
    await assert.rejects(f.service.setDirectory(next), /读取失败/);
    assert.equal(await readFile(path.join(next, '.downloads.json'), 'utf8'), 'broken');
    assert.equal(f.service.directory, f.directory);
    assert.equal((await readFile(first.filePath)).equals(bytes), true);
  } finally { await f.close(); }
});

test('folder changes and downloads exclude one another for the entire asynchronous operation', async () => {
  let finishSave;
  const f = await fixture({ saveDirectory: () => new Promise(resolve => { finishSave = resolve; }) });
  try {
    const pending = f.service.setDirectory(path.join(f.directory, 'chosen'));
    await assert.rejects(f.download('during-switch'), /更改下载文件夹/);
    await assert.rejects(f.service.setDirectory(f.directory), /更改下载文件夹/);
    while (!finishSave) await new Promise(resolve => setImmediate(resolve));
    finishSave();
    await pending;
  } finally { await f.close(); }

  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const active = await fixture({ resolve: async (_, task) => {
    started();
    await new Promise((resolve, reject) => task.controller.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  } });
  try {
    const pending = active.download('running');
    await ready;
    await assert.rejects(active.service.setDirectory(path.join(active.directory, 'chosen')), /正在下载/);
    active.service.cancel();
    await pending;
    assert.equal(active.service.directory, active.directory);
  } finally { await active.close(); }
});

test('format conversion is cancellable and never indexes partial files', async () => {
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const f = await fixture({ convert: async (source, destination, format, signal) => {
    assert.equal(format, 'mp3');
    assert.deepEqual(await readFile(source), bytes);
    await writeFile(destination, 'partial');
    started();
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    signal.throwIfAborted();
  } });
  try {
    await assert.rejects(f.service.download({ id: 'bad', url: url(1), format: 'invalid' }), /格式/);
    const running = f.service.download({ id: 'music', url: url(1), format: 'mp3' });
    await ready;
    f.service.cancel('music');
    assert.deepEqual(await running, { canceled: true });
    assert.deepEqual(await readdir(f.directory), []);
    assert.deepEqual(await f.service.list(), []);
  } finally { await f.close(); }
});

test('Windows downloads encode playable files in each selected format and restore the index',
  { skip: process.platform !== 'win32' }, async () => {
    const { execFileSync } = await import('node:child_process');
    const ffmpeg = path.resolve('node_modules/@seankit/ffmpeg-win32-x64/bin/ffmpeg.exe');
    const run = args => execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-xerror', ...args], { windowsHide: true });
    const f = await fixture({ save: file => run(['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '0.5', '-c:a', 'aac', file]) });
    try {
      const files = [];
      for (const [i, format] of ['m4a', 'mp3', 'wav', 'flac'].entries()) {
        const song = url(100 + i);
        const { filePath } = await f.service.download({ id: format, url: song, format, title: '测试 音频' });
        assert.equal(path.extname(filePath), '.' + format);
        run(['-i', filePath, '-f', 'null', '-']);
        files.push([song, filePath]);
      }
      const restored = f.make();
      try {
        for (const [song, file] of files) assert.equal(await restored.find(song), file);
        assert.equal((await readdir(f.directory)).length, 5);
      } finally { await restored.dispose(); }
    } finally { await f.close(); }
  });
