import test from 'node:test';
import assert from 'node:assert/strict';
import { createInspirationClock } from '../shared/inspiration-clock.mjs';

function fixture() {
  const callbacks = new Map(), listeners = new Set();
  let id = 0, now = 100, hidden = false, requests = 0;
  const clock = createInspirationClock({
    request(callback) { requests++; callbacks.set(++id, callback); return id; },
    cancel(id) { callbacks.delete(id); },
    hidden: () => hidden,
    listen: callback => listeners.add(callback),
    unlisten: callback => listeners.delete(callback),
  });
  return { clock, callbacks, listeners, get requests() { return requests; },
    frame(delta) {
      now += delta;
      const next = [...callbacks.values()];
      callbacks.clear();
      next.forEach(callback => callback(now));
    },
    visibility(value) { hidden = value; listeners.forEach(callback => callback()); },
  };
}

test('all conveyor rows and orbit rings share one frame and high refresh rate cannot multiply updates', () => {
  const host = fixture();
  const calls = Array(12).fill(0);
  const seconds = Array(12).fill(0);
  const stops = calls.map((_, index) => host.clock.subscribe(delta => { calls[index]++; seconds[index] += delta; }));
  assert.equal(host.callbacks.size, 1);
  assert.equal(host.listeners.size, 1);
  for (let index = 0; index < 240; index++) host.frame(1000 / 240);
  assert.equal(host.requests, 241);
  assert.ok(calls[0] >= 58 && calls[0] <= 60);
  assert.ok(seconds[0] > .95 && seconds[0] <= 1);
  assert.ok(calls.every(count => count === calls[0]));
  stops.forEach(stop => stop());
  assert.equal(host.callbacks.size, 0);
  assert.equal(host.listeners.size, 0);
});

test('pausing unsubscribes work and hidden or minimized walls stop then resume without a time jump', () => {
  const host = fixture();
  const deltas = [];
  const stop = host.clock.subscribe(delta => deltas.push(delta));
  host.frame(16.7); host.frame(16.7);
  assert.equal(deltas.length, 1);
  host.visibility(true);
  assert.equal(host.callbacks.size, 0);
  const before = deltas.length;
  host.frame(300000);
  assert.equal(deltas.length, before);
  host.visibility(false);
  assert.equal(host.callbacks.size, 1);
  host.frame(16.7); host.frame(16.7);
  assert.equal(deltas.length, before + 1);
  assert.ok(deltas.at(-1) < .02);
  stop();
  host.frame(5000);
  assert.equal(host.callbacks.size, 0);
  assert.equal(deltas.length, before + 1);
});

test('a delayed frame is capped and a hovered row can stop without stopping other rows', () => {
  const host = fixture();
  let hovered = 0, moving = 0;
  const stopHovered = host.clock.subscribe(() => hovered++);
  const stopMoving = host.clock.subscribe(delta => { assert.ok(delta <= .05); moving++; });
  host.frame(16.7); host.frame(1000);
  stopHovered();
  host.frame(16.7);
  assert.equal(hovered, 1);
  assert.equal(moving, 2);
  stopMoving();
});
