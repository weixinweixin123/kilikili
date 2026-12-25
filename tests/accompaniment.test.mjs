import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizeTrack } from '../shared/library.mjs';
import { checkedSyncDocument, emptySyncDocument, wireSyncDocument } from '../shared/library-sync.mjs';

const require = createRequire(import.meta.url);
const { createAccompanimentStore } = require('../electron/accompaniment-store.cjs');
const { createLibraryStore } = require('../electron/library-store.cjs');
const { createLibrarySync, FOLDER } = require('../electron/library-sync.cjs');

test('online accompaniments follow playlist sync including replacements and removals, with file paths only on the choosing device', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'kilikili-accompaniment-'));
  const directory = path.join(root, 'cloud');
  await mkdir(directory);
  const original = normalizeTrack({ url: 'https://www.bilibili.com/video/BV1xx411c7mD/', aliases: ['https://www.bilibili.com/video/av8/'] });
  const alias = normalizeTrack({ url: original.aliases[0] });
  const online = { kind: 'link', url: 'kilikili-netease:31' };
  const replacement = { kind: 'link', url: 'https://y.qq.com/n/ryqq/songDetail/003dPfPq4VgCmz' };
  const local = { kind: 'file', file: path.join(root, 'practice.wav') };
  const devices = ['sender', 'receiver'].map(name => {
    const file = path.join(root, name, 'accompaniments.json');
    const bindings = createAccompanimentStore(file, () => {});
    const sync = createLibrarySync({ filePath: path.join(root, name, 'sync.json'),
      store: createLibraryStore(path.join(root, name, 'library.json')), accompanimentStore: bindings });
    return { bindings, sync, file };
  });
  const [sender, receiver] = devices;
  t.after(async () => {
    await Promise.all(devices.map(({ sync }) => sync.dispose()));
    await rm(root, { recursive: true, force: true });
  });
  for (const { bindings, sync } of devices) {
    await bindings.load();
    await sync.configure(directory);
  }
  await sender.bindings.set(alias, online);
  await sender.sync.sync();
  await receiver.sync.sync();
  assert.deepEqual(receiver.bindings.get(original), online);

  const fileView = await sender.bindings.set(original, local);
  assert.deepEqual(fileView[original.url], { kind: 'file', name: 'practice.wav' });
  await sender.sync.sync();
  await receiver.sync.sync();
  assert.deepEqual(receiver.bindings.get(original), online);
  const publishedFile = path.join(directory, FOLDER);
  for (const file of await readdir(publishedFile)) {
    assert.ok(!(await readFile(path.join(publishedFile, file), 'utf8')).includes('practice.wav'));
  }
  const restarted = createAccompanimentStore(sender.file, () => {});
  await restarted.load();
  assert.deepEqual(restarted.get(original), local);

  await receiver.sync.setCategory('playlists', false);
  await sender.bindings.set(original, replacement);
  await sender.sync.sync();
  await receiver.sync.sync();
  assert.deepEqual(receiver.bindings.get(original), online);
  await receiver.sync.setCategory('playlists', true);
  await receiver.sync.sync();
  assert.deepEqual(receiver.bindings.get(original), replacement);
  assert.equal(receiver.bindings.get(alias), undefined);

  await receiver.bindings.set(original, null);
  await receiver.sync.sync();
  await sender.sync.sync();
  assert.equal(sender.bindings.get(original), undefined);
  const cloud = path.join(directory, FOLDER);
  const written = await Promise.all((await readdir(cloud)).map(file => readFile(path.join(cloud, file), 'utf8')));
  assert.ok(written.every(text => !text.includes('practice.wav')));
});

test('cloud cannot inject an accompaniment with a local track or arbitrary address', () => {
  const device = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
  const record = { url: 'kilikili-netease:12', source: 'kilikili-netease:31', at: 1, by: device };
  const document = { ...emptySyncDocument(device), clock: 1, songAccompaniments: [record] };
  assert.deepEqual(checkedSyncDocument(wireSyncDocument(document)).songAccompaniments, [record]);
  for (const source of ['file:///private/song.wav', 'kilikili-local:12345', 'https://example.org/audio', record.url]) {
    assert.throws(() => checkedSyncDocument({ ...document, songAccompaniments: [{ ...record, source }] }), /歌曲伴奏数据无效/);
  }
});
