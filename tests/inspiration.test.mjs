import test from 'node:test';
import assert from 'node:assert/strict';
import { createInspirationDeck } from '../shared/inspiration.mjs';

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
