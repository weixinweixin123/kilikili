import assert from 'node:assert/strict';
import test from 'node:test';
import { createProgressResponse } from '../shared/progress-motion.mjs';
import { createBandMeter, createSpectrumMotion } from '../shared/taskbar-spectrum.mjs';

const bins = () => new Uint8Array(2048);
const amplitude = path => Math.max(...[...path.matchAll(/Q\d+ ([\d.]+)/g)].map(match => Math.abs(50 - Number(match[1]))));

test('progress uses bass transients for height and treble for colour and speed, settling during silence', () => {
  const measure = createBandMeter(10);
  const low = bins(), high = bins();
  low.fill(240, 5, 19);
  high.fill(220, 400, 710);
  const frame = createProgressResponse();
  const quiet = frame(measure(bins(), 0), 0);
  assert.equal(quiet.amplitude, 0);
  const kick = frame(measure(low, 60), 60);
  assert.ok(kick.amplitude > 3 && kick.light > .5 && kick.violet > kick.cyan);
  for (let t = 90; t < 350; t += 30) frame(measure(low, t), t);
  const held = frame(measure(low, 350), 350);
  assert.ok(held.amplitude < kick.amplitude);
  const bright = frame(measure(high, 800), 800);
  assert.ok(bright.detail > .3 && bright.cyan > bright.violet && bright.distance > held.distance);
  const rest = frame(measure(bins(), 1300), 1300);
  assert.equal(rest.amplitude, 0);
  assert.equal(rest.light, 0);
  assert.equal(rest.distance, bright.distance);
});

test('global strength scales the popup, wave and aurora without changing the source signal', () => {
  const spectrum = bins();
  spectrum.fill(75, 5, 650);
  const motion = strength => createSpectrumMotion(10)(spectrum, 0, true, strength);
  assert.equal(motion(0), null);
  for (const band of [0, 1, 2]) {
    assert.ok(amplitude(motion(50)[band]) < amplitude(motion(100)[band]));
    assert.ok(amplitude(motion(100)[band]) < amplitude(motion(250)[band]));
  }
  const levels = [.2, .3, .15];
  const frame = strength => createProgressResponse()(levels, 0, strength);
  for (const key of ['amplitude', 'distance', 'detail', 'cyan', 'violet', 'light']) {
    assert.equal(frame(0)[key], 0);
    assert.ok(frame(50)[key] < frame(100)[key] && frame(100)[key] < frame(250)[key]);
  }
  assert.deepEqual(levels, [.2, .3, .15]);
});

test('only the live frequency bands drive the dominant curves', () => {
  for (const [index, frequency] of [100, 1000, 5000].entries()) {
    const spectrum = bins();
    spectrum[frequency / 10] = 240;
    const curves = createSpectrumMotion(10)(spectrum, 0);
    const peaks = curves.map(amplitude);
    assert.equal(peaks.indexOf(Math.max(...peaks)), index);
    for (const curve of curves) {
      assert.ok(curve.startsWith('M0 50') && curve.endsWith('480 50'));
      assert.doesNotMatch(curve, /NaN|Infinity/);
      assert.ok(amplitude(curve) < 50);
    }
  }
});

test('silence settles, resuming after hiding immediately reflects new audio', () => {
  const sample = createSpectrumMotion(48000 / 4096);
  assert.equal(sample(bins(), 0), null);
  const loud = sample(bins().fill(255), 40);
  const soft = sample(bins(), 80);
  assert.ok(amplitude(soft[0]) < amplitude(loud[0]));
  for (let i = 120; i < 1200; i += 40) sample(bins(), i);
  assert.equal(sample(bins(), 1200), null);
  assert.ok(sample(bins().fill(255), 1800));
  assert.equal(sample(bins(), 2500), null);
});

test('reduced motion removes phase drift, regular motion flows with steady audio', () => {
  const sample = createSpectrumMotion(44100 / 4096);
  const input = bins().fill(130);
  const frame = sample(input, 0, true);
  assert.deepEqual(sample(input, 200, true), frame);
  assert.notDeepEqual(sample(input, 240), frame);
});
