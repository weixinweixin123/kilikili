import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rmdir, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { bindingSourceId, incompleteBindingCollection, recentBindingCollection } from '../shared/playlist-bindings.mjs';
import { createQQMusicPreviewRefresh, createQQMusicRefresh } from '../shared/qqmusic-refresh.mjs';
import { mergeBindingRecords, newActiveBindingIds, withBindingName, withBindingRecords } from '../shared/binding-sync.mjs';
import { checkedSyncDocument, materializeLibrary, wireSyncDocument } from '../shared/library-sync.mjs';
import { applyBindingCollection, nextBindingRetryDelay, readyBindingChecks } from '../shared/mobile-binding-refresh.mjs';
import { emptyLibrary, MAX_PLAYLIST_TRACKS, normalizeLibrary, normalizeTrack, saveQQMusicPlaylist, trashTracks } from '../shared/library.mjs';
const require = createRequire(import.meta.url);
const { createPlaylistBindings } = require('../electron/playlist-bindings.cjs');
const { createBilibiliCollections } = require('../electron/bilibili-collections.cjs');
const { createLibrarySync } = require('../electron/library-sync.cjs');
const { createLibraryStore } = require('../electron/library-store.cjs');
const song = id => normalizeTrack({ url: `kilikili-netease:${id}`, kind:'netease', title:`Song ${id}` });
const video = id => normalizeTrack({ url: `av${id}`.startsWith('av') ? `https://www.bilibili.com/video/av${id}/` : '', title:`Video ${id}` });
async function fixture(t) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'kilikili-bindings-'));
  const store = createLibraryStore(path.join(folder, 'library.json'));
  const sync = createLibrarySync({filePath:path.join(folder, 'sync.json'),store,intervalMs:0});
  await sync.saveLibrary(emptyLibrary());
  const state = { time:1000000, tracks:[song(1),song(2)], calls:0, fail:false, timers:[], updates:[] };
  const read = async id => { state.calls++; if(state.fail)throw new Error('offline'); return {id,name:'Source',tracks:state.tracks}; };
  const providers = {netease:{list:async()=>[{id:'99',name:'Source',count:2}],read},bilibili:{list:async()=>[],read}};
  const filePath = path.join(folder, 'bindings.json'), instances=[];
  const create = (onChange = () => {}) => {
    const instance=createPlaylistBindings({filePath,librarySync:sync,providers,now:()=>state.time,
      onChange:value=>{state.updates.push(value);onChange(value);},setTimer:(fn,delay)=>{const timer={fn,delay,cleared:false};state.timers.push(timer);return timer;},clearTimer:timer=>{timer.cleared=true;}});
    instances.push(instance);return instance;
  };
  t.after(async()=>{for(const instance of instances)await instance.dispose();await sync.dispose();await rm(folder,{recursive:true,force:true});});
  return {create,state,providers,sync,store,filePath};
}

test('collection links accept official formats, refuse spoofed hosts and arbitrary targets', () => {
  for(const [provider,link,id] of [['netease','https://music.163.com/#/playlist?id=99','99'],['netease','https://y.music.163.com/m/playlist?id=99','99'],
    ['bilibili','https://space.bilibili.com/42/favlist?fid=123&ftype=create','123'],['bilibili','https://www.bilibili.com/medialist/detail/ml123','123']]) {
    assert.equal(bindingSourceId(provider,link),id);assert.equal(bindingSourceId(provider,id),id);
  }
  for(const input of ['https://evil.test/42/favlist?fid=123','https://space.bilibili.com.evil.test/42/favlist?fid=123','https://user@space.bilibili.com/42/favlist?fid=123','https://space.bilibili.com:88/42/favlist?fid=123','0','-1','https://www.bilibili.com/video/BV17x411w7KC/'])assert.equal(bindingSourceId('bilibili',input),'');
});

test('binding directory retries request fresh provider data and can return a cached list with an error', async t => {
  const { create, providers } = await fixture(t);
  const items = [{ id: '2180241470', name: '已缓存歌单' }];
  const requests = [];
  providers.qqmusic = { async list(force) {
    requests.push(force);
    return force ? { items, error: '读取失败' } : { items };
  } };
  const bindings = create();
  assert.deepEqual(await bindings.list('qqmusic'), { items });
  assert.deepEqual(await bindings.list('qqmusic', true), { items, error: '读取失败' });
  assert.deepEqual(requests, [false, true]);
  assert.deepEqual(await bindings.list('bilibili'), { items: [] });
});

test('binding an open QQ Music account playlist rejects an obsolete account before saving or importing', async t => {
  const { create, providers, store } = await fixture(t);
  const source = '2180241470';
  const track = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const readStarted = Promise.withResolvers(), finish = Promise.withResolvers();
  let valid = false, reads = 0;
  providers.qqmusic = { async read(id) {
    reads++;
    readStarted.resolve();
    await finish.promise;
    return { id, name: 'QQ 音乐账号歌单', tracks: [track] };
  } };
  const bindings = create();
  const input = { playlistId: 'favorites', provider: 'qqmusic', source };
  const assertCurrent = () => {
    if (!valid) throw new Error('QQ 音乐账号已变化');
  };

  await assert.rejects(bindings.bind(input, assertCurrent), /账号已变化/);
  assert.equal(reads, 0);
  assert.deepEqual(await bindings.snapshot(), []);

  valid = true;
  const importing = bindings.bind(input, assertCurrent);
  await readStarted.promise;
  valid = false;
  finish.resolve();
  assert.match((await importing).bindings[0].error, /账号已变化/);
  assert.deepEqual((await store.load()).playlists[0].tracks, []);
});

test('returning to Windows refreshes overdue QQ Music and Douyin bindings once', async t => {
  const { create, state, providers, store } = await fixture(t);
  const sources = [
    { provider: 'qqmusic', id: '2180241470', url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' },
    { provider: 'douyin', id: '7500000000000000000', url: 'https://www.douyin.com/video/7500000000000000001' },
  ];
  const reads = [];
  let added = false;
  for (const { provider, url } of sources) {
    providers[provider] = { async read(id) {
      reads.push(provider);
      return { id, name: provider, tracks: added ? [normalizeTrack({ url })] : [] };
    } };
  }
  const bindings = create();
  for (const { provider, id } of sources) await bindings.bind({ playlistId: 'favorites', provider, source: id });
  await bindings.start();
  state.time += 5000;
  await state.timers.at(-1).fn();
  reads.length = 0;
  added = true;
  const regular = state.timers.at(-1);
  state.time += regular.delay - 1;
  await bindings.refreshIfDue();
  assert.deepEqual(reads, []);

  state.time += 1;
  await Promise.all([bindings.refreshIfDue(), bindings.refreshIfDue()]);
  await regular.fn();
  assert.equal(regular.cleared, true);
  assert.deepEqual(reads.sort(), ['douyin', 'qqmusic']);
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url).sort(), sources.map(source => source.url).sort());
  assert.equal(state.timers.at(-1).delay, 600000);
});

test('returning to the Windows app refreshes existing Bilibili bindings and retries incomplete pages', async t => {
  const { create, state, providers, store } = await fixture(t);
  const playlistId = 'favorites';
  const original = { id: 1, type: 2, bvid: 'BV17x411w7KC', title: 'Original video' };
  const added = { id: 2, type: 2, bvid: 'BV1xx411c7mD', title: 'New video' };
  let reads = 0;
  let total = 1;
  let videos = [original];
  providers.bilibili = createBilibiliCollections({
    async fetch() {
      reads++;
      return { ok: true, json: async () => ({ code: 0,
        data: { info: { id: 99, media_count: total }, medias: videos, has_more: false },
      }) };
    },
  });
  const before = create();
  await before.bind({ playlistId, provider: 'bilibili', source: '99' });
  await before.bind({ playlistId, provider: 'netease', source: '99' });
  await before.dispose();

  const bindings = create();
  await bindings.start();
  state.time += 5000;
  await state.timers.at(-1).fn();
  const regular = state.timers.at(-1);
  const readCount = reads;
  const neteaseReads = state.calls;
  const existingUrls = (await store.load()).playlists.find(list => list.id === playlistId).tracks.map(track => track.url);

  // The new favorite changes the total before Bilibili returns the corresponding row.
  total = 2;
  state.time += 59_999;
  await bindings.refreshBilibiliOnFocus();
  assert.equal(reads, readCount);
  state.time += 1;
  await Promise.all([bindings.refreshBilibiliOnFocus(), bindings.refreshBilibiliOnFocus()]);
  assert.equal(reads, readCount + 1);
  assert.match((await bindings.status()).bindings.find(binding => binding.provider === 'bilibili').error, /未完整读取/);

  for (const delay of [60_000, 120_000]) {
    const retry = state.timers.at(-1);
    assert.equal(retry.delay, delay);
    state.time += delay;
    if (delay === 120_000) videos = [added, original];
    await retry.fn();
  }
  assert.equal(reads, readCount + 3);
  assert.equal(state.calls, neteaseReads);
  assert.equal(regular.cleared, false);
  const check = (await bindings.status()).bindings.find(binding => binding.provider === 'bilibili');
  assert.equal(check.error, '');
  assert.equal(check.added, 1);
  const playlist = (await store.load()).playlists.find(list => list.id === playlistId);
  assert.deepEqual(playlist.tracks.map(track => track.url), [normalizeTrack({ url: added.bvid }).url, ...existingUrls]);
});

test('opening a local playlist refreshes only its bindings and respects cooldowns', async t => {
  const { create, state, providers, store, sync } = await fixture(t);
  const library = emptyLibrary();
  await sync.saveLibrary({ ...library, playlists: [...library.playlists, { id: 'other', name: 'Other', tracks: [] }] });
  const reads = [];
  const url = 'https://www.douyin.com/video/7500000000000000001';
  providers.douyin = { async read(id) {
    reads.push(id);
    if (state.fail) throw new Error('offline');
    return { id, name: '收藏夹', tracks: [normalizeTrack({ url })] };
  } };
  const bindings = create();
  const source = '7500000000000000000';
  await bindings.bind({ playlistId: 'favorites', provider: 'douyin', source });
  await bindings.bind({ playlistId: 'other', provider: 'douyin', source: '7500000000000000002' });
  reads.length = 0;

  state.time += 59_999;
  await bindings.refreshOpenedPlaylist('favorites');
  assert.deepEqual(reads, []);

  state.time += 1;
  state.fail = true;
  await Promise.all([bindings.refreshOpenedPlaylist('favorites'), bindings.refreshOpenedPlaylist('favorites')]);
  await bindings.refreshOpenedPlaylist('favorites');
  assert.deepEqual(reads, [source]);
  assert.equal((await store.load()).playlists[0].tracks[0].url, url);

  state.fail = false;
  state.time += 60_000;
  await bindings.refreshOpenedPlaylist('favorites');
  assert.deepEqual(reads, [source, source]);
});

test('startup resumes automatic QQ Music and Douyin checks after the binding file becomes readable', async t => {
  const { create, state, providers, store, filePath } = await fixture(t);
  const sources = [
    { provider: 'qqmusic', source: '2180241470', url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' },
    { provider: 'douyin', source: '7500000000000000000', url: 'https://www.douyin.com/video/7500000000000000001' },
  ];
  let includeNewTracks = false;
  for (const { provider, url } of sources) {
    providers[provider] = { async read(id) {
      return { id, name: provider, tracks: includeNewTracks ? [normalizeTrack({ url })] : [] };
    } };
  }
  const first = create();
  for (const { provider, source } of sources) await first.bind({ playlistId: 'favorites', provider, source });
  await first.dispose();
  const saved = await readFile(filePath);
  await writeFile(filePath, '{temporarily unreadable');
  const restarted = create();
  await assert.rejects(restarted.start(), /读取失败/);
  assert.equal(await readFile(filePath, 'utf8'), '{temporarily unreadable');
  const retry = state.timers.at(-1);
  assert.equal(retry.delay, 60_000);
  await assert.rejects(restarted.start(), /读取失败/);
  assert.equal(state.timers.at(-1), retry);

  await writeFile(filePath, saved);
  includeNewTracks = true;
  state.time += retry.delay;
  await retry.fn();
  const startupCheck = state.timers.at(-1);
  assert.equal(startupCheck.delay, 5000);
  state.time += startupCheck.delay;
  await startupCheck.fn();
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url).sort(),
    sources.map(source => source.url).sort());
  assert.equal(state.timers.at(-1).delay, 600_000);
});

test('receiving bindings queues new and rebound sources without rechecking synced song history', () => {
  const [qq, oldDouyin, newDouyin, removed] = [1, 2, 3, 4]
    .map(n => '11111111-1111-4111-8111-11111111111' + n);
  const base = { playlistId: 'favorites', by: qq, at: 1, name: '', seen: [] };
  const qqBinding = { ...base, id: qq, provider: 'qqmusic', sourceId: '2180241470' };
  const oldBinding = { ...base, id: oldDouyin, provider: 'douyin', sourceId: '7500000000000000000' };
  const before = [qqBinding, { ...oldBinding, at: 2, removed: true }];
  const after = mergeBindingRecords(before, [
    { ...qqBinding, name: 'QQ 音乐歌单', seen: ['https://y.qq.com/n/ryqq/songDetail/003dPfPq4VgCmz'] },
    { ...oldBinding, id: newDouyin, at: 3 },
    { ...oldBinding, id: removed, sourceId: '7500000000000000001', at: 2, removed: true },
  ]);
  assert.deepEqual(newActiveBindingIds(before, after), [newDouyin]);
  assert.deepEqual(new Set(newActiveBindingIds([], after)), new Set([qq, newDouyin]));
});

test('mobile binding refresh groups due bindings to the same source and keeps providers independent', () => {
  const bindings = [
    { id: 'active-douyin', provider: 'douyin', sourceId: '1', due: 0 },
    { id: 'next-douyin', provider: 'douyin', sourceId: '2', due: 0 },
    { id: 'due-qq', provider: 'qqmusic', sourceId: '1', due: 50 },
    { id: 'received-qq', provider: 'qqmusic', sourceId: '2', due: 200 },
    { id: 'due-received-qq', provider: 'qqmusic', sourceId: '2', due: 80 },
    { id: 'later-qq', provider: 'qqmusic', sourceId: '2', due: 300 },
    { id: 'bilibili', provider: 'bilibili', sourceId: '2', due: 70 },
    { id: 'netease', provider: 'netease', sourceId: '1', due: 120 },
  ];
  const pending = new Map([['active-douyin', true]]);
  const urgent = new Set(['next-douyin', 'received-qq']);
  const select = now => readyBindingChecks(bindings, pending, urgent, record => record.due, now).map(record => record.id);
  assert.deepEqual(select(100), ['received-qq', 'bilibili', 'due-received-qq']);
  assert.equal(urgent.has('next-douyin'), true);
  pending.set('received-qq', true);
  assert.deepEqual(select(120), ['bilibili', 'netease']);
  pending.delete('active-douyin');
  assert.deepEqual(select(120), ['next-douyin', 'bilibili', 'netease']);
});

test('mobile binding checks back off after failures and can refresh immediately on reconnect', () => {
  const binding = { id: 'folder', provider: 'douyin', sourceId: '7345613456789012345' };
  const now = 8_000;
  const delay = [0, 60_000, 120_000, 240_000, 600_000].map(nextBindingRetryDelay);
  assert.deepEqual(delay, [60_000, 120_000, 240_000, 600_000, 600_000]);
  const retryAt = () => now + delay[2];
  const select = urgent => readyBindingChecks([binding], new Map(), urgent, retryAt, now);
  assert.deepEqual(select(new Set()), []);
  assert.deepEqual(select(new Set([binding.id])), [binding]);
});

test('binding names follow the latest successful refresh while preserving both devices’ imported tracks', () => {
  const device = '11111111-1111-4111-8111-111111111111';
  const first = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const second = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/003dPfPq4VgCmz' });
  const older = { id: device, by: device, at: 10, playlistId: 'favorites', provider: 'qqmusic', sourceId: '2180241470',
    name: 'Z 旧名称', seen: [first.url] };
  const renamed = withBindingName(older, 'A 新名称', 30);
  const outdated = { ...older, nameAt: 20, seen: [second.url] };
  for (const revisions of [[renamed, outdated], [outdated, renamed], [older, renamed]]) {
    const [current] = mergeBindingRecords(revisions.slice(0, 1), revisions.slice(1));
    assert.equal(current.name, renamed.name);
    assert.equal(current.nameAt, 30);
    assert.ok(current.seen.includes(first.url));
    if (revisions.includes(outdated)) assert.ok(current.seen.includes(second.url));
  }
  const document = withBindingRecords({ format: 'kilikili-playlist-sync', version: 1, device, clock: 0, records: [] }, [renamed]);
  assert.equal(document.clock, 30);
  assert.deepEqual(checkedSyncDocument(wireSyncDocument(document)).playlistBindings, [renamed]);
  assert.throws(() => checkedSyncDocument({ ...document, clock: 29 }), /绑定同步数据无效/);
  const { binding, library, added } = applyBindingCollection(emptyLibrary(), renamed,
    { id: renamed.sourceId, name: older.name, tracks: [second] }, older, 40);
  assert.equal(binding.name, renamed.name);
  assert.equal(binding.nameAt, 30);
  assert.deepEqual(binding.seen, [second.url, first.url]);
  assert.equal(added, 1);
  assert.equal(applyBindingCollection(library, renamed,
    { id: renamed.sourceId, name: renamed.name, tracks: [first, second] }).added, 0);
});

test('initial binding imports every item beyond 500 and retains current edits; repeat checks put only new songs first',async t=>{
  const {create,state,sync,store,filePath}=await fixture(t);
  const current=emptyLibrary();current.playlists[0].tracks=[{...song(1),title:'My title',customTitle:true}];
  await sync.saveLibrary(current);
  state.tracks=Array.from({length:650},(_,i)=>song(i+1));
  const binding=create();let result=await binding.bind({playlistId:'favorites',provider:'netease',source:'99'});
  assert.equal(result.bindings[0].added,649);assert.equal((await store.load()).playlists[0].tracks.length,650);
  assert.equal((await store.load()).playlists[0].tracks.find(track => track.url === song(1).url).title,'My title');
  assert.ok(!JSON.stringify(result).includes('seen'));
  state.tracks=[song(2),song(651)];await binding.sync();
  assert.equal((await store.load()).playlists[0].tracks.length,651);
  const tracks = (await store.load()).playlists[0].tracks;
  assert.equal(tracks[0].url,song(651).url);
  assert.equal(tracks.at(-1).url,song(1).url,'remote removal preserves imported items');
  assert.ok(JSON.parse(await readFile(filePath,'utf8')).bindings[0].seen.includes(song(651).url));
});

test('mixed sources deduplicate; deliberate local removal survives restart; unbinding preserves music',async t=>{
  const {create,state,sync,store}=await fixture(t);const first=create();
  await first.bind({playlistId:'favorites',provider:'netease',source:'99'});
  await assert.rejects(first.bind({playlistId:'favorites',provider:'netease',source:'99'}),/已绑定/);
  state.tracks=[video(1)];await first.bind({playlistId:'favorites',provider:'bilibili',source:'100'});
  await sync.saveLibrary(trashTracks(await store.load(),'favorites',[song(1).url]));
  await first.dispose();const second=create();state.tracks=[song(1),song(2),song(3)];
  const list=(await second.status()).bindings;await second.remove(list.find(item=>item.provider==='bilibili').id);
  await second.sync();
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track=>track.url),[song(3).url,video(1).url,song(2).url]);
  await second.remove(list.find(item=>item.provider==='netease').id);
  state.tracks=[song(4)];await second.sync();assert.equal((await store.load()).playlists[0].tracks.length,3);
});

test('failed reads and capacity failures retain old songs and retry new tracks after recovery',async t=>{
  const {create,state,sync,store}=await fixture(t);const binding=create();state.fail=true;
  let result=await binding.bind({playlistId:'favorites',provider:'netease',source:'99'});
  assert.match(result.bindings[0].error,/offline/);assert.equal((await store.load()).playlists[0].tracks.length,0);
  state.fail=false;await binding.sync();assert.equal((await store.load()).playlists[0].tracks.length,2);
  const full=emptyLibrary();full.playlists[0].tracks=Array.from({length:MAX_PLAYLIST_TRACKS},(_,i)=>song(i+1));await sync.saveLibrary(full);
  state.tracks=[song(MAX_PLAYLIST_TRACKS+1)];result=await binding.sync();assert.match(result.bindings[0].error,/空间不足/);
  assert.equal((await store.load()).playlists[0].tracks.length,MAX_PLAYLIST_TRACKS);
  await sync.saveLibrary(emptyLibrary());await binding.sync();assert.equal((await store.load()).playlists[0].tracks[0].url,song(MAX_PLAYLIST_TRACKS+1).url);
});

test('slow remote reads preserve intervening renderer edits, and never recreate deleted targets',async t=>{
  const {create,providers,sync,store}=await fixture(t);const binding=create();
  let resolve,enter;const entered=new Promise(r=>enter=r);const gate=new Promise(r=>resolve=r);
  providers.netease.read=async id=>{enter();await gate;return {id,name:'Slow',tracks:[song(2)]};};
  const work=binding.bind({playlistId:'favorites',provider:'netease',source:'99'});await entered;
  const local=emptyLibrary();local.playlists[0].tracks=[song(1)];await sync.saveLibrary(local);resolve();await work;
  assert.deepEqual((await store.load()).playlists[0].tracks.map(item=>item.url),[song(2).url,song(1).url]);
  const withList=await store.load();withList.playlists.push({id:'removed',name:'Removed',tracks:[]});await sync.saveLibrary(withList);
  let release,started;const nextEntered=new Promise(r=>started=r),pending=new Promise(r=>release=r);
  providers.netease.read=async id=>{started();await pending;return {id,name:'Slow',tracks:[song(3)]};};
  const next=binding.bind({playlistId:'removed',provider:'netease',source:'100'});await nextEntered;
  const changed=await store.load();changed.playlists=changed.playlists.filter(item=>item.id!=='removed');await sync.saveLibrary(changed);release();await next;
  assert.equal((await binding.status()).bindings.some(item=>item.playlistId==='removed'),false);
  assert.equal((await store.load()).playlists.some(item=>item.id==='removed'),false);
});

test('periodic refresh starts after launch and imports later additions without a manual action',async t=>{
  const {create,state,store}=await fixture(t);const binding=create();
  await binding.bind({playlistId:'favorites',provider:'netease',source:'99'});await binding.start();
  assert.equal(state.timers.at(-1).delay,5000);state.tracks=[song(1),song(2),song(3)];
  await state.timers.at(-1).fn();
  assert.equal((await store.load()).playlists[0].tracks.length,3);assert.equal(state.timers.at(-1).delay,600000);
});

test('checking one bound source remains available during another provider’s read', { timeout: 5000 }, async t => {
  const { create, providers, state, store } = await fixture(t);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const song = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  let slow = false, qqTracks = [], douyinReads = 0, qqReads = 0;
  providers.douyin = { async read(id) {
    douyinReads++;
    if (slow) { entered.resolve(); await release.promise; }
    return { id, name: '抖音收藏夹', tracks: [] };
  } };
  providers.qqmusic = { async read(id) { qqReads++; return { id, name: 'QQ 音乐歌单', tracks: qqTracks }; } };
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'netease', source: '99' });
  await bindings.bind({ playlistId: 'favorites', provider: 'douyin', source: '7345613456789012345' });
  const initial = await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: '2180241470' });
  const douyin = initial.bindings.find(entry => entry.provider === 'douyin');
  const qq = initial.bindings.find(entry => entry.provider === 'qqmusic');
  slow = true;
  const slowCheck = bindings.syncBinding(douyin.id);
  try {
    await entered.promise;
    assert.equal((await bindings.status()).bindings.find(entry => entry.id === douyin.id).checking, true);
    qqTracks = [song];
    const checked = await bindings.syncBinding(qq.id);
    assert.ok(checked.busy);
    assert.equal(checked.bindings.find(entry => entry.id === qq.id).checking, false);
    assert.equal(checked.bindings.find(entry => entry.id === qq.id).added, 1);
    assert.ok((await store.load()).playlists[0].tracks.some(track => track.url === song.url));
    await bindings.syncBinding(douyin.id);
    assert.equal(douyinReads, 2);
    assert.equal(qqReads, 2);
    assert.equal(state.calls, 1);
  } finally {
    release.resolve();
    await slowCheck;
  }
  assert.equal((await bindings.status()).busy, false);
});

for (const firstBinding of ['local', 'cloud']) {
  test(`the first ${firstBinding} binding starts periodic checks while its provider is still reading`, { timeout: 5000 }, async t => {
    const { create, providers, state, store } = await fixture(t);
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    const nextSong = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
    let qqTracks = [];
    providers.douyin = { async read(id) { started.resolve(); await release.promise; return { id, name: '抖音', tracks: [] }; } };
    providers.qqmusic = { async read(id) { return { id, name: 'QQ 音乐', tracks: qqTracks }; } };
    const bindings = create();
    await bindings.start();
    assert.equal(state.timers.length, 0);
    const by = '11111111-1111-4111-8111-111111111111';
    const douyin = { playlistId: 'favorites', provider: 'douyin', sourceId: '7345613456789012345' };
    const incoming = (id, identity) => ({ ...identity, id, by, at: state.time, name: '', seen: [] });
    let firstRead;
    try {
      if (firstBinding === 'local') {
        firstRead = bindings.bind({ ...douyin, source: douyin.sourceId });
      } else {
        await bindings.apply([incoming(by, douyin)]);
        firstRead = state.timers.findLast(timer => timer.delay === 1000).fn();
      }
      await started.promise;
      const periodic = state.timers.find(timer => timer.delay === 600_000);
      assert.ok(periodic);

      await bindings.apply([incoming('22222222-2222-4222-8222-222222222222', {
        playlistId: 'favorites', provider: 'qqmusic', sourceId: '2180241470',
      })]);
      await state.timers.findLast(timer => timer.delay === 1000).fn();
      qqTracks = [nextSong];
      state.time += periodic.delay;
      await periodic.fn();
      assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url), [nextSong.url]);
    } finally {
      release.resolve();
      await firstRead;
    }
  });
}

test('manual checks preserve the startup check and slow providers cannot delay later regular checks', { timeout: 5000 }, async t => {
  const { create, providers, state, store } = await fixture(t);
  const qqId = '2180241470';
  const firstSong = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const nextSong = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/003dPfPq4VgCmz' });
  const douyinRead = Promise.withResolvers(), releaseDouyin = Promise.withResolvers(), firstCheck = Promise.withResolvers();
  let phase = 'setup', douyinReads = 0;
  providers.douyin = { async read(id) {
    douyinReads++;
    if (phase !== 'setup') { douyinRead.resolve(); await releaseDouyin.promise; }
    return { id, name: '抖音收藏夹', tracks: [] };
  } };
  providers.qqmusic = { async read(id) {
    if (phase === 'startup') throw new Error('offline');
    const tracks = phase === 'regular' ? [firstSong, nextSong] : phase === 'retry' ? [firstSong] : [];
    return { id, name: 'QQ 音乐歌单', tracks };
  } };
  const bindings = create(({ bindings }) => {
    if (bindings.some(binding => binding.provider === 'qqmusic' && binding.error === 'offline')) firstCheck.resolve();
  });
  await bindings.bind({ playlistId: 'favorites', provider: 'douyin', source: '7345613456789012345' });
  await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: qqId });
  await bindings.start();
  const startup = state.timers.at(-1);
  await bindings.syncProvider('qqmusic', new Map());
  assert.equal(state.timers.at(-1), startup);
  assert.equal(startup.cleared, false);

  phase = 'startup';
  state.time += startup.delay;
  const first = startup.fn();
  try {
    await Promise.all([douyinRead.promise, firstCheck.promise]);
    await new Promise(resolve => setImmediate(resolve));
    const regular = state.timers.findLast(timer => timer.delay === 600_000);
    const retry = state.timers.findLast(timer => timer.delay === 60_000);
    assert.ok(regular, 'the regular check is scheduled before a slow read completes');
    assert.ok(retry, 'QQ Music schedules its retry before Douyin finishes');
    phase = 'retry';
    state.time += retry.delay;
    await retry.fn();
    assert.ok((await store.load()).playlists[0].tracks.some(track => track.url === firstSong.url));
    phase = 'regular';
    state.time += regular.delay - retry.delay;
    await regular.fn();
    assert.ok((await store.load()).playlists[0].tracks.some(track => track.url === nextSong.url));
    assert.equal(douyinReads, 2, 'the running Douyin request is not queued again');
  } finally {
    releaseDouyin.resolve();
    await first;
  }
});

test('a scheduled check reads a shared QQ Music source once and imports separately for each playlist', async t => {
  const { create, providers, state, store, sync } = await fixture(t);
  const id = '2180241470';
  const track = mid => normalizeTrack({ url: `https://y.qq.com/n/ryqq/songDetail/${mid}` });
  const removed = track('004dPfPq4VgCmz');
  const added = track('003dPfPq4VgCmz');
  let reads = 0, offline = false, tracks = [removed];
  providers.qqmusic = { async read(sourceId) {
    assert.equal(sourceId, id);
    reads++;
    if (offline) throw new Error('offline');
    return { id, name: 'QQ 音乐', tracks };
  } };
  const initial = emptyLibrary();
  initial.playlists.push({ id: 'other', name: 'Other', tracks: [] });
  await sync.saveLibrary(initial);
  const bindings = create();
  for (const playlistId of ['favorites', 'other']) await bindings.bind({ playlistId, provider: 'qqmusic', source: id });
  const local = await store.load();
  local.playlists.find(playlist => playlist.id === 'favorites').tracks = [];
  await sync.saveLibrary(local);
  await bindings.start();
  const startup = state.timers.at(-1);
  offline = true;
  reads = 0;
  await startup.fn();
  assert.equal(reads, 1);
  assert.ok((await bindings.status()).bindings.every(binding => binding.error === 'offline'));

  const retry = state.timers.at(-1);
  offline = false;
  tracks = [removed, added];
  state.time += retry.delay;
  await retry.fn();
  assert.equal(reads, 2);
  assert.ok((await bindings.status()).bindings.every(binding => !binding.error && binding.added === 1));
  const { playlists } = await store.load();
  assert.deepEqual(playlists.find(playlist => playlist.id === 'favorites').tracks.map(item => item.url), [added.url]);
  assert.deepEqual(playlists.find(playlist => playlist.id === 'other').tracks.map(item => item.url), [added.url, removed.url]);
});

test('a periodic check catches up the other QQ Music bindings after a manual refresh', { timeout: 10000 }, async t => {
  const { create, providers, state, store } = await fixture(t);
  const visibleId = '2180241470', otherId = '2180241471';
  const song = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const entered = Promise.withResolvers(), release = Promise.withResolvers(), imported = Promise.withResolvers();
  let setup = true;
  const reads = [];
  providers.qqmusic = { async read(id) {
    if (setup) return { id, name: 'QQ 音乐歌单', tracks: [] };
    reads.push(id);
    if (id === visibleId) {
      entered.resolve();
      await release.promise;
    }
    return { id, name: 'QQ 音乐歌单', tracks: id === otherId ? [song] : [] };
  } };
  const bindings = create(({ bindings }) => {
    if (bindings.some(binding => binding.sourceId === otherId && binding.added === 1)) imported.resolve();
  });
  for (const source of [visibleId, otherId]) await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source });
  await bindings.start();
  const startup = state.timers.at(-1);
  const { id } = (await bindings.status()).bindings.find(binding => binding.sourceId === visibleId);
  setup = false;
  const manual = bindings.syncBinding(id);
  try {
    await entered.promise;
    state.time += startup.delay;
    await startup.fn();
    assert.deepEqual(reads, [visibleId]);
  } finally {
    release.resolve();
    await manual;
  }
  await imported.promise;
  assert.deepEqual(reads, [visibleId, otherId]);
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url), [song.url]);
});

test('returning to Windows runs an overdue early binding retry without rereading other sources', async t => {
  const { create, providers, state, store } = await fixture(t);
  const first = normalizeTrack({ url: 'https://www.douyin.com/video/7321000000000000001' });
  const second = normalizeTrack({ url: 'https://www.douyin.com/video/7321000000000000002' });
  const recovering = '7345613456789012345', unavailable = '7345613456789012346';
  const reads = [];
  let attempt = 0;
  providers.douyin = { async read(id) {
    reads.push(id);
    if (attempt === 1 || (attempt === 2 && id === unavailable)) throw new Error('抖音收藏夹暂不可用');
    return { id, name: '抖音来源', tracks: attempt ? [first, second] : [first] };
  } };
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'netease', source: '99' });
  await bindings.bind({ playlistId: 'favorites', provider: 'douyin', source: recovering });
  await bindings.bind({ playlistId: 'favorites', provider: 'douyin', source: unavailable });
  await bindings.start();
  const startup = state.timers.at(-1);
  attempt = 1;
  state.time += startup.delay;
  await startup.fn();
  const failed = await bindings.status();
  assert.ok(failed.bindings.filter(binding => binding.provider === 'douyin').every(binding => binding.error));
  assert.equal((await store.load()).playlists[0].tracks.length, 3);

  const [regular, retry] = state.timers.slice(-2);
  assert.equal(regular.delay, 600_000);
  assert.equal(retry.delay, 60_000);
  const timerCount = state.timers.length;
  reads.length = 0;
  attempt = 2;
  state.time += retry.delay - 1;
  await bindings.refreshIfDue();
  assert.deepEqual(reads, []);
  state.time++;
  await Promise.all([bindings.refreshIfDue(), bindings.refreshIfDue()]);
  await retry.fn();
  const recovered = await bindings.status();
  assert.deepEqual(reads, [recovering, unavailable]);
  assert.equal(retry.cleared, true);
  assert.equal(state.calls, 2, 'the successful NetEase binding is only checked on the regular schedule');
  assert.equal(regular.cleared, false);
  assert.equal(state.timers.length, timerCount, 'a failed early retry waits for the next regular check');
  assert.equal(recovered.bindings.find(binding => binding.sourceId === recovering).error, '');
  assert.match(recovered.bindings.find(binding => binding.sourceId === unavailable).error, /暂不可用/);
  assert.deepEqual((await store.load()).playlists[0].tracks.slice(0, 2), [second, first]);
});

test('a truncated QQ Music response stays pending until the scheduled binding refresh reads the entire playlist', async t => {
  const { create, providers, state, store } = await fixture(t);
  const first = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const second = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/003dPfPq4VgCmz' });
  let partial = true;
  providers.qqmusic = { read: async id => ({ id, name: 'QQ 音乐歌单', tracks: partial ? [first] : [first, second], partial }) };
  const bindings = create();
  const result = await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: '2180241470' });
  assert.match(result.bindings[0].error, /未完整读取/);
  assert.equal(result.bindings[0].lastCheckedAt, 0);
  assert.deepEqual((await store.load()).playlists[0].tracks, []);
  await bindings.start();

  partial = false;
  await state.timers.at(-1).fn();
  const updated = await bindings.status();
  assert.equal(updated.bindings[0].error, '');
  assert.equal(updated.bindings[0].added, 2);
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url), [first.url, second.url]);
});

test('QQ Music and Douyin bindings recover after the first Windows network retry fails', async t => {
  const { create, providers, state, store } = await fixture(t);
  const sources = [
    { provider: 'qqmusic', id: '2180241470', track: normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' }),
      error: new TypeError('fetch failed', { cause: Object.assign(new Error('offline'), { code: 'ENETUNREACH' }) }) },
    { provider: 'douyin', id: '7345613456789012345', track: normalizeTrack({ url: 'https://www.douyin.com/video/7321000000000000001' }),
      error: new Error('net::ERR_INTERNET_DISCONNECTED') },
  ];
  let phase = 'setup';
  const reads = [];
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'netease', source: '99' });
  for (const { provider, id, track, error } of sources) {
    providers[provider] = { async read(sourceId) {
      assert.equal(sourceId, id);
      reads.push([provider, phase]);
      if (phase === 'offline') throw error;
      if (phase === 'service unavailable') throw Object.assign(new Error('服务暂不可用'), { httpStatus: 503 });
      if (phase === 'timed out') throw new DOMException('The operation timed out', 'TimeoutError');
      return { id, name: provider, tracks: phase === 'online' ? [track] : [] };
    } };
    await bindings.bind({ playlistId: 'favorites', provider, source: id });
  }
  await bindings.start();
  const startup = state.timers.at(-1);
  phase = 'offline';
  state.time += startup.delay;
  await startup.fn();
  phase = 'service unavailable';
  const firstRetry = state.timers.at(-1);
  assert.equal(firstRetry.delay, 60_000);
  state.time += firstRetry.delay;
  await firstRetry.fn();
  const nextRetry = state.timers.at(-1);
  assert.equal(nextRetry.delay, 120_000);
  phase = 'timed out';
  state.time += nextRetry.delay;
  await nextRetry.fn();
  const finalRetry = state.timers.at(-1);
  assert.equal(finalRetry.delay, 240_000);

  phase = 'online';
  state.time += finalRetry.delay;
  await finalRetry.fn();
  assert.equal(state.calls, 2, 'only failed sources are checked before the next regular refresh');
  assert.deepEqual(reads.filter(([, phase]) => phase === 'online').map(([provider]) => provider).sort(), ['douyin', 'qqmusic']);
  const urls = new Set((await store.load()).playlists[0].tracks.map(track => track.url));
  assert.ok(sources.every(({ track }) => urls.has(track.url)));
  assert.ok((await bindings.status()).bindings.every(binding => !binding.error));
});

test('incomplete QQ Music and Douyin collection pages retry until both sources return full results', async t => {
  const { create, providers, state, store } = await fixture(t);
  const qq = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const douyin = normalizeTrack({ url: 'https://www.douyin.com/video/7321000000000000001' });
  let partial = true;
  providers.qqmusic = { read: async id => ({ id, name: 'QQ 音乐', tracks: [qq], partial }) };
  providers.douyin = { async read(id) {
    if (partial) throw incompleteBindingCollection('抖音收藏夹未完整读取，请稍后重试');
    return { id, name: '抖音收藏夹', tracks: [douyin] };
  } };
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: '2180241470' });
  await bindings.bind({ playlistId: 'favorites', provider: 'douyin', source: '7345613456789012345' });
  await bindings.start();

  async function runNext(delay) {
    const timer = state.timers.at(-1);
    assert.equal(timer.delay, delay);
    state.time += delay;
    await timer.fn();
  }

  await runNext(5000);
  await runNext(60_000);
  assert.deepEqual((await store.load()).playlists[0].tracks, []);
  partial = false;
  await runNext(120_000);
  assert.deepEqual(new Set((await store.load()).playlists[0].tracks.map(track => track.url)), new Set([qq.url, douyin.url]));
  assert.ok((await bindings.status()).bindings.every(binding => !binding.error && binding.added === 1));
});

test('signing in retries bindings for the affected providers and preserves the regular refresh timer', async t => {
  const { create, providers, state, store } = await fixture(t);
  const qq = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const douyin = normalizeTrack({ url: 'https://www.douyin.com/video/7321000000000000001' });
  let signedIn = false;
  const reads = [];
  for (const [source, track] of [['qqmusic', qq], ['douyin', douyin]]) {
    providers[source] = { async read(id) {
      reads.push(source);
      if (!signedIn) throw new Error('请先登录');
      return { id, name: '来源', tracks: [track] };
    } };
  }
  const binding = create();
  await binding.bind({ playlistId: 'favorites', provider: 'netease', source: '99' });
  await binding.bind({ playlistId: 'favorites', provider: 'qqmusic', source: '2180241470' });
  await binding.bind({ playlistId: 'favorites', provider: 'douyin', source: '7345613456789012345' });
  await binding.start();
  const periodic = state.timers.at(-1);
  signedIn = true;
  reads.length = 0;
  binding.requestProviderRefresh('qqmusic');
  const loginCheck = state.timers.at(-1);
  binding.requestProviderRefresh('douyin');
  binding.requestProviderRefresh('douyin');
  assert.equal(state.timers.at(-1), loginCheck);
  assert.equal(loginCheck.delay, 1000);
  await loginCheck.fn();
  const result = await binding.status();
  assert.deepEqual(reads.sort(), ['douyin', 'qqmusic']);
  assert.equal(state.calls, 1);
  assert.equal(periodic.cleared, false);
  assert.ok(result.bindings.every(entry => !entry.error));
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url).sort(),
    [song(1).url, song(2).url, qq.url, douyin.url].sort());
});

test('renewing a Douyin session retries only failed Douyin bindings', async t => {
  const { create, providers, state, store } = await fixture(t);
  const [recovering, healthy] = ['7345613456789012345', '7345613456789012346'];
  const video = normalizeTrack({ url: 'https://www.douyin.com/video/7321000000000000001' });
  const reads = [];
  let signedIn = false;
  providers.douyin = { async read(id) {
    reads.push(id);
    if (id === recovering && !signedIn) throw new Error('抖音会话已失效');
    return { id, name: '抖音收藏夹', tracks: id === recovering ? [video] : [] };
  } };
  providers.qqmusic = { async read() { reads.push('qqmusic'); throw new Error('请先登录 QQ 音乐'); } };
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: '2180241470' });
  for (const source of [recovering, healthy]) await bindings.bind({ playlistId: 'favorites', provider: 'douyin', source });
  await bindings.start();
  const periodic = state.timers.at(-1);

  signedIn = true;
  reads.length = 0;
  bindings.retryFailedBindings('douyin');
  const retry = state.timers.at(-1);
  bindings.retryFailedBindings('douyin');
  assert.equal(state.timers.at(-1), retry);
  assert.equal(retry.delay, 1000);
  await retry.fn();
  const result = await bindings.status();
  assert.deepEqual(reads, [recovering]);
  assert.equal(result.bindings.find(item => item.sourceId === recovering).error, '');
  assert.ok(result.bindings.find(item => item.provider === 'qqmusic').error);
  assert.equal(periodic.cleared, false);
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url), [video.url]);
});

test('reconnecting retries only failed bindings, including a check that was already in progress', async t => {
  const { create, providers, state, store } = await fixture(t);
  const entered = Promise.withResolvers(), offline = Promise.withResolvers();
  const qq = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const douyin = normalizeTrack({ url: 'https://www.douyin.com/video/7321000000000000001' });
  const reads = [];
  providers.qqmusic = { async read(id) {
    reads.push('qqmusic');
    if (reads.length === 1) throw new Error('offline');
    return { id, name: 'QQ 音乐', tracks: [qq] };
  } };
  providers.douyin = { async read(id) {
    reads.push('douyin');
    if (reads.filter(provider => provider === 'douyin').length === 1) {
      entered.resolve();
      await offline.promise;
      throw new Error('offline');
    }
    return { id, name: '抖音收藏夹', tracks: [douyin] };
  } };
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'netease', source: '99' });
  await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: '2180241470' });
  await bindings.start();
  const periodic = state.timers.find(timer => timer.delay === 5000);
  const initialDouyinRead = bindings.bind({ playlistId: 'favorites', provider: 'douyin', source: '7345613456789012345' });
  await entered.promise;
  bindings.retryFailedBindings();
  const retry = state.timers.at(-1);
  bindings.retryFailedBindings();
  assert.equal(state.timers.at(-1), retry);
  assert.equal(retry.delay, 1000);
  const retried = retry.fn();
  offline.resolve();
  await initialDouyinRead;
  await retried;
  const result = await bindings.status();
  assert.equal(state.calls, 1);
  assert.equal(periodic.cleared, false);
  assert.ok(state.timers.filter(timer => timer.delay === 60_000).every(timer => timer.cleared),
    'successful reconnect leaves no scheduled retry');
  assert.deepEqual(reads.slice(0, 2), ['qqmusic', 'douyin']);
  assert.deepEqual(reads.slice(2).sort(), ['douyin', 'qqmusic']);
  assert.ok(result.bindings.every(binding => !binding.error));
  assert.deepEqual(new Set((await store.load()).playlists[0].tracks.map(track => track.url)),
    new Set([song(1).url, song(2).url, qq.url, douyin.url]));
});

test('account playlist edits coalesce and refresh just the affected bindings before the periodic check', async t => {
  const { create, providers, state, store } = await fixture(t);
  const qqId = '2180241470', otherQQId = '2180241471';
  const qq = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const reads = [];
  let edited = false;
  providers.qqmusic = { async read(id) {
    reads.push(['qqmusic', id]);
    return { id, name: edited && id === qqId ? '更新后的标题' : 'QQ 音乐', tracks: edited ? [qq] : [] };
  } };
  providers.netease.read = async id => {
    reads.push(['netease', id]);
    return { id, name: '网易云', tracks: edited ? [song(1)] : [] };
  };
  const binding = create();
  for (const [provider, source] of [['qqmusic', qqId], ['qqmusic', otherQQId], ['netease', '99'], ['netease', qqId]]) {
    await binding.bind({ playlistId: 'favorites', provider, source });
  }
  await binding.start();
  const periodic = state.timers.at(-1);
  edited = true;
  reads.length = 0;
  binding.requestProviderRefresh('qqmusic', ['1']);
  assert.equal(state.timers.at(-1), periodic);
  binding.requestProviderRefresh('qqmusic', [qqId]);
  const immediate = state.timers.at(-1);
  binding.requestProviderRefresh('qqmusic', [qqId]);
  binding.requestProviderRefresh('netease', ['99']);
  assert.equal(state.timers.at(-1), immediate);
  assert.equal(immediate.delay, 1000);
  await immediate.fn();
  const result = await binding.status();
  assert.equal(periodic.cleared, false);
  assert.deepEqual(reads.sort(), [['netease', '99'], ['qqmusic', qqId]]);
  assert.equal(result.bindings.find(entry => entry.provider === 'qqmusic' && entry.sourceId === qqId).name, '更新后的标题');
  assert.deepEqual(new Set((await store.load()).playlists[0].tracks.map(track => track.url)), new Set([qq.url, song(1).url]));
});

test('a complete QQ Music preview refresh feeds bound playlists without a second provider request', async t => {
  const { create, providers, state, store } = await fixture(t);
  const id = '2180241470';
  const added = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const afterSwitch = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/003dPfPq4VgCmz' });
  let reads = 0;
  let current = true;
  providers.qqmusic = { async read(id) {
    reads++;
    return { id, name: 'Fresh from current account', tracks: current ? [] : [afterSwitch] };
  } };
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: id });
  await bindings.start();
  let response = { id: 'qqmusic-' + id, name: 'Complete result', tracks: [added], partial: true };
  const preview = createQQMusicPreviewRefresh(async () => response, (result, sourceId) => {
    bindings.requestProviderRefresh('qqmusic', [sourceId], { ...result, id: sourceId }, () => current);
  });
  preview.select(id);
  state.time += 1000;
  assert.equal(await preview.refresh(() => true), false);
  assert.equal(state.timers.some(timer => timer.delay === 1000), false);
  response = { ...response, partial: false };
  assert.equal(await preview.refresh(() => true), true);
  state.time += 1000;
  await state.timers.findLast(timer => timer.delay === 1000).fn();
  assert.equal(reads, 1);
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url), [added.url]);

  state.time += 1000;
  bindings.requestProviderRefresh('qqmusic', [id], { id, name: 'Previous account', tracks: [] }, () => current);
  current = false;
  state.time += 1000;
  await state.timers.findLast(timer => timer.delay === 1000).fn();
  assert.equal(reads, 2);
  assert.equal((await bindings.status()).bindings[0].name, 'Fresh from current account');
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url), [afterSwitch.url, added.url]);
});

test('account changes after a collection is read prevent both desktop and mobile from importing it', async t => {
  const { create, providers, state, store, sync } = await fixture(t);
  const id = '2180241470';
  const stale = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const current = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/003dPfPq4VgCmz' });
  let account = 1;
  providers.qqmusic = { async read(id) { return { id, name: 'QQ 音乐', tracks: account === 2 ? [current] : [] }; } };
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: id });
  await bindings.start();
  const binding = (await bindings.status()).bindings[0];
  const snapshot = { collection: { id, name: '旧账号', tracks: [stale] }, at: state.time, isCurrent: () => account === 1 };
  const queued = recentBindingCollection(snapshot, state.time, state.time);
  const update = sync.updateLibrary;
  sync.updateLibrary = (action, afterSave) => update(library => {
    account = 2;
    return action(library);
  }, afterSave);
  bindings.requestProviderRefresh('qqmusic', [id], snapshot.collection, snapshot.isCurrent);
  state.time += 1000;
  await state.timers.findLast(timer => timer.delay === 1000).fn();
  assert.deepEqual((await store.load()).playlists[0].tracks, []);
  assert.match((await bindings.status()).bindings[0].error, /账号已变化/);
  assert.throws(() => applyBindingCollection(emptyLibrary(), { ...binding, seen: [] }, queued), /账号已变化/);
  state.time += 60_000;
  await state.timers.findLast(timer => timer.delay === 60_000).fn();
  assert.deepEqual((await store.load()).playlists[0].tracks, [current]);
  assert.equal((await bindings.status()).bindings[0].error, '');
});

test('sync all waits for imports from bound QQ Music playlists and reports failed sources', async t => {
  const { create, providers, store, state } = await fixture(t);
  const accountId = '2180241470', publicId = '2180241471';
  const accountSong = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const publicSong = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/003dPfPq4VgCmz' });
  const reads = [];
  const entered = Promise.withResolvers(), publicRead = Promise.withResolvers();
  let initial = true;
  providers.qqmusic = { async read(id) {
    if (initial) return { id, name: '远端歌单', tracks: [] };
    reads.push(id);
    assert.equal(id, publicId);
    entered.resolve();
    return publicRead.promise;
  } };
  const bindings = create();
  for (const id of [accountId, publicId]) await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: id });
  initial = false;
  await bindings.start();
  const refresh = createQQMusicRefresh({
    loadLibrary: () => store.load(),
    loadBoundSourceIds: async () => (await bindings.snapshot()).map(item => item.sourceId),
    lookup: async () => assert.fail('No followed playlist requires a lookup'),
    updateLibrary: async () => {},
    now: () => state.time,
    refreshAccount: async (_active, publish, ids) => {
      assert.deepEqual(ids, [accountId, publicId]);
      publish({ id: 'qqmusic-' + accountId, name: '账号歌单', tracks: [accountSong] });
      state.time += 30_000;
      return true;
    },
  });
  t.after(() => refresh.dispose());
  let done = false;
  const result = refresh.syncAll(snapshot => bindings.syncProvider('qqmusic', snapshot)).finally(() => { done = true; });
  await entered.promise;
  assert.equal(done, false);
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url), [accountSong.url]);
  publicRead.resolve({ id: publicId, name: '公开歌单', tracks: [publicSong], partial: true });
  assert.equal(await result, false);
  assert.deepEqual(reads, [publicId]);
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url), [accountSong.url]);
  assert.match((await bindings.status()).bindings.find(binding => binding.sourceId === publicId).error, /未完整读取/);
});

test('manual QQ Music sync defers a conflicting binding and reuses a result already saved by a concurrent refresh', async t => {
  const { create, providers, store, sync, state } = await fixture(t);
  const [conflicting, standalone] = ['2180241470', '2180241471'];
  const [oldSong, newSong, standaloneSong] = ['004dPfPq4VgCmz', '003dPfPq4VgCmz', '0039MnYb0qxYhV'].map(id =>
    normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/' + id }));
  const followed = { id: 'qqmusic-' + conflicting, name: '已关注', tracks: [] };
  await sync.updateLibrary(library => saveQQMusicPlaylist(library, followed));
  let initial = true, conflict = true;
  const reads = [];
  providers.qqmusic = { async read(id) {
    if (!initial) reads.push(id);
    return { id, name: '远端歌单', tracks: initial ? [] : [oldSong] };
  } };
  const bindings = create();
  for (const id of [conflicting, standalone]) await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: id });
  initial = false;
  await bindings.start();
  const refresh = createQQMusicRefresh({
    loadLibrary: () => store.load(),
    loadBoundSourceIds: async () => [conflicting, standalone],
    lookup: async () => assert.fail('the account supplied both sources'),
    updateLibrary: change => sync.updateLibrary(change),
    now: () => state.time,
    refreshAccount: async (_current, publish) => {
      const result = { ...followed, tracks: [conflict ? oldSong : newSong] };
      const concurrent = conflict ? { ...followed, name: '另一台设备更新的歌单' } : result;
      await sync.updateLibrary(library => saveQQMusicPlaylist(library, concurrent, true));
      publish(result);
      publish({ id: 'qqmusic-' + standalone, name: '仅绑定的歌单', tracks: [standaloneSong] });
      return true;
    },
  });
  t.after(() => refresh.dispose());
  const check = () => refresh.syncAll((snapshots, deferredIds) => bindings.syncProvider('qqmusic', snapshots, deferredIds));

  assert.equal(await check(), false);
  let library = await store.load();
  assert.equal(library.playlists.at(-1).name, '另一台设备更新的歌单');
  assert.deepEqual(library.playlists[0].tracks.map(track => track.url), [standaloneSong.url]);
  assert.deepEqual(reads, []);

  conflict = false;
  assert.equal(await check(), true);
  library = await store.load();
  assert.deepEqual(library.playlists.at(-1).tracks.map(track => track.url), [newSong.url]);
  assert.deepEqual(library.playlists[0].tracks.map(track => track.url), [newSong.url, standaloneSong.url]);
  assert.deepEqual(reads, []);
});

test('a slow Douyin refresh does not delay importing new videos from Bilibili', async t => {
  const { create, providers, state, store, sync } = await fixture(t);
  const douyin = normalizeTrack({ url: 'https://www.douyin.com/video/7321000000000000001' });
  const blocked = Promise.withResolvers();
  const imported = Promise.withResolvers();
  let refreshing = false;
  providers.douyin = { async read(id) {
    if (refreshing) await blocked.promise;
    return { id, name: '抖音来源', tracks: [douyin] };
  } };
  providers.bilibili = { async read(id) {
    return { id, name: 'B站来源', tracks: refreshing ? [video(1), video(2)] : [video(1)] };
  } };
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'douyin', source: '7345613456789012345' });
  await bindings.bind({ playlistId: 'favorites', provider: 'bilibili', source: '100' });
  const update = sync.updateLibrary;
  sync.updateLibrary = async action => {
    const result = await update(action);
    if (result.library.playlists[0].tracks.some(track => track.url === video(2).url)) imported.resolve();
    return result;
  };
  refreshing = true;
  await bindings.start();
  const startup = state.timers.at(-1).fn();
  const deadline = setTimeout(() => imported.reject(new Error('B站收藏夹仍在等待抖音刷新')), 2000);
  try {
    await imported.promise;
    assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url), [video(2), video(1), douyin].map(track => track.url));
  } finally {
    clearTimeout(deadline);
    blocked.resolve();
  }
  await startup;
  assert.ok((await bindings.status()).bindings.every(entry => !entry.error));
});

test('browsing a slow Douyin folder directory does not delay scheduled QQ Music and Bilibili imports', async t => {
  const { create, providers, state, store } = await fixture(t);
  const qq = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const listStarted = Promise.withResolvers();
  const folders = Promise.withResolvers();
  let updated = false;
  providers.douyin = { list() { listStarted.resolve(); return folders.promise; } };
  providers.qqmusic = { read: async id => ({ id, name: 'QQ 音乐歌单', tracks: updated ? [qq] : [] }) };
  providers.bilibili = { read: async id => ({ id, name: 'B站收藏夹', tracks: updated ? [video(2)] : [] }) };
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: '2180241470' });
  await bindings.bind({ playlistId: 'favorites', provider: 'bilibili', source: '100' });
  await bindings.start();
  const pendingList = bindings.list('douyin');
  await listStarted.promise;

  const deadline = Promise.withResolvers();
  const timeout = setTimeout(() => deadline.reject(new Error('自动导入仍在等抖音目录')), 2000);
  updated = true;
  const startup = state.timers.at(-1).fn();
  try {
    await Promise.race([startup, deadline.promise]);
    assert.deepEqual(new Set((await store.load()).playlists[0].tracks.map(track => track.url)),
      new Set([qq.url, video(2).url]));
  } finally {
    clearTimeout(timeout);
    folders.resolve([]);
    assert.deepEqual(await pendingList, { items: [] });
  }
});

test('a QQ Music change can refresh while a previous Douyin import remains in progress', { timeout: 5000 }, async t => {
  const { create, providers, state, store } = await fixture(t);
  const qqId = '2180241470';
  const qq = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const readStarted = Promise.withResolvers();
  const releaseDouyin = Promise.withResolvers();
  const qqImported = Promise.withResolvers();
  let updated = false;
  providers.qqmusic = { read: async id => ({ id, name: 'QQ 音乐歌单', tracks: updated ? [qq] : [] }) };
  providers.douyin = { async read(id) {
    readStarted.resolve();
    await releaseDouyin.promise;
    return { id, name: '抖音收藏夹', tracks: [] };
  } };
  const bindings = create(snapshot => {
    if (snapshot.bindings.some(entry => entry.provider === 'qqmusic' && entry.added === 1)) {
      qqImported.resolve(snapshot.busy);
    }
  });
  await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: qqId });
  await bindings.start();
  const readingDouyin = bindings.bind({ playlistId: 'favorites', provider: 'douyin', source: '7345613456789012345' });
  try {
    await readStarted.promise;
    updated = true;
    bindings.requestProviderRefresh('qqmusic', [qqId]);
    const requested = state.timers.at(-1);
    assert.equal(requested.delay, 1000);
    const refresh = requested.fn();
    const deadline = setTimeout(() => qqImported.reject(new Error('QQ 音乐检查仍在等待抖音')), 2000);
    try { assert.equal(await qqImported.promise, true); }
    finally { clearTimeout(deadline); }
    assert.deepEqual((await store.load()).playlists[0].tracks.map(track => track.url), [qq.url]);
    await refresh;
    const live = await bindings.status();
    assert.equal(live.busy, true);
    assert.ok(live.bindings.some(entry => entry.provider === 'douyin'));
  } finally {
    releaseDouyin.resolve();
    await readingDouyin;
  }
  assert.equal((await bindings.status()).busy, false);
});

test('receiving QQ Music and Douyin bindings checks only the received IDs and retains the periodic refresh', async t => {
  const { create, providers, state, store } = await fixture(t);
  const qqId = '2180241470', douyinId = '7345613456789012345';
  const qq = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const douyin = normalizeTrack({ url: 'https://www.douyin.com/video/7321000000000000001' });
  const reads = [];
  for (const [provider, track] of [['qqmusic', qq], ['douyin', douyin]]) {
    providers[provider] = { async read(id) { reads.push([provider, id]); return { id, name: provider, tracks: [track] }; } };
  }
  const bindings = create();
  await bindings.bind({ playlistId: 'favorites', provider: 'netease', source: '99' });
  await bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: '2180241471' });
  await bindings.start();
  const periodic = state.timers.at(-1);
  reads.length = 0;
  const by = '11111111-1111-4111-8111-111111111111';
  const incoming = [['qqmusic', qqId], ['douyin', douyinId]].map(([provider, sourceId], index) => ({
    id: `22222222-2222-4222-8222-22222222222${index}`, by, at: state.time,
    playlistId: 'favorites', provider, sourceId, name: '', seen: [],
  }));
  await bindings.apply(incoming);
  const targeted = state.timers.at(-1);
  assert.equal(targeted.delay, 1000);
  await targeted.fn();
  assert.deepEqual(reads.sort(), [['douyin', douyinId], ['qqmusic', qqId]]);
  assert.equal(state.calls, 1);
  assert.equal(periodic.cleared, false);
  assert.ok((await store.load()).playlists[0].tracks.some(track => track.url === douyin.url));
});

test('cloud sync carries QQ Music and Douyin bindings, preserves intentional removals, and propagates unbinding', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kilikili-cloud-bindings-'));
  const data = new Map(), devices = [];
  let queueSyncDuringImport = false, queuedSync;
  const cloud = {
    status: async () => ({ loggedIn: true, scope: 'a'.repeat(64) }),
    openTransport: async () => ({
      read: async () => [...data].map(([name, document]) => ({ name, document: structuredClone(document) })),
      write: async document => data.set(`${document.device}.json`, wireSyncDocument(document)),
    }),
  };
  const qq = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz' });
  const qqNew = normalizeTrack({ url: 'https://y.qq.com/n/ryqq/songDetail/003dPfPq4VgCmz' });
  const douyin = id => normalizeTrack({ url: `https://www.douyin.com/video/${id}` });
  const old = douyin('7321000000000000001'), fresh = douyin('7321000000000000002'), later = douyin('7321000000000000003');
  let remoteSongs = [qq];
  let remoteVideos = [old];
  let qqName = 'Z QQ 音乐歌单', douyinName = 'Z 抖音收藏夹';
  let secondSignedIn = false;
  const providers = {
    qqmusic: { read: async id => ({ id, name: qqName, tracks: remoteSongs }) },
    douyin: { read: async id => ({ id, name: douyinName, tracks: remoteVideos }) },
  };
  for (const id of ['first', 'second']) {
    const store = createLibraryStore(path.join(root, id, 'library.json'));
    const sync = createLibrarySync({ filePath: path.join(root, id, 'sync.json'), store, cloud, intervalMs: 0,
      onLibrary: ({ library }) => {
        if (id !== 'first' || !queueSyncDuringImport || !library.playlists[0].tracks.some(track => track.url === qqNew.url)) return;
        queueSyncDuringImport = false;
        queuedSync = sync.sync();
      } });
    const timers = [];
    const readableProviders = id === 'first' ? providers : Object.fromEntries(Object.entries(providers).map(([name, provider]) => [name, {
      async read(sourceId) {
        if (!secondSignedIn) throw new Error('请先登录来源平台');
        return provider.read(sourceId);
      },
    }]));
    const bindings = createPlaylistBindings({ filePath: path.join(root, id, 'bindings.json'), librarySync: sync, providers: readableProviders,
      setTimer: (run, delay) => { const timer = { run, delay, cleared: false }; timers.push(timer); return timer; },
      clearTimer: timer => { timer.cleared = true; } });
    sync.attachPlaylistBindingStore(bindings);
    await sync.saveLibrary(emptyLibrary());
    await sync.configureCloud();
    await bindings.start();
    devices.push({ sync, store, bindings, timers });
  }
  t.after(async () => {
    for (const { bindings, sync } of devices) { await bindings.dispose(); await sync.dispose(); }
    await rm(root, { recursive: true, force: true });
  });
  const [a, b] = devices;
  await a.bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: '2180241470' });
  await a.bindings.bind({ playlistId: 'favorites', provider: 'douyin', source: '7345613456789012345' });
  await a.sync.saveLibrary(trashTracks(await a.store.load(), 'favorites', [old.url]));
  await a.sync.sync();
  await b.sync.setCategory('playlists', false);
  await b.sync.sync();
  assert.deepEqual((await b.bindings.status()).bindings, []);
  assert.deepEqual((await b.store.load()).playlists[0].tracks, []);
  await b.sync.setCategory('playlists', true);
  await b.sync.sync();
  const qqBinding = (await b.bindings.status()).bindings.find(item => item.provider === 'qqmusic');
  assert.ok(qqBinding);
  assert.deepEqual((await b.store.load()).playlists[0].tracks.map(track => track.url), [qq.url]);
  const scheduled = b.timers.at(-1);
  assert.equal(scheduled.delay, 1000);
  assert.equal(scheduled.cleared, false);
  remoteSongs = [qq, qqNew];
  remoteVideos = [old, fresh];
  await scheduled.run();
  const failed = (await b.bindings.status()).bindings;
  assert.equal(failed.length, 2);
  assert.ok(failed.every(binding => /请先登录/.test(binding.error)));
  queueSyncDuringImport = true;
  await a.bindings.sync();
  assert.ok(queuedSync);
  await queuedSync;
  const importedSnapshot = checkedSyncDocument(data.values().next().value);
  const importedTracks = materializeLibrary(importedSnapshot, emptyLibrary()).playlists[0].tracks;
  assert.ok(importedTracks.some(track => track.url === qqNew.url));
  assert.ok(importedSnapshot.playlistBindings.find(binding => binding.provider === 'qqmusic').seen.includes(qqNew.url));
  await a.sync.sync();
  await b.sync.sync();
  const importedBeforeLogin = [qq.url, qqNew.url, fresh.url].sort();
  assert.deepEqual((await b.store.load()).playlists[0].tracks.map(track => track.url).sort(), importedBeforeLogin);

  secondSignedIn = true;
  remoteVideos = [old, fresh, later];
  b.bindings.requestProviderRefresh('qqmusic');
  b.bindings.requestProviderRefresh('douyin');
  const afterLogin = b.timers.at(-1);
  assert.equal(afterLogin.delay, 1000);
  await afterLogin.run();
  assert.ok((await b.bindings.status()).bindings.every(binding => !binding.error));
  const expectedTracks = [...importedBeforeLogin, later.url].sort();
  assert.deepEqual((await b.store.load()).playlists[0].tracks.map(track => track.url).sort(), expectedTracks);
  await b.sync.sync();
  await a.sync.sync();
  assert.deepEqual((await a.store.load()).playlists[0].tracks.map(track => track.url).sort(), expectedTracks);
  qqName = 'A QQ 音乐新名称';
  douyinName = 'A 抖音收藏夹新名称';
  await a.bindings.sync();
  await a.sync.sync();
  await b.sync.sync();
  const renamed = new Map((await b.bindings.status()).bindings.map(entry => [entry.provider, entry.name]));
  assert.equal(renamed.get('qqmusic'), qqName);
  assert.equal(renamed.get('douyin'), douyinName);
  await b.bindings.remove(qqBinding.id);
  await b.sync.sync();
  await a.sync.sync();
  assert.deepEqual((await a.bindings.status()).bindings.map(item => item.provider), ['douyin']);
  assert.deepEqual((await a.store.load()).playlists[0].tracks.map(track => track.url).sort(), expectedTracks);
  const records = checkedSyncDocument(data.values().next().value).playlistBindings;
  assert.deepEqual(records.find(item => item.provider === 'douyin').seen, [old.url, fresh.url, later.url]);
  assert.equal(records.find(item => item.provider === 'qqmusic').removed, true);

  const beforeDeletion = await a.store.load();
  beforeDeletion.playlists.push({ id: 'temporary', name: '临时歌单', tracks: [] });
  await a.sync.saveLibrary(beforeDeletion);
  await a.bindings.bind({ playlistId: 'temporary', provider: 'qqmusic', source: '2180241470' });
  await a.bindings.bind({ playlistId: 'temporary', provider: 'douyin', source: '7345613456789012345' });
  await a.sync.sync();
  await b.sync.sync();
  assert.equal((await b.bindings.status()).bindings.filter(item => item.playlistId === 'temporary').length, 2);

  const updated = await a.store.load();
  updated.playlists = updated.playlists.filter(list => list.id !== 'temporary');
  await a.sync.saveLibrary(updated);
  await a.sync.sync();
  await b.sync.sync();
  assert.ok(!(await b.store.load()).playlists.some(list => list.id === 'temporary'));
  assert.deepEqual((await b.bindings.status()).bindings.map(item => item.playlistId), ['favorites']);
  for (const saved of data.values()) {
    const deletedBindings = checkedSyncDocument(saved).playlistBindings.filter(item => item.playlistId === 'temporary');
    assert.equal(deletedBindings.length, 2);
    assert.ok(deletedBindings.every(item => item.removed));
  }
});

test('corrupt binding configuration is kept intact and cannot overwrite the library',async t=>{
  const {create,filePath,store}=await fixture(t);await writeFile(filePath,'{bad');const binding=create();
  await assert.rejects(binding.status(),/读取失败/);assert.equal(await readFile(filePath,'utf8'),'{bad');assert.equal((await store.load()).playlists[0].tracks.length,0);
});

test('removing a binding to a deleted playlist retries if saving the removal fails', async t => {
  const { create, filePath, sync, store } = await fixture(t);
  const library = emptyLibrary();
  library.playlists.push({ id: 'deleted', name: 'Deleted', tracks: [] });
  await sync.saveLibrary(library);
  const bindings = create();
  await bindings.bind({ playlistId: 'deleted', provider: 'netease', source: '99' });
  const initial = await readFile(filePath, 'utf8');
  await sync.saveLibrary(emptyLibrary());

  await unlink(filePath);
  await mkdir(filePath);
  const failed = await bindings.sync();
  assert.equal(failed.bindings.length, 1);
  assert.ok(failed.bindings[0].error);
  await rmdir(filePath);
  await writeFile(filePath, initial);

  assert.deepEqual((await bindings.sync()).bindings, []);
  assert.deepEqual(JSON.parse(await readFile(filePath, 'utf8')).bindings, []);
  assert.ok(!(await store.load()).playlists.some(list => list.id === 'deleted'));
});
