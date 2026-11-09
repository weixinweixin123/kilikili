import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-native-hover-'));
const output = path.join(root, `output/playwright/taskbar-native-hover${packaged ? '-packaged' : ''}`);
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5211,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  const errors = [];
  app.process().stderr.on('data', bytes => {
    if (/popup unavailable|popup will retry|Failed to load taskbar popup|hover detection unavailable|button accessibility (unavailable|will retry)/.test(String(bytes))) {
      errors.push(String(bytes));
    }
  });
  await app.firstWindow();
  let main, popup;
  const until = Date.now() + 15000;
  while ((!main || !popup) && Date.now() < until) {
    main = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    popup = app.windows().find(window => window.url().endsWith('#taskbar-popup'));
    if (!main || !popup) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(main && popup, 'main and prewarmed preview exist');
  await main.waitForSelector('.mode-switch button:enabled');
  await popup.getByRole('main', { name: '任务栏播放控制' }).waitFor({ state: 'attached' });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window =>
    !window.webContents.getURL().endsWith('#taskbar-popup')).minimize());
  console.log('NATIVE_HOVER_READY: hover the actual kilikili taskbar icon within 60 seconds; no sensor mocks or DWM messages are used.');
  const deadline = Date.now() + 60000;
  let observed, firstButtonAt, shownAt;
  const inspect = () => app.evaluate(({ app, BrowserWindow }) => {
    const require = process.mainModule.require('node:module').createRequire(`${app.getAppPath()}/electron/main.cjs`);
    const windows = BrowserWindow.getAllWindows();
    const popup = windows.find(window => window.webContents.getURL().endsWith('#taskbar-popup'));
    return { visible: popup.isVisible(), bounds: popup.getBounds(),
      minimized: windows.find(window => !window.webContents.getURL().endsWith('#taskbar-popup')).isMinimized(),
      native: require('./taskbar-hover-native.cjs').createTaskbarHoverProbe().snapshot(),
      blockers: popup.isVisible() ? require('./taskbar-popup-order.cjs').createPopupOrderApi().occlusion(popup.getNativeWindowHandle()) : [] };
  });
  while (Date.now() < deadline) {
    observed = await inspect();
    if (observed.native.button) firstButtonAt ??= Date.now();
    if (observed.visible) { shownAt = Date.now(); break; }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.ok(observed?.visible, `No actual hover was observed: ${JSON.stringify({ observed, errors })}`);
  assert.equal(observed.minimized, true);
  const stacking = [];
  for (let sample = 0; sample < 30; sample++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    const current = await inspect();
    stacking.push({ visible: current.visible, blockers: current.blockers });
  }
  assert.ok(stacking.filter(sample => sample.visible).length >= 20, 'keep pointer on icon for three seconds to verify late system preview');
  assert.ok(stacking.filter(sample => sample.visible).every(sample => !sample.blockers.length),
    `native desktop hit-testing found covered popup controls: ${JSON.stringify(stacking)}`);
  await popup.screenshot({ path: path.join(output, 'real-hover.png'), scale: 'css' });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, mode: 'real physical taskbar hover; no mocks',
    sinceButtonIdentifiedMs: firstButtonAt ? shownAt - firstButtonAt : null, observed, stacking, output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
