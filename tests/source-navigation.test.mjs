import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const { loadSourcePage } = createRequire(import.meta.url)('../electron/source-navigation.cjs');

test('a stalled navigation times out and removes its listeners before a fallback begins', async () => {
  const contents = new EventEmitter();
  contents.loadURL = () => new Promise(() => {});
  assert.equal(await loadSourcePage(contents, 'video', () => true, 10), false);
  assert.deepEqual(contents.eventNames(), []);
  contents.loadURL = async () => {};
  assert.equal(await loadSourcePage(contents, 'cached-audio', () => true, 100), true);
});
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
  const contents = new EventEmitter();
  const loads = [];
  contents.loadURL = url => new Promise((resolve, reject) => loads.push({ url, resolve, reject }));
  return { contents, loads };
}

test('rapid source changes wait for the selected page after a stale abort rejects both load promises', async () => {
  const { contents, loads } = fixture();
  let current = 1;
  const first = loadSourcePage(contents, 'first', () => current === 1);
  current = 2;
  const second = loadSourcePage(contents, 'second', () => current === 2);
  let secondSettled = false;
  void second.then(() => { secondSettled = true; });
  contents.emit('did-start-navigation', {}, 'second', false, true);
  assert.equal(await first, false);
  loads[0].reject(Object.assign(new Error('aborted'), { code: 'ERR_ABORTED', errno: -3 }));
  loads[1].reject(Object.assign(new Error('stale abort'), { code: '', errno: -3 }));
  await flush();
  assert.equal(secondSettled, false);
  contents.emit('did-finish-load');
  contents.emit('did-stop-loading');
  assert.equal(await second, true);
  assert.equal(contents.eventNames().length, 0);
});

test('source load completes once, or returns false when stopped without a completed page', async () => {
  const { contents, loads } = fixture();
  const complete = loadSourcePage(contents, 'complete', () => true);
  loads[0].resolve();
  assert.equal(await complete, true);
  const stopped = loadSourcePage(contents, 'stopped', () => true);
  loads[1].reject(Object.assign(new Error('aborted'), { code: 'ERR_ABORTED' }));
  await flush();
  contents.emit('did-stop-loading');
  assert.equal(await stopped, false);
  assert.equal(contents.eventNames().length, 0);
});

test('actual loading failures reject and destroyed views clean up pending listeners', async () => {
  const { contents, loads } = fixture();
  const failed = loadSourcePage(contents, 'failed', () => true);
  const assertion = assert.rejects(failed, /unavailable/);
  loads[0].reject(new Error('unavailable'));
  await assertion;
  const destroyed = loadSourcePage(contents, 'destroyed', () => true);
  contents.emit('destroyed');
  assert.equal(await destroyed, false);
  loads[1].reject(new Error('late rejection'));
  await flush();
  assert.equal(contents.eventNames().length, 0);
});
