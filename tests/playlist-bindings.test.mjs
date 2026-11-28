import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rmdir, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { bindingSourceId } from '../shared/playlist-bindings.mjs';
import { emptyLibrary, MAX_PLAYLIST_TRACKS, normalizeLibrary, normalizeTrack, trashTracks } from '../shared/library.mjs';
const require = createRequire(import.meta.url);
const { createPlaylistBindings } = require('../electron/playlist-bindings.cjs');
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
  const create = () => {
    const instance=createPlaylistBindings({filePath,librarySync:sync,providers,now:()=>state.time,
      onChange:value=>state.updates.push(value),setTimer:(fn,delay)=>{const timer={fn,delay,cleared:false};state.timers.push(timer);return timer;},clearTimer:timer=>{timer.cleared=true;}});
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

test('initial binding imports every item beyond 500 and retains current edits; repeat checks append only new songs',async t=>{
  const {create,state,sync,store,filePath}=await fixture(t);
  const current=emptyLibrary();current.playlists[0].tracks=[{...song(1),title:'My title',customTitle:true}];
  await sync.saveLibrary(current);
  state.tracks=Array.from({length:650},(_,i)=>song(i+1));
  const binding=create();let result=await binding.bind({playlistId:'favorites',provider:'netease',source:'99'});
  assert.equal(result.bindings[0].added,649);assert.equal((await store.load()).playlists[0].tracks.length,650);
  assert.equal((await store.load()).playlists[0].tracks[0].title,'My title');
  assert.ok(!JSON.stringify(result).includes('seen'));
  state.tracks=[song(2),song(651)];await binding.sync();
  assert.equal((await store.load()).playlists[0].tracks.length,651);
  assert.equal((await store.load()).playlists[0].tracks[0].url,song(1).url,'remote removal preserves imported items');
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
  assert.deepEqual((await store.load()).playlists[0].tracks.map(track=>track.url),[song(2).url,video(1).url,song(3).url]);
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
  assert.deepEqual((await store.load()).playlists[0].tracks.map(item=>item.url),[song(1).url,song(2).url]);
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
  state.timers.at(-1).fn();await binding.status();
  assert.equal((await store.load()).playlists[0].tracks.length,3);assert.equal(state.timers.at(-1).delay,600000);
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
