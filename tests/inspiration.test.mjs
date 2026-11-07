import test from 'node:test';
import assert from 'node:assert/strict';
import { createInspirationDeck, inspirationGeometry, inspirationOrbits, normalizeInspirationStyle } from '../shared/inspiration.mjs';

function random(seed = 17) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

test('inspiration visits all songs before refilling and changes each random round', () => {
  const songs = Array.from({ length: 500 }, (_, index) => index);
  const original = [...songs];
  const deck = createInspirationDeck(songs, random());
  let previous;
  for (let round = 0; round < 10; round++) {
    const order = [...deck.take(71), ...deck.take(429)];
    assert.deepEqual([...order].sort((a, b) => a - b), songs);
    assert.notDeepEqual(order, songs);
    if (previous) {
      assert.notDeepEqual(order, previous);
      assert.notEqual(order[0], previous.at(-1));
    }
    previous = order;
  }
  assert.deepEqual(songs, original);
});

test('inspiration has bounded refill behavior for empty, single and tiny playlists', () => {
  assert.deepEqual(createInspirationDeck([]).take(30), []);
  assert.deepEqual(createInspirationDeck(['a']).take(9), Array(9).fill('a'));
  const pair = createInspirationDeck(['a', 'b'], random()).take(100);
  assert.ok(pair.every((value, index) => !index || value !== pair[index - 1]));
});

test('identical random permutations cannot freeze a multi-song playlist into one repeating order', () => {
  const deck = createInspirationDeck(['a', 'b', 'c', 'd'], () => .99);
  let previous;
  for (let index = 0; index < 8; index++) {
    const order = deck.take(4);
    if (previous) assert.notDeepEqual(order, previous);
    previous = order;
  }
});

test('style preference accepts only supported styles and defaults safely', () => {
  for (const style of ['horizontal', 'vertical', 'diagonal', 'vortex']) assert.equal(normalizeInspirationStyle(style), style);
  for (const invalid of ['', null, 'spiral', {}, 4]) assert.equal(normalizeInspirationStyle(invalid), 'horizontal');
});

test('conveyor geometry fills its cross axis and rotated planes include every viewport corner', () => {
  for (const [width, height] of [[600, 480], [760, 560], [1480, 940], [1920, 1080], [480, 900]]) {
    for (const style of ['horizontal', 'vertical', 'diagonal']) {
      const geometry = inspirationGeometry(width, height, style);
      const cross = geometry.vertical ? geometry.planeWidth : geometry.planeHeight;
      assert.ok(Math.abs(geometry.lanes * geometry.coverSize + (geometry.lanes - 1) * 16 - cross) < .001);
      const angle = geometry.angle * Math.PI / 180;
      for (const x of [-width / 2, width / 2]) {
        for (const y of [-height / 2, height / 2]) {
          const localX = x * Math.cos(angle) + y * Math.sin(angle);
          const localY = -x * Math.sin(angle) + y * Math.cos(angle);
          assert.ok(Math.abs(localX) <= geometry.planeWidth / 2);
          assert.ok(Math.abs(localY) <= geometry.planeHeight / 2);
        }
      }
    }
  }
});

test('orbit tiles keep clear gaps, cover the corners, and keep rendering bounded', () => {
  for (const [width, height] of [[600, 480], [1480, 940], [1920, 1080]]) {
    const { coverSize, rings } = inspirationOrbits(width, height);
    assert.ok(rings.at(-1).radius >= Math.hypot(width, height) / 2);
    assert.ok(rings.reduce((sum, ring) => sum + ring.count, 0) < 220);
    for (let index = 1; index < rings.length; index++) {
      const ring = rings[index];
      assert.ok(ring.radius - rings[index - 1].radius > coverSize * Math.SQRT2 + 16);
      assert.ok(2 * ring.radius * Math.sin(Math.PI / ring.count) > coverSize * Math.SQRT2);
    }
  }
});
