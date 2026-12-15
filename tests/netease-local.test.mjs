import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile, stat, unlink, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { createCipheriv } from 'node:crypto';
import { ncmFixture } from './fixtures/ncm.mjs';

const require = createRequire(import.meta.url);
const { SCAN_VERSION, scanNeteaseLocal, matchLocalMusic, embeddedId, embeddedQQMusicId, inside } = require('../electron/netease-local-scan.cjs');
const { createNeteaseLocalLibrary } = require('../electron/netease-local-library.cjs');
const track = { url: 'kilikili-netease:99', title: 'Song (Live)', artist: 'Artist', duration: 2 };
const qqMid = '004dPfPq4VgCmz';
const qqTrack = { ...track, kind: 'qqmusic', url: `https://y.qq.com/n/ryqq/songDetail/${qqMid}` };
const fixture = async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'kilikili-local-'));
  const directory = path.join(root, 'music');
  await mkdir(directory);
  const file = path.join(directory, 'Artist - Song.wav');
  const chunk = (id, bytes) => {
    const header = Buffer.alloc(8); header.write(id); header.writeUInt32LE(bytes.length, 4);
    return Buffer.concat([header, bytes, ...(bytes.length % 2 ? [Buffer.alloc(1)] : [])]);
  };
  const format = Buffer.alloc(16);
  format.writeUInt16LE(1, 0); format.writeUInt16LE(1, 2); format.writeUInt32LE(8000, 4);
  format.writeUInt32LE(16000, 8); format.writeUInt16LE(2, 12); format.writeUInt16LE(16, 14);
  const info = Buffer.concat([Buffer.from('INFO'), chunk('INAM', Buffer.from('Song (Live)\0')), chunk('IART', Buffer.from('Artist\0'))]);
  const body = Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', format), chunk('LIST', info), chunk('data', Buffer.alloc(32000))]);
  const header = Buffer.alloc(8); header.write('RIFF'); header.writeUInt32LE(body.length, 4);
  await writeFile(file, Buffer.concat([header, body]));
  return { root, directory, file, index: path.join(root, 'netease-local.json') };
};

test('local matching prefers exact IDs, retains version markers and refuses ambiguous or conflicting metadata', () => {
  const make = (file, id = '') => ({ file: path.resolve(file), id, title: track.title, artists: ['Artist'], duration: 2, size: 100 });
  const exact = make('exact.wav', '99'), other = make('other.wav', '100'), unknown = make('unknown.wav');
  assert.deepEqual(matchLocalMusic([other, unknown, exact], { ...track, title: 'Custom title' }), [exact]);
  assert.deepEqual(matchLocalMusic([other], track), []);
  assert.deepEqual(matchLocalMusic([unknown], track), [unknown]);
  assert.deepEqual(matchLocalMusic([unknown, make('duplicate.wav')], track), []);
  assert.deepEqual(matchLocalMusic([unknown], { ...track, title: 'Song' }), []);
  assert.deepEqual(matchLocalMusic([unknown], { ...track, artist: 'Cover artist' }), []);
  assert.deepEqual(matchLocalMusic([unknown], { ...track, duration: 20 }), []);
  assert.deepEqual(matchLocalMusic([unknown], { ...track, artist: '' }), []);
  assert.deepEqual(matchLocalMusic([exact], track, [exact.file]), []);
});
test('QQ music matches provider tags first and only plays unambiguous regular audio', () => {
  const plain = { file: path.resolve('plain.wav'), id: '99', title: track.title, artists: ['Artist'], duration: 2, size: 100 };
  const exact = { ...plain, file: path.resolve('qq.wav'), qqMusicId: qqMid };
  const conflicting = { ...plain, qqMusicId: 'conflict' };
  const other = { ...plain, file: path.resolve('other.wav'), qqMusicId: '000bIM8N4OJ4eR' };
  const ncm = { ...exact, file: path.resolve('qq.ncm') };
  const tags = (...id3) => ({ native: { id3 } });
  const midTag = { id: 'TXXX:QQMUSIC_SONG_MID', value: qqMid };
  assert.equal(embeddedQQMusicId(tags(midTag)), qqMid);
  assert.equal(embeddedQQMusicId(tags({ id: 'COMM', value: { text: qqTrack.url } })), qqMid);
  assert.equal(embeddedQQMusicId(tags(midTag, { ...midTag, value: other.qqMusicId })), 'conflict');
  assert.equal(embeddedQQMusicId(tags({ id: 'TIT2', value: qqMid })), '');
  assert.deepEqual(matchLocalMusic([plain, exact, ncm], { ...qqTrack, title: 'Custom title' }), [exact]);
  assert.deepEqual(matchLocalMusic([conflicting, other, ncm], qqTrack), []);
  assert.deepEqual(matchLocalMusic([plain, other, ncm], qqTrack), [plain]);
  assert.deepEqual(matchLocalMusic([plain, { ...plain, file: other.file }], qqTrack), []);
});
test('explicit provider IDs and song URLs are supported, conflicts and numeric filenames are not inferred', () => {
  assert.equal(embeddedId({ native: { id3: [{ id: 'TXXX:NETEASE_SONG_ID', value: '99' }] } }), '99');
  assert.equal(embeddedId({ native: { id3: [{ id: 'COMM', value: { text: 'https://music.163.com/#/song?id=99' } }] } }), '99');
  assert.equal(embeddedId({ native: { id3: [{ id: 'NETEASE_ID', value: '99' }, { id: 'NETEASE_ID', value: '100' }] } }), 'conflict');
  assert.equal(embeddedId({ native: { id3: [{ id: 'TIT2', value: '99' }, { id: 'COMM', value: "163 key(Don't modify):encrypted" }] } }), '');
  const cipher = createCipheriv('aes-128-ecb', Buffer.from("#14ljk_!\\]&0U<'("), null);
  const encoded = Buffer.concat([cipher.update('music:{"musicId":99}'), cipher.final()]).toString('base64');
  assert.equal(embeddedId({ native: { id3: [{ id: 'COMM', value: { text: `163 key(Don't modify):${encoded}` } }] } }), '99');
  assert.equal(embeddedId({ native: { id3: [{ id: 'COMM', value: { text: `163 key(Don't modify):${encoded}` } },
    { id: 'NETEASE_ID', value: '100' }] } }), 'conflict');
});
test('scanner reads real tags, skips damaged NCM/incomplete files, reuses unchanged metadata and bounds walking', async () => {
  const f = await fixture();
  await writeFile(path.join(f.directory, 'protected.ncm'), 'do not decode or modify');
  await writeFile(path.join(f.directory, 'partial.mp3.uc!'), 'partial');
  const scan = await scanNeteaseLocal({ defaults: [f.directory] });
  assert.equal(scan.records.length, 1);
  assert.equal(scan.records[0].title, track.title);
  assert.deepEqual(scan.records[0].artists, ['Artist']);
  assert.equal(scan.records[0].duration, 2);
  assert.equal(scan.encrypted, 1);
  assert.equal(matchLocalMusic(scan.records, track).length, 1);
  const cached = await scanNeteaseLocal({ defaults: [f.directory], previous: [{ ...scan.records[0], title: 'Cached' }] });
  assert.equal(cached.records[0].title, 'Cached');
  const bounded = await scanNeteaseLocal({ defaults: [f.directory], maxFiles: 0 });
  assert.equal(bounded.records.length, 0);
  assert.equal(bounded.truncated, true);
  assert.equal(await readFile(path.join(f.directory, 'protected.ncm'), 'utf8'), 'do not decode or modify');
});
test('scanner detects content instead of suffix without losing random-access metadata', async () => {
  const f = await fixture(), bytes = await readFile(f.file);
  await writeFile(path.join(f.directory, 'wrong.mp3'), bytes);
  await writeFile(path.join(f.directory, 'wrong.flac'), bytes);
  await writeFile(path.join(f.directory, 'encrypted.mp3'), ncmFixture(bytes));
  const scan = await scanNeteaseLocal({ defaults: [f.directory] });
  assert.equal(scan.records.length, 3);
  assert.ok(scan.records.every(record => record.title === track.title && record.artists[0] === 'Artist' && record.duration === 2));
  assert.equal(scan.errors, 1);
});
test('NCM songs are indexed, persisted and matched by embedded identity without modifying originals', async () => {
  const f = await fixture(), file = path.join(f.directory, 'owned.ncm');
  const original = ncmFixture(await readFile(f.file));
  await writeFile(file, original);
  const service = createNeteaseLocalLibrary({ filePath: f.index, defaults: [f.directory] });
  const status = await service.scan();
  assert.equal(status.count, 2);
  assert.equal(status.ncmCount, 1);
  assert.equal(status.encrypted, 0);
  assert.equal(await service.find(track), file);
  assert.equal(await service.find(qqTrack), f.file);
  service.reject(file);
  assert.equal(await service.find(track), f.file, 'rejected NCM falls back to another matching local candidate');
  await service.dispose();
  const restored = createNeteaseLocalLibrary({ filePath: f.index, defaults: [f.directory] });
  assert.equal(await restored.find(track), file);
  assert.equal(await restored.find(qqTrack), f.file);
  await restored.dispose();
  assert.deepEqual(await readFile(file), original);
});
test('a fresh legacy index upgrades in the background and discovers previously skipped NCM', async () => {
  const f = await fixture(), file = path.join(f.directory, 'owned.ncm');
  await writeFile(file, ncmFixture(await readFile(f.file)));
  const legacy = await scanNeteaseLocal({ defaults: [f.directory] });
  delete legacy.scanVersion;
  legacy.records = legacy.records.filter(record => record.file !== file);
  legacy.encrypted = 1;
  await writeFile(f.index, JSON.stringify({ version: 1, ...legacy }));
  const service = createNeteaseLocalLibrary({ filePath: f.index, defaults: [f.directory] });
  const initial = await service.warm();
  assert.equal(initial.count, 1, 'old readable records remain available immediately');
  const updated = await service.scan();
  assert.equal(updated.count, 2);
  assert.equal(updated.ncmCount, 1);
  assert.equal(updated.encrypted, 0);
  await service.dispose();
  assert.equal(JSON.parse(await readFile(f.index, 'utf8')).scanVersion, SCAN_VERSION);
});
test('read-only NetEase database matches moved files only with matching basename, size and title', async () => {
  const f = await fixture(), database = path.join(f.root, 'library.dat');
  const db = new DatabaseSync(database);
  db.exec('CREATE TABLE track(file TEXT, tid TEXT, title TEXT, artist TEXT, duration REAL, filesize INTEGER)');
  db.prepare('INSERT INTO track VALUES(?,?,?,?,?,?)').run(path.join(f.root, 'old', path.basename(f.file)), '99', track.title, ',Artist,', 2000, (await stat(f.file)).size);
  db.close();
  const before = await readFile(database);
  const scan = await scanNeteaseLocal({ defaults: [f.directory], database });
  assert.equal(scan.records[0].id, '99');
  assert.deepEqual(await readFile(database), before, 'NetEase database is never changed');
  const changed = new DatabaseSync(database);
  changed.exec('UPDATE track SET filesize=1'); changed.close();
  const miss = await scanNeteaseLocal({ defaults: [f.directory], database });
  assert.equal(miss.records[0].id, '', 'stale database cannot assign an unrelated ID');
});
test('successive online tracks never queue behind an unfinished local library scan', async t => {
  const f = await fixture();
  const workers = [];
  class SlowWorker extends EventEmitter {
    constructor() { super(); workers.push(this); }
    async terminate() {}
  }
  const service = createNeteaseLocalLibrary({ filePath: f.index, WorkerClass: SlowWorker });
  t.after(async () => {
    workers[0]?.emit('message', { result: { scannedAt: Date.now(), scanVersion: SCAN_VERSION } });
    await service.dispose();
  });
  for (const item of [track, qqTrack, track]) {
    assert.equal(await service.find(item, { backgroundScan: true }), null);
    assert.equal((await service.status()).scanning, true);
  }
  assert.equal(workers.length, 1);
});
test('worker index survives recreation, validates files at playback and never deletes downloads', async () => {
  const f = await fixture();
  const workers = [];
  class TrackingWorker extends Worker {
    constructor(...args) { super(...args); workers.push(this); }
  }
  const service = createNeteaseLocalLibrary({ filePath: f.index, defaults: [f.directory], WorkerClass: TrackingWorker });
  const result = await service.scan();
  assert.equal(result.count, 1);
  assert.equal(result.scanning, false);
  assert.equal(await service.find(track), f.file);
  service.reject(f.file);
  assert.equal(await service.find(track), null);
  assert.ok((await stat(f.file)).isFile());
  await service.dispose();
  assert.equal(workers.length, 1);
  const restored = createNeteaseLocalLibrary({ filePath: f.index, defaults: [f.directory] });
  assert.equal(await restored.find(track), f.file);
  await restored.setEnabled(false);
  assert.equal(await restored.find(track), null);
  await restored.setEnabled(true);
  await unlink(f.file);
  assert.equal(await restored.find(track), null);
  await restored.dispose();
});
test('directory removal persists across restart, rescanning never deletes local files', async () => {
  const f = await fixture();
  const service = createNeteaseLocalLibrary({ filePath: f.index, defaults: [f.directory] });
  await service.scan();
  const directory = (await service.status()).directories[0];
  await service.removeDirectory(directory);
  await service.scan();
  assert.equal(await service.find(track), null);
  assert.ok((await stat(f.file)).isFile());
  await service.dispose();
  const restored = createNeteaseLocalLibrary({ filePath: f.index, defaults: [f.directory] });
  await restored.scan();
  assert.equal((await restored.status()).count, 0);
  await restored.addDirectory(f.directory);
  await restored.scan();
  assert.equal(await restored.find(track), f.file);
  await restored.dispose();
});
test('symlinks outside selected roots are never scanned or playable', async t => {
  const f = await fixture(), outside = await fixture();
  try { await symlink(outside.directory, path.join(f.directory, 'escape'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { t.skip(`Symlinks unavailable: ${error.code}`); return; }
  const scan = await scanNeteaseLocal({ defaults: [f.directory] });
  assert.equal(scan.records.length, 1);
  assert.equal(inside(f.directory, outside.file), false);
  assert.equal(inside(f.directory, `${f.directory}-sibling/file.wav`), false);
});
test('failed/timeout scans settle safely and future or damaged index files are preserved', async () => {
  const f = await fixture();
  class StalledWorker extends EventEmitter {
    terminate() { this.emit('exit', 1); return Promise.resolve(1); }
  }
  const stalled = createNeteaseLocalLibrary({ filePath: f.index, WorkerClass: StalledWorker, scanTimeout: 20 });
  assert.match((await stalled.scan()).error, /超时/);
  await stalled.dispose();
  for (const contents of ['broken', '{"version":2,"records":[]}']) {
    await writeFile(f.index, contents);
    const service = createNeteaseLocalLibrary({ filePath: f.index, defaults: [f.directory] });
    assert.match((await service.status()).error, /原文件已保留/);
    await service.scan();
    assert.equal(await readFile(f.index, 'utf8'), contents);
    await service.dispose();
  }
});
