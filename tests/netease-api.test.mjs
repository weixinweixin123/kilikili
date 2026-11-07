import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createEndpointApi, methods } = require('../electron/netease-endpoints.cjs');
const { createNeteaseApi } = require('../electron/netease-api.cjs');

test('endpoint adapter bootstraps fresh token files, loads only used modules and preserves cookies', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'kilikili-endpoints-'));
  const tokenPath = path.join(folder, 'anonymous_token');
  const loads = [], calls = [];
  const load = name => {
    loads.push(name);
    if (name.endsWith('/util')) return require('NeteaseCloudMusicApi/util');
    if (name.endsWith('/util/request')) return (...args) => { calls.push(args); return { body: { code: 200 } }; };
    assert.equal(name, 'NeteaseCloudMusicApi/module/cloudsearch.js');
    return (input, request) => request(input);
  };
  const api = createEndpointApi({ load, tokenPath });
  assert.equal(await readFile(tokenPath, 'utf8'), '');
  assert.deepEqual(Object.keys(api), methods);
  assert.equal(loads.length, 1, 'no endpoint or request stack before the first call');
  const cookie = 'MUSIC_U=private; csrf=token';
  api.cloudsearch({ cookie, keywords: 'test' });
  api.cloudsearch({ cookie: { MUSIC_U: 'other' } });
  assert.deepEqual(calls[0][0].cookie, { MUSIC_U: 'private', csrf: 'token' });
  assert.deepEqual(calls[1][0].cookie, { MUSIC_U: 'other' });
  assert.equal(loads.filter(name => name.endsWith('cloudsearch.js')).length, 1);
  assert.ok(!loads.includes('NeteaseCloudMusicApi') && !loads.some(name => name.includes('server')));
  await writeFile(tokenPath, 'existing-token');
  createEndpointApi({ load, tokenPath });
  assert.equal(await readFile(tokenPath, 'utf8'), 'existing-token');
});

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const instances = [];
  class Worker extends EventEmitter {
    constructor() {
      super(); this.messages = []; this.terminated = false;
      this.stdout = this.stderr = { resume() {} };
      instances.push(this);
    }
    postMessage(value) { this.messages.push(value); }
    terminate() { this.terminated = true; return Promise.resolve(0); }
    answer(index = 0, body = { code: 200 }) { this.emit('message', { id: this.messages[index].id, body }); }
  }
  const api = createNeteaseApi({ WorkerClass: Worker, idleMs: 100, requestTimeoutMs: 1000 });
  t.after(() => api.close());
  return { api, instances };
}

test('API worker stays lazy, reuses concurrent calls, releases idle memory and transparently restarts', async t => {
  const { api, instances } = fixture(t);
  assert.equal(instances.length, 0);
  const first = api.login_status({}), second = api.cloudsearch({});
  assert.equal(instances.length, 1);
  instances[0].answer(0);
  await first;
  t.mock.timers.tick(200);
  assert.equal(instances[0].terminated, false, 'in-flight request keeps worker alive');
  instances[0].answer(1);
  await second;
  t.mock.timers.tick(100);
  assert.equal(instances[0].terminated, true);
  const third = api.song_detail({});
  assert.equal(instances.length, 2);
  instances[0].emit('exit', 0);
  instances[0].emit('message', { id: instances[1].messages[0].id, body: { code: -1 } });
  instances[1].answer();
  assert.equal((await third).body.code, 200, 'old worker cannot settle or reject the new worker tasks');
});

test('new work cancels idle release; failures, timeouts and close settle only owned tasks', async t => {
  const { api, instances } = fixture(t);
  const initial = api.login_status({});
  instances[0].answer();
  await initial;
  t.mock.timers.tick(99);
  const next = api.song_detail({});
  t.mock.timers.tick(1);
  assert.equal(instances[0].terminated, false);
  const failure = assert.rejects(next, /已关闭/);
  instances[0].emit('error', new Error('secret'));
  await failure;
  const timed = assert.rejects(api.cloudsearch({}), /超时/);
  t.mock.timers.tick(1000);
  await timed;
  t.mock.timers.tick(100);
  assert.equal(instances[1].terminated, true);
  const last = assert.rejects(api.song_detail({}), /已关闭/);
  await api.close();
  await last;
  await assert.rejects(api.login_status({}), /已关闭/);
});
