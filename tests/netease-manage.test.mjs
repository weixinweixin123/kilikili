import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { createNeteaseService } = createRequire(import.meta.url)('../electron/netease.cjs');
const ok = body => ({ body: { code: 200, ...body } });
const gate = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const turn = () => new Promise(resolve => setImmediate(resolve));
const song = id => `kilikili-netease:${id}`;
const manage = (operation, extra = {}) => ({ account: '42', id: '99', operation, name: ' 新歌单 ', ...extra });
const move = (urls = [song(1), song(2), song(1)]) => ({ account: '42', source: '99', target: '100', urls });
const reorder = extra => ({ account: '42', id: '99', url: song(1), ...extra });
function fixture(overrides = {}, auth = {}) {
  const state = { account: 42, owner: 42, type: 0, tracks: { '99': ['1', '2', '3'], '100': ['2', '4'] }, calls: [] };
  const methods = {
    login_status: () => ok({ data: { profile: state.account ? { userId: state.account, nickname: 'QA' } : null } }),
    playlist_detail: input => ok({ playlist: { id: Number(input.id), name: 'QA', specialType: state.type,
      creator: { userId: state.owner }, trackIds: state.tracks[input.id].map(id => ({ id })), trackCount: state.tracks[input.id].length } }),
    playlist_create: () => ok({ playlist: { id: 101, cookie: 'PRIVATE', creator: { userId: 42 }, specialType: 0 } }),
    playlist_name_update: () => ok({}),
    playlist_delete: () => ok({}),
    song_order_update: input => { state.tracks[input.pid] = JSON.parse(input.ids); return ok({}); },
    playlist_tracks: input => {
      const ids = input.tracks.split(',');
      state.tracks[input.pid] = input.op === 'add' ? [...new Set([...state.tracks[input.pid], ...ids])]
        : state.tracks[input.pid].filter(id => !ids.includes(id));
      return { body: { body: { code: 200 }, cookie: 'PRIVATE' } };
    },
    ...overrides,
  };
  const api = Object.fromEntries(Object.entries(methods).map(([name, endpoint]) =>
    [name, input => { state.calls.push({ name, input }); return Promise.resolve().then(() => endpoint(input)); }]));
  return { state, service: createNeteaseService({ api, timeout: 100, auth: {
    load: async () => 'MUSIC_U=PRIVATE', save: async () => {}, flush: async () => {}, ...auth,
  } }) };
}
test('create/rename/delete use narrow payloads and sanitize the created playlist', async () => {
  const { service, state } = fixture();
  const created = await service.managePlaylist(manage('create'));
  assert.equal(created.id, '101'); assert.equal(created.created.name, '新歌单');
  assert.ok(!JSON.stringify(created).includes('PRIVATE'));
  assert.equal(state.calls.at(-1).name, 'playlist_create');
  assert.equal(state.calls.at(-1).input.type, 'NORMAL');
  assert.equal((await service.managePlaylist(manage('rename'))).renamed, '新歌单');
  assert.equal(state.calls.at(-1).input.name, '新歌单');
  assert.equal(state.calls.at(-1).name, 'playlist_name_update');
  assert.equal((await service.managePlaylist(manage('delete'))).deleted, true);
  assert.equal(state.calls.at(-1).name, 'playlist_delete');
  assert.equal(state.calls.at(-1).input.id, '99');
});
test('invalid names/actions cannot write, system/unknown playlists cannot be renamed or deleted', async () => {
  const { service, state } = fixture();
  for (const value of [null, {}, manage('upload'), manage('create', { name: '' }), manage('rename', { name: 'a'.repeat(81) }),
    manage('rename', { name: 'x\nx' })]) await assert.rejects(service.managePlaylist(value), /网易云/);
  assert.deepEqual(state.calls, []);
  for (const type of [5, undefined]) {
    state.type = type;
    for (const operation of ['rename', 'delete']) await assert.rejects(service.managePlaylist(manage(operation)), /系统歌单/);
  }
  state.type = 0; state.owner = 43;
  await assert.rejects(service.managePlaylist(manage('delete')), /自己创建/);
  assert.ok(!state.calls.some(call => ['playlist_delete', 'playlist_name_update'].includes(call.name)));
});
test('all mutation types share the lock, fresh account checks and logout guards', async () => {
  const blocked = gate();
  const { service, state } = fixture({ playlist_create: () => blocked.promise });
  const pending = service.managePlaylist(manage('create'));
  while (!state.calls.some(call => call.name === 'playlist_create')) await turn();
  await assert.rejects(service.changeTracks({ ...manage('add'), urls: [song(1)] }), /正在修改/);
  await assert.rejects(service.moveTracks(move()), /正在修改/);
  await assert.rejects(service.reorderTracks(reorder({ direction: 1 })), /正在修改/);
  blocked.resolve(ok({ id: 101 })); await pending;
  state.account = 43;
  await assert.rejects(service.managePlaylist(manage('delete')), /账号已变更/);
  await assert.rejects(service.moveTracks(move()), /账号已变更/);
  await assert.rejects(service.reorderTracks(reorder({ direction: 1 })), /账号已变更/);
});
test('logout at each manage preflight prevents dispatch with old credentials', async () => {
  for (const stage of ['load', 'login_status', 'playlist_detail']) {
    const blocked = gate();
    const { service, state } = fixture(stage === 'load' ? {} : { [stage]: () => blocked.promise },
      stage === 'load' ? { load: () => blocked.promise } : {});
    const request = service.managePlaylist(manage('delete'));
    const failure = assert.rejects(request, /账号已变更/);
    if (stage === 'load') await turn();
    else while (!state.calls.some(call => call.name === stage)) await turn();
    await service.logout();
    blocked.resolve(stage === 'load' ? 'MUSIC_U=PRIVATE' : stage === 'login_status'
      ? ok({ data: { profile: { userId: 42 } } }) : ok({ playlist: { id: 99, specialType: 0, creator: { userId: 42 } } }));
    await failure;
    assert.ok(!state.calls.some(call => call.name === 'playlist_delete'));
  }
});
test('move copies only missing songs, verifies destination then removes source memberships', async () => {
  const { service, state } = fixture();
  const result = await service.moveTracks(move());
  assert.equal(result.warning, undefined);
  assert.deepEqual(state.tracks, { '99': ['3'], '100': ['2', '4', '1'] });
  assert.deepEqual(state.calls.filter(call => call.name === 'playlist_tracks').map(call =>
    [call.input.pid, call.input.op, call.input.tracks]), [['100', 'add', '1'], ['99', 'del', '1,2']]);
  const last = state.calls.findLastIndex(call => call.name === 'playlist_tracks');
  assert.equal(state.calls[last - 1].name, 'playlist_detail');
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
});
test('move to a target containing all songs skips add and retains all unrelated target songs', async () => {
  const { service, state } = fixture();
  state.tracks['100'] = ['1', '2', '4'];
  await service.moveTracks(move());
  assert.deepEqual(state.calls.filter(call => call.name === 'playlist_tracks').map(call => call.input.op), ['del']);
  assert.deepEqual(state.tracks['100'], ['1', '2', '4']);
});
test('move rejects invalid identities, same target and vanished source songs before writing', async () => {
  const { service, state } = fixture();
  for (const value of [null, { ...move(), target: '99' }, move([]), move(['BV17x411w7KC']), move([song(999)]),
    move(Array(501).fill(song(1)))]) await assert.rejects(service.moveTracks(value), /网易云|移动/);
  assert.ok(!state.calls.some(call => call.name === 'playlist_tracks'));
});
test('move add/verification failure never removes source and returns an explicit refreshable warning', async () => {
  for (const mode of ['add-fails', 'add-unconfirmed', 'verification-fails']) {
    let detail = 0;
    const { service, state } = fixture({
      playlist_tracks: () => mode === 'add-fails' ? ok({ code: 502 }) : ok({}),
      playlist_detail: input => {
        if (++detail === 3 && mode === 'verification-fails') throw new Error('PRIVATE');
        return ok({ playlist: { id: input.id, creator: { userId: 42 }, trackIds: (input.id === '99' ? [1, 2, 3] : [2, 4]).map(id => ({ id })) } });
      },
    });
    const result = await service.moveTracks(move());
    assert.match(result.warning, /未执行原歌单移除/);
    assert.deepEqual(result.ids, ['99', '100']);
    assert.ok(!state.calls.some(call => call.input.op === 'del'));
    assert.deepEqual(state.tracks['99'], ['1', '2', '3']);
  }
});
test('failed source removal reports target success without rollback or automatic retries', async () => {
  const { service, state } = fixture({ playlist_tracks: input => {
    if (input.op === 'del') throw new Error('PRIVATE');
    state.tracks[input.pid].push(...input.tracks.split(',')); return ok({});
  } });
  const result = await service.moveTracks(move());
  assert.match(result.warning, /已确认歌曲在目标歌单/);
  assert.deepEqual(state.tracks, { '99': ['1', '2', '3'], '100': ['2', '4', '1'] });
  assert.equal(state.calls.filter(call => call.input.op === 'del').length, 1);
});
test('logout between move stages cannot send source removal under another session', async () => {
  const blocked = gate();
  const { service, state } = fixture({ playlist_tracks: () => blocked.promise });
  const request = service.moveTracks(move());
  while (!state.calls.some(call => call.name === 'playlist_tracks')) await turn();
  await service.logout(); blocked.resolve(ok({}));
  assert.match((await request).warning, /未执行原歌单移除/);
  assert.ok(!state.calls.some(call => call.input.op === 'del'));
});
test('song up/down across page boundaries and anchor drag preserve all unseen ids', async () => {
  const { service, state } = fixture();
  const ids = Array.from({ length: 121 }, (_, i) => String(i + 1));
  state.tracks['99'] = [...ids];
  await service.reorderTracks({ ...reorder({ direction: -1 }), url: song(51) });
  [ids[49], ids[50]] = [ids[50], ids[49]];
  assert.deepEqual(state.tracks['99'], ids);
  await service.reorderTracks({ ...reorder({ direction: 1 }), url: song(50) });
  [ids[50], ids[51]] = [ids[51], ids[50]];
  assert.deepEqual(state.tracks['99'], ids);
  await service.reorderTracks(reorder({ target: song(55), after: true }));
  ids.splice(ids.indexOf('1'), 1); ids.splice(ids.indexOf('55') + 1, 0, '1');
  assert.deepEqual(state.tracks['99'], ids);
  assert.equal(new Set(ids).size, 121);
});
test('malformed/partial full lists, disappeared anchors and unauthorized reorders never overwrite the order', async () => {
  const { service, state } = fixture();
  for (const value of [reorder({}), reorder({ direction: 2 }), reorder({ target: song(1), after: true }),
    reorder({ target: song(999), after: true }), reorder({ direction: '1' })]) {
    await assert.rejects(service.reorderTracks(value), /网易云|排序/);
  }
  state.tracks['99'] = ['1', '1'];
  await assert.rejects(service.reorderTracks(reorder({ direction: 1 })), /完整读取/);
  state.tracks['99'] = ['1', '2']; state.owner = 43;
  await assert.rejects(service.reorderTracks(reorder({ direction: 1 })), /自己创建/);
  assert.ok(!state.calls.some(call => call.name === 'song_order_update'));
  const partial = fixture({ playlist_detail: () => ok({ playlist: {
    id: 99, creator: { userId: 42 }, trackIds: [{ id: 1 }], trackCount: 100,
  } }) });
  await assert.rejects(partial.service.reorderTracks(reorder({ direction: 1 })), /完整读取/);
});
test('write failures and timeouts are uncertain results, never raw details or automatic retries', async () => {
  for (const operation of ['create', 'rename', 'delete', 'reorder']) {
    const endpoint = { create: 'playlist_create', rename: 'playlist_name_update', delete: 'playlist_delete', reorder: 'song_order_update' }[operation];
    const { service, state } = fixture({ [endpoint]: () => { throw new Error('PRIVATE'); } });
    await assert.rejects(operation === 'reorder' ? service.reorderTracks(reorder({ direction: 1 }))
      : service.managePlaylist(manage(operation)), error => /先刷新歌单核实/.test(error.message) && !error.message.includes('PRIVATE'));
    assert.equal(state.calls.filter(call => call.name === endpoint).length, 1);
  }
});

test('a move verifies ownership of both lists and refuses incomplete target metadata before writing', async () => {
  for (const mode of ['other-owner', 'partial']) {
    const { service, state } = fixture({ playlist_detail: input => ok({ playlist: {
      id: input.id, creator: { userId: input.id === '100' && mode === 'other-owner' ? 43 : 42 },
      trackIds: [{ id: 1 }, { id: 2 }], trackCount: input.id === '100' && mode === 'partial' ? 99 : 2,
    } }) });
    await assert.rejects(service.moveTracks(move()), /自己创建|完整读取/);
    assert.ok(!state.calls.some(call => call.name === 'playlist_tracks'));
  }
});

test('the final dispatch guard also protects new management/reorder operations after await-load', async () => {
  for (const operation of ['rename', 'delete', 'reorder']) {
    const { service, state } = fixture({
      playlist_detail: () => {
        queueMicrotask(() => { queueMicrotask(() => { queueMicrotask(() => { void service.logout(); }); }); });
        return ok({ playlist: { id: 99, specialType: 0, creator: { userId: 42 }, trackIds: [{ id: 1 }, { id: 2 }] } });
      },
    });
    await assert.rejects(operation === 'reorder' ? service.reorderTracks(reorder({ direction: 1 }))
      : service.managePlaylist(manage(operation)), /账号已变更/);
    assert.ok(!state.calls.some(call => ['playlist_name_update', 'playlist_delete', 'song_order_update'].includes(call.name)));
  }
});

test('mutation timeouts do not schedule a second write', async () => {
  const { service, state } = fixture({ playlist_delete: () => new Promise(() => {}) });
  await assert.rejects(service.managePlaylist(manage('delete')), /先刷新歌单核实/);
  assert.equal(state.calls.filter(call => call.name === 'playlist_delete').length, 1);
});
