import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const { getProfilePath } = createRequire(import.meta.url)('../electron/profile-path.cjs');
const appData = path.resolve('test-app-data');

test('normal launches share the same profile across packaging, versions and install paths', () => {
  const expected = path.join(appData, 'shengban');
  for (const isPackaged of [false, true]) {
    for (const executablePath of ['old/声伴.exe', 'new/声伴.exe', 'node_modules/electron']) {
      assert.equal(getProfilePath(appData, { isPackaged, executablePath }), expected);
    }
  }
});

test('real development and smoke tests remain isolated from normal data', () => {
  assert.equal(getProfilePath(appData, { devUrl: 'http://localhost:5173/' }), path.join(appData, 'shengban-development'));
  assert.equal(getProfilePath(appData, { smoke: true }), path.join(appData, 'shengban-smoke-test'));
  assert.equal(getProfilePath(appData, { smoke: true, devUrl: 'http://localhost:5173/' }), path.join(appData, 'shengban-smoke-test'));
  const testDataPath = path.join(appData, 'isolated-run');
  assert.equal(getProfilePath(appData, { smoke: true, testDataPath }), testDataPath);
  assert.equal(getProfilePath(appData, { testDataPath }), path.join(appData, 'shengban'));
  assert.equal(getProfilePath(appData, { smoke: true, testDataPath: 'relative' }), path.join(appData, 'shengban-smoke-test'));
});
