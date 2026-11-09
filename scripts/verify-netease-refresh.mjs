import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/netease-refresh${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-refresh-ui-'));
const track = (id, title) => ({ url: `kilikili-netease:${id}`, kind: 'netease', title, artist: 'QA', duration: 90, cover: '' });
const oldAt = Date.now() - 120000;
await writeFile(path.join(profile, 'ui-settings.json'), JSON.stringify({
  neteaseRefreshMinutes: 1, playlistDisplay: { local: 'list', netease: 'minimal' },
}));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'listen', listenPage: 'netease', selectedPlaylistId: 'favorites', playMode: 'order', queue: null,
}));
await writeFile(path.join(profile, 'netease-visibility.json'), JSON.stringify({
  version: 1, accounts: [{ id: '42', selected: Array.from({ length: 56 }, (_, index) => String(99 + index)) }],
}));
const initialMetadata = JSON.stringify({
  version: 1, profile: { id: '42', name: '刷新测试账号', avatar: '' }, entries: [
    { key: 'd:1', at: oldAt, value: { page: 1, hasMore: false,
      items: [{ id: '99', name: '缓存歌单', count: 2, cover: '', owner: 'QA' }] } },
    { key: 'p:99:1', at: oldAt, value: { id: '99', name: '缓存歌单', cover: '', page: 1, total: 2,
      hasMore: false, tracks: [track(1, '缓存歌曲一'), track(2, '缓存歌曲二')] } },
  ],
});
await writeFile(path.join(profile, 'netease-metadata.json'), initialMetadata);
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5220,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app;
let credentialsPrimed = false;
const errors = [];
async function launch() {
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  await app.evaluate(async ({ app, safeStorage, session }) => {
    const require = process.mainModule.require, path = require('node:path');
    const fixture = globalThis.refreshQA = { calls: [], directoryOffsets: [], blocked: true, release: null, fail: false };
    const gate = new Promise(resolve => { fixture.release = () => { fixture.blocked = false; resolve(); }; });
    const ok = body => ({ body: { code: 200, ...body } });
    require(path.join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => ({
      login_status: async () => {
        fixture.calls.push('account');
        return ok({ data: { profile: { userId: 42, nickname: '刷新测试账号' } } });
      },
      user_playlist: async ({ offset }) => {
        fixture.calls.push('directory');
        fixture.directoryOffsets.push(offset);
        if (fixture.blocked) await gate;
        if (fixture.fail) throw new Error('offline fixture');
        const start = offset === 0 ? 0 : 31, count = offset === 0 ? 31 : 25;
        return ok({ more: offset === 0, playlist: Array.from({ length: count }, (_, index) => ({
          id: 99 + start + index, name: start + index === 0 ? '更新后的歌单' : `分页歌单 ${start + index}`,
          trackCount: 2,
        })) });
      },
      playlist_detail: async () => {
        fixture.calls.push('playlist');
        if (fixture.fail) throw new Error('offline fixture');
        return ok({ playlist: { id: 99, name: '更新后的歌单', trackIds: [{ id: 1 }, { id: 2 }] } });
      },
      song_detail: async () => {
        fixture.calls.push('songs');
        return ok({ songs: [{ id: 1, name: '更新歌曲一', ar: [{ name: 'QA' }], dt: 90000 },
          { id: 2, name: '更新歌曲二', ar: [{ name: 'QA' }], dt: 90000 }] });
      },
    });
    const auth = require(path.join(app.getAppPath(), 'electron/netease-auth-store.cjs'))
      .createNeteaseAuthStore(path.join(process.env.SHENGBAN_TEST_DATA_DIR, 'netease-auth.json'), safeStorage);
    await auth.save('MUSIC_U=refresh-fixture');
    await session.defaultSession.protocol.handle('https', () => new Response('', { status: 404 }));
  });
  // Packaged startup can validate credentials before Playwright injects the fixture.
  // Seed real safeStorage once, then start the actual cached-startup check afresh.
  if (!credentialsPrimed) {
    credentialsPrimed = true;
    await app.evaluate(() => globalThis.refreshQA.release());
    await app.close(); app = undefined;
    await writeFile(path.join(profile, 'netease-metadata.json'), initialMetadata);
    return launch();
  }
  const page = await mainPage(app);
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('.mode-switch button:enabled');
  return page;
}
async function capture(name) {
  await (await mainPage(app)).waitForTimeout(250);
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    return (await win.webContents.capturePage()).toPNG().toString('base64');
  });
  await writeFile(path.join(output, `${name}.png`), Buffer.from(png, 'base64'));
}
try {
  await mkdir(output, { recursive: true }); await server.listen();
  let page = await launch();
  await page.getByText('缓存歌曲一', { exact: true }).waitFor();
  await app.evaluate(async () => {
    while (!globalThis.refreshQA.calls.includes('directory')) await new Promise(resolve => setTimeout(resolve, 30));
  });
  assert.equal(await app.evaluate(() => globalThis.refreshQA.blocked), true);
  assert.equal(await page.locator('.netease-tracks').isVisible(), true, 'cached content is interactive while startup network is blocked');
  await page.locator('.netease-tracks .track-title-name').first().click();
  const selectedBefore = await page.locator('.netease-tracks .selected-track').count();
  assert.equal(selectedBefore, 1);
  await capture('startup-cached');
  await page.getByRole('button', { name: '灵感模式', exact: true }).click();
  await page.getByRole('main', { name: '灵感模式', exact: true }).waitFor();
  await page.evaluate(() => {
    window.refreshUpdates = [];
    window.shengban.onNeteaseMetadataChanged(update => window.refreshUpdates.push(update));
  });
  await app.evaluate(() => globalThis.refreshQA.release());
  await page.waitForFunction(() => window.refreshUpdates.some(update => update.kind === 'playlist'));
  await page.waitForTimeout(200);
  assert.equal(await page.getByRole('main', { name: '灵感模式', exact: true }).isVisible(), true,
    'background metadata changes must not exit inspiration mode');
  await page.keyboard.press('Escape');
  await page.getByText('更新歌曲一', { exact: true }).waitFor();
  assert.equal(await page.locator('.netease-collection[aria-current="page"]').getAttribute('data-collection-id'), '99');
  assert.equal(await page.locator('.netease-tracks .selected-track').count(), selectedBefore, 'background update retains selection');
  assert.equal(await page.locator('.netease-tracks').isVisible(), true);
  assert.equal(await page.locator('.netease-collection').count(), 56, 'extra system playlist does not reject or truncate the directory');
  assert.deepEqual(await app.evaluate(() => globalThis.refreshQA.directoryOffsets), [0, 30], 'next offset follows requested page size, not actual response length');
  await capture('background-updated');
  const button = name => page.getByRole('button', { name, exact: true });
  await app.evaluate(() => { globalThis.refreshQA.fail = true; });
  await button('刷新网易云歌曲列表').click();
  await page.getByRole('alert').filter({ hasText: '网易云请求失败' }).waitFor();
  await page.getByText('更新歌曲一', { exact: true }).waitFor();
  assert.equal(await page.locator('.netease-tracks').isVisible(), true, 'failed refresh never clears rows');
  await app.evaluate(() => { globalThis.refreshQA.fail = false; });
  await button('设置').click();
  await page.getByRole('searchbox', { name: '搜索设置', exact: true }).fill('网易云 自动');
  const interval = page.getByRole('spinbutton', { name: '网易云歌单自动刷新间隔', exact: true });
  await page.waitForFunction(() => !document.querySelector('[aria-label="网易云歌单自动刷新间隔"]').disabled);
  assert.equal(await interval.inputValue(), '1');
  await interval.fill('12'); await interval.press('Enter');
  await page.waitForFunction(async () => await window.shengban.loadNeteaseRefreshMinutes() === 12);
  await capture('refresh-settings');
  await button('返回主页面').click();
  await app.close(); app = undefined;
  const saved = JSON.parse(await readFile(path.join(profile, 'netease-metadata.json'), 'utf8'));
  assert.equal(saved.entries.find(entry => entry.key === 'p:99:1').value.name, '更新后的歌单');
  assert.equal(saved.entries.find(entry => entry.key === 'd:1').value.items.length, 31);
  assert.equal(saved.entries.find(entry => entry.key === 'd:2').value.items.length, 25);
  page = await launch();
  await page.getByText('更新歌曲一', { exact: true }).waitFor();
  assert.equal(await page.locator('.netease-collection').count(), 56, 'the full directory is restored across processes');
  await page.waitForTimeout(2000);
  const calls = await app.evaluate(() => globalThis.refreshQA.calls);
  assert.ok(!calls.includes('directory') && !calls.includes('playlist'), 'fresh startup does not reload already-refreshed playlists');
  assert.equal(await page.evaluate(() => window.shengban.loadNeteaseRefreshMinutes()), 12);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged,
    checks: ['nonblocking cached startup', 'stale startup background refresh', 'selection/view/inspiration retained',
      '31+25 directory pages', 'offline rows retained', 'configurable interval', 'fresh cross-process cache skips network'], output }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ fixture: await app?.evaluate(() => ({ ...globalThis.refreshQA, release: undefined })),
    errors, cache: JSON.parse(await readFile(path.join(profile, 'netease-metadata.json'), 'utf8')) }, null, 2));
  if (app) await capture('failure');
  throw error;
} finally {
  await app?.close().catch(() => {}); await server.close();
}
