import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultPageShortcuts, pageShortcutAction, shortcutFromKey, stepPageScale } from '../shared/page-shortcuts.mjs';

test('page shortcuts accept main keyboard and numpad zoom keys with consistent aliases', () => {
  const zoomAction = (code, key, shiftKey = false, bindings = defaultPageShortcuts) =>
    pageShortcutAction(bindings, shortcutFromKey({ code, key, ctrlKey: true, altKey: false, shiftKey, metaKey: false }, true));
  assert.equal(zoomAction('Equal', '='), 'zoomIn');
  assert.equal(zoomAction('Equal', '+', true), 'zoomIn');
  assert.equal(zoomAction('NumpadAdd', '+'), 'zoomIn');
  assert.equal(zoomAction('Minus', '-'), 'zoomOut');
  assert.equal(zoomAction('NumpadSubtract', '-'), 'zoomOut');
  const reassigned = { zoomIn: 'Ctrl+Shift+J', zoomOut: '' };
  assert.equal(zoomAction('KeyJ', 'J', true, reassigned), 'zoomIn');
  assert.equal(zoomAction('Equal', '=', false, reassigned), undefined);
  assert.equal(zoomAction('Minus', '-', false, reassigned), undefined);
});

test('repeated shortcuts preserve exact percentages and clamp at the scale limits', () => {
  let scale = 1.01;
  for (let index = 0; index < 9; index++) scale = stepPageScale(scale, 'zoomIn');
  assert.equal(scale, 1.46);
  assert.equal(stepPageScale(scale, 'zoomIn'), 1.5);
  for (let index = 0; index < 20; index++) scale = stepPageScale(scale, 'zoomOut');
  assert.equal(scale, 0.75);
  assert.equal(stepPageScale(scale, 'zoomIn'), 0.8);
});
