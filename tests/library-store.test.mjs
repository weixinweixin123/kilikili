import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { emptyLibrary, trashTracks, restoreTrash } from '../shared/library.mjs';

const { createLibraryStore } = createRequire(import.meta.url)('../electron/library-store.cjs');
test('playlists persist across store recreation, updates and deletion', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-library-'));
  try {
    const file = path.join(directory, 'library.json');
    const store = createLibraryStore(file);
    assert.equal(await store.load(), null);
    const input = emptyLibrary();
    input.playlists.push({ id: 'my-list', name: '我的歌单', tracks: [
      { title: '自定义晴天', customTitle: true, url: 'https://www.bilibili.com/video/BV1xx411c7mD/?from=share', artist: 'UP', cover: '', duration: 240 },
    ] });
    const saved = await store.save(input);
    assert.deepEqual(await createLibraryStore(file).load(), saved);
    assert.equal(saved.playlists[1].tracks[0].url, 'https://www.bilibili.com/video/BV1xx411c7mD/');
    assert.equal(saved.playlists[1].tracks[0].title, '自定义晴天');
    assert.equal(saved.playlists[1].tracks[0].customTitle, true);
    await store.save(emptyLibrary());
    assert.deepEqual(await createLibraryStore(file).load(), emptyLibrary());
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('serialized playlist saves flush in order and leave no temporary files', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-library-'));
  try {
    const store = createLibraryStore(path.join(directory, 'library.json'));
    const writes = Array.from({ length: 20 }, (_, index) => store.save({
      version: 1, playlists: [{ id: 'favorites', name: 'x', tracks: [] }, { id: 'mine', name: `版本 ${index}`, tracks: [] }],
    }));
    await store.flush();
    await Promise.all(writes);
    assert.equal((await store.load()).playlists[1].name, '版本 19');
    assert.deepEqual((await fs.readdir(directory)).sort(), ['library.json', 'library.json.bak']);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('damaged or missing primary library restores a backup and preserves damaged originals', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-library-'));
  try {
    const file = path.join(directory, 'library.json');
    const value = emptyLibrary();
    value.playlists.push({ id: 'keep', name: '保留歌单', tracks: [] });
    const store = createLibraryStore(file);
    await store.save(value);
    await fs.writeFile(file, '{bad json');
    assert.deepEqual(await createLibraryStore(file).load(), value);
    const corrupt = (await fs.readdir(directory)).find(name => name.startsWith('library.json.corrupt-'));
    assert.equal(await fs.readFile(path.join(directory, corrupt), 'utf8'), '{bad json');
    await fs.unlink(file);
    assert.deepEqual(await createLibraryStore(file).load(), value);
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), value);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('unrecoverable damage cannot be silently replaced with an empty library', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-library-'));
  try {
    const file = path.join(directory, 'library.json');
    await fs.writeFile(file, '{bad json');
    const store = createLibraryStore(file);
    await assert.rejects(store.load(), { code: 'LIBRARY_INVALID' });
    await assert.rejects(store.save(emptyLibrary()), { code: 'LIBRARY_INVALID' });
    assert.equal(await fs.readFile(file, 'utf8'), '{bad json');
    assert.deepEqual(await fs.readdir(directory), ['library.json']);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('newer library formats are preserved even when an older backup is available', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-library-'));
  try {
    const file = path.join(directory, 'library.json');
    const future = JSON.stringify({ version: 2, playlists: [], futureData: true });
    await fs.writeFile(file, future);
    await fs.writeFile(`${file}.bak`, JSON.stringify(emptyLibrary()));
    const store = createLibraryStore(file);
    await assert.rejects(store.load(), { code: 'LIBRARY_VERSION' });
    await assert.rejects(store.save(emptyLibrary()), { code: 'LIBRARY_VERSION' });
    assert.equal(await fs.readFile(file, 'utf8'), future);
    await assert.rejects(createLibraryStore(path.join(directory, 'other.json')).save({ version: 2, playlists: [] }), { code: 'LIBRARY_VERSION' });
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('malformed playlists and tracks are not silently discarded from disk', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-library-'));
  try {
    const file = path.join(directory, 'library.json');
    const values = [
      null,
      { version: 1, playlists: [{ id: 'mine', name: 'test', tracks: [{ url: 'invalid' }] }] },
      { version: 1, playlists: [{ id: 'mine', name: '', tracks: [] }] },
      { version: 1, playlists: [{ id: 'mine', name: 'test', tracks: null }] },
      { version: 1, playlists: [emptyLibrary().playlists[0], emptyLibrary().playlists[0]] },
    ];
    for (const value of values) {
      const original = JSON.stringify(value);
      await fs.writeFile(file, original);
      const store = createLibraryStore(file);
      await assert.rejects(store.load(), { code: 'LIBRARY_INVALID' });
      await assert.rejects(store.save(emptyLibrary()), { code: 'LIBRARY_INVALID' });
      assert.equal(await fs.readFile(file, 'utf8'), original);
    }
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('an unreadable primary file is never replaced by a valid backup', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shengban-library-'));
  try {
    const file = path.join(directory, 'library.json');
    await fs.mkdir(file);
    await fs.writeFile(`${file}.bak`, JSON.stringify(emptyLibrary()));
    await assert.rejects(createLibraryStore(file).load());
    assert.equal((await fs.stat(file)).isDirectory(), true);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('trash survives disk recreation, unrelated edits and recovery from backup', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-trash-'));
  try {
    const file = path.join(directory, 'library.json');
    const store = createLibraryStore(file);
    const old = { version: 1, playlists: [{ id: 'favorites', name: '我喜欢的', tracks: [
      { url: 'https://www.bilibili.com/video/av123/', title: 'Song', artist: 'Custom artist', customArtist: true },
    ] }] };
    await fs.writeFile(file, JSON.stringify(old));
    const original = await store.load();
    assert.deepEqual(original.trash, []);
    const moved = trashTracks(original, 'favorites', [old.playlists[0].tracks[0].url]);
    await store.save(moved);
    const loaded = await createLibraryStore(file).load();
    assert.deepEqual(loaded, moved);
    await store.save({ ...loaded, playlists: [...loaded.playlists, { id: 'new', name: '新歌单', tracks: [] }] });
    await fs.writeFile(file, '{broken');
    const backup = await createLibraryStore(file).load();
    assert.deepEqual(backup, moved);
    const restored = restoreTrash(backup, backup.trash.map(entry => entry.id));
    await store.save(restored);
    assert.deepEqual(await createLibraryStore(file).load(), original);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('malformed trash cannot silently disappear on disk load or save', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-trash-invalid-'));
  try {
    const file = path.join(directory, 'library.json');
    const input = emptyLibrary();
    input.playlists[0].tracks.push({ url: 'https://www.bilibili.com/video/av1/', title: 'Song' });
    const valid = trashTracks(input, 'favorites', [input.playlists[0].tracks[0].url]);
    const entry = valid.trash[0];
    for (const trash of [null, {}, [null], [entry, entry], [{ ...entry, track: { url: 'bad' } }],
      [{ ...entry, playlistId: 'bad/path' }], [{ ...entry, playlistName: '' }],
      [{ ...entry, index: -1 }], [{ ...entry, nextUrl: 'https://evil.test/' }],
      [{ ...entry, deletedAt: 'yesterday' }]]) {
      const contents = JSON.stringify({ ...valid, trash });
      await fs.writeFile(file, contents);
      const store = createLibraryStore(file);
      await assert.rejects(store.load(), { code: 'LIBRARY_INVALID' });
      await assert.rejects(store.save(emptyLibrary()), { code: 'LIBRARY_INVALID' });
      assert.equal(await fs.readFile(file, 'utf8'), contents);
    }
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
