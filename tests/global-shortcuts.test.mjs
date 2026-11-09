import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { normalizeAccelerator, normalizeGlobalShortcuts, createGlobalShortcutController } =
  createRequire(import.meta.url)('../electron/global-shortcuts.cjs');
const defaults = () => normalizeGlobalShortcuts(null);

function fixture(t, options = {}) {
  const registered = new Map(), calls = [], actions = [];
  const blocked = new Set(options.blocked || []);
  let persisted = options.initial || defaults(), failure;
  const api = {
    register(accelerator, callback) {
      calls.push(['register', accelerator]);
      if (blocked.has(accelerator) || registered.has(accelerator)) return false;
      registered.set(accelerator, callback); return true;
    },
    unregister(accelerator) { calls.push(['unregister', accelerator]); registered.delete(accelerator); },
  };
  const controller = createGlobalShortcutController({ api, dispatch: action => actions.push(action),
    load: async () => { if (options.loadError) throw new Error('unreadable'); return persisted; },
    save: async value => { if (failure) throw new Error('disk failed'); await options.save?.(); persisted = structuredClone(value); },
    onError: () => {},
  });
  t.after(() => controller.dispose());
  return { controller, registered, blocked, calls, actions, persisted: () => persisted,
    failSave: value => { failure = value; } };
}

test('accelerators canonicalize modifiers and reject unsafe or unsupported keys', () => {
  assert.equal(normalizeAccelerator('alt+control+shift+f12'), 'Ctrl+Alt+Shift+F12');
  assert.equal(normalizeAccelerator('Alt+Ctrl+a'), 'Ctrl+Alt+A');
  assert.equal(normalizeAccelerator('Ctrl+0'), 'Ctrl+0');
  assert.equal(normalizeAccelerator(''), '');
  for (const value of [null, {}, 'A', 'Shift+A', 'Win+A', 'Ctrl+Ctrl+A', 'Ctrl++', 'Ctrl+F25', 'Ctrl+Escape', 'Ctrl+Alt+Space+M']) {
    assert.throws(() => normalizeAccelerator(value));
  }
});

test('settings migrate old data, retain intentional unassigned keys and reject duplicate canonical bindings', () => {
  assert.equal(defaults().enabled, true);
  assert.equal(Object.keys(defaults().bindings).length, 6);
  assert.deepEqual(normalizeGlobalShortcuts({ enabled: 'false', bindings: { toggle: 'bad' } }), defaults());
  const value = defaults();
  value.bindings.toggle = '';
  assert.equal(normalizeGlobalShortcuts(value, true).bindings.toggle, '');
  value.bindings.next = 'alt+control+left';
  assert.throws(() => normalizeGlobalShortcuts(value, true), /重复/);
  for (const input of [null, {}, { enabled: true, bindings: {} }, { enabled: false, bindings: [] }]) {
    assert.throws(() => normalizeGlobalShortcuts(input, true));
  }
});

test('startup registers six actions without depending on foreground focus and ignores held-key bursts', async t => {
  const f = fixture(t);
  await f.controller.initialize();
  assert.equal(f.registered.size, 6);
  for (const [action, binding] of Object.entries(defaults().bindings)) {
    f.registered.get(binding)(); f.registered.get(binding)();
    assert.equal(f.actions.at(-1), action);
  }
  assert.equal(f.actions.length, 6);
});

test('OS conflict is visible per action without disabling other shortcuts, and unreadable preferences stay off', async t => {
  const f = fixture(t, { blocked: ['Ctrl+Alt+Space'] });
  const status = await f.controller.initialize();
  assert.match(status.errors.toggle, /占用/);
  assert.equal(f.registered.size, 5);
  const unreadable = fixture(t, { loadError: true });
  const failed = await unreadable.controller.initialize();
  assert.equal(failed.settings.enabled, false);
  assert.equal(unreadable.registered.size, 0);
  assert.match(failed.error, /读取/);
});

test('recording suspends only owned bindings, stale callbacks cannot fire, and resume re-registers', async t => {
  const f = fixture(t);
  await f.controller.initialize();
  const stale = f.registered.get('Ctrl+Alt+Space');
  const recording = await f.controller.setRecording(true);
  assert.equal(recording.recording, true);
  assert.equal(f.registered.size, 0);
  stale(); assert.equal(f.actions.length, 0);
  await f.controller.setRecording(false);
  assert.equal(f.registered.size, 6);
  f.registered.get('Ctrl+Alt+Space')();
  assert.deepEqual(f.actions, ['toggle']);
  await assert.rejects(f.controller.setRecording('true'));
});

test('disable releases shortcuts, changes persist while off and enabling applies them', async t => {
  const f = fixture(t);
  await f.controller.initialize();
  const next = defaults(); next.enabled = false; next.bindings.toggle = 'Ctrl+Shift+F8';
  await f.controller.save(next);
  assert.equal(f.registered.size, 0);
  assert.deepEqual(f.persisted(), next);
  next.enabled = true;
  await f.controller.save(next);
  assert.ok(f.registered.has('Ctrl+Shift+F8'));
  assert.equal(f.registered.has('Ctrl+Alt+Space'), false);
  next.bindings.toggle = '';
  await f.controller.save(next);
  assert.equal(f.registered.size, 5);
});

test('binding swaps route current actions rather than capturing stale action identities', async t => {
  const f = fixture(t);
  await f.controller.initialize();
  const next = defaults();
  [next.bindings.previous, next.bindings.next] = [next.bindings.next, next.bindings.previous];
  await f.controller.save(next);
  f.registered.get('Ctrl+Alt+Left')();
  f.registered.get('Ctrl+Alt+Right')();
  assert.deepEqual(f.actions, ['next', 'previous']);
});

test('registration and disk failures roll back new reservations and preserve old configuration and unrelated registrations', async t => {
  const f = fixture(t);
  await f.controller.initialize();
  f.registered.set('Ctrl+Shift+F1', () => {});
  const next = defaults();
  next.bindings.toggle = 'Ctrl+Shift+F8'; next.bindings.next = 'Ctrl+Shift+F9';
  f.blocked.add('Ctrl+Shift+F9');
  await assert.rejects(f.controller.save(next), /占用/);
  assert.deepEqual(f.controller.snapshot().settings, defaults());
  assert.equal(f.registered.has('Ctrl+Shift+F8'), false);
  assert.ok(f.registered.has('Ctrl+Alt+Space'));
  f.blocked.clear(); f.failSave(true);
  await assert.rejects(f.controller.save(next), /disk failed/);
  assert.deepEqual(f.persisted(), defaults());
  assert.equal(f.registered.has('Ctrl+Shift+F8'), false);
  assert.ok(f.registered.has('Ctrl+Alt+Space'));
  assert.ok(f.registered.has('Ctrl+Shift+F1'));
  const duplicate = defaults(); duplicate.bindings.next = duplicate.bindings.previous;
  await assert.rejects(f.controller.save(duplicate), /重复/);
  assert.equal(f.registered.size, 7);
  f.controller.dispose();
  assert.deepEqual([...f.registered.keys()], ['Ctrl+Shift+F1']);
});

test('serialized updates preserve order and disposal during async save cannot resurrect registrations', async t => {
  let release;
  const f = fixture(t, { save: () => new Promise(resolve => { release = resolve; }) });
  await f.controller.initialize();
  const next = defaults(); next.bindings.toggle = 'Ctrl+Shift+F8';
  const save = f.controller.save(next);
  await new Promise(resolve => setImmediate(resolve));
  f.controller.dispose(); release(); await save;
  assert.equal(f.registered.size, 0);
  await assert.rejects(f.controller.save(defaults()), /退出/);
  await assert.rejects(f.controller.setRecording(false), /退出/);
});
