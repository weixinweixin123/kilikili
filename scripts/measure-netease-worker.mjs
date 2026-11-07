import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const name = process.argv[2] || 'sample';
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-worker-memory-'));
const output = path.join(root, 'output/playwright/performance');
let app;
try {
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, TEMP: profile, TMP: profile };
  delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL;
  const began = performance.now();
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(process.env.KILIKILI_ELECTRON_PATH ? [] : ['.']), '--smoke-test'], cwd: root, env,
  });
  const page = await mainPage(app);
  await page.waitForSelector('.mode-switch button:enabled');
  const readyMS = performance.now() - began;
  const resources = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(item => ({ name: item.name.split('/').at(-1), start: item.startTime, ms: item.duration })));
  console.log(JSON.stringify({ readyMS, resources }));
  const snapshot = () => app.evaluate(({ app }) => {
    const main = app.getAppMetrics().find(item => item.type === 'Browser');
    return { privateMB: main.memory.privateBytes / 1024, workingSetMB: main.memory.workingSetSize / 1024 };
  });
  const sample = async label => {
    const readings = [];
    for (let i = 0; i < 5; i++) { await page.waitForTimeout(1000); readings.push(await snapshot()); }
    const median = key => readings.map(item => item[key]).sort((a, b) => a - b)[2];
    const result = { label, privateMB: median('privateMB'), workingSetMB: median('workingSetMB') };
    console.log(JSON.stringify(result));
    return result;
  };
  const before = await sample('before-api');
  const call = () => app.evaluate(async ({ app }) => {
    const require = process.mainModule.require('node:module').createRequire(`${app.getAppPath()}/electron/main.cjs`);
    globalThis.workerMemoryApi ||= require(`${app.getAppPath()}/electron/netease-api.cjs`).createNeteaseApi();
    const began = performance.now();
    const result = await globalThis.workerMemoryApi.login_qr_create({ key: 'offline-performance-fixture', qrimg: true });
    return { valid: result.body?.data?.qrimg?.startsWith('data:image/png;base64,'), ms: performance.now() - began };
  });
  const firstCall = await call();
  assert.equal(firstCall.valid, true, 'real QR endpoint works without network or logged-in credentials');
  assert.equal(await readFile(path.join(profile, 'anonymous_token'), 'utf8'), '', 'fresh TEMP bootstrap');
  const active = await sample('after-api');
  await page.waitForTimeout(32000);
  const idle = await sample('after-idle');
  const resumedCall = await call();
  assert.equal(resumedCall.valid, true, 'reclaimed worker transparently starts again');
  await app.evaluate(() => globalThis.workerMemoryApi.close());
  await mkdir(output, { recursive: true });
  const result = { name, readyMS, resources, before, firstCall, active, idle, resumedCall };
  await writeFile(path.join(output, `${name}.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ result: 'passed', ...result }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
}
