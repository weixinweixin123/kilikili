import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { abortableResource, captureRecognition, recognitionError } from '../src/recognition-capture.mjs';
const require = createRequire(import.meta.url);
const { createSongRecognition, validateSamples } = require('../electron/song-recognition.cjs');
const { createNeteaseService } = require('../electron/netease.cjs');
const samples = (seconds = 8) => Float32Array.from({ length: seconds * 8000 }, (_, i) => .2 * Math.sin(i * .2)).buffer;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { resolve, promise }; };
class FakeWorker extends EventEmitter {
  static instances = [];
  stdout = { resume() {} };
  stderr = { resume() {} };
  constructor() { super(); FakeWorker.instances.push(this); }
  async terminate() { this.terminated = true; this.emit('exit'); }
}
function setup(options = {}) {
  return createSongRecognition({ match: async () => [], WorkerClass: FakeWorker, ...options });
}
test('recognition bounds PCM, finite sample values and silence', () => {
  assert.equal(validateSamples(samples()), 8);
  for (const value of [null, [], new Float32Array(24000), new ArrayBuffer(11), samples(2), samples(10),
    new Float32Array(24000).buffer, new Float32Array(24000).fill(Infinity).buffer,
    new Float32Array(24000).fill(2).buffer]) assert.throws(() => validateSamples(value));
});
test('recognition capabilities are mode-scoped, one-shot and cancel-safe', () => {
  const api = setup();
  assert.throws(() => api.begin('bad'));
  const mic = api.begin('microphone');
  assert.ok(api.microphoneAllowed());
  assert.equal(api.takeSystemCapture(), '');
  assert.throws(() => api.begin('system'), /已有/);
  api.cancel('other');
  assert.ok(api.current(mic));
  api.cancel(mic);
  assert.equal(api.microphoneAllowed(), false);
  const system = api.begin('system');
  assert.equal(api.takeSystemCapture(), system);
  assert.equal(api.takeSystemCapture(), '');
  assert.equal(api.microphoneAllowed(), false);
  api.dispose();
});
test('matching forwards only fingerprint and duration, terminates worker and releases capability', async () => {
  let args;
  const api = setup({ match: async (...input) => { args = input; return ['match']; } });
  const id = api.begin('microphone');
  const result = api.recognize(id, samples());
  assert.equal(api.microphoneAllowed(), false);
  await assert.rejects(api.recognize(id, samples()), /已结束/);
  const worker = FakeWorker.instances.at(-1);
  worker.emit('message', { fingerprint: 'YWJjZA==' });
  assert.deepEqual(await result, ['match']);
  assert.deepEqual(args, ['YWJjZA==', 8]);
  assert.ok(worker.terminated);
  assert.equal(api.current(id), false);
});
test('cancel during fingerprint and late network completion cannot revive a job', async () => {
  const gate = deferred();
  const api = setup({ match: () => gate.promise });
  let id = api.begin('system');
  let task = api.recognize(id, samples());
  const worker = FakeWorker.instances.at(-1);
  api.cancel(id);
  await assert.rejects(task, /取消/);
  assert.ok(worker.terminated);
  worker.emit('message', { fingerprint: 'YWJjZA==' });
  id = api.begin('microphone');
  task = api.recognize(id, samples());
  FakeWorker.instances.at(-1).emit('message', { fingerprint: 'YWJjZA==' });
  api.cancel(id);
  await assert.rejects(task, /取消/);
  gate.resolve(['late']);
  const next = api.begin('system');
  await Promise.resolve();
  assert.ok(api.current(next));
  api.dispose();
});
test('worker failure, invalid fingerprint, silence and timeouts release jobs for retry', async () => {
  const api = setup({ fingerprintMs: 20 });
  await assert.rejects(api.recognize(api.begin('system'), new Float32Array(64000).buffer), /没有听到/);
  let task = api.recognize(api.begin('system'), samples());
  FakeWorker.instances.at(-1).emit('error', new Error('private'));
  await assert.rejects(task, /指纹生成失败/);
  task = api.recognize(api.begin('system'), samples());
  FakeWorker.instances.at(-1).emit('message', { fingerprint: '<script>' });
  await assert.rejects(task, /指纹生成失败/);
  task = api.recognize(api.begin('system'), samples());
  await assert.rejects(task, /超时/);
  api.dispose();
});
test('bundled unmodified AFP runtime generates a real fingerprint in a bounded worker', async () => {
  const api = createSongRecognition({ match: async (fp, duration) => {
    assert.match(fp, /^[A-Za-z0-9+/=]+$/); assert.ok(fp.length > 30); assert.equal(duration, 8); return [];
  } });
  assert.deepEqual(await api.recognize(api.begin('microphone'), samples()), []);
});
test('NetEase recognition sanitizes, deduplicates and limits results; empty/failure handled', async () => {
  let empty = false, fail = false, calls = 0;
  const api = { audio_match: async input => {
    calls++;
    assert.equal(input.audioFP, 'YWJjZA=='); assert.equal(input.duration, 8);
    assert.equal('samples' in input, false);
    if (fail) throw new Error('private failure');
    return { body: { code: 200, data: { result: empty ? [] : [null, { song: { id: -1 } },
      ...[1, 1, 2, 3, 4, 5, 6].map(id => ({ song: { id, name: `Song ${id}`, ar: [{ name: 'Artist' }] } }))] } } };
  } };
  const service = createNeteaseService({ api, auth: { load: async () => '' } });
  await assert.rejects(service.matchAudio('bad?', 8), /无效/);
  assert.equal(calls, 0);
  const found = await service.matchAudio('YWJjZA==', 8);
  assert.equal(found.length, 5);
  assert.deepEqual(found.map(t => t.url), [1, 2, 3, 4, 5].map(id => `kilikili-netease:${id}`));
  empty = true; assert.deepEqual(await service.matchAudio('YWJjZA==', 8), []);
  fail = true; await assert.rejects(service.matchAudio('YWJjZA==', 8), /网易云连接失败/);
});
test('late permission grants are stopped after cancellation', async () => {
  const gate = deferred(), controller = new AbortController();
  let stopped = false;
  const task = abortableResource(gate.promise, controller.signal, stream => stream.stop());
  controller.abort();
  await assert.rejects(task, { name: 'AbortError' });
  gate.resolve({ stop: () => { stopped = true; } });
  await Promise.resolve();
  assert.ok(stopped);
});
function captureFixture() {
  const tracks = ['audio', 'video'].map(kind => Object.assign(new EventTarget(), { kind, stopped: false,
    stop() { this.stopped = true; } }));
  const stream = { getTracks: () => tracks, getAudioTracks: () => [tracks[0]], getVideoTracks: () => [tracks[1]] };
  const devices = { getUserMedia: async () => stream, getDisplayMedia: async () => stream };
  const state = { tracks, stream, devices, nodes: [] };
  class Context {
    destination = {};
    audioWorklet = { addModule: async () => {} };
    constructor() { state.context = this; }
    createMediaStreamSource() { const source = { connect() {}, disconnect() { source.disconnected = true; } }; state.source = source; return source; }
    async resume() {}
    async close() { this.closed = true; }
  }
  class Worklet {
    port = { close: () => { this.closed = true; } };
    constructor() { state.worklet = this; }
    connect() {}
    disconnect() { this.disconnected = true; }
  }
  return { state, dependencies: { devices, Context, Worklet } };
}
test('capture returns PCM without echo and releases all resources on success, abort and track loss', async () => {
  for (const scenario of ['success', 'abort', 'ended']) {
    const { state, dependencies } = captureFixture(), controller = new AbortController(), ready = deferred();
    const task = captureRecognition({ mode: 'system', signal: controller.signal, workletUrl: 'local',
      onListening: ready.resolve }, dependencies);
    await ready.promise;
    assert.ok(state.tracks[1].stopped);
    if (scenario === 'success') state.worklet.port.onmessage({ data: { samples: samples() } });
    else if (scenario === 'abort') controller.abort();
    else state.tracks[0].dispatchEvent(new Event('ended'));
    if (scenario === 'success') assert.equal((await task).byteLength, 256000);
    else await assert.rejects(task);
    assert.ok(state.context.closed && state.worklet.closed && state.worklet.disconnected && state.source.disconnected);
    assert.ok(state.tracks.every(t => t.stopped));
  }
});
test('capture releases a stream granted after permission dialog was canceled', async () => {
  const { state, dependencies } = captureFixture(), gate = deferred(), controller = new AbortController();
  dependencies.devices.getUserMedia = () => gate.promise;
  const task = captureRecognition({ mode: 'microphone', signal: controller.signal, workletUrl: 'local' }, dependencies);
  controller.abort(); await assert.rejects(task, { name: 'AbortError' });
  gate.resolve(state.stream); await Promise.resolve();
  assert.ok(state.tracks.every(t => t.stopped));
});
test('worklet resamples 44.1/48 kHz stereo to bounded mono and reports progress without audio output', async () => {
  const script = await readFile(new URL('../src/recognition-worklet.js', import.meta.url), 'utf8');
  for (const sampleRate of [44100, 48000]) {
    let Processor;
    const messages = [];
    vm.runInNewContext(script, { sampleRate, Float32Array,
      AudioWorkletProcessor: class { port = { postMessage: data => messages.push(data) }; },
      registerProcessor: (_name, type) => { Processor = type; },
    });
    const node = new Processor();
    for (let offset = 0; offset < sampleRate * 8 + 128; offset += 128) {
      const channel = Float32Array.from({ length: 128 }, (_, i) => .2 * Math.sin((offset + i) * 2 * Math.PI * 440 / sampleRate));
      if (!node.process([[channel, channel]], [])) break;
    }
    const buffer = messages.find(message => message.samples)?.samples;
    assert.equal(buffer?.byteLength, 256000);
    assert.equal(messages.filter(message => message.samples).length, 1);
    assert.equal(validateSamples(buffer), 8);
    assert.ok(messages.some(message => message.seconds === 8));
  }
});
test('permission errors do not reveal raw IPC prefixes', () => {
  assert.match(recognitionError({ name: 'NotAllowedError' }), /权限/);
  assert.match(recognitionError({ name: 'NotFoundError' }), /设备/);
  assert.equal(recognitionError(new Error("Error invoking remote method 'recognition:match': Error: 网络失败")), '网络失败');
});
