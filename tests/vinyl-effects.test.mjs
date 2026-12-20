import assert from 'node:assert/strict';
import test from 'node:test';
import { createProgressResponse, normalizeMusicMotionStrength } from '../shared/progress-motion.mjs';
import { createBandMeter } from '../shared/taskbar-spectrum.mjs';
import { normalizeVinylThickness, vinylEffects, normalizeVinylEffect, vinylPaths } from '../shared/vinyl-effects.mjs';

test('music motion defaults to the previous response, preserving zero and validating the range', () => {
  for (const value of [null, undefined, -1, 251, 0.5, '100', NaN]) assert.equal(normalizeMusicMotionStrength(value), 100);
  for (const value of [0, 70, 250]) assert.equal(normalizeMusicMotionStrength(value), value);
  const lyric = createProgressResponse(), progress = createProgressResponse();
  for (const [index, levels] of [[0, 0, 0], [.7, .5, .1], [.1, .8, 1]].entries()) {
    assert.deepEqual(lyric(levels, index * 34, 100), progress(levels, index * 34));
  }
});

test('stronger response follows midrange attacks and preserves dynamic range without false beats', () => {
  const frame = createProgressResponse();
  frame([.2, .2, .1], 0, 50);
  const held = frame([.2, .2, .1], 33, 250);
  assert.equal(held.accent, 0);
  const voice = frame([.2, .5, .1], 66, 250);
  assert.ok(voice.light > held.light && voice.accent > held.accent);
  const peak = frame([1, 1, 1], 99, 250);
  assert.ok(peak.light <= 1 && peak.mid === 1 && peak.amplitude <= 5.1 && peak.detail <= 1.2);
  const quiet = frame([0, 0, 0], 600, 250);
  assert.equal(quiet.light, 0);
  assert.equal(quiet.distance, peak.distance);
});

test('vinyl width preserves the original label by default and accepts only whole percentages in range', () => {
  for (const value of [null, undefined, 4, 81, 15.5, '15', NaN]) assert.equal(normalizeVinylThickness(value), 52);
  for (const value of [5, 25, 80]) assert.equal(normalizeVinylThickness(value), value);
});

test('vinyl effects stay off for older or invalid preferences', () => {
  for (const value of [undefined, null, 'gold', false, {}]) assert.equal(normalizeVinylEffect(value), 'off');
  assert.deepEqual(vinylPaths('off', createProgressResponse()([1, 1, 1], 0)), ['', '', '']);
});

test('each dust layer surrounds the whole record', () => {
  const paths = vinylPaths('dust', createProgressResponse()([.75, .6, .3], 0));
  for (const path of paths) {
    const quadrants = new Set(Array.from(path.matchAll(/M(-?[\d.]+) (-?[\d.]+)/g),
      ([, x, y]) => Math.sign(Number(x)) + ',' + Math.sign(Number(y))));
    for (const quadrant of ['1,1', '-1,1', '1,-1', '-1,-1']) assert.ok(quadrants.has(quadrant));
  }
});

for (const effect of vinylEffects.filter(id => id !== 'off')) {
  test(effect + ' responds to strength and stays static at zero', () => {
    const render = strength => vinylPaths(effect, createProgressResponse()([.2, .45, .12], 0, strength));
    assert.deepEqual(render(0), vinylPaths(effect, createProgressResponse()([0, 0, 0], 0)));
    assert.notDeepEqual(render(50), render(100));
    assert.notDeepEqual(render(100), render(250));
  });

  test(effect + ' distinguishes bass, vocals and treble from the spectrum at the same time', () => {
    const frames = [100, 800, 6000].map(hz => {
      const bins = new Uint8Array(1024);
      bins[hz / 10] = 240;
      const response = createProgressResponse();
      response([0, 0, 0], 0);
      return vinylPaths(effect, response(createBandMeter(10)(bins, 40), 40));
    });
    assert.equal(new Set(frames.map(paths => paths.join(''))).size, 3);
  });

  test(effect + ' responds to the audio bands and stops moving in silence', () => {
    const respond = createProgressResponse();
    const render = (levels, time) => vinylPaths(effect, respond(levels, time));
    const silent = render([0, 0, 0], 0);
    assert.deepEqual(render([0, 0, 0], 70), silent);
    const beat = render([1, .6, .2], 100);
    assert.notDeepEqual(beat, silent);
    assert.notDeepEqual(beat, render([.1, .35, 1], 140));
    for (const path of beat) {
      assert.match(path, /^M/);
      assert.doesNotMatch(path, /NaN|Infinity|undefined/);
    }
  });
}
