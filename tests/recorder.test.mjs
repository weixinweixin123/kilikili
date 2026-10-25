import test from 'node:test';
import assert from 'node:assert/strict';
import { SingingRecorder, MAX_RECORDING_SECONDS } from '../src/recorder.mjs';

class Track extends EventTarget {
  stopped = false;
  stop() { this.stopped = true; }
}
function stream() {
  const track = new Track();
  return { track, getTracks: () => [track], getAudioTracks: () => [track] };
}
class AudioNode {
  connections = [];
  disconnected = [];
  gain = { value: 1 };
  connect(node) { this.connections.push(node); return node; }
  disconnect(node) { this.disconnected.push(node); }
}
class Recorder {
  static isTypeSupported(type) { return type.startsWith('audio/webm'); }
  state = 'inactive';
  mimeType = 'audio/webm;codecs=opus';
  constructor(input) { this.input = input; }
  start() { this.state = 'recording'; }
  pause() { this.state = 'paused'; }
  resume() { this.state = 'recording'; }
  chunk(text) { this.ondataavailable?.({ data: new Blob([text]) }); }
  stop() {
    this.state = 'inactive';
    queueMicrotask(() => { this.chunk('last'); this.onstop?.(); });
  }
}
function fixture({ getUserMedia, RecorderType = Recorder } = {}) {
  let now = 0;
  const microphone = stream();
  const destinations = [];
  const context = {
    resume: async () => {}, destination: new AudioNode(),
    createMediaStreamDestination: () => {
      const node = Object.assign(new AudioNode(), { stream: stream() });
      destinations.push(node);
      return node;
    },
    createMediaStreamSource: () => new AudioNode(),
    createGain: () => new AudioNode(),
    createAnalyser: () => new AudioNode(),
    createDynamicsCompressor: () => Object.assign(new AudioNode(), Object.fromEntries(
      ['threshold', 'knee', 'ratio', 'attack', 'release'].map(key => [key, { value: 0 }]))),
  };
  const requests = [];
  const devices = { getUserMedia: getUserMedia || (async options => { requests.push(options); return microphone; }) };
  const recorder = new SingingRecorder({ devices, Recorder: RecorderType, now: () => now });
  const results = [], errors = [];
  recorder.onResult = (tracks, seconds) => results.push({ tracks, seconds });
  recorder.onError = message => errors.push(message);
  return { recorder, microphone, destinations, context, requests, results, errors, at: value => { now = value; } };
}

test('separate tracks route only to recording and both retain their final chunk', async () => {
  const f = fixture(), backing = new AudioNode();
  const listening = new AudioNode();
  backing.connect(listening);
  await f.recorder.start({ context: f.context, microphoneId: 'chosen', backing });
  assert.equal(f.requests[0].audio.deviceId.exact, 'chosen');
  assert.equal(f.requests[0].video, false);
  assert.deepEqual(f.recorder.analyser.connections, [f.destinations[0]]);
  assert.ok(!f.recorder.micSource.connections.includes(f.context.destination));
  const recordingDestination = f.recorder.backingDestination;
  assert.equal(recordingDestination, f.destinations[1]);
  assert.notEqual(f.recorder.recorder.input, f.recorder.backingRecorder.input);
  f.recorder.recorder.chunk('first');
  f.recorder.backingRecorder.chunk('backing');
  f.at(3000);
  await f.recorder.stop();
  assert.equal(await f.results[0].tracks.microphone.text(), 'firstlast');
  assert.equal(await f.results[0].tracks.backing.text(), 'backinglast');
  assert.equal(f.results[0].seconds, 3);
  assert.equal(f.recorder.status, 'idle');
  assert.equal(f.microphone.track.stopped, true);
  assert.ok(f.destinations.every(node => node.stream.track.stopped));
  assert.deepEqual(backing.disconnected, [recordingDestination]);
  assert.ok(backing.connections.includes(listening));
});

test('paused time is excluded and voice-only has no backing input', async () => {
  const f = fixture();
  await f.recorder.start({ context: f.context });
  assert.equal(f.recorder.backing, undefined);
  assert.equal(f.recorder.backingRecorder, undefined);
  f.at(2000); f.recorder.pause();
  f.at(12000); assert.equal(f.recorder.elapsed, 2);
  f.recorder.resume();
  f.at(15000);
  const first = f.recorder.stop();
  await f.recorder.stop(); await first;
  assert.equal(f.results.length, 1);
  assert.equal(f.results[0].seconds, 5);
  assert.equal(f.results[0].tracks.backing, undefined);
});

test('pause and resume apply to both encoders', async () => {
  const f = fixture();
  await f.recorder.start({ context: f.context, backing: new AudioNode() });
  f.recorder.pause();
  assert.equal(f.recorder.recorder.state, 'paused');
  assert.equal(f.recorder.backingRecorder.state, 'paused');
  f.recorder.resume();
  assert.equal(f.recorder.recorder.state, 'recording');
  assert.equal(f.recorder.backingRecorder.state, 'recording');
  await f.recorder.stop();
});

test('cancel pending permission releases late microphone and permits another take', async () => {
  let resolve;
  const late = stream();
  const f = fixture({ getUserMedia: () => new Promise(done => { resolve = done; }) });
  const pending = f.recorder.start({ context: f.context });
  await f.recorder.stop();
  resolve(late); await pending;
  assert.equal(late.track.stopped, true);
  assert.equal(f.results.length, 0);
  assert.equal(f.recorder.status, 'idle');
  f.recorder.devices = { getUserMedia: async () => stream() };
  await f.recorder.start({ context: f.context });
  await f.recorder.stop();
  assert.equal(f.results.length, 1);
});

test('permission or encoder startup failures restore idle state', async () => {
  const denied = fixture({ getUserMedia: async () => { throw new Error('denied'); } });
  await assert.rejects(denied.recorder.start({ context: denied.context }), /denied/);
  assert.equal(denied.recorder.status, 'idle');
  class BrokenRecorder extends Recorder { start() { throw new Error('encoder'); } }
  const f = fixture({ RecorderType: BrokenRecorder });
  await assert.rejects(f.recorder.start({ context: f.context }), /encoder/);
  assert.equal(f.microphone.track.stopped, true);
  assert.equal(f.recorder.status, 'idle');
  assert.equal(f.recorder.stopping, undefined);
});

test('second encoder startup failure also stops the already-started microphone encoder', async () => {
  let count = 0;
  const encoders = [];
  class BrokenBackingRecorder extends Recorder {
    constructor(input) { super(input); this.index = count++; encoders.push(this); }
    start() { if (this.index === 1) throw new Error('backing encoder'); super.start(); }
  }
  const f = fixture({ RecorderType: BrokenBackingRecorder });
  await assert.rejects(f.recorder.start({ context: f.context, backing: new AudioNode() }), /backing encoder/);
  assert.ok(encoders.every(encoder => encoder.state === 'inactive'));
  assert.ok(f.destinations.every(node => node.stream.track.stopped));
  assert.equal(f.microphone.track.stopped, true);
  assert.equal(f.results.length, 0);
  assert.equal(f.recorder.status, 'idle');
});

test('unplugging microphone finalizes recorded data', async () => {
  const f = fixture();
  await f.recorder.start({ context: f.context });
  f.microphone.track.dispatchEvent(new Event('ended'));
  await f.recorder.stop();
  assert.equal(f.results.length, 1);
  assert.match(f.errors[0], /断开/);
  assert.equal(f.microphone.track.stopped, true);
});

test('duration limit automatically finalizes without repeated limit errors', async () => {
  const f = fixture();
  await f.recorder.start({ context: f.context });
  f.at(MAX_RECORDING_SECONDS * 1000);
  f.recorder.recorder.chunk('limit');
  await f.recorder.stop();
  assert.equal(f.results.length, 1);
  assert.equal(f.errors.length, 1);
  assert.match(f.errors[0], /上限/);
});
