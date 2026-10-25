import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MIX, normalizeMix, mixTimeline, encodeWav } from '../src/mixing.mjs';

test('positive advance trims the vocal head without shifting the backing', () => {
  assert.deepEqual(mixTimeline(10, 10, 350), { voiceStart: 0, voiceOffset: 0.35, duration: 10 });
  assert.deepEqual(mixTimeline(10, 10, -250), { voiceStart: 0.25, voiceOffset: 0, duration: 10.25 });
  assert.deepEqual(mixTimeline(0.5, 1, 3000), { voiceStart: 0, voiceOffset: 3, duration: 1 });
  assert.deepEqual(mixTimeline(10, 0, 0), { voiceStart: 0, voiceOffset: 0, duration: 10 });
});

test('mix settings clamp gains and timing and reject nonfinite values', () => {
  assert.deepEqual(normalizeMix(DEFAULT_MIX), DEFAULT_MIX);
  assert.deepEqual(normalizeMix({ microphoneLevel: -1, backingLevel: 9, voiceAdvanceMs: 9000 }), {
    microphoneLevel: 0, backingLevel: 1.5, voiceAdvanceMs: 5000,
  });
  assert.deepEqual(normalizeMix({ microphoneLevel: NaN, backingLevel: Infinity, voiceAdvanceMs: NaN }), DEFAULT_MIX);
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
