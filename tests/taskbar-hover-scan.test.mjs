import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { needsWindowScan } = createRequire(import.meta.url)('../electron/taskbar-hover-native.cjs');
const taskbar = { x: -1920, y: 1000, width: 1920, height: 80 };
const thumbnail = { x: -400, y: 700, width: 300, height: 300 };

test('idle desktop enumeration is bounded but cursor detection stays immediate at taskbar and preview', () => {
  const away = { x: 100, y: 100 };
  assert.equal(needsWindowScan(1, -Infinity, [], [], away), true);
  assert.equal(needsWindowScan(499, 0, [taskbar], [thumbnail], away), false);
  assert.equal(needsWindowScan(500, 0, [taskbar], [thumbnail], away), true);
  assert.equal(needsWindowScan(40, 0, [taskbar], [thumbnail], { x: -1000, y: 1040 }), true);
  assert.equal(needsWindowScan(40, 0, [taskbar], [thumbnail], { x: -200, y: 800 }), true);
  assert.equal(needsWindowScan(40, 0, [taskbar], [thumbnail], { x: -1920, y: 1000 }), true);
});
