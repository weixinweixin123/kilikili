import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const { createAppUpdates } = createRequire(import.meta.url)('../electron/app-updates.cjs');
function updateResult(version = '0.3.0', sha512 = Buffer.alloc(64).toString('base64')) {
  return { isUpdateAvailable: true, updateInfo: {
    version, files: [{ url: `kilikili-Setup-${version}-x64.exe`, sha512 }],
  } };
}

function fixture({ supported = true, autoUpdate = false, isClosing } = {}) {
  const calls = [];
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => updateResult();
  updater.downloadUpdate = async () => { updater.emit('download-progress', { percent: 61.9 }); };
  updater.quitAndInstall = (...args) => calls.push(args);
  const options = {
    supported, version: '0.2.0', autoUpdate, isClosing,
    createUpdater: config => {
      assert.equal(supported, true);
      assert.deepEqual(config, { provider: 'github', owner: 'weixinweixin123', repo: 'kilikili', private: false });
      return updater;
    },
    onStatus: value => calls.push(value),
  };
  return { updates: createAppUpdates(options), updater, calls };
}

test('manual updates only check, download and install on request', async () => {
  const { updates, updater, calls } = fixture();
  assert.equal(updates.status().autoUpdate, false);
  assert.equal((await updates.checkAutomatically()).phase, 'idle');
  assert.equal(calls.length, 0);
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.disableWebInstaller, true);

  const fresh = await updates.check();
  assert.equal(fresh.phase, 'available');
  assert.equal(fresh.latestVersion, '0.3.0');
  assert.throws(() => updates.prepareInstall());
  assert.equal((await updates.download()).phase, 'downloaded');
  assert.ok(calls.some(state => state.phase === 'downloading' && state.progress === 61));
  updates.installAfterShutdown(true);
  assert.equal(calls.some(Array.isArray), false);
  assert.equal(updates.prepareInstall().phase, 'installing');
  updates.installAfterShutdown(true);
  assert.deepEqual(calls.at(-1), [true, true]);
});

test('automatic updates download on startup and install after a normal shutdown without reopening', async () => {
  const { updates, calls } = fixture({ autoUpdate: true });
  assert.equal((await updates.checkAutomatically()).phase, 'downloaded');
  assert.ok(calls.some(state => state.phase === 'checking'));
  assert.ok(calls.some(state => state.phase === 'downloading'));
  updates.installAfterShutdown(false);
  assert.equal(calls.some(Array.isArray), false);
  updates.installAfterShutdown(true);
  assert.deepEqual(calls.at(-1), [true, false]);
});

test('enabling automatic updates checks immediately and switching back during a check prevents the download', async () => {
  const { updates, updater, calls } = fixture();
  const check = Promise.withResolvers();
  updater.checkForUpdates = () => check.promise;
  updates.setAutoUpdate(true);
  assert.equal(updates.status().phase, 'checking');
  updates.setAutoUpdate(false);
  updater.checkForUpdates = () => assert.fail('a concurrent check started');
  assert.equal((await updates.check()).phase, 'checking');
  check.resolve(updateResult());
  await check.promise;
  assert.equal(updates.status().phase, 'available');
  assert.equal(updates.status().autoUpdate, false);
  assert.equal(calls.some(state => state.phase === 'downloading'), false);
});

test('switching to manual during an automatic download prevents installation on exit', async () => {
  const { updates, updater, calls } = fixture({ autoUpdate: true });
  const started = Promise.withResolvers();
  const download = Promise.withResolvers();
  updater.downloadUpdate = () => { started.resolve(); return download.promise; };
  const checking = updates.check();
  await started.promise;
  updates.setAutoUpdate(false);
  download.resolve();
  const ready = await checking;
  assert.equal(ready.phase, 'downloaded');
  assert.equal(ready.autoUpdate, false);
  updates.installAfterShutdown(true);
  assert.equal(calls.some(Array.isArray), false);
});

test('a check that finishes during shutdown does not start an automatic download', async () => {
  let closing = false;
  const { updates, updater, calls } = fixture({ autoUpdate: true, isClosing: () => closing });
  const check = Promise.withResolvers();
  updater.checkForUpdates = () => check.promise;
  const checking = updates.checkAutomatically();
  closing = true;
  check.resolve(updateResult());
  assert.equal((await checking).phase, 'available');
  assert.equal(calls.some(state => state.phase === 'downloading'), false);
});

test('manual rechecks preserve the matching downloaded installer and detect changed releases', async () => {
  const { updates, updater, calls } = fixture();
  await updates.check();
  await updates.download();
  calls.length = 0;
  assert.equal((await updates.check()).phase, 'downloaded');
  assert.ok(calls.some(state => state.phase === 'checking'));
  updater.checkForUpdates = async () => { throw new Error('offline'); };
  const offline = await updates.check();
  assert.equal(offline.phase, 'downloaded');
  assert.match(offline.error, /检查更新失败/);
  updater.checkForUpdates = async () => updateResult('0.3.0', Buffer.alloc(64, 1).toString('base64'));
  assert.equal((await updates.check()).phase, 'available');
  assert.throws(() => updates.prepareInstall());
  await updates.download();
  updater.checkForUpdates = async () => updateResult('0.4.0');
  const newer = await updates.check();
  assert.equal(newer.phase, 'available');
  assert.equal(newer.latestVersion, '0.4.0');
});

test('update failures allow retry, reject missing installer checksums, and hide internal errors', async () => {
  const { updates, updater } = fixture();
  const internalMessage = 'Internal error details';
  const check = updater.checkForUpdates;
  updater.checkForUpdates = async () => { throw new Error(internalMessage); };
  assert.equal((await updates.check()).error.includes(internalMessage), false);
  updater.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: { version: '0.3.0' } });
  assert.match((await updates.check()).error, /校验/);
  updater.checkForUpdates = async () => {
    const result = await check();
    result.updateInfo.files.unshift({ url: 'notes.txt', sha512: result.updateInfo.files[0].sha512 });
    return result;
  };
  assert.match((await updates.check()).error, /校验/);
  assert.equal((await updates.download()).phase, 'idle');
  updater.checkForUpdates = check;
  await updates.check();
  updater.downloadUpdate = async () => { throw new Error(internalMessage); };
  assert.equal((await updates.download()).phase, 'available');
  assert.equal(updates.status().error.includes(internalMessage), false);
});

test('development and unpacked builds cannot check or install updates', async () => {
  const { updates } = fixture({ supported: false, autoUpdate: true });
  assert.equal((await updates.checkAutomatically()).phase, 'unsupported');
  assert.equal((await updates.check()).phase, 'unsupported');
  assert.throws(() => updates.prepareInstall());
});
