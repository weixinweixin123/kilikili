import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.AudioWorkletProcessor = class { port = { postMessage() {} }; };
globalThis.registerProcessor = () => {};
globalThis.sampleRate = 48000;
const { BufferedSoundTouchProcessor } = await import('../src/audio-processor.mjs');

function render(pitches, { reserveSeconds = 0.12, secondsPerPitch = 4, rate = 48000, stereo = false } = {}) {
  globalThis.sampleRate = rate;
  const processor = new BufferedSoundTouchProcessor({ processorOptions: { reserveSeconds } });
  const left = new Float32Array(128), right = new Float32Array(128);
  const outputs = [[new Float32Array(128), new Float32Array(128)]];
  const params = { pitch: new Float32Array([1]), pitchSemitones: new Float32Array([0]), playbackRate: new Float32Array([1]) };
  let frame = 0, firstOutput = -1, maximumBuffered = 0;
  for (const pitch of pitches) {
    params.pitchSemitones[0] = pitch;
    for (let block = 0; block < Math.ceil(secondsPerPitch * rate / 128); block++) {
      for (let i = 0; i < 128; i++) {
        left[i] = Math.sin(2 * Math.PI * 440 * (frame + i) / rate) * 0.25;
        right[i] = Math.sin(2 * Math.PI * 660 * (frame + i) / rate) * 0.2;
      }
      processor.process([stereo ? [left, right] : [left]], outputs, params);
      if (firstOutput < 0 && outputs[0][0].some((v) => Math.abs(v) > 0.0001)) firstOutput = frame;
      for (const channel of outputs[0]) assert.ok(channel.every(Number.isFinite));
      maximumBuffered = Math.max(maximumBuffered, processor._pipe.outputBuffer.frameCount);
      frame += 128;
    }
  }
  return { processor, firstOutput, maximumBuffered };
}

test('output reserve removes reproduced pitch-switch starvation without repeated priming', (t) => {
  const pitches = [-2, 2, 0, -2, 12];
  const baseline = render(pitches, { reserveSeconds: 0 });
  const buffered = render(pitches);
  t.diagnostic(`Missing frames: ${baseline.processor.missingFrames} without reserve, ${buffered.processor.missingFrames} with reserve`);
  assert.ok(baseline.processor.missingFrames > 0, 'baseline must reproduce the regression');
  assert.equal(buffered.processor.missingFrames, 0);
  assert.equal(buffered.processor.lateUnderruns, 0);
  assert.ok(buffered.firstOutput < 48000 * 0.35, 'startup latency must remain bounded');
  assert.equal(buffered.firstOutput, buffered.processor.primingFrames);
  assert.ok(buffered.maximumBuffered < 48000 * 0.5, 'reserve must not grow indefinitely');
});

test('sustained upward pitches do not exhaust the output reserve', () => {
  for (const pitch of [2, 7]) {
    const { processor, maximumBuffered } = render([pitch], { secondsPerPitch: 30 });
    assert.equal(processor.missingFrames, 0);
    assert.ok(maximumBuffered < 48000 * 0.5);
  }
});

test('positive, negative and rapid unity-crossing changes stay finite and continuous', () => {
  for (const rate of [44100, 48000]) {
    const { processor } = render([-12, -7, -2, 0, 2, 7, 12, -2, 2, 0], { rate, stereo: true, secondsPerPitch: 0.5 });
    assert.equal(processor.missingFrames, 0, `${rate} Hz`);
    assert.ok(processor.primingFrames > 0);
  }
});
