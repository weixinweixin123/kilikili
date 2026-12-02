import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadNeteaseDirectory } from '../shared/netease-directory.mjs';

const { createNeteaseRefresh } = createRequire(import.meta.url)('../electron/netease-refresh.cjs');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const turn = () => new Promise(resolve => setImmediate(resolve));
const track = id => ({ kind: 'netease', url: `kilikili-netease:${id}`, title: `Song ${id}`, artist: 'Artist', duration: 90, cover: '' });
const account = id => ({ profile: { id, name: `Account ${id}`, avatar: '' } });
async function fixture(run) {
  const folder = await mkdtemp(path.join(tmpdir(), 'kilikili-refresh-'));
  const filePath = path.join(folder, 'metadata.json');
  const state = { time: 10000000, id: '42', name: 'Original', calls: [], updates: [], accounts: [], timers: [], fail: false, gate: null };
  const service = {
    hasCredentials: async () => true,
    account: async () => { state.calls.push('account'); return state.id ? account(state.id) : { profile: null }; },
    playlists: async page => {
      state.calls.push(`d:${page}`);
      if (state.fail) throw new Error('offline');
      return { page, hasMore: page === 1 && state.more === true,
        items: [{ id: String(98 + page), name: state.name, cover: '', count: 51, owner: 'Owner' }] };
    },
    playlist: async (id, page, all) => {
      state.calls.push(`p:${id}:${page}${all ? ':all' : ''}`);
      if (state.gate) await state.gate.promise;
      if (state.fail) throw new Error('offline');
      return { id, page, name: state.name, cover: '', tracks: [track(page)], total: 51, hasMore: page === 1,
        cookie: 'PRIVATE', stream: 'https://audio.invalid/secret' };
    },
  };
  const instances = [];
  const create = (options = {}) => {
    const instance = createNeteaseRefresh({ filePath, service, loadMinutes: async () => 30,
      now: () => state.time, onUpdate: value => state.updates.push(value), onAccount: value => state.accounts.push(value),
      setTimer: (callback, delay) => { const timer = { callback, delay, cleared: false }; state.timers.push(timer); return timer; },
      clearTimer: timer => { timer.cleared = true; }, ...options });
    instances.push(instance);
    return instance;
  };
  try { await run({ filePath, state, service, create }); }
  finally { for (const instance of instances) await instance.dispose(); await rm(folder, { recursive: true, force: true }); }
}

test('metadata survives restart, cached reads do not await network and snapshots contain no credentials or streams', () => fixture(async ({ create, state, filePath }) => {
  const first = create();
  await first.account(); await first.playlists(); await first.playlist('99');
  await first.dispose();
  const raw = await readFile(filePath, 'utf8');
  assert.ok(!raw.includes('PRIVATE') && !raw.includes('audio.invalid'));
  const second = create();
  state.calls.length = 0;
  assert.equal((await second.account()).profile.id, '42');
  assert.equal((await second.playlists()).items[0].name, 'Original');
  assert.equal((await second.playlist('99')).tracks[0].title, 'Song 1');
  assert.deepEqual(state.calls, []);
}));

test('directory retains extra system playlists beyond requested page size, including offline restart', () => fixture(async ({ create, service, state }) => {
  service.playlists = async page => {
    state.calls.push(`d:${page}`);
    const count = page === 1 ? 31 : 25, offset = page === 1 ? 0 : 31;
    return { page, hasMore: page === 1, items: Array.from({ length: count }, (_, index) =>
      ({ id: String(100 + offset + index), name: `Playlist ${offset + index}`, count: 1 })) };
  };
  const first = create();
  await first.account();
  const directory = await loadNeteaseDirectory(page => first.playlists(page));
  assert.equal(directory.length, 56);
  assert.equal(new Set(directory.map(item => item.id)).size, 56);
  assert.deepEqual(state.calls, ['account', 'd:1', 'd:2']);
  await first.dispose();
  service.playlists = async () => { throw new Error('offline'); };
  const restored = create();
  assert.deepEqual(await loadNeteaseDirectory(page => restored.playlists(page)), directory);
}));

test('complete playlists share a request, survive restart, and expire on edits or refresh interval', () => fixture(async ({ create, service, state }) => {
  service.playlist = async (id, page, all) => {
    state.calls.push(`p:${id}:${page}:${all}`);
    return { id, page, name: state.name, tracks: [track(1), track(2)], total: 2, hasMore: false };
  };
  service.changeTracks = async () => ({ account: '42', id: '99' });
  const first = create();
  await first.account();
  const results = await Promise.all([first.playlist('99', 1, true), first.playlist('99', 1, true)]);
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(state.calls, ['account', 'p:99:1:true']);
  await first.dispose();

  const restored = create();
  state.calls.length = 0;
  assert.deepEqual(await restored.playlist('99', 1, true), results[0]);
  assert.deepEqual(state.calls, []);
  state.name = 'Edited';
  await restored.changeTracks({});
  assert.equal((await restored.playlist('99', 1, true)).name, 'Edited');
  state.name = 'Later';
  state.time += 31 * 60000;
  assert.equal((await restored.playlist('99', 1, true)).name, 'Later');
  assert.deepEqual(state.calls, ['p:99:1:true', 'p:99:1:true']);
}));

test('directory still rejects excessive pages and invalid playlist identities', () => fixture(async ({ create, service }) => {
  const cache = create();
  await cache.account();
  for (const items of [Array.from({ length: 101 }, (_, index) => ({ id: String(index + 1) })), [{ id: '../private' }]]) {
    service.playlists = async page => ({ page, items, hasMore: false });
    await assert.rejects(cache.playlists(1, true), /数据异常/);
  }
}));

test('only stale cached pages refresh, directory discovers later pages without prefetching unvisited songs', () => fixture(async ({ create, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists(); await cache.playlist('99', 1);
  state.time += 10 * 60000;
  await cache.playlist('99', 2);
  state.time += 21 * 60000; state.name = 'Updated'; state.more = true;
  state.calls.length = 0;
  await cache.refreshDue();
  assert.deepEqual(state.calls, ['account', 'd:1', 'd:2', 'p:99:1']);
  assert.equal((await cache.playlist('99', 1)).name, 'Updated');
  assert.equal((await cache.playlist('99', 2)).name, 'Original');
  assert.equal(state.updates[0].kind, 'directory');
  assert.equal(state.updates[0].pages.length, 2);
  assert.equal(state.updates[1].kind, 'playlist');
  assert.equal(state.updates[1].account, '42');
}));

test('fresh snapshots are skipped on startup; startup work is deferred and never awaited', () => fixture(async ({ create, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists(); await cache.playlist('99');
  state.calls.length = 0;
  assert.equal(cache.start(), undefined);
  assert.deepEqual(state.calls, []);
  await turn();
  const timer = state.timers.find(timer => timer.delay === 1500 && !timer.cleared);
  assert.ok(timer);
  timer.callback();
  await cache.refreshDue();
  await turn();
  assert.deepEqual(state.calls, ['account']);
  assert.ok(state.timers.some(timer => timer.delay === 30 * 60000 && !timer.cleared));
}));

test('background refresh shares an in-flight page with foreground refresh and retains cached UI reads', () => fixture(async ({ create, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists(); await cache.playlist('99');
  state.time += 31 * 60000; state.name = 'New';
  state.gate = deferred(); state.calls.length = 0;
  const background = cache.refreshDue();
  while (!state.calls.includes('p:99:1')) await turn();
  assert.equal((await cache.playlist('99')).name, 'Original', 'stale read returns immediately during slow update');
  const foreground = cache.playlist('99', 1, false, true);
  state.gate.resolve();
  await background;
  assert.equal((await foreground).name, 'New');
  assert.equal(state.calls.filter(call => call === 'p:99:1').length, 1);
}));

test('offline refresh preserves last good data/timestamps and retries with backoff', () => fixture(async ({ create, state, filePath }) => {
  const cache = create();
  await cache.account(); await cache.playlists(); await cache.playlist('99');
  state.time += 31 * 60000; state.fail = true;
  await cache.refreshDue();
  const count = state.calls.length;
  await cache.refreshDue();
  assert.equal(state.calls.length, count + 1, 'only account verification repeats, page retries are throttled');
  assert.equal((await cache.playlist('99')).name, 'Original');
  await assert.rejects(cache.playlist('99', 1, false, true), /offline/);
  await cache.dispose();
  const disk = JSON.parse(await readFile(filePath, 'utf8'));
  assert.equal(disk.entries.find(entry => entry.key === 'p:99:1').at, 10000000);
}));

test('logging out during a song request rejects late results and prevents persistence/events', () => fixture(async ({ create, state, filePath }) => {
  const cache = create();
  await cache.account();
  state.gate = deferred();
  const request = cache.playlist('99');
  while (!state.calls.includes('p:99:1')) await turn();
  await cache.invalidateAccount();
  state.gate.resolve();
  await assert.rejects(request, /账号已变更/);
  await cache.dispose();
  const disk = JSON.parse(await readFile(filePath, 'utf8'));
  assert.equal(disk.profile, null);
  assert.deepEqual(disk.entries, []);
  assert.deepEqual(state.updates, []);
}));

test('late account verification cannot restore a logged-out account', () => fixture(async ({ create, service }) => {
  const gate = deferred();
  service.account = () => gate.promise;
  const cache = create();
  const request = cache.account(true);
  await turn();
  await cache.invalidateAccount();
  gate.resolve(account('42'));
  await assert.rejects(request, /账号已变更/);
}));

test('account switches invalidate snapshots and expired sessions clear private cached rows', () => fixture(async ({ create, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists(); await cache.playlist('99');
  state.id = '43'; state.name = 'Other';
  await cache.account(true);
  assert.equal((await cache.playlist('99')).name, 'Other');
  assert.equal(state.calls.filter(call => call === 'p:99:1').length, 2);
  state.id = null;
  await cache.refreshDue();
  assert.equal(state.accounts.at(-1).profile, null);
}));

test('disabled auto refresh performs no background requests and changing interval reschedules immediately', () => fixture(async ({ create, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists();
  cache.start(); await turn();
  cache.setMinutes(0);
  const count = state.calls.length;
  await cache.refreshDue();
  assert.equal(state.calls.length, count);
  assert.ok(!state.timers.some(timer => timer.delay === 1500 && !timer.cleared));
  cache.setMinutes(1);
  assert.ok(state.timers.some(timer => timer.delay === 0 && !timer.cleared));
  state.time += 60001;
  await cache.refreshDue();
  assert.equal(state.calls.at(-1), 'd:1');
}));

test('slow startup preference reads cannot override a newer saved choice', () => fixture(async ({ create, state }) => {
  const gate = deferred();
  const cache = create({ loadMinutes: () => gate.promise });
  cache.start(); cache.setMinutes(0);
  gate.resolve(30); await turn();
  assert.equal(state.timers.filter(timer => !timer.cleared).length, 0);
}));

test('song-page cache remains bounded across restart and manual refresh bypasses cache', () => fixture(async ({ create, state, filePath }) => {
  const cache = create();
  await cache.account();
  for (let page = 1; page <= 25; page++) await cache.playlist('99', page);
  state.name = 'Manual';
  assert.equal((await cache.playlist('99', 25)).name, 'Original');
  assert.equal((await cache.playlist('99', 25, false, true)).name, 'Manual');
  await cache.dispose();
  const disk = JSON.parse(await readFile(filePath, 'utf8'));
  assert.equal(disk.entries.filter(entry => entry.key.startsWith('p:')).length, 20);
}));

test('corrupt or malicious persisted metadata is ignored and optional private fields are discarded', () => fixture(async ({ create, filePath }) => {
  await writeFile(filePath, JSON.stringify({ version: 1, profile: { ...account('42').profile, cookie: 'PRIVATE' },
    entries: [{ key: 'p:99:1', at: 10000000, value: { id: '99', name: 'Safe', cover: 'file:///private', page: 1,
      total: 1, tracks: [{ ...track(1), localPath: 'C:\\private', cookie: 'PRIVATE' }] } },
    { key: 'p:99:2', at: 10000000, value: { id: '99', page: 2, total: 1, tracks: [{ url: 'file:///secret', title: 'bad' }] } }] }));
  const cache = create();
  assert.equal((await cache.playlist('99')).cover, '');
  await cache.dispose();
  const raw = await readFile(filePath, 'utf8');
  assert.ok(!raw.includes('PRIVATE') && !raw.includes('C:') && !raw.includes('file:'));
  assert.equal(JSON.parse(raw).entries.length, 1);
}));

test('signed-out startup does not spin up the remote API', () => fixture(async ({ create, service, state }) => {
  service.hasCredentials = async () => false;
  const cache = create();
  await cache.refreshDue();
  assert.deepEqual(state.calls, []);
}));

test('account network failures back off instead of retrying every second', () => fixture(async ({ create, service, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists();
  state.time += 31 * 60000;
  let attempts = 0;
  service.account = async () => { attempts++; throw new Error('offline'); };
  await cache.refreshDue(); await cache.refreshDue();
  assert.equal(attempts, 1);
  state.time += 300001;
  await cache.refreshDue();
  assert.equal(attempts, 2);
}));

test('a rate-limited directory page stops the refresh cycle and resumes after the shared pause', () => fixture(async ({ create, service, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists(); await cache.playlist('99');
  const playlists = service.playlists;
  let limitedUntil = 0, rejected = false;
  service.rateLimitedUntil = () => limitedUntil;
  service.playlists = async page => {
    const result = await playlists(page);
    if (page === 2 && !rejected) {
      rejected = true; limitedUntil = state.time + 60000;
      throw Object.assign(new Error('rate limit'), { code: 'NETEASE_RATE_LIMITED' });
    }
    return result;
  };
  state.time += 31 * 60000; state.more = true; state.name = 'Updated'; state.calls.length = 0;
  cache.start(); await turn();
  state.timers.find(timer => timer.delay === 1500 && !timer.cleared).callback();
  await cache.refreshDue(); await turn();
  assert.deepEqual(state.calls, ['account', 'd:1', 'd:2']);
  assert.deepEqual(state.updates, [], 'incomplete directory is not published');
  assert.equal((await cache.account()).profile.id, '42');
  assert.equal((await cache.playlist('99')).name, 'Original');
  await cache.refreshDue();
  assert.deepEqual(state.calls, ['account', 'd:1', 'd:2']);
  const resume = state.timers.findLast(timer => timer.delay === 60000 && !timer.cleared);
  assert.ok(resume);
  state.time = limitedUntil;
  resume.callback(); await cache.refreshDue(); await turn();
  assert.deepEqual(state.calls, ['account', 'd:1', 'd:2', 'account', 'd:2', 'p:99:1']);
  assert.deepEqual(state.updates.map(update => update.kind), ['directory', 'playlist']);
}));

test('playback and comment restrictions do not pause unrelated metadata refreshes', () => fixture(async ({ create, service, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists();
  state.time += 31 * 60000; state.calls.length = 0;
  service.rateLimitedUntil = names => {
    assert.deepEqual(names, ['login_status', 'user_playlist', 'playlist_detail', 'song_detail']);
    return names.some(name => ['song_url_v1', 'comment_new'].includes(name)) ? state.time + 60000 : 0;
  };
  await cache.refreshDue();
  assert.deepEqual(state.calls, ['account', 'd:1']);
}));

test('the periodic timer refreshes due pages automatically and can stop/resume', () => fixture(async ({ create, state }) => {
  const cache = create({ loadMinutes: async () => 1 });
  await cache.account(); await cache.playlists(); await cache.playlist('99');
  cache.start(); await turn();
  state.timers.find(timer => timer.delay === 1500 && !timer.cleared).callback();
  await cache.refreshDue(); await turn();
  const scheduled = state.timers.findLast(timer => timer.delay === 60000 && !timer.cleared);
  assert.ok(scheduled);
  state.calls.length = 0; state.time += 60001;
  scheduled.callback();
  await cache.refreshDue(); await turn();
  assert.deepEqual(state.calls, ['account', 'd:1', 'p:99:1']);
  cache.setMinutes(0);
  state.calls.length = 0; state.time += 60001;
  await cache.refreshDue();
  assert.deepEqual(state.calls, []);
}));

test('missing local credentials clear cached account metadata without a remote status request', () => fixture(async ({ create, service, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists();
  service.hasCredentials = async () => false;
  state.calls.length = 0;
  await cache.refreshDue();
  assert.deepEqual(state.calls, []);
  assert.equal(state.accounts.at(-1).profile, null);
}));

test('cloud edits invalidate every affected page and directory without discarding unrelated songs', () => fixture(async ({ create, service, state, filePath }) => {
  service.changeTracks = async () => ({ account: '42', id: '99', operation: 'add', count: 1 });
  const cache = create();
  await cache.account(); await cache.playlists(1); await cache.playlists(2);
  await cache.playlist('99', 1); await cache.playlist('99', 2); await cache.playlist('100', 1);
  await cache.changeTracks({});
  assert.deepEqual(state.updates, [{ account: '42', kind: 'invalidated', id: '99' }]);
  await cache.dispose();
  const disk = JSON.parse(await readFile(filePath, 'utf8'));
  assert.deepEqual(disk.entries.map(entry => entry.key), ['p:100:1']);
}));

test('invalidated pending reads cannot repopulate caches or publish old playlist/directory metadata', () => fixture(async ({ create, service, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists(); await cache.playlist('99');
  state.time += 31 * 60000;
  const old = deferred(), entered = deferred();
  const playlist = service.playlist;
  service.playlist = async (...args) => {
    const result = await playlist(...args);
    entered.resolve(); await old.promise;
    return result;
  };
  service.changeTracks = async () => ({ account: '42', id: '99', operation: 'del', count: 1 });
  const background = cache.refreshDue();
  await entered.promise;
  await cache.changeTracks({});
  service.playlist = playlist; state.name = 'After edit';
  assert.equal((await cache.playlist('99', 1, false, true)).name, 'After edit');
  old.resolve(); await background;
  assert.equal((await cache.playlist('99')).name, 'After edit');
  assert.ok(!state.updates.some(update => update.kind === 'playlist' && update.result.name !== 'After edit'));
}));

test('old directory aggregates cannot publish after a successful cloud edit', () => fixture(async ({ create, service, state }) => {
  const cache = create();
  await cache.account(); await cache.playlists();
  state.time += 31 * 60000; state.more = true;
  const gate = deferred(), entered = deferred(), playlists = service.playlists;
  service.playlists = async page => {
    const result = await playlists(page);
    if (page === 2) { entered.resolve(); await gate.promise; }
    return result;
  };
  service.changeTracks = async () => ({ account: '42', id: '99', operation: 'add', count: 1 });
  const background = cache.refreshDue();
  await entered.promise; await cache.changeTracks({});
  gate.resolve(); await background;
  assert.deepEqual(state.updates.map(update => update.kind), ['invalidated']);
}));

test('failed writes retain caches, successful writes do not depend on a subsequent online refresh', () => fixture(async ({ create, service, state }) => {
  const cache = create();
  await cache.account(); await cache.playlist('99');
  service.changeTracks = async () => { throw new Error('denied'); };
  await assert.rejects(cache.changeTracks({}), /denied/);
  assert.deepEqual(state.updates, []);
  state.fail = true;
  assert.equal((await cache.playlist('99')).name, 'Original');
  service.changeTracks = async () => ({ account: '42', id: '99', operation: 'add', count: 1 });
  assert.equal((await cache.changeTracks({})).count, 1);
  await assert.rejects(cache.playlist('99'), /offline/);
}));

test('successful old-account writes cannot invalidate or publish into a new account cache', () => fixture(async ({ create, service, state }) => {
  const cache = create(), gate = deferred();
  await cache.account(); await cache.playlist('99');
  service.changeTracks = () => gate.promise;
  const mutation = cache.changeTracks({});
  await turn();
  state.id = '43'; state.name = 'Account 43';
  await cache.account(true); await cache.playlist('99');
  gate.resolve({ account: '42', id: '99', operation: 'add', count: 1 });
  await mutation;
  assert.equal((await cache.playlist('99')).name, 'Account 43');
  assert.deepEqual(state.updates, []);
}));

test('partial cloud moves invalidate all pages of both lists and publish one atomic invalidation', () => fixture(async ({ create, service, state, filePath }) => {
  const cache = create();
  await cache.account(); await cache.playlists();
  for (const id of ['99', '100', '101']) { await cache.playlist(id, 1); await cache.playlist(id, 2); }
  service.moveTracks = async () => ({ account: '42', id: '99', ids: ['99', '100'], operation: 'move', warning: 'partial' });
  assert.equal((await cache.moveTracks({})).warning, 'partial');
  assert.deepEqual(state.updates, [{ account: '42', kind: 'invalidated', id: '99', ids: ['99', '100'] }]);
  await cache.dispose();
  assert.deepEqual(JSON.parse(await readFile(filePath, 'utf8')).entries.map(entry => entry.key), ['p:101:1', 'p:101:2']);
}));

test('create/delete management events retain sanitized capability metadata and invalidate the directory', () => fixture(async ({ create, service, state, filePath }) => {
  const cache = create();
  await cache.account(); await cache.playlists();
  const created = { id: '102', name: 'New', cover: '', count: 0, owner: '', creatorId: '42', canManage: true };
  service.managePlaylist = async input => ({ account: '42', id: '102', operation: input.operation,
    ...(input.operation === 'create' ? { created } : { deleted: true }) });
  await cache.managePlaylist({ operation: 'create' });
  await cache.managePlaylist({ operation: 'delete' });
  assert.deepEqual(state.updates, [
    { account: '42', kind: 'invalidated', id: '102', created },
    { account: '42', kind: 'invalidated', id: '102', deleted: true },
  ]);
  service.playlist = async (id, page) => ({ id, page, name: 'Owned', cover: '', creatorId: '42', canManage: true,
    tracks: [track(1)], total: 1, hasMore: false, cookie: 'PRIVATE' });
  await cache.playlist('99');
  await cache.dispose();
  const disk = JSON.parse(await readFile(filePath, 'utf8'));
  assert.equal(disk.entries.length, 1);
  assert.equal(disk.entries[0].value.canManage, true);
  assert.ok(!JSON.stringify(disk).includes('PRIVATE'));
}));

test('confirmed renames publish the new title even when the following directory read fails', () => fixture(async ({ create, service, state }) => {
  const cache = create(); await cache.account(); await cache.playlists();
  service.managePlaylist = async () => ({ account: '42', id: '99', operation: 'rename', renamed: 'Renamed' });
  state.fail = true;
  await cache.managePlaylist({});
  assert.deepEqual(state.updates, [{ account: '42', kind: 'invalidated', id: '99', renamed: 'Renamed' }]);
  await assert.rejects(cache.playlists(1, true), /offline/);
}));
