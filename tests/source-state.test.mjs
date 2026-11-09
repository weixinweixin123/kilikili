import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { createSourceStateGate } = createRequire(import.meta.url)('../electron/source-state.cjs');
const state = {
  loaded: true, available: true, pageTitle: 'Video', title: 'Song', artist: 'Artist',
  time: 10, buffered: 120, duration: 180, paused: true, volume: 1, muted: false,
  rate: 1, ended: false, cover: 'cover.png', url: 'kilikili-netease:1',
  cached: false, downloaded: false, localFile: false, requestId: 'request-1', navigation: 1,
  requestedUrl: 'requested', resolvedUrl: 'resolved',
};

test('source gate suppresses identical snapshots regardless of property order', () => {
  const gate = createSourceStateGate();
  assert.equal(gate.changed(state), true);
  assert.equal(gate.changed({ ...state }), false);
  assert.equal(gate.changed(Object.fromEntries(Object.entries(state).reverse())), false);
  assert.equal(gate.changed({ ...state, time: 10.35, paused: false }), true);
  assert.equal(gate.changed({ ...state, time: 10.7, paused: false }), true, 'playing timeline is never quantized');
});

test('every media, metadata, availability and request field propagates independently', () => {
  for (const [key, value] of Object.entries(state)) {
    const gate = createSourceStateGate();
    gate.changed(state);
    const next = typeof value === 'boolean' ? !value : typeof value === 'number' ? value + 1 : `${value}-changed`;
    assert.equal(gate.changed({ ...state, [key]: next }), true, key);
  }
});

test('added, removed and renamed fields cannot be mistaken for an unchanged state', () => {
  const gate = createSourceStateGate();
  assert.equal(gate.changed({ available: false }), true);
  assert.equal(gate.changed({ available: false, error: 'Page exited' }), true);
  assert.equal(gate.changed({ available: false }), true);
  assert.equal(gate.changed({ loaded: false }), true);
  assert.equal(gate.changed({ loaded: false, optional: undefined }), true);
  assert.equal(gate.changed({ loaded: false }), true);
});

test('reset permits resending identical snapshots after navigation or renderer reload', () => {
  const gate = createSourceStateGate();
  gate.changed(state);
  assert.equal(gate.changed(state), false);
  gate.reset();
  assert.equal(gate.changed(state), true);
  assert.equal(gate.changed(state), false);
});

test('gate retains a copy rather than a mutable caller-owned snapshot', () => {
  const gate = createSourceStateGate(), input = { ...state };
  gate.changed(input);
  input.volume = .3;
  assert.equal(gate.changed(input), true);
  assert.equal(gate.changed(input), false);
});
