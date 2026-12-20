import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createLibraryStore } from '../electron/library-store.cjs';
import { createLibrarySync } from '../electron/library-sync.cjs';
import { createStudyStore } from '../electron/study-store.cjs';
import { checkedSyncDocument, wireSyncDocument } from '../shared/library-sync.mjs';
import { studyEdits, studyPrefix } from '../shared/study-sync.mjs';
import { togglePhraseMark, phraseTools } from '../shared/study-phrasing.mjs';
import { qqMusicSongUrl } from '../shared/qqmusic.mjs';

const song = studyPrefix + 'kilikili-netease:888997';
const line = '[19000,"時代"]';
const anchor = { line, x: .3, y: .4, word: '0:時代', offset: { x: 4, y: 8 } };
const stroke = { id: randomUUID(), anchor, color: '#4386f4', size: 3, kind: 'pen', path: 'M0 0Q1 3 4 5L8 9' };
const label = { id: randomUUID(), anchor, color: 'var(--text)', size: 20, kind: 'text', text: '拖两拍' };

test('cold start loads the study store while the library schema is still importing', () => {
  // This test file has already loaded the schemas. Reproduce main.cjs ordering with a fresh module cache.
  const startup = spawnSync(process.execPath, ['-e', `
    require('./electron/library-store.cjs');
    require('./electron/library-sync.cjs');
    const { createStudyStore } = require('./electron/study-store.cjs');
    const file = require('node:path').join(require('node:os').tmpdir(), crypto.randomUUID() + '.json');
    createStudyStore(file).read('kilikili:lyric-study:kilikili-netease:42')
      .then(page => console.log(JSON.stringify(page)));
  `], { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', windowsHide: true });
  assert.equal(startup.status, 0, startup.stderr);
  assert.deepEqual(JSON.parse(startup.stdout), { entries: {}, marks: [] });
});

for (const backend of ['folder', 'baidu']) {
  test('study sync through ' + backend + ' merges offline edits, migration and deletes, respects opt-out', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-study-'));
    const files = new Map();
    const cloud = {
      status: async () => ({ loggedIn: true, scope: 'b'.repeat(64) }),
      openTransport: async () => ({
        read: async () => Array.from(files, ([name, document]) => ({ name, document: structuredClone(document) })),
        write: async document => files.set(document.device + '.json', wireSyncDocument(document)),
      }),
    };
    const clients = [];
    async function device(id) {
      const dir = path.join(root, id);
      const notifications = [];
      const file = path.join(dir, 'study.json');
      const store = createStudyStore(file, songs => notifications.push(...songs));
      const sync = createLibrarySync({ filePath: path.join(dir, 'sync.json'), store: createLibraryStore(path.join(dir, 'library.json')),
        studyStore: store, intervalMs: 0, cloud });
      clients.push(sync);
      if (backend === 'baidu') await sync.configureCloud();
      else await sync.configure(root);
      return { store, sync, notifications, file };
    }
    t.after(async () => {
      for (const client of clients) await client.dispose();
      await fs.rm(root, { recursive: true, force: true });
    });
    const a = await device('a'), b = await device('b');
    const original = { entries: { [line]: { note: '换气', original: '時｜代' } }, marks: [stroke] };
    const migrated = studyEdits(song, {}, original);
    await a.store.edit(migrated, true);
    const qqSong = studyPrefix + qqMusicSongUrl('003dPfPq4VgCmz');
    await a.store.edit(studyEdits(qqSong, {}, { marks: [label] }));
    await a.sync.sync();
    await b.sync.sync();
    assert.ok(b.notifications.includes(song));
    assert.deepEqual((await b.store.read(qqSong)).marks, [label]);
    const base = await b.store.read(song);
    assert.deepEqual(base.entries[line].notes, [{ kind: '笔记', text: '换气' }]);
    assert.deepEqual(base.marks, [stroke]);
    await a.store.edit(studyEdits(song, base, { marks: [], entries: {
      [line]: { ...base.entries[line], original: togglePhraseMark(base.entries[line].original, 1, 'sustain'),
        words: { '0:時代': { hiragana: 'とき', romanized: 'toki' } } },
    } }));
    await b.store.edit(studyEdits(song, base, { marks: [stroke, label], entries: {
      [line]: { ...base.entries[line], translation: '时代' },
    } }));
    await a.sync.sync();
    await b.sync.sync();
    await a.sync.sync();
    const merged = await a.store.read(song);
    assert.deepEqual(merged, await b.store.read(song));
    assert.deepEqual(merged.marks, [label]);
    assert.equal(merged.entries[line].words['0:時代'].hiragana, 'とき');
    assert.equal(merged.entries[line].translation, '时代');
    assert.equal(merged.entries[line].original, `時${phraseTools.sustain.mark}｜代`);
    assert.deepEqual(await createStudyStore(a.file).read(song), merged);
    await a.sync.setCategory('study', false);
    await a.store.edit(studyEdits(song, { marks: [label] }, { marks: [] }));
    await b.store.edit(studyEdits(song, { entries: merged.entries }, { entries: {} }));
    await b.sync.sync();
    await a.sync.sync();
    await b.sync.sync();
    assert.deepEqual((await a.store.read(song)).entries, merged.entries);
    assert.deepEqual((await b.store.read(song)).marks, [label]);
    await a.sync.setCategory('study', true);
    await a.sync.sync();
    await b.sync.sync();
    assert.deepEqual(await b.store.read(song), { entries: {}, marks: [] });
    await b.store.edit(migrated, true);
    assert.deepEqual(await b.store.read(song), { entries: {}, marks: [] });
    const saved = JSON.parse(await fs.readFile(a.file, 'utf8'));
    saved.study.find(record => record.value?.kind === 'text').value.color = 'url(x)';
    assert.throws(() => checkedSyncDocument(saved), /批注/);
  });
}
