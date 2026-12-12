import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import * as equalizer from '../shared/equalizer.mjs';

const source = ts.transpileModule(await readFile(new URL('../src/audio.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function fixture() {
  const nodes = [], captures = [], connections = [];
  let calls = 0, hold;
  class Param {
    value = 0;
    setTargetAtTime(value) { this.value = value; }
    setValueAtTime(value) { this.value = value; }
  }
  class Node {
    constructor(context) {
      this.context = context; this.targets = []; nodes.push(this);
      this.port = { close() {} };
    }
    connect(target) { this.targets.push(target); return target; }
    disconnect() { this.targets = []; }
  }
  class Worklet extends Node {
    constructor(context, name, options) {
      super(context); this.name = name;
      this.parameters = new Map([['enabled', new Param()]]);
      this.parameters.get('enabled').value = options.parameterData.enabled;
    }
  }
  class Processor extends Node {
    static async register() {}
    constructor({ context }) { super(context); this.pitchSemitones = new Param(); this.playbackRate = new Param(); }
  }
  class Context {
    currentTime = 0;
    sampleRate = 48000;
    destination = {};
    audioWorklet = { addModule: async () => {} };
    createGain() { const gain = new Node(this); gain.gain = new Param(); return gain; }
    createBiquadFilter() {
      const filter = new Node(this);
      Object.assign(filter, { gain: new Param(), frequency: new Param(), Q: new Param() });
      return filter;
    }
    createMediaStreamSource(stream) { const node = new Node(this); node.mediaStream = stream; return node; }
    async close() {}
    async resume() {}
  }
  function stream() {
    const audio = { stopped: false, stop() { this.stopped = true; }, addEventListener(_name, handler) { this.ended = handler; } };
    const video = { stopped: false, stop() { this.stopped = true; } };
    const value = { getAudioTracks: () => [audio], getTracks: () => [audio, video] };
    captures.push(value); return value;
  }
  const exports = {};
  vm.runInNewContext(source, {
    exports, DOMException, AudioContext: Context, AudioWorkletNode: Worklet,
    window: { shengban: { armCapture: async () => true, disarmCapture: async () => {} } },
    navigator: { mediaDevices: { getDisplayMedia: async () => { calls++; if (hold) await hold; return stream(); } } },
    require: name => name === '@soundtouchjs/audio-worklet' ? { SoundTouchNode: Processor }
      : name.endsWith('/equalizer.mjs') ? equalizer : { default: name },
  });
  const engine = new exports.KaraokeAudio();
  engine.onConnectionChange = connected => connections.push(connected);
  return { engine, nodes, captures, connections, calls: () => calls,
    delay: () => { let resolve; hold = new Promise(done => { resolve = done; }); return resolve; } };
}

test('capture is reused; leveling sits before user gain and outside recording backing', async () => {
  const f = fixture(), { engine } = f;
  engine.setLeveling(true); engine.setVolume(0.3);
  await engine.capture(); await engine.capture();
  assert.equal(f.calls(), 1);
  assert.equal(engine.connected, true);
  const leveler = engine.processor.targets[0];
  assert.equal(leveler.name, 'kilikili-loudness');
  assert.equal(leveler.parameters.get('enabled').value, 1);
  const [input] = leveler.targets;
  const filters = f.nodes.filter(node => node.type === 'peaking');
  assert.deepEqual(filters.map(filter => filter.frequency.value), equalizer.equalizerBands);
  assert.equal(input.targets[0], filters[0]);
  assert.equal(filters.at(-1).targets[0].targets[0], engine.gain);
  const gains = equalizer.normalizeEqualizer(null).gains;
  gains[1] = 6;
  gains[5] = -4;
  engine.setEqualizer({ enabled: true, gains });
  assert.equal(filters[1].gain.value, 6);
  assert.equal(filters[5].gain.value, -4);
  assert.ok(input.gain.value < 1);
  engine.setEqualizer({ enabled: false, gains });
  assert.equal(filters[1].gain.value, 0);
  assert.equal(input.gain.value, 1);
  assert.equal(engine.gain.gain.value, 0.3);
  engine.setLeveling(false);
  assert.equal(leveler.parameters.get('enabled').value, 0);
  assert.equal(f.calls(), 1, 'gain switch does not recapture');
  engine.setPitch(2); assert.equal(engine.processor.pitchSemitones.value, 2);
  engine.stop();
  assert.equal(engine.connected, false);
  assert.ok(f.captures[0].getTracks().every(track => track.stopped));
  assert.equal(leveler.targets.length, 0);
});

test('source replacement cancels pending capture and stops orphan tracks before reconnect', async () => {
  const f = fixture();
  const release = f.delay();
  const pending = f.engine.capture();
  while (!f.calls()) await new Promise(resolve => setTimeout(resolve, 0));
  f.engine.stop();
  const next = f.engine.capture();
  release();
  await assert.rejects(pending, { name: 'AbortError' });
  await next;
  assert.equal(f.calls(), 2);
  assert.ok(f.captures[0].getTracks().every(track => track.stopped));
  assert.equal(f.engine.connected, true);
  assert.equal(f.captures[1].getAudioTracks()[0].stopped, false);
  f.engine.stop();
});

test('an ended source reports fallback once, stopped tracks cannot interrupt later capture', async () => {
  const f = fixture();
  const errors = [];
  f.engine.onError = error => errors.push(error);
  await f.engine.capture();
  const old = f.captures[0].getAudioTracks()[0];
  old.ended();
  assert.equal(f.engine.connected, false);
  assert.equal(errors.length, 1);
  await f.engine.capture();
  old.ended();
  assert.equal(f.engine.connected, true);
  assert.equal(errors.length, 1);
  f.engine.stop();
});
