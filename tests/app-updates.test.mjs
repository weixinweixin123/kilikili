import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const { createAppUpdates } = createRequire(import.meta.url)('../electron/app-updates.cjs');
const token = 'github_pat_' + 'fake'.repeat(12);

async function fixture(t, supported = true) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'kilikili-app-update-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const calls = [];
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: {
    version: '0.3.0', files: [{ url: 'kilikili-Setup-0.3.0-x64.exe', sha512: Buffer.alloc(64).toString('base64') }],
  } });
  updater.downloadUpdate = async () => { updater.emit('download-progress', { percent: 61.9 }); };
  updater.quitAndInstall = (...args) => calls.push(args);
  const filePath = path.join(folder, 'credential.json');
  const options = {
    filePath, supported, version: '0.2.0',
    encryption: {
      isEncryptionAvailable: () => true,
      encryptString: value => Buffer.from(value).reverse(),
      decryptString: value => value.reverse().toString(),
    },
    createUpdater: config => {
      assert.deepEqual(config, { provider: 'github', owner: 'weixinweixin123', repo: 'kilikili', token });
      return updater;
    },
    onStatus: value => calls.push(value),
  };
  return { filePath, options, updates: createAppUpdates(options), updater, calls };
}

test('updates use an encrypted per-device credential and install only after explicit shutdown', async t => {
  const { filePath, options, updates, updater, calls } = await fixture(t);
  assert.equal((await updates.status()).phase, 'unconfigured');
  await assert.rejects(updates.configure('invalid'));
  assert.equal((await updates.configure(token)).configured, true);
  assert.doesNotMatch(await readFile(filePath, 'utf8'), /github_pat_/);
  assert.doesNotMatch(JSON.stringify(await updates.status()), /github_pat_/);
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.disableWebInstaller, true);

  const restarted = createAppUpdates(options);
  assert.equal((await restarted.check()).latestVersion, '0.3.0');
  assert.throws(() => restarted.prepareInstall());
  assert.equal((await restarted.download()).phase, 'downloaded');
  assert.ok(calls.some(state => state.phase === 'downloading' && state.progress === 61));
  restarted.installAfterShutdown();
  assert.equal(calls.some(Array.isArray), false);
  assert.equal(restarted.prepareInstall().phase, 'installing');
  restarted.installAfterShutdown();
  assert.deepEqual(calls.at(-1), [true, true]);
});

test('update failures allow retry, reject missing installer checksums, and redact private errors', async t => {
  const { updates, updater, filePath } = await fixture(t);
  await updates.configure(token);
  const check = updater.checkForUpdates;
  updater.checkForUpdates = async () => { throw new Error(token); };
  assert.doesNotMatch((await updates.check()).error, /github_pat_/);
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
  updater.downloadUpdate = async () => { throw new Error(token); };
  assert.equal((await updates.download()).phase, 'available');
  assert.doesNotMatch((await updates.status()).error, /github_pat_/);
  assert.equal((await updates.clear()).phase, 'unconfigured');
  await assert.rejects(readFile(filePath), { code: 'ENOENT' });
});

test('development and unpacked builds cannot configure or install updates', async t => {
  const { updates } = await fixture(t, false);
  assert.equal((await updates.configure(token)).phase, 'unsupported');
  assert.equal((await updates.check()).phase, 'unsupported');
  assert.throws(() => updates.prepareInstall());
});
