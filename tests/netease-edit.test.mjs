import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createNeteaseService } = require('../electron/netease.cjs');
const ok = body => ({ body: { code: 200, ...body } });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const turn = () => new Promise(resolve => setImmediate(resolve));
const input = (operation = 'add') => ({ account: '42', id: '99', operation, urls: ['kilikili-netease:1', 'kilikili-netease:2', 'kilikili-netease:1'] });
function fixture(overrides = {}, options = {}) {
  const state = { account: 42, owner: 42, id: 99, calls: [] };
  const defaults = {
    login_status: () => ok({ data: { profile: state.account ? { userId: state.account, nickname: 'QA' } : null } }),
    playlist_detail: () => ok({ playlist: { id: state.id, creator: { userId: state.owner } } }),
    playlist_tracks: () => ({ body: { status: 200, body: { code: 200 }, cookie: 'PRIVATE' } }),
  };
  const api = Object.fromEntries(Object.entries({ ...defaults, ...overrides }).map(([name, endpoint]) =>
    [name, args => { state.calls.push({ name, args }); return Promise.resolve().then(() => endpoint(args)); }]));
  const service = createNeteaseService({ api, timeout: 100, auth: {
    load: async () => 'MUSIC_U=PRIVATE', save: async () => {}, flush: async () => {}, ...options,
  } });
  return { service, state };
}

test('single/bulk cloud edits recheck account and ownership, deduplicate ids and expose no credentials', async () => {
  const { service, state } = fixture();
  for (const operation of ['add', 'del']) {
    const result = await service.changeTracks(input(operation));
    assert.deepEqual(result, { account: '42', id: '99', operation, count: 2 });
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
    assert.deepEqual(state.calls.slice(-3).map(call => call.name), ['login_status', 'playlist_detail', 'playlist_tracks']);
    assert.deepEqual(state.calls.at(-1).args, {
      pid: '99', op: operation, tracks: '1,2', cookie: 'MUSIC_U=PRIVATE', timestamp: state.calls.at(-1).args.timestamp,
    });
  }
  await service.changeTracks({ ...input(), urls: ['https://music.163.com/song?id=3'] });
  assert.equal(state.calls.at(-1).args.tracks, '3');
});

test('invalid operations, identities, mixed sources and excessive batches never reach the API', async () => {
  const { service, state } = fixture();
  for (const value of [
    null, {}, { ...input(), operation: 'delete' }, { ...input(), account: '' },
    { ...input(), id: 'netease-playlist-99' }, { ...input(), id: 'https://evil.test/playlist?id=99' },
    { ...input(), urls: [] }, { ...input(), urls: Array(501).fill('kilikili-netease:1') },
    { ...input(), urls: ['kilikili-netease:1', 'BV17x411w7KC'] },
    { ...input(), urls: ['kilikili-local:1'] }, { ...input(), urls: [null] },
  ]) await assert.rejects(service.changeTracks(value), /网易云/);
  assert.deepEqual(state.calls, []);
});

test('collected playlists, stale owners, missing sessions and wrong accounts cannot be modified', async () => {
  const { service, state } = fixture();
  state.owner = 43;
  await assert.rejects(service.changeTracks(input()), /自己创建/);
  state.owner = undefined;
  await assert.rejects(service.changeTracks(input()), /自己创建/);
  state.owner = 42; state.id = 98;
  await assert.rejects(service.changeTracks(input()), /暂不可访问/);
  state.id = 99; state.account = 43;
  await assert.rejects(service.changeTracks(input()), /账号已变更/);
  state.account = null;
  await assert.rejects(service.changeTracks(input()), /登录已失效/);
  assert.ok(!state.calls.some(call => call.name === 'playlist_tracks'));
  const signedOut = fixture({}, { load: async () => '' });
  await assert.rejects(signedOut.service.changeTracks(input()), /先登录/);
  assert.deepEqual(signedOut.state.calls, []);
});

test('logout during credential loading/account check/ownership check cancels before dispatch', async () => {
  for (const stage of ['load', 'login_status', 'playlist_detail']) {
    const gate = deferred();
    const { service, state } = fixture(stage === 'load' ? {} : { [stage]: () => gate.promise },
      stage === 'load' ? { load: () => gate.promise } : {});
    const request = service.changeTracks(input());
    const failure = assert.rejects(request, /账号已变更/);
    if (stage === 'load') await turn();
    else while (!state.calls.some(call => call.name === stage)) await turn();
    await service.logout();
    gate.resolve(stage === 'load' ? 'MUSIC_U=PRIVATE' : stage === 'login_status'
      ? ok({ data: { profile: { userId: 42 } } }) : ok({ playlist: { id: 99, creator: { userId: 42 } } }));
    await failure;
    assert.ok(!state.calls.some(call => call.name === 'playlist_tracks'));
  }
});

test('the final dispatch guard detects a logout in the await-load microtask', async () => {
  const { service, state } = fixture({
    playlist_detail: () => {
      queueMicrotask(() => { queueMicrotask(() => { queueMicrotask(() => { void service.logout(); }); }); });
      return ok({ playlist: { id: 99, creator: { userId: 42 } } });
    },
  });
  await assert.rejects(service.changeTracks(input()), /账号已变更/);
  assert.ok(!state.calls.some(call => call.name === 'playlist_tracks'));
});

test('cloud mutations are single flight, including repeated submissions during preflight', async () => {
  const gate = deferred();
  const { service, state } = fixture({ playlist_tracks: () => gate.promise });
  const request = service.changeTracks(input());
  while (!state.calls.some(call => call.name === 'playlist_tracks')) await turn();
  await assert.rejects(service.changeTracks(input()), /正在修改/);
  gate.resolve(ok({}));
  await request;
  assert.equal(state.calls.filter(call => call.name === 'playlist_tracks').length, 1);
});

test('nested/direct responses are interpreted narrowly; failures/timeouts are sanitized and never retried', async () => {
  for (const response of [
    { body: { code: 200 } }, { body: { status: 200, body: { code: 200 } } },
  ]) assert.equal((await fixture({ playlist_tracks: () => response }).service.changeTracks(input())).count, 2);
  for (const endpoint of [
    () => ({ body: { body: { code: 502, message: 'PRIVATE' } } }),
    () => ({ body: { code: 301, message: 'PRIVATE' } }),
    () => ({ body: { body: { code: -460 } } }),
    () => { throw new Error('MUSIC_U=PRIVATE'); },
    () => new Promise(() => {}),
  ]) {
    const { service, state } = fixture({ playlist_tracks: endpoint });
    await assert.rejects(service.changeTracks(input()), error =>
      !error.message.includes('PRIVATE') && /网易云/.test(error.message));
    assert.equal(state.calls.filter(call => call.name === 'playlist_tracks').length, 1);
  }
});
