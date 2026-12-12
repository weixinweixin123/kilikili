import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const { createTaskbarButtonProbe } = createRequire(import.meta.url)('../electron/taskbar-button-probe.cjs');
const point = { x: 50, y: 100 };
const button = { bounds: { x: 40, y: 80, width: 40, height: 40 } };
const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10000 });
  const workers = [], errors = [];
  let attempts = 0;
  class Worker extends EventEmitter {
    messages = [];
    unref() {}
    postMessage(message) { if (options.postError) throw new Error('cannot post'); this.messages.push(message); }
    terminate() { this.terminated = true; return options.terminate?.() || Promise.resolve(0); }
  }
  const probe = createTaskbarButtonProbe({
    createWorker: () => {
      attempts++;
      if (attempts <= (options.initFailures || 0)) throw new Error('initialization failed');
      const worker = new Worker(); workers.push(worker); return worker;
    },
    onError: (...error) => errors.push(error),
  });
  t.after(() => probe.dispose());
  return { probe, workers, errors, attempts: () => attempts, advance: ms => t.mock.timers.tick(ms) };
}

test('button checks are single-flight, cache briefly and clear on pointer leave', t => {
  const f = fixture(t);
  f.probe.prepare(); f.probe.check(point); f.probe.check(point);
  assert.equal(f.workers.length, 1);
  assert.deepEqual(f.workers[0].messages, [{ point, appId: 'local.shengban.karaoke' }]);
  f.workers[0].emit('message', { point, button });
  assert.deepEqual(f.probe.read(), button.bounds);
  f.advance(600);
  assert.equal(f.probe.read(), undefined);
  f.probe.check(point);
  f.workers[0].emit('message', { point, button });
  f.probe.clear();
  assert.equal(f.probe.read(), undefined);
});

test('XAML preview results expire and apply only to the window title that was verified', t => {
  const f = fixture(t);
  f.probe.check(point, ['10', '20'], 'song - kilikili');
  const worker = f.workers[0];
  assert.deepEqual(worker.messages[0], {
    point, appId: 'local.shengban.karaoke', popupHandles: ['10', '20'], title: 'song - kilikili',
  });
  worker.emit('message', { point, button, title: 'song - kilikili', verified: ['20'] });
  assert.equal(f.probe.verifiedPreview('10', 'song - kilikili'), false);
  assert.equal(f.probe.verifiedPreview('20', 'another - kilikili'), false);
  assert.equal(f.probe.verifiedPreview('20', 'song - kilikili'), true);
  f.advance(600);
  assert.equal(f.probe.verifiedPreview('20', 'song - kilikili'), false);
});

test('initialization failure retries with bounded backoff and throttled diagnostics', t => {
  const f = fixture(t, { initFailures: 20 });
  f.probe.check(point);
  assert.equal(f.attempts(), 1);
  for (let i = 0; i < 20; i++) f.probe.check(point);
  assert.equal(f.attempts(), 1);
  for (const delay of [250, 500, 1000, 2000, 4000, 5000, 5000]) {
    f.advance(delay); f.probe.check(point);
  }
  assert.equal(f.attempts(), 8);
  assert.equal(f.errors.length, 1);
});

test('worker exits, errors and per-request failures can recover without stale results', async t => {
  for (const failure of ['error', 'exit', 'result-error', 'timeout']) await t.test(failure, async t => {
    const f = fixture(t);
    f.probe.check(point);
    const old = f.workers[0];
    if (failure === 'error') old.emit('error', new Error('worker failed'));
    else if (failure === 'exit') old.emit('exit', 1);
    else if (failure === 'result-error') old.emit('message', { point, error: 'Explorer unavailable' });
    else f.advance(2500);
    assert.equal(old.terminated, true);
    await settle();
    f.probe.check(point);
    assert.equal(f.workers.length, 1, 'backoff is respected');
    f.advance(250); f.probe.check(point);
    assert.equal(f.workers.length, 2);
    old.emit('message', { point, button });
    assert.equal(f.probe.read(), undefined, 'retired response cannot be reused');
    f.workers[1].emit('message', { point, button });
    assert.deepEqual(f.probe.read(), button.bounds);
    assert.equal(f.errors.length, 1);
  });
});

test('failed post does not leave the worker permanently busy', async t => {
  const f = fixture(t, { postError: true });
  f.probe.check(point);
  assert.equal(f.workers[0].terminated, true);
  await settle(); f.advance(250); f.probe.check(point);
  assert.equal(f.workers.length, 2);
});

test('blocked native termination cannot accumulate replacement workers, and can recover once released', async t => {
  let release;
  const f = fixture(t, { terminate: () => new Promise(resolve => { release = resolve; }) });
  f.probe.check(point); f.advance(2500);
  for (let i = 0; i < 30; i++) { f.advance(1000); f.probe.check(point); }
  assert.equal(f.workers.length, 1);
  release(0); await settle();
  f.probe.check(point);
  assert.equal(f.workers.length, 2);
});

test('disable/dispose cancels timeout and work; explicit reset/resume restores detection', async t => {
  const f = fixture(t);
  f.probe.check(point); f.probe.dispose();
  await settle(); f.advance(30000); f.probe.check(point); f.probe.prepare();
  assert.equal(f.errors.length, 0);
  assert.equal(f.workers.length, 1);
  f.probe.reset(); f.probe.check(point);
  assert.equal(f.workers.length, 2);
  f.probe.dispose(); await settle(); f.probe.resume(); f.probe.check(point);
  assert.equal(f.workers.length, 3);
});
