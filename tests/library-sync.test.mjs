import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { emptyLibrary, normalizeTrack, MAX_PLAYLIST_TRACKS } from '../shared/library.mjs';
import { captureLibraryEdits, checkedSyncDocument, emptySyncDocument, importLibrary, libraryBackup, materializeLibrary,
  mergeLibraryEdits, mergeSyncDocuments, portableLibrary, readLibraryBackup } from '../shared/library-sync.mjs';

const require = createRequire(import.meta.url);
const { createLibraryStore } = require('../electron/library-store.cjs');
const { createLibrarySync, readJson, FOLDER } = require('../electron/library-sync.cjs');
const A = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const clone = value => structuredClone(value);
const track = id => normalizeTrack({ url: `https://www.bilibili.com/video/av${id}/`, title: `Song ${id}`, artist: 'Artist' });
function library(...ids) {
  const value = emptyLibrary();
  value.playlists[0].tracks = ids.map(track);
  return value;
}
function peers(value) {
  const first = captureLibraryEdits(emptySyncDocument(A), null, value, 100);
  return { a: first, b: mergeSyncDocuments(emptySyncDocument(B), [first]) };
}

test('sync file loading measures UTF-8 bytes and accepts a file exactly at its limit', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-sync-size-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'peer.json');
  const data = JSON.stringify({ name: '歌单' });
  await fs.writeFile(file, data);
  assert.deepEqual(await readJson(file, Buffer.byteLength(data)), { name: '歌单' });
  await assert.rejects(readJson(file, data.length), /大小上限/);
});

test('backups allowlist online playlist data and never contain local paths, trash or credentials', () => {
  const input = library(1);
  input.playlists[0].tracks.push({ kind: 'local', url: 'kilikili-local:private', localPath: 'C:\\private\\voice.wav', title: 'Local' });
  input.cookie = 'SECRET'; input.playlists[0].tracks[0].accessToken = 'SECRET';
  const backup = libraryBackup(input);
  assert.ok(!JSON.stringify(backup).includes('private') && !JSON.stringify(backup).includes('SECRET'));
  assert.equal(backup.library.playlists[0].tracks.length, 1);
  assert.deepEqual(readLibraryBackup(backup), portableLibrary(input));
  assert.deepEqual(readLibraryBackup(input), portableLibrary(input), 'legacy library.json can be migrated');
  assert.throws(() => readLibraryBackup({ ...backup, version: 2 }));
  assert.throws(() => readLibraryBackup({ version: 1, playlists: [{ id: 'bad', name: 'Bad', tracks: [{ url: 'https://evil.test' }] }] }));
});

test('simultaneous additions converge in either order and a second sync is idempotent', () => {
  const base = library(1), { a, b } = peers(base);
  const left = library(1, 2), right = library(1, 3);
  const da = captureLibraryEdits(a, portableLibrary(base), left, 200);
  const db = captureLibraryEdits(b, portableLibrary(base), right, 200);
  const ma = mergeSyncDocuments(da, [db]), mb = mergeSyncDocuments(db, [da]);
  const la = materializeLibrary(ma, left), lb = materializeLibrary(mb, right);
  assert.deepEqual(la.playlists, lb.playlists);
  assert.deepEqual(new Set(la.playlists[0].tracks.map(item => item.url)), new Set([1, 2, 3].map(id => track(id).url)));
  assert.deepEqual(captureLibraryEdits(ma, portableLibrary(la), la, 300), ma);
  assert.strictEqual(materializeLibrary(ma, la), la);
});

test('reordering unchanged playlists and songs survives exchange without creating new edits on the peer', () => {
  const base = library(1, 2);
  base.playlists.push({ id: 'other', name: 'Other', tracks: [] }, { id: 'third', name: 'Third', tracks: [] });
  const { a, b } = peers(base), local = clone(base);
  local.playlists.reverse(); local.playlists.at(-1).tracks.reverse();
  const changed = captureLibraryEdits(a, portableLibrary(base), local, 200);
  const document = mergeSyncDocuments(b, [changed]);
  const merged = materializeLibrary(document, base);
  assert.deepEqual(merged.playlists.map(list => list.id), local.playlists.map(list => list.id));
  assert.deepEqual(merged.playlists.at(-1).tracks, local.playlists.at(-1).tracks);
  assert.deepEqual(captureLibraryEdits(document, portableLibrary(merged), merged, 300), document);
});

test('import preserves local custom names unless the imported file explicitly customizes them', () => {
  const current = library(1), incoming = library(1, 2);
  Object.assign(current.playlists[0].tracks[0], { title: 'My title', customTitle: true, artist: 'My artist', customArtist: true });
  const merged = importLibrary(current, libraryBackup(incoming));
  assert.equal(merged.playlists[0].tracks[0].title, 'My title');
  assert.equal(merged.playlists[0].tracks[0].artist, 'My artist');
  Object.assign(incoming.playlists[0].tracks[0], { title: 'Imported title', customTitle: true });
  assert.equal(importLibrary(current, libraryBackup(incoming)).playlists[0].tracks[0].title, 'Imported title');
});

test('independent title and artist changes merge; tombstones defeat stale peers and explicit re-add works', () => {
  const base = library(1), { a, b } = peers(base);
  const left = clone(base), right = clone(base);
  Object.assign(left.playlists[0].tracks[0], { title: 'My title', customTitle: true });
  Object.assign(right.playlists[0].tracks[0], { artist: 'My artist', customArtist: true });
  let merged = mergeSyncDocuments(captureLibraryEdits(a, portableLibrary(base), left, 200),
    [captureLibraryEdits(b, portableLibrary(base), right, 200)]);
  const both = materializeLibrary(merged, base);
  assert.equal(both.playlists[0].tracks[0].title, 'My title');
  assert.equal(both.playlists[0].tracks[0].artist, 'My artist');
  const deleted = captureLibraryEdits(merged, portableLibrary(both), library(), 300);
  merged = mergeSyncDocuments(deleted, [b]);
  const removed = materializeLibrary(merged, base);
  assert.equal(removed.playlists[0].tracks.length, 0);
  assert.equal(removed.trash.length, 1, 'remote removal remains recoverable locally');
  const restored = captureLibraryEdits(merged, portableLibrary(removed), base, 400);
  assert.equal(materializeLibrary(restored, removed).playlists[0].tracks.length, 1);
});

test('playlist deletion keeps local audio on its own device, and local paths never enter sync records', () => {
  const base = library();
  base.playlists.push({ id: 'mine', name: 'Mine', tracks: [track(1),
    normalizeTrack({ kind: 'local', url: 'kilikili-local:own', localPath: 'D:\\own.wav', title: 'Own' })] });
  const { a } = peers(base);
  assert.ok(!JSON.stringify(a).includes('own.wav'));
  const deleted = captureLibraryEdits(a, portableLibrary(base), library(), 300);
  const result = materializeLibrary(deleted, base);
  assert.deepEqual(result.playlists.find(item => item.id === 'mine').tracks.map(item => item.kind), ['local']);
  assert.equal(result.trash.length, 1);
  assert.deepEqual(captureLibraryEdits(deleted, portableLibrary(result), result, 400), deleted);
});

test('capacity and malformed sync records fail rather than silently dropping songs', () => {
  const base = library(...Array.from({ length: MAX_PLAYLIST_TRACKS }, (_, i) => i + 1));
  const { a } = peers(base);
  const incoming = captureLibraryEdits(emptySyncDocument(B), null, library(MAX_PLAYLIST_TRACKS + 1), 200);
  assert.throws(() => materializeLibrary(mergeSyncDocuments(a, [incoming]), base), /容量/);
  const bad = clone(a); bad.records[0].value = 'not a valid field value';
  assert.throws(() => checkedSyncDocument(bad));
  assert.throws(() => checkedSyncDocument({ ...a, version: 2 }));
  const privateRecord = { key: JSON.stringify(['favorites', 'kilikili-local:secret', 'present']), at: 1, by: A, value: true };
  assert.throws(() => checkedSyncDocument({ ...emptySyncDocument(A), clock: 1, records: [privateRecord] }));
  assert.throws(() => checkedSyncDocument({ ...emptySyncDocument(A), clock: 1,
    records: [{ ...privateRecord, key: JSON.stringify(['favorites', '', 'present']) }] }));
});

test('three-way renderer saves retain remote additions while applying local removals and edits', () => {
  const base = library(1, 2), local = library(2), remote = library(1, 2, 3);
  local.playlists[0].tracks[0].title = 'Local edit';
  const merged = mergeLibraryEdits(base, local, remote);
  assert.deepEqual(merged.playlists[0].tracks.map(item => item.url), [track(2).url, track(3).url]);
  assert.equal(merged.playlists[0].tracks[0].title, 'Local edit');
  assert.deepEqual(importLibrary(library(1), libraryBackup(library(2))).playlists[0].tracks.map(item => item.url), [track(2).url, track(1).url]);
});

async function fixture(t, count = 2) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-sync-'));
  const cloud = path.join(directory, 'BaiduSync');
  await fs.mkdir(cloud);
  const devices = [];
  for (let i = 0; i < count; i++) {
    const profile = path.join(directory, `device-${i}`);
    const store = createLibraryStore(path.join(profile, 'library.json'));
    const events = [];
    const sync = createLibrarySync({ filePath: path.join(profile, 'library-sync.json'), store, intervalMs: 0,
      onLibrary: event => events.push(event) });
    devices.push({ profile, store, sync, events });
  }
  t.after(async () => { await Promise.all(devices.map(device => device.sync.dispose())); await fs.rm(directory, { recursive: true, force: true }); });
  return { directory, cloud, devices };
}

test('real files exchange two devices offline additions, deletions, reloads and stale UI saves', async t => {
  const { cloud, devices: [a, b] } = await fixture(t);
  await a.sync.saveLibrary(library(1));
  await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.configure(cloud); await b.sync.sync();
  assert.equal((await b.store.load()).playlists[0].tracks.length, 1);
  const baseA = await a.store.load(), baseB = await b.store.load();
  await a.sync.saveLibrary(library(1, 2), baseA);
  await b.sync.saveLibrary(library(1, 3), baseB);
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.equal((await a.store.load()).playlists[0].tracks.length, 3);
  assert.deepEqual((await a.store.load()).playlists, (await b.store.load()).playlists);
  // A delayed renderer snapshot based on the old library may remove 1 but must keep newly received 3.
  await a.sync.saveLibrary(library(2), library(1, 2));
  assert.deepEqual(new Set((await a.store.load()).playlists[0].tracks.map(item => item.url)), new Set([track(2).url, track(3).url]));
  await a.sync.sync(); await b.sync.sync();
  assert.equal((await b.store.load()).playlists[0].tracks.some(item => item.url === track(1).url), false);
  assert.ok((await b.store.load()).trash.length);
  assert.equal((await b.sync.status()).busy, false);
  assert.equal((await b.sync.status()).devices, 2);
  const reopened = createLibrarySync({ filePath: path.join(b.profile, 'library-sync.json'), store: b.store, intervalMs: 0 });
  try { await reopened.sync(); assert.equal((await b.store.load()).playlists[0].tracks.length, 2); }
  finally { await reopened.dispose(); }
  assert.ok(a.events.every((event, i) => event.revision === i + 1));
});

test('corrupt peer files cause no library changes or shared-file overwrite, and local saving remains available', async t => {
  const { cloud, devices: [a] } = await fixture(t, 1);
  await a.sync.saveLibrary(library(1));
  await a.sync.configure(cloud); await a.sync.sync();
  const folder = path.join(cloud, FOLDER), own = (await fs.readdir(folder)).find(name => name.endsWith('.json'));
  const original = await fs.readFile(path.join(folder, own), 'utf8');
  await fs.writeFile(path.join(folder, 'peer.json'), '{partial');
  await assert.rejects(a.sync.sync());
  assert.equal(await fs.readFile(path.join(folder, own), 'utf8'), original);
  assert.equal((await a.store.load()).playlists[0].tracks.length, 1);
  await a.sync.saveLibrary(library(1, 2));
  await fs.rm(path.join(folder, 'peer.json'));
  await a.sync.sync();
  assert.equal((await a.sync.status()).error, '');
  assert.equal((await a.store.load()).playlists[0].tracks.length, 2);
});

test('disabled sync keeps edits private until reenabled; imports back up before merging', async t => {
  const { cloud, devices: [a, b] } = await fixture(t);
  await a.sync.saveLibrary(library(1)); await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.configure(cloud); await b.sync.sync();
  await a.sync.setEnabled(false); await a.sync.saveLibrary(library(2));
  await assert.rejects(a.sync.sync(), /启用/);
  await b.sync.sync(); assert.equal((await b.store.load()).playlists[0].tracks[0].url, track(1).url);
  await a.sync.setEnabled(true); await a.sync.sync(); await b.sync.sync();
  assert.equal((await b.store.load()).playlists[0].tracks[0].url, track(2).url);
  await a.sync.importLibrary(libraryBackup(library(3)));
  assert.equal((await a.store.load()).playlists[0].tracks.length, 2);
  const backups = await fs.readdir(path.join(a.profile, 'library-sync-backups'));
  assert.ok(backups.length > 0);
  assert.ok(backups.some(name => name.endsWith('.json')));
});

test('a failed library commit replays the remote journal after restart even if peer files disappear', async t => {
  const { cloud, devices: [a, b] } = await fixture(t);
  await a.sync.saveLibrary(library(1)); await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.saveLibrary(library()); await b.sync.configure(cloud);
  await b.sync.dispose();
  const filePath = path.join(b.profile, 'library-sync.json');
  const interrupted = createLibrarySync({ filePath, intervalMs: 0,
    store: { load: b.store.load, flush: b.store.flush, save: async () => { throw new Error('Simulated disk failure'); } } });
  await assert.rejects(interrupted.sync(), /Simulated disk failure/);
  await interrupted.dispose();
  assert.equal((await b.store.load()).playlists[0].tracks.length, 0);
  for (const name of await fs.readdir(path.join(cloud, FOLDER))) await fs.rm(path.join(cloud, FOLDER, name));
  const reopened = createLibrarySync({ filePath, store: b.store, intervalMs: 0 });
  try {
    await reopened.sync();
    assert.equal((await b.store.load()).playlists[0].tracks[0].url, track(1).url);
  } finally { await reopened.dispose(); }
});

test('an unavailable cloud folder preserves local edits and retries once the folder returns', async t => {
  const { cloud, directory, devices: [a] } = await fixture(t, 1);
  await a.sync.saveLibrary(library(1)); await a.sync.configure(cloud); await a.sync.sync();
  const unavailable = path.join(directory, 'offline');
  await fs.rename(cloud, unavailable);
  await a.sync.saveLibrary(library(1, 2));
  await assert.rejects(a.sync.sync());
  assert.equal((await a.store.load()).playlists[0].tracks.length, 2);
  await fs.rename(unavailable, cloud); await a.sync.sync();
  assert.equal((await a.sync.status()).error, '');
  assert.equal((await a.sync.exportLibrary()).library.playlists[0].tracks.length, 2);
});
