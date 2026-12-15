import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { createQQMusic } from '../electron/qqmusic.cjs';
import { createQQMusicAccount } from '../electron/qqmusic-account.cjs';
import { normalizeTrack } from '../shared/library.mjs';
import * as links from '../shared/qqmusic.mjs';
import { applyQQTrackOrder, qqTrackOrderKey, readQQTrackOrder } from '../shared/qqmusic-track-order.mjs';
import { createRemoteTrackDrag } from '../shared/remote-track-drag.mjs';
import { moveNeteaseCollection, sortNeteaseCollections } from '../shared/netease-order.mjs';

const source = '982734567890123456', destination = '102', account = '42';
const [a, b, c, d] = ['004dPfPq4VgCmz', '000bIM8N4OJ4eR', '000RJlLm22LrgT', '0039MnYb0qxYhV'];
const song = mid => normalizeTrack({ url: links.qqMusicSongUrl(mid), title: mid });
const move = { account, id: source, target: destination, operation: 'move', urls: [song(a).url] };

test('QQ Music interleaves followed and account playlists, preserving hidden and pinned positions', () => {
  const items = [{ id: '1' }, { id: '2' }, { id: '3', followed: true }];
  const saved = moveNeteaseCollection(['1', '4', '2', '3'], ['2', '3'], '3', '2', false);
  assert.deepEqual(saved, ['1', '4', '3', '2']);
  assert.deepEqual(sortNeteaseCollections(items, saved).map(item => item.id), ['1', '3', '2']);
  assert.deepEqual(moveNeteaseCollection(saved, ['2', '3'], '1', '2', true), saved);
});

test('QQ Music local song order only rearranges known tracks and preserves new and returning songs', () => {
  const originals = [d, a, c, b].map(song);
  assert.deepEqual(applyQQTrackOrder(originals, [b, a]), [d, b, c, a].map(song));
  assert.deepEqual(applyQQTrackOrder([a, b].map(song), [c, b, a]), [b, a].map(song));
  assert.deepEqual(applyQQTrackOrder(originals, [b, b, a]), [d, b, c, a].map(song));
  assert.deepEqual(originals, [d, a, c, b].map(song));
  assert.equal(applyQQTrackOrder(originals, []), originals);
});

test('local QQ Music song order is isolated by account and playlist and ignores invalid storage', () => {
  const list = 'qqmusic-' + source, key = qqTrackOrderKey(account, list);
  const store = { getItem: id => id === key ? JSON.stringify([b, a]) : null };
  assert.deepEqual(readQQTrackOrder(store, key), [b, a]);
  assert.deepEqual(readQQTrackOrder(store, qqTrackOrderKey('51', list)), []);
  assert.deepEqual(readQQTrackOrder(store, qqTrackOrderKey(account, 'qqmusic-102')), []);
  assert.equal(qqTrackOrderKey(account, 'qqmusic-search'), '');
  assert.equal(qqTrackOrderKey('', list), '');
  for (const value of ['{', 'null', '{}', JSON.stringify([a, a]), JSON.stringify([b, 'wrong'])]) {
    assert.deepEqual(readQQTrackOrder({ getItem: () => value }, key), []);
  }
  assert.deepEqual(readQQTrackOrder({ getItem() { throw new Error('not available'); } }, key), []);
});

test('QQ Music multi-song drag only resolves the active source and the selected tracks', () => {
  const drag = createRemoteTrackDrag();
  const list = { id: 'qqmusic-' + source, tracks: [a, b, c].map(song) };
  const payload = drag.start(list, [song(a).url, song(c).url], 'qqmusic');
  assert.ok(drag.hasSource(list.id));
  assert.deepEqual(drag.resolve(payload), [a, c].map(song));
  assert.deepEqual(drag.resolve({ ...payload, urls: [song(b).url] }), []);
  assert.deepEqual(drag.resolve({ ...payload, playlistId: 'qqmusic-102' }), []);
  drag.clear();
  assert.deepEqual(drag.resolve(payload), []);
});

// Simulate an account directory reporting one more song than the detail
// endpoints. The ID lookup lags behind the legacy response as on new lists.
function createFixture(t, options = {}) {
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: account }, { name: 'qm_keyst', value: 'test' }];
  const rows = [a, b, c].map((mid, i) => ({ mid, name: mid, id: i + 11, type: 1 }));
  const state = { source: rows.slice(0, 2), target: [], missing: 1, reads: [], writes: [] };
  const session = { cookies, async fetch(address, request) {
    const url = new URL(address);
    if (url.pathname.endsWith('fcg_user_created_diss')) return Response.json({ code: 0, data: {
      total: 2, disslist: [{ tid: source, dirid: 10, song_cnt: state.source.length + state.missing },
        { tid: destination, dirid: 11, song_cnt: state.target.length }],
    } });
    if (url.pathname.endsWith('fcg_get_profile_order_asset.fcg')) return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
    if (request.method === 'POST') {
      const { req } = JSON.parse(request.body);
      const { dirId, v_songInfo } = req.param;
      state.writes.push([req.method, dirId, v_songInfo]);
      if (req.method === 'AddSonglist' && !options.ignoreTarget) state.target = [rows[0]];
      if (req.method === 'DelSonglist') state.source = state.source.filter(row => row.mid !== a);
      return Response.json({ code: 0, req: { code: 0, data: { retCode: 0 } } });
    }
    if (url.pathname.endsWith('fcg_ucc_getcdinfo_byids_cp.fcg')) {
      const tid = url.searchParams.get('disstid');
      state.reads.push([tid, 'legacy']);
      const songs = tid === source ? state.source.map(row => ({
        songmid: row.mid, songname: row.name, songtype: row.type,
        songid: options.noId ? undefined : options.changed && state.target.length ? row.id + 100 : row.id,
      })) : state.target;
      return Response.json({ code: 0, cdlist: [{ disstid: options.wrongList ? '888' : tid,
        dirid: tid === source ? options.wrongDir ? 12 : 10 : 11,
        songnum: songs.length + Number(Boolean(options.partial && tid === source)), songlist: songs }] });
    }
    const { list } = JSON.parse(url.searchParams.get('data'),
      (key, value, ctx) => key === 'disstid' ? ctx.source : value);
    const byDir = Boolean(list.param.dirid);
    const tid = byDir ? list.param.dirid === 10 ? source : destination : list.param.disstid;
    state.reads.push([tid, byDir ? 'directory' : 'id']);
    const songs = tid === source ? byDir ? [] : state.source.filter(row => row.mid !== a) : state.target;
    return Response.json({ code: 0, list: { code: 0, data: { code: 0, dirinfo: { id: tid, dirid: tid === source ? 10 : 11 },
      total_song_num: songs.length, songlist: songs, hasmore: 0 } } });
  } };
  const qq = createQQMusic({ links, normalizeTrack, fetchAccount: session.fetch });
  const service = createQQMusicAccount({ session, lookupPlaylist: qq.lookupPlaylist,
    lookupTrackReference: async () => assert.fail('Only source playlist references may be used for this move') });
  t.after(() => service.dispose());
  return { state, service, rows };
}

test('verified QQ Music single-song edits work with a stale directory, but whole-list sorting stays blocked', async t => {
  const { service, state } = createFixture(t);
  await assert.rejects(service.reorderTracks({ account, id: source, from: song(a).url, target: song(b).url, after: true }), /未完整读取/);
  assert.deepEqual(state.reads, [[source, 'directory']]);
  assert.deepEqual(state.writes, []);
  assert.deepEqual(await service.changeTracks(move), {});
  assert.deepEqual(state.writes, [['AddSonglist', 11, [{ songId: 11, songType: 0 }]], ['DelSonglist', 10, [{ songId: 11, songType: 0 }]]]);
  assert.deepEqual(state.source.map(row => row.mid), [b]);
  assert.deepEqual(state.target.map(row => row.mid), [a]);
});

test('QQ Music confirmed removals do not return when a partial refresh uses a previously complete cache', async t => {
  const { service, state, rows } = createFixture(t);
  state.source = rows;
  state.missing = 0;
  assert.equal((await service.playlist(account, source)).tracks.length, 3);
  state.source = rows.slice(0, 2);
  state.missing = 1;
  assert.deepEqual(await service.changeTracks(move), {});
  const fallback = await service.playlist(account, source);
  assert.equal(fallback.partial, true);
  assert.deepEqual(fallback.tracks.map(track => track.url), [song(b).url, song(c).url]);
});

test('QQ Music uses positively identified songs in a short legacy response only for individual edits', async t => {
  const { service, state } = createFixture(t, { partial: true });
  await assert.rejects(service.changeTracks({ ...move, urls: [song(c).url] }), /无法核实/);
  await assert.rejects(service.changeTracks({ ...move, operation: 'del' }, true), /未完整读取/);
  assert.deepEqual(state.writes, []);
  assert.deepEqual(await service.changeTracks(move), {});
  assert.deepEqual(state.source.map(row => row.mid), [b]);
});

test('QQ Music keeps incomplete numbered pages out of full playlist writes', async () => {
  const fetchPage = async () => ({ code: 0, list: { code: 0, data: { code: 0, dirinfo: { id: source },
    total_song_num: 2, songlist: [{ mid: a, id: 111 }], hasmore: 0 } } });
  assert.equal(await links.readQQMusicPlaylistPages(source, 100, fetchPage, true), null);
  const subset = await links.readQQMusicPlaylistPages(source, 100, fetchPage, 'members');
  assert.equal(subset.partial, true);
  assert.equal(subset.songReferences.get(song(a).url).songId, 111);
});

for (const flag of ['wrongList', 'wrongDir', 'noId']) {
  test('QQ Music rejects an unverified source before attempting a move: ' + flag, async t => {
    const { service, state } = createFixture(t, { [flag]: true });
    await assert.rejects(service.changeTracks(move), /无法核实|未完整读取|不在原歌单/);
    assert.deepEqual(state.writes, []);
  });
}
for (const flag of ['ignoreTarget', 'changed']) {
  test('QQ Music preserves the source if a move cannot be verified: ' + flag, async t => {
    const { service, state } = createFixture(t, { [flag]: true });
    const result = await service.changeTracks(move);
    assert.match(result.warning, /原歌单已保留/);
    assert.deepEqual(state.writes.map(([method]) => method), ['AddSonglist']);
    assert.deepEqual(state.source.map(row => row.mid), [a, b]);
  });
}
