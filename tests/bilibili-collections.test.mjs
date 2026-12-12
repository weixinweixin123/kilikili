import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const {createBilibiliCollections}=createRequire(import.meta.url)('../electron/bilibili-collections.cjs');
const media=(id,bvid='BV17x411w7KC')=>({id,type:2,bvid,title:`Video ${id}`,upper:{name:'UP'},duration:60,cover:'https://i0.hdslb.com/a.jpg'});
const page=(medias,more=false)=>({info:{id:99,title:'Favorites',media_count:3},medias,has_more:more});
const fixture=(reply)=>{
  const calls=[];
  const service=createBilibiliCollections({account:async()=>({profile:{id:'42'}}),delay:async()=>{},fetch:async(url,options)=>{
    calls.push({url:new URL(url),options});return {ok:true,json:async()=>({code:0,data:reply(calls.at(-1).url)})};
  }});
  return {service,calls};
};
test('Bilibili collection directory uses current login and reads complete multi-page favorites',async()=>{
  const {service,calls}=fixture(url=>url.pathname.includes('list-all')?{list:[{id:99,title:'Favorites',media_count:3}]}:
    url.searchParams.get('pn')==='1'?page([media(1)],true):page([media(2,'BV1xx411c7mD'),{...media(3),title:'已失效视频'}]));
  assert.deepEqual(await service.list(),[{id:'99',name:'Favorites',count:3}]);
  const result=await service.read('https://space.bilibili.com/42/favlist?fid=99');
  assert.equal(result.name,'Favorites');assert.equal(result.tracks.length,2);assert.equal(result.unavailable,1);
  assert.equal(result.tracks[0].artist,'UP');
  assert.deepEqual(calls.slice(1).map(call=>call.url.searchParams.get('pn')),['1','2']);
  assert.ok(calls.every(call=>call.url.origin==='https://api.bilibili.com'&&call.options.credentials==='include'&&
    call.options.redirect==='error'&&call.options.cache==='no-store'));
});
test('incomplete/repeated/oversize favorite pages fail before returning any importable tracks',async()=>{
  for(const data of [page([media(1)]),page([media(1)],true),{...page([]),info:{id:98,media_count:0}},
    {...page([]),info:{id:99,media_count:10001}},{...page([]),has_more:'true'}]) {
    const {service}=fixture(()=>data);await assert.rejects(service.read('99'),/完整读取|没有新内容|分页返回异常|10000/);
  }
});
test('private, risk controlled and network failures produce safe errors; arbitrary URLs are never fetched',async()=>{
  for(const code of [-101,-352,10003]){
    const service=createBilibiliCollections({account:async()=>({profile:null}),fetch:async()=>({ok:true,json:async()=>({code,message:'PRIVATE'})})});
    await assert.rejects(service.read('99'),error=>!error.message.includes('PRIVATE')&&/登录|限制|权限/.test(error.message));
    await assert.rejects(service.list(),/登录/);
  }
  const {service,calls}=fixture(()=>page([]));await assert.rejects(service.read('https://evil.test/?fid=99'),/有效/);assert.equal(calls.length,0);
});
