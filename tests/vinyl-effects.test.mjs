import assert from 'node:assert/strict';
import test from 'node:test';
import { createProgressResponse } from '../shared/progress-motion.mjs';
import { vinylEffects, normalizeVinylEffect, vinylPaths } from '../shared/vinyl-effects.mjs';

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
