import test from 'node:test';
import assert from 'node:assert/strict';
import { LoudnessLeveler } from '../shared/loudness.mjs';

function render(amplitude, { rate = 48000, seconds = 10, leveler = new LoudnessLeveler(rate), enabled = true, silentRight = false } = {}) {
  const input = [new Float32Array(128), new Float32Array(128)];
  const output = [new Float32Array(128), new Float32Array(128)];
  let sum = 0, count = 0, peak = 0, frame = 0;
  for (let block = 0; block < seconds * rate / 128; block++) {
    for (let i = 0; i < 128; i++) {
      input[0][i] = amplitude * Math.sin(2 * Math.PI * 440 * (frame + i) / rate);
      input[1][i] = silentRight ? 0 : input[0][i];
    }
    leveler.process(input, output, enabled);
    for (let i = 0; i < 128; i++) {
      assert.ok(Number.isFinite(output[0][i]));
      peak = Math.max(peak, Math.abs(output[0][i]));
      if (frame > (seconds - 1) * rate) { sum += output[0][i] ** 2; count++; }
      if (!silentRight) assert.equal(output[0][i], output[1][i], 'stereo channels share one gain');
    }
    frame += 128;
  }
  return { rms: Math.sqrt(sum / count), peak, leveler };
}

test('leveling raises quiet songs, preserves normal levels and narrows a 20 dB gap to under 2 dB', () => {
  for (const rate of [44100, 48000]) {
    const quiet = render(0.05, { rate }), typical = render(0.347, { rate }), loud = render(0.5, { rate });
    assert.ok(Math.abs(20 * Math.log10(loud.rms / quiet.rms)) < 2);
    assert.ok(quiet.rms > 0.2);
    assert.ok(Math.abs(typical.rms - 0.347 / Math.sqrt(2)) < 0.001);
    assert.ok(loud.rms >= 0.71 * 0.5 / Math.sqrt(2) - 0.001);
    assert.ok(loud.peak <= 0.981);
  }
});

test('silence and sub-gate noise never raise gain, and bypass recovers original signal', () => {
  const leveler = new LoudnessLeveler();
  render(0, { seconds: 2, leveler });
  render(0.001, { seconds: 2, leveler });
  assert.equal(leveler.gain, 1);
  render(0.05, { seconds: 5, leveler });
  const before = leveler.gain;
  render(0, { seconds: 5, leveler });
  assert.equal(leveler.gain, before, 'pauses and silent intros do not pump');
  const bypass = render(0.2, { seconds: 3, leveler, enabled: false });
  assert.ok(Math.abs(bypass.rms - 0.2 / Math.sqrt(2)) < 0.001);
});

test('unexpected loud peaks are limited immediately with stereo balance intact', () => {
  const leveler = new LoudnessLeveler();
  render(0.04, { seconds: 8, leveler });
  const burst = render(0.99, { seconds: 0.2, leveler });
  assert.ok(burst.peak <= 0.981);
  assert.ok(leveler.gain >= 0.71 && leveler.gain <= 6);
  const outputs = [new Float32Array(128), new Float32Array(128)];
  leveler.process([], outputs, true);
  assert.ok(outputs.every(channel => channel.every(sample => sample === 0)));
});

test('settled bypass copies stereo and mono exactly, handles silence, and can re-enable leveling', () => {
  const leveler = new LoudnessLeveler();
  const left = Float32Array.from({ length: 128 }, (_, i) => Math.sin(i) * 0.2);
  const right = Float32Array.from({ length: 128 }, (_, i) => Math.cos(i) * 0.4);
  const output = [new Float32Array(128), new Float32Array(128)];
  leveler.process([left, right], output, false);
  assert.deepEqual(output, [left, right]);
  leveler.process([left], output, false);
  assert.deepEqual(output, [left, left]);
  leveler.process([], output, false);
  assert.ok(output.every(channel => channel.every(sample => sample === 0)));
  const enabled = render(0.05, { seconds: 8, leveler });
  assert.ok(enabled.rms > 0.2);
  render(0.2, { seconds: 3, leveler, enabled: false });
  leveler.process([left, right], output, false);
  assert.deepEqual(output, [left, right]);
});
