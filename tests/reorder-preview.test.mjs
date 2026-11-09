import test from 'node:test';
import assert from 'node:assert/strict';
import { previewOrder, previewTarget } from '../shared/reorder-preview.mjs';

test('slot previews move one item, preserve hidden data, and do not mutate the input', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(previewOrder(ids, 'a', 'c', true), ['b', 'c', 'a', 'd']);
  assert.deepEqual(previewOrder(ids, 'd', 'b', false), ['a', 'd', 'b', 'c']);
  assert.deepEqual(previewOrder(ids, 'c', 'a', false), ['c', 'a', 'b', 'd']);
  assert.equal(previewOrder(ids, 'c', 'c', true), ids);
  assert.equal(previewOrder(ids, 'hidden', 'b', true), ids);
  assert.equal(previewOrder(ids, 'a', 'missing', false), ids);
  assert.deepEqual(ids, ['a', 'b', 'c', 'd']);
});

test('vertical slot hit-testing is stable at boundaries and outside visible edges', () => {
  const slots = ['a', 'b', 'c'].map((id, i) => ({ id, x: 0, y: i * 47, width: 600, height: 47 }));
  assert.deepEqual(previewTarget(slots, 300, 2, false), { id: 'a', after: false });
  assert.deepEqual(previewTarget(slots, 300, 46, false), { id: 'a', after: true });
  assert.deepEqual(previewTarget(slots, 300, 60, false), { id: 'b', after: false });
  assert.deepEqual(previewTarget(slots, 300, 999, false), { id: 'c', after: true });
  assert.equal(previewTarget([], 1, 1, false), null);
});

test('tile hit-testing handles row wraps, gaps, and unequal tile heights', () => {
  const slots = [
    { id: 'a', x: 0, y: 0, width: 90, height: 110 },
    { id: 'b', x: 100, y: 0, width: 90, height: 110 },
    { id: 'c', x: 0, y: 120, width: 90, height: 130 },
    { id: 'd', x: 100, y: 120, width: 90, height: 130 },
  ];
  assert.deepEqual(previewTarget(slots, 110, 140, true), { id: 'd', after: false });
  assert.deepEqual(previewTarget(slots, 180, 140, true), { id: 'd', after: true });
  assert.deepEqual(previewTarget(slots, 92, 140, true), { id: 'c', after: true });
  assert.deepEqual(previewOrder(slots.map(slot => slot.id), 'a', 'd', true), ['b', 'c', 'd', 'a']);
});
