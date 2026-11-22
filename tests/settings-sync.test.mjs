import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { checkedSettings, captureSettingsEdits, materializeSettings, portableSettings } from '../shared/settings-sync.mjs';
import { checkedSyncDocument, emptySyncDocument, mergeSyncDocuments } from '../shared/library-sync.mjs';
const require = createRequire(import.meta.url);
const { createSettingsSyncStore } = require('../electron/settings-sync-store.cjs');
const { createUiSettingsStore } = require('../electron/ui-settings-store.cjs');
const { createAudioSettingsStore } = require('../electron/audio-settings-store.cjs');
const { createAppearanceStore } = require('../electron/appearance-store.cjs');
const { createLibraryStore } = require('../electron/library-store.cjs');
const { createLibrarySync, FOLDER } = require('../electron/library-sync.cjs');
const { createNeteaseVisibilityStore } = require('../electron/netease-visibility-store.cjs');
const A = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';

test('preference allowlist excludes paths, accounts, volume, microphone and playback state', () => {
  const values = portableSettings({ theme: 'dark', volumeLeveling: true, volume: .1, muted: true,
    microphone: 'secret', downloadsDirectory: 'C:\\private', token: 'secret', queue: ['private'],
    trackIndicators: { source: false, download: true, secret: 'private' } });
  assert.deepEqual(values, { theme: 'dark', 'trackIndicators.source': false, 'trackIndicators.download': true, volumeLeveling: true });
  for (const value of [{ volume: .2 }, { fontScale: 99 }, { 'popupTiming.showDelay': -1 }, { fontFamily: '\n' },
    { globalShortcuts: { enabled: true, bindings: { toggle: 'Super+Q' } } }, JSON.parse('{"__proto__":true}'), { toString: true }])
    assert.throws(() => checkedSettings(value));
});

test('field edits converge, same-field ties are deterministic and playlist-only documents remain compatible', () => {
  const base = { theme: 'light', 'popupTiming.showDelay': 60, 'popupTiming.hideDelay': 260 };
  const seed = captureSettingsEdits(emptySyncDocument(A), null, base, 100, true);
  const peer = mergeSyncDocuments(emptySyncDocument(B), [seed]);
  const a = captureSettingsEdits(seed, base, { ...base, theme: 'dark', 'popupTiming.showDelay': 200 }, 200);
  const b = captureSettingsEdits(peer, base, { ...base, theme: 'light', 'popupTiming.hideDelay': 500 }, 200);
  assert.deepEqual(materializeSettings(mergeSyncDocuments(a, [b]), base),
    { theme: 'dark', 'popupTiming.showDelay': 200, 'popupTiming.hideDelay': 500 });
  assert.deepEqual(mergeSyncDocuments(a, [b]).settings, mergeSyncDocuments(b, [a]).settings);
  const tieA = captureSettingsEdits(emptySyncDocument(A), null, { theme: 'dark' }, 100, true);
  const tieB = captureSettingsEdits(emptySyncDocument(B), null, { theme: 'light' }, 100, true);
  assert.equal(materializeSettings(mergeSyncDocuments(tieA, [tieB]), {}).theme, 'light');
  assert.deepEqual(checkedSyncDocument(emptySyncDocument(A)), emptySyncDocument(A));
  assert.deepEqual(mergeSyncDocuments(a, [emptySyncDocument(B)]).settings, a.settings);
  const invalid = structuredClone(a); invalid.settings.records[0].key = 'downloadsDirectory';
  assert.throws(() => checkedSyncDocument(invalid));
  const duplicate = structuredClone(a); duplicate.settings.records.push(duplicate.settings.records[0]);
  assert.throws(() => checkedSyncDocument(duplicate));
});

async function fixture(t, cloudMode = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-settings-'));
  const folder = path.join(root, 'cloud'); await fs.mkdir(folder);
  const documents = new Map(), devices = [];
  const cloud = {
    status: async () => ({ loggedIn: true, scope: 'a'.repeat(64) }),
    openTransport: async () => ({ read: async () => [...documents].map(([name, document]) => ({ name, document: structuredClone(document) })),
      write: async document => documents.set(`${document.device}.json`, structuredClone(document)) }),
  };
  for (let i = 0; i < 2; i++) {
    const profile = path.join(root, String(i));
    const ui = createUiSettingsStore(path.join(profile, 'ui-settings.json'));
    const audio = createAudioSettingsStore(path.join(profile, 'audio-settings.json'));
    const appearance = createAppearanceStore(path.join(profile, 'appearance.json'));
    const library = createLibraryStore(path.join(profile, 'library.json'));
    const visibility = createNeteaseVisibilityStore(path.join(profile, 'netease-visibility.json'));
    const events = [];
    const visibilityEvents = [];
    const settings = createSettingsSyncStore({ ui, audio, appearance, onApplied: async values => events.push(values) });
    const options = { filePath: path.join(profile, 'sync.json'), store: library, settings, visibility,
      onVisibility: value => visibilityEvents.push(value), intervalMs: 0, cloud: cloudMode ? cloud : undefined };
    const sync = createLibrarySync(options);
    devices.push({ profile, ui, audio, appearance, settings, library, events, visibility, visibilityEvents, options, sync,
      configure: () => cloudMode ? sync.configureCloud() : sync.configure(folder) });
  }
  t.after(async () => { await Promise.all(devices.map(device => device.sync.dispose())); await fs.rm(root, { recursive: true, force: true }); });
  return { root, folder, devices, documents };
}

test('Baidu sync migrates existing NetEase display selections by account and applies changes live', async t => {
  const { devices: [a, b], documents } = await fixture(t, true);
  await a.configure(); await a.sync.sync();
  await b.configure(); await b.sync.sync();
  // Simulate preferences already stored by the previous app version on both devices.
  await a.visibility.save('42', ['1', '99']);
  await b.visibility.save('42', ['1', '2', '99']);
  await b.visibility.save('43', ['3']);
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(await b.visibility.load('42'), ['1', '99']);
  assert.deepEqual(b.visibilityEvents.at(-1), { id: '42', selected: ['1', '99'] });
  assert.deepEqual(await a.visibility.load('43'), ['3']);
  assert.equal(await a.visibility.load('44'), null);

  await b.sync.setEnabled(false);
  await b.sync.saveNeteaseVisibility('42', []);
  await b.sync.setEnabled(true); await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(await a.visibility.load('42'), []);
  assert.deepEqual(a.visibilityEvents.at(-1), { id: '42', selected: [] });
  assert.deepEqual(await a.visibility.load('43'), ['3']);

  await b.sync.setSettingsEnabled(false);
  await b.sync.saveNeteaseVisibility('42', ['2']);
  await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(await b.visibility.load('42'), ['2']);
  assert.deepEqual(await a.visibility.load('42'), []);
  await b.sync.setSettingsEnabled(true); await b.sync.sync();
  assert.deepEqual(await b.visibility.load('42'), []);

  const backup = await a.sync.exportLibrary();
  assert.deepEqual(backup.settings.neteaseVisibility.find(account => account.id === '42').selected, []);
  const invalid = structuredClone(backup);
  invalid.settings.neteaseVisibility[0].selected = ['bad-id'];
  await assert.rejects(b.sync.importLibrary(invalid), /显示同步数据无效/);
  const document = structuredClone(documents.values().next().value);
  document.neteaseVisibility[0].id = 'invalid';
  assert.throws(() => checkedSyncDocument(document), /显示同步数据无效/);
});

for (const mode of ['folder', 'baidu transport']) test(`${mode}: new devices adopt settings, offline field edits merge and no-op sync keeps document stable`, async t => {
  const { devices: [a, b] } = await fixture(t, mode !== 'folder');
  await a.ui.saveFontScale(1.2); await a.appearance.save('dark');
  await a.audio.save({ volume: .9, muted: true, volumeLeveling: true, pauseOnLeaveVideo: true });
  await b.audio.save({ volume: .2, muted: false });
  await b.ui.saveDownloadsDirectory(path.join(b.profile, 'private-downloads'));
  await a.configure(); await a.sync.sync();
  await b.configure(); await b.sync.sync();
  assert.equal(await b.ui.loadFontScale(), 1.2); assert.equal(await b.appearance.load(), 'dark');
  assert.deepEqual(await b.audio.load(), { volume: .2, muted: false, volumeLeveling: true, pauseOnLeaveVideo: true });
  assert.equal(await b.ui.loadDownloadsDirectory(), path.join(b.profile, 'private-downloads'));
  assert.equal(b.events.at(-1).theme, 'dark', 'runtime is notified immediately');
  await a.sync.saveSettings(() => a.ui.savePopupTiming({ enabled: false, showDelay: 60, hideDelay: 260 }));
  await b.sync.saveSettings(() => b.ui.savePopupTiming({ enabled: true, showDelay: 200, hideDelay: 260 }));
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(await a.ui.loadPopupTiming(), { enabled: false, showDelay: 200, hideDelay: 260 });
  assert.deepEqual(await a.settings.load(), await b.settings.load());
  const before = JSON.parse(await fs.readFile(a.options.filePath, 'utf8')).document;
  await a.sync.sync();
  assert.deepEqual(JSON.parse(await fs.readFile(a.options.filePath, 'utf8')).document, before);
  assert.ok(!JSON.stringify(before).includes('private-downloads'));
  const backups = await fs.readdir(path.join(b.profile, 'library-sync-backups'));
  assert.ok(backups.length);
  assert.ok(JSON.parse(await fs.readFile(path.join(b.profile, 'library-sync-backups', backups[0]))).settings);
});

test('settings switch preserves local preferences and keeps playlist sync active; reenabling adopts cloud', async t => {
  const { devices: [a, b] } = await fixture(t);
  await a.configure(); await a.sync.sync(); await b.configure(); await b.sync.sync();
  await b.sync.setSettingsEnabled(false);
  await a.sync.saveSettings(() => a.ui.saveFontScale(1.3));
  await b.sync.saveSettings(() => b.ui.saveFontScale(.8));
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.equal(await a.ui.loadFontScale(), 1.3); assert.equal(await b.ui.loadFontScale(), .8);
  assert.equal((await b.sync.status()).enabled, true);
  await b.sync.setSettingsEnabled(true); await b.sync.sync();
  assert.equal(await b.ui.loadFontScale(), 1.3);
  await b.sync.setEnabled(false); await b.sync.saveSettings(() => b.ui.saveFontScale(1.1));
  await b.sync.setEnabled(true); await b.sync.sync(); await a.sync.sync();
  assert.equal(await a.ui.loadFontScale(), 1.1, 'offline edits survive pausing all sync');
});

test('backup round trips settings, old playlist backups leave preferences unchanged, malformed settings modify neither', async t => {
  const { devices: [a, b] } = await fixture(t);
  await a.ui.saveFontFamily('Test font'); await a.ui.saveReorderAnimation(false);
  const backup = await a.sync.exportLibrary();
  assert.equal(backup.settings.values.fontFamily, 'Test font');
  await b.sync.importLibrary(backup); assert.equal(await b.ui.loadFontFamily(), 'Test font');
  const old = structuredClone(backup); delete old.settings;
  await b.ui.saveFontFamily('Other'); await b.sync.importLibrary(old);
  assert.equal(await b.ui.loadFontFamily(), 'Other');
  const before = await b.library.load();
  const invalid = structuredClone(backup); invalid.settings.values.downloadsDirectory = 'private';
  await assert.rejects(b.sync.importLibrary(invalid));
  assert.deepEqual(await b.library.load(), before); assert.equal(await b.ui.loadFontFamily(), 'Other');
  await b.sync.setSettingsEnabled(false); await b.sync.importLibrary(backup);
  assert.equal(await b.ui.loadFontFamily(), 'Other'); assert.equal((await b.sync.exportLibrary()).settings, undefined);
});

test('restart retains baseline and edits; malformed remote settings stop before any apply or upload', async t => {
  const { devices: [a, b], folder } = await fixture(t);
  await a.configure(); await a.sync.sync(); await b.configure(); await b.sync.sync();
  await b.sync.dispose(); b.sync = createLibrarySync(b.options); await b.sync.start();
  await b.sync.saveSettings(() => b.ui.saveReorderAnimation(false));
  await b.sync.sync(); await a.sync.sync(); assert.equal(await a.ui.loadReorderAnimation(), false);
  const before = await a.settings.load();
  const files = await fs.readdir(path.join(folder, FOLDER));
  const corrupt = JSON.parse(await fs.readFile(path.join(folder, FOLDER, files[0]), 'utf8'));
  corrupt.settings.records[0].value = { secret: 'private' };
  await fs.writeFile(path.join(folder, FOLDER, 'bad.json'), JSON.stringify(corrupt));
  await assert.rejects(a.sync.sync()); assert.deepEqual(await a.settings.load(), before);
});

test('interrupted runtime apply is replayed on retry, and local saves queue after incoming changes', async t => {
  const { devices: [a, b] } = await fixture(t);
  await a.configure(); await a.sync.sync(); await b.configure(); await b.sync.sync();
  await a.sync.saveSettings(() => a.ui.saveFontScale(1.2)); await a.sync.sync();
  await b.sync.dispose();
  let fail = true;
  const settings = createSettingsSyncStore({ ui: b.ui, audio: b.audio, appearance: b.appearance,
    onApplied: async () => { if (fail) { fail = false; throw new Error('interrupted'); } } });
  b.sync = createLibrarySync({ ...b.options, settings });
  await assert.rejects(b.sync.sync(), /interrupted/);
  await b.sync.sync(); assert.equal(await b.ui.loadFontScale(), 1.2);
  const incoming = b.sync.sync();
  const local = b.sync.saveSettings(() => b.ui.saveFontScale(1.1));
  await Promise.all([incoming, local]); await b.sync.sync(); await a.sync.sync();
  assert.equal(await a.ui.loadFontScale(), 1.1);
});
