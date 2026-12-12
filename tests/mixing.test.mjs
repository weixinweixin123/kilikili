import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MIX, normalizeMix, soloMix, mixTimeline, recordingTimeline, createMixPreview, decodeTracks, encodeWav } from '../src/mixing.mjs';

test('positive advance trims the vocal head without shifting the backing', () => {
  assert.deepEqual(mixTimeline(10, 10, 350), { voiceStart: 0, voiceOffset: 0.35, duration: 10 });
  assert.deepEqual(mixTimeline(10, 10, -250), { voiceStart: 0.25, voiceOffset: 0, duration: 10.25 });
  assert.deepEqual(mixTimeline(0.5, 1, 3000), { voiceStart: 0, voiceOffset: 3, duration: 1 });
  assert.deepEqual(mixTimeline(10, 0, 0), { voiceStart: 0, voiceOffset: 0, duration: 10 });
});

test('mix settings clamp gains and timing and reject nonfinite values', () => {
  assert.deepEqual(normalizeMix(DEFAULT_MIX), DEFAULT_MIX);
  assert.deepEqual(normalizeMix({ microphoneLevel: -1, backingLevel: 9, voiceAdvanceMs: 9000 }), {
    ...DEFAULT_MIX, microphoneLevel: 0, backingLevel: 1.5, voiceAdvanceMs: 5000,
  });
  assert.deepEqual(normalizeMix({ microphoneLevel: NaN, backingLevel: Infinity, voiceAdvanceMs: NaN }), DEFAULT_MIX);
  assert.deepEqual(normalizeMix({ backingLow: 18, backingMid: -15, echoDelayMs: 40, echoFeedback: 1 }), {
    ...DEFAULT_MIX, backingLow: 12, backingMid: -12, echoDelayMs: 60, echoFeedback: 0.65,
  });
  assert.deepEqual(normalizeMix({ gateThreshold: -100, gateReduction: 4 }), {
    ...DEFAULT_MIX, gateThreshold: -75, gateReduction: 1,
  });
});

test('trim and fades share a bounded timeline with aligned vocal playback', () => {
  const tracks = { microphone: { duration: 10 }, backing: { duration: 8 } };
  const timeline = recordingTimeline(tracks, normalizeMix({ voiceAdvanceMs: 1250, trimStart: 2, trimEnd: 6, fadeIn: 9, fadeOut: 0.5 }));
  assert.deepEqual(timeline, { duration: 8.75, voiceStart: 0, voiceOffset: 1.25, start: 2, end: 6, fadeIn: 2, fadeOut: 0.5 });
  const tail = recordingTimeline(tracks, normalizeMix({ voiceAdvanceMs: 5000, trimStart: 9, trimEnd: 2 }));
  assert.equal(tail.end, 8);
  assert.equal(tail.start, 7.95);
  assert.equal(recordingTimeline({ microphone: tracks.microphone }, normalizeMix({ voiceAdvanceMs: 1000 })).duration, 10);
});

test('solo auditions even a muted track and restores the original mute settings when cleared', () => {
  const mix = { ...DEFAULT_MIX, microphoneMuted: true, backingMuted: true };
  assert.deepEqual(soloMix(mix, 'voice'), { ...mix, microphoneMuted: false });
  assert.deepEqual(soloMix(mix, 'backing'), { ...mix, backingMuted: false });
  assert.equal(soloMix(mix, null), mix);
});

test('an unreadable backing track keeps the decoded vocal available for editing', async () => {
  const microphone = { duration: 12 };
  const backing = { duration: 11 };
  globalThis.OfflineAudioContext = class {
    async decodeAudioData(bytes) {
      const track = new Uint8Array(bytes)[0];
      if (track === 1) return microphone;
      if (track === 2) return backing;
      throw new DOMException('Invalid audio', 'EncodingError');
    }
  };
  const voiceBlob = new Blob([Uint8Array.of(1)]);
  const backingBlob = new Blob([Uint8Array.of(2)]);
  const empty = new Blob();
  try {
    assert.deepEqual(await decodeTracks({ microphone: voiceBlob, backing: backingBlob }), { microphone, backing });
    assert.deepEqual(await decodeTracks({ microphone: voiceBlob }), { microphone });
    assert.deepEqual(await decodeTracks({ microphone: voiceBlob, backing: empty }), { microphone, backingUnavailable: true });
    await assert.rejects(decodeTracks({ microphone: empty, backing: backingBlob }), { name: 'EncodingError' });
  } finally {
    delete globalThis.OfflineAudioContext;
  }
});

test('live mix and trim controls continue playback within the edited range', () => {
  const targets = [];
  const ramps = [];
  const param = () => ({
    value: 0, cancelAndHoldAtTime() {}, cancelScheduledValues() {},
    setValueAtTime() {}, setTargetAtTime(value, at) { targets.push({ param: this, value, at }); },
    linearRampToValueAtTime(value, at) { ramps.push({ param: this, value, at }); },
  });
  const node = () => ({
    connect: target => target, disconnect() {}, gain: param(), pan: param(), frequency: param(), Q: param(),
    threshold: param(), knee: param(), attack: param(), release: param(), ratio: param(), delayTime: param(),
  });
  const starts = [], stops = [];
  const filters = [];
  const gains = [];
  const delay = node();
  const context = {
    currentTime: 0, sampleRate: 44100,
    createGain: () => { const gain = node(); gains.push(gain); return gain; },
    createStereoPanner: node, createBiquadFilter: () => { const filter = node(); filters.push(filter); return filter; },
    createDynamicsCompressor: node, createConvolver: node, createDelay: () => delay, createChannelSplitter: node, createAnalyser: node,
    createBuffer: (numberOfChannels, length) => ({ numberOfChannels, length, getChannelData: () => new Float32Array(length) }),
    createBufferSource: () => ({ ...node(), start: (at, position) => starts.push({ at, position }), stop: at => stops.push(at) }),
  };
  const gate = { ...node(), parameters: new Map([['threshold', param()], ['reduction', param()]]) };
  const preview = createMixPreview(context, { microphone: { duration: 10 }, backing: { duration: 10 } }, DEFAULT_MIX, 0.7, gate);
  const monitor = gains[0].gain;
  assert.equal(monitor.value, 0.7);
  preview.seek(3);
  preview.play();
  context.currentTime = 1;
  const adjusted = {
    ...DEFAULT_MIX, microphoneLevel: 1.25, room: 0.5, backingMid: -5, echoDelayMs: 240, echoFeedback: 0.45, trimStart: 2, trimEnd: 7,
    gateThreshold: -42, gateReduction: 0.8,
  };
  preview.apply(adjusted);
  assert.equal(preview.time, 4);
  assert.equal(preview.playing, true);
  assert.equal(starts.length, 2);
  assert.deepEqual(stops, []);
  assert.ok(ramps.some(ramp => ramp.param === gains[3].gain && ramp.value === 0 && Math.abs(ramp.at - 4) < 1e-9));
  assert.ok(targets.some(target => target.param === filters[5].gain && target.value === -5 && target.at === 1));
  assert.ok(targets.some(target => target.param === delay.delayTime && target.value === 0.24 && target.at === 1));
  assert.ok(targets.some(target => target.value === 0.45 && target.at === 1));
  assert.ok(targets.some(target => target.param === gate.parameters.get('threshold') && target.value === -42 && target.at === 1));
  assert.ok(targets.some(target => target.param === gate.parameters.get('reduction') && target.value === 0.8 && target.at === 1));

  targets.length = 0;
  preview.setMonitorLevel(0);
  assert.deepEqual(targets, [{ param: monitor, value: 0, at: 1 }]);
  assert.equal(preview.time, 4);
  assert.equal(preview.playing, true);
  assert.equal(starts.length, 2);
  assert.deepEqual(stops, []);

  preview.apply({ ...adjusted, voiceAdvanceMs: 100 });
  assert.equal(preview.time, 4);
  assert.deepEqual(starts.slice(2), [{ at: 1, position: 4.1 }]);
  assert.deepEqual(stops, [1.008]);

  const shortened = { ...adjusted, voiceAdvanceMs: 100, trimEnd: 3.5 };
  preview.apply(shortened);
  assert.equal(preview.time, 2);
  assert.equal(preview.end, 3.5);
  assert.equal(preview.playing, true);
  assert.deepEqual(starts.slice(3), [{ at: 1, position: 2.1 }, { at: 1, position: 2 }]);
  assert.deepEqual(stops.slice(1), [1.008, 1.008]);

  context.currentTime = 1.5;
  assert.equal(preview.time, 2.5);
  preview.play();
  assert.equal(starts.length, 5);

  context.currentTime = 1.75;
  preview.apply({ ...adjusted, voiceAdvanceMs: 100, trimStart: 3, trimEnd: 6 });
  assert.equal(preview.time, 3);
  assert.equal(preview.playing, true);
  assert.deepEqual(starts.slice(5), [{ at: 1.75, position: 3.1 }, { at: 1.75, position: 3 }]);
  assert.deepEqual(stops.slice(3), [1.758, 1.758]);

  context.currentTime = 2;
  preview.seek(5);
  assert.equal(preview.playing, true);
  assert.equal(preview.time, 5);
  assert.deepEqual(starts.slice(7), [{ at: 2, position: 5.1 }, { at: 2, position: 5 }]);
  assert.deepEqual(stops.slice(5), [2.008, 2.008]);

  preview.pause();
  preview.apply({ ...adjusted, voiceAdvanceMs: 100, trimEnd: 3.5 });
  assert.equal(preview.time, 3.5);
  assert.equal(preview.playing, false);
  assert.equal(starts.length, 9);
});

test('WAV encoder writes interleaved PCM16 with correct duration, header and clipping', async () => {
  const blob = encodeWav({
    numberOfChannels: 2, length: 3, sampleRate: 44100,
    getChannelData: channel => new Float32Array(channel ? [-1, 0, 0.5] : [2, NaN, -2]),
  });
  const bytes = await blob.arrayBuffer();
  const view = new DataView(bytes);
  const text = (start, length) => new TextDecoder().decode(bytes.slice(start, start + length));
  assert.equal(blob.type, 'audio/wav');
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(text(8, 4), 'WAVE');
  assert.equal(view.getUint32(4, true), bytes.byteLength - 8);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(24, true), 44100);
  assert.equal(view.getUint32(28, true), 176400);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 12);
  assert.deepEqual(Array.from({ length: 6 }, (_, i) => view.getInt16(44 + 2 * i, true)), [32767, -32768, 0, 0, -32768, 16384]);
});
