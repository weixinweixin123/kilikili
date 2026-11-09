import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/accounts${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-accounts-'));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5227,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app, page;
try {
  await mkdir(output, { recursive: true }); await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  await app.firstWindow();
  for (let i = 0; !page && i < 150; i++) {
    page = app.windows().find(win => /^(https?:|file:)/.test(win.url()) && !win.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page); const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('.mode-switch button:enabled');
  const cover = (await readFile(path.join(root, 'assets/kilikili.png'))).toString('base64');
  await app.evaluate(async ({ app, session, dialog }, { cover }) => {
    const require = process.mainModule.require;
    const path = require('node:path');
    const f = globalThis.accountQA = { confirm: 0, qr: 801, navError: false, playlists: 0, account: 42 };
    const ok = body => Promise.resolve({ body: { code: 200, ...body } });
    require(path.join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => ({
      login_status: input => ok({ data: { profile: input.cookie.includes('MUSIC_U=qa-only')
        ? { userId: f.account, nickname: `网易账号 ${f.account}`, avatarUrl: 'https://p1.music.126.net/qa.png' } : null } }),
      login_qr_key: () => ok({ data: { unikey: 'private-qa' } }),
      login_qr_create: () => ok({ data: { qrimg: `data:image/png;base64,${cover}` } }),
      login_qr_check: () => ok({ code: f.qr, cookie: 'MUSIC_U=qa-only' }),
      user_playlist: () => { f.playlists++; return ok({ playlist: [{ id: 99, name: '账号歌单', trackCount: 1 }] }); },
      playlist_detail: async () => {
        await new Promise(resolve => setTimeout(resolve, f.detailDelay || 0));
        return ok({ playlist: { id: 99, name: '账号歌单', trackIds: [{ id: 1 }] } });
      },
      song_detail: () => ok({ songs: [{ id: 1, name: '账号歌曲', ar: [{ name: '测试' }], dt: 40000 }] }),
    });
    dialog.showMessageBox = async (_window, options) => {
      f.dialog = options; return { response: f.confirm };
    };
    await session.defaultSession.protocol.handle('https', async request => {
      const url = new URL(request.url);
      if (url.hostname === 'api.bilibili.com') {
        if (f.navError) return new Response('', { status: 503 });
        const signedIn = (await session.defaultSession.cookies.get({ name: 'SESSDATA', domain: 'bilibili.com' })).length;
        return Response.json(signedIn ? { code: 0, data: { isLogin: true, mid: 7,
          uname: f.longName ? '很长的测试昵称'.repeat(12) : 'B站测试账号', face: 'https://i0.hdslb.com/qa.png', secret: 'never-expose' } }
          : { code: -101, data: { isLogin: false } });
      }
      if (url.pathname.endsWith('.png')) return new Response(Buffer.from(cover, 'base64'), { headers: { 'content-type': 'image/png' } });
      return new Response('<!doctype html><html><body>Official login fixture</body></html>', { headers: { 'content-type': 'text/html' } });
    });
    await session.defaultSession.cookies.set({ url: 'https://www.bilibili.com', name: 'theme', value: 'dark' });
    await session.defaultSession.cookies.set({ url: 'https://music.163.com', name: 'MUSIC_U', value: 'unrelated-browser-cookie' });
  }, { cover });
  const button = name => page.getByRole('button', { name, exact: true });
  const accountRows = page.locator('.settings-account-row');
  const enter = async () => { await button('设置').click(); await page.locator('#settings-accounts-title').waitFor(); };
  const leave = async () => { await button('返回主页面').click(); await page.getByRole('main', { name: '设置', exact: true }).waitFor({ state: 'hidden' }); };
  const capture = async name => {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      return (await win.webContents.capturePage()).toPNG().toString('base64');
    });
    await writeFile(path.join(output, `${name}.png`), Buffer.from(png, 'base64'));
  };
  await enter();
  await page.waitForFunction(() => [...document.querySelectorAll('.settings-account-name')].every(node => node.textContent === '未登录'));
  const publicState = await page.evaluate(() => window.shengban.bilibiliAccount());
  assert.deepEqual(publicState, { profile: null });
  await button('登录B站账号').click();
  let loginWindow;
  for (let i = 0; !loginWindow && i < 100; i++) {
    loginWindow = app.windows().find(win => win.url().startsWith('https://passport.bilibili.com/'));
    if (!loginWindow) await page.waitForTimeout(100);
  }
  assert.ok(loginWindow, 'dedicated official login window opens');
  const security = await app.evaluate(({ BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows();
    const login = windows.find(win => win.webContents.getURL().startsWith('https://passport.'));
    const prefs = login.webContents.getLastWebPreferences();
    return { parented: Boolean(login.getParentWindow()), muted: login.webContents.isAudioMuted(),
      isolated: prefs.contextIsolation, sandbox: prefs.sandbox, node: prefs.nodeIntegration, preload: prefs.preload };
  });
  assert.equal(security.parented, true); assert.equal(security.muted, true);
  assert.equal(security.isolated, true); assert.equal(security.sandbox, true);
  assert.equal(security.node, false); assert.ok(!security.preload);
  await app.evaluate(async ({ session }) => session.defaultSession.cookies.set({
    url: 'https://www.bilibili.com', domain: '.bilibili.com', path: '/', name: 'SESSDATA', value: 'private-qa',
  }));
  await button('退出B站账号').waitFor();
  await page.getByText('B站测试账号', { exact: true }).waitFor();
  assert.equal(app.windows().some(win => win.url().startsWith('https://passport.')), false, 'successful login closes child');
  assert.deepEqual(Object.keys((await page.evaluate(() => window.shengban.bilibiliAccount())).profile).sort(), ['avatar', 'id', 'name']);
  await button('登录网易云音乐账号').click();
  await page.getByAltText('网易云登录二维码').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').count(), 0);
  await button('登录网易云音乐账号').click();
  await page.getByAltText('网易云登录二维码').waitFor();
  await app.evaluate(() => { globalThis.accountQA.qr = 803; });
  await button('退出网易云音乐账号').waitFor();
  await capture('accounts-signed-in');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(600, 480);
  });
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  await page.waitForFunction(async () => await window.shengban.loadPageScale() === 1.5);
  await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1.3');
  await app.evaluate(() => { globalThis.accountQA.longName = true; });
  await button('刷新B站账号状态').click();
  await page.getByText('很长的测试昵称'.repeat(12), { exact: true }).waitFor();
  await page.getByRole('searchbox', { name: '搜索设置' }).fill('账号');
  await page.locator('.settings-workspace').evaluate(node => { node.scrollTop = 0; });
  await page.waitForTimeout(200);
  await capture('accounts-signed-in-minimum');
  const accountFits = await accountRows.evaluateAll(rows => rows.every(row => {
    const rect = row.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && row.scrollWidth <= row.clientWidth + 1;
  }));
  assert.equal(accountFits, true);
  await page.getByRole('searchbox', { name: '搜索设置' }).fill('');
  await app.evaluate(() => { globalThis.accountQA.longName = false; });
  await button('刷新B站账号状态').click();
  await page.getByText('B站测试账号', { exact: true }).waitFor();
  await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1');
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1');
  await page.waitForFunction(async () => await window.shengban.loadPageScale() === 1);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(1280, 800);
  });
  await page.waitForTimeout(350);
  await leave(); await button('听歌').click();
  await page.locator('.netease-collection').waitFor();
  assert.equal(await page.locator('.netease-account').innerText(), '网易账号 42');
  await page.locator('.netease-collection').click();
  await page.getByText('账号歌曲', { exact: true }).waitFor();
  await enter();
  const beforeCollections = await app.evaluate(() => globalThis.accountQA.playlists);
  await app.evaluate(() => { globalThis.accountQA.account = 43; });
  await button('刷新网易云音乐账号状态').click();
  await accountRows.nth(1).getByText('网易账号 43', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.netease-account')?.textContent === '网易账号 43');
  assert.equal(await app.evaluate(() => globalThis.accountQA.playlists), beforeCollections + 1, 'settings account change reloads sidebar once');
  await app.evaluate(() => { globalThis.accountQA.account = 42; });
  await button('刷新网易云音乐账号状态').click();
  await accountRows.nth(1).getByText('网易账号 42', { exact: true }).waitFor();
  await button('退出网易云音乐账号').click();
  await button('退出网易云音乐账号').waitFor({ state: 'visible' });
  assert.equal((await page.evaluate(() => window.shengban.neteaseAccount())).profile.id, '42', 'cancel keeps account');
  const beforeLibrary = await page.evaluate(() => window.shengban.loadLibrary());
  await leave();
  await app.evaluate(() => { globalThis.accountQA.detailDelay = 1000; });
  await page.locator('.netease-collection').click();
  await enter();
  await app.evaluate(() => { globalThis.accountQA.confirm = 1; });
  await button('退出网易云音乐账号').click();
  await button('登录网易云音乐账号').waitFor();
  assert.equal((await page.evaluate(() => window.shengban.bilibiliAccount())).profile.id, '7', 'NetEase logout preserves Bilibili');
  await leave();
  await page.getByText('尚未登录网易云', { exact: true }).waitFor();
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('.netease-collection').count(), 0);
  assert.equal(await page.locator('.netease-tracks').count(), 0);
  assert.equal(await button('灵感模式').isDisabled(), true);
  assert.deepEqual(await page.evaluate(() => window.shengban.loadLibrary()), beforeLibrary);
  await enter();
  await app.evaluate(() => { globalThis.accountQA.navError = true; });
  await button('刷新B站账号状态').click();
  await accountRows.first().getByRole('alert').waitFor();
  assert.equal(await page.getByText('B站测试账号', { exact: true }).count(), 1, 'network error retains known identity');
  await app.evaluate(() => { globalThis.accountQA.navError = false; globalThis.accountQA.confirm = 0; });
  await button('退出B站账号').click();
  assert.equal((await page.evaluate(() => window.shengban.bilibiliAccount())).profile.id, '7');
  await app.evaluate(() => { globalThis.accountQA.confirm = 1; });
  await button('退出B站账号').click();
  await button('登录B站账号').waitFor();
  const cookies = await app.evaluate(async ({ session }) =>
    (await session.defaultSession.cookies.get({})).map(({ name, value }) => ({ name, value })));
  assert.ok(cookies.some(cookie => cookie.name === 'theme' && cookie.value === 'dark'));
  assert.ok(cookies.some(cookie => cookie.name === 'MUSIC_U'));
  assert.ok(!cookies.some(cookie => cookie.name === 'SESSDATA'));
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(600, 480);
  });
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  await page.waitForFunction(async () => await window.shengban.loadPageScale() === 1.5);
  await page.getByRole('searchbox', { name: '搜索设置' }).fill('账号');
  await page.locator('.settings-workspace').evaluate(node => { node.scrollTop = 0; });
  await capture('accounts-minimum');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'official isolated muted Bilibili login window and automatic completion',
    'sanitized account profiles and network failure preserves status',
    'reused NetEase QR cancellation/login and sidebar synchronization',
    'confirmed logout cancellation/success, private rows/inspiration cleared, ordinary library preserved',
    'provider-isolated credentials, browser preferences preserved', 'minimum window at 150% zoom',
  ], output }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
