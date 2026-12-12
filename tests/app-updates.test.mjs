import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const { createAppUpdates } = createRequire(import.meta.url)('../electron/app-updates.cjs');
function fixture(supported = true) {
  const calls = [];
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: {
    version: '0.3.0', files: [{ url: 'kilikili-Setup-0.3.0-x64.exe', sha512: Buffer.alloc(64).toString('base64') }],
  } });
  updater.downloadUpdate = async () => { updater.emit('download-progress', { percent: 61.9 }); };
  updater.quitAndInstall = (...args) => calls.push(args);
  const options = {
    supported, version: '0.2.0',
    createUpdater: config => {
      assert.equal(supported, true);
      assert.deepEqual(config, { provider: 'github', owner: 'weixinweixin123', repo: 'kilikili', private: false });
      return updater;
    },
    onStatus: value => calls.push(value),
  };
  return { updates: createAppUpdates(options), updater, calls };
}

test('updates check the public feed on first launch and install only after explicit shutdown', async () => {
  const { updates, updater, calls } = fixture();
  assert.equal(updates.status().phase, 'idle');
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.disableWebInstaller, true);

  assert.equal((await updates.check()).latestVersion, '0.3.0');
  assert.throws(() => updates.prepareInstall());
  assert.equal((await updates.download()).phase, 'downloaded');
  assert.ok(calls.some(state => state.phase === 'downloading' && state.progress === 61));
  updates.installAfterShutdown();
  assert.equal(calls.some(Array.isArray), false);
  assert.equal(updates.prepareInstall().phase, 'installing');
  updates.installAfterShutdown();
  assert.deepEqual(calls.at(-1), [true, true]);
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
  const { updates } = fixture(false);
  assert.equal((await updates.check()).phase, 'unsupported');
  assert.throws(() => updates.prepareInstall());
});
