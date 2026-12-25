import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/comments${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-comments-'));
const tracks = [170001, 170002, 170003].map((aid, index) => ({
  url: `https://www.bilibili.com/video/av${aid}/`, title: ['夜航', '晴天', '漫长的旅途与不会停下的音乐'][index],
  artist: '测试歌手', duration: 180, customTitle: true, customArtist: true,
  cover: 'https://i0.hdslb.com/comments-qa.png',
}));
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1,
  playlists: [{ id: 'favorites', name: '我喜欢的', tracks: [...tracks,
    { url: 'kilikili-local:comments', kind: 'local', localPath: 'C:\\QA\\local.wav', title: '本地歌曲' }] }], trash: [] }));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({ version: 1, mode: 'listen',
  listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'single', queue: null }));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5207,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env,
  });
  const page = await mainPage(app);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/comments-qa.png', route => route.fulfill({ contentType: 'image/png', path: path.join(root, 'assets/kilikili.png') }));
  await page.waitForSelector('.mode-switch button:enabled');
  // Exercise the real IPC/service/session before swapping only comment responses for deterministic UI cases.
  const skipLive = process.env.KILIKILI_SKIP_LIVE_COMMENTS === '1';
  const live = skipLive ? { skipped: 'Explicit offline UI regression; live Bilibili may be rate-limited' } : await page.evaluate(async () => {
    const bridge = window.shengban, url = 'https://www.bilibili.com/video/av170001/';
    const hot = await bridge.videoComments({ url, sort: 'hot', page: 1 });
    const latest = await bridge.videoComments({ url, sort: 'new', page: 1 });
    const next = await bridge.videoComments({ url, sort: 'new', page: 2, cursor: latest.nextCursor });
    const root = hot.items.find(item => item.replyCount > 0);
    const replies = root ? await bridge.videoComments({ url, root: root.id, sort: 'hot', page: 1 }) : null;
    return { hot: hot.items.length, latest: latest.items.length, next: next.items.length,
      hotTime: hot.items[0]?.created, latestTime: latest.items[0]?.created, replies: replies?.items.length || 0 };
  });
  if (!skipLive) {
    assert.ok(live.hot > 0 && live.latest > 0 && live.next > 0 && live.replies > 0);
    assert.ok(live.latestTime > live.hotTime, 'latest really is chronological, not legacy hot results');
  }
  await app.evaluate(({ ipcMain, BrowserWindow }) => {
    globalThis.commentsQA = { requests: [], mode: 'normal', waiting: null };
    ipcMain.removeHandler('library:metadata');
    ipcMain.handle('library:metadata', () => null);
    ipcMain.removeHandler('video:comments');
    ipcMain.handle('video:comments', async (_event, input) => {
      const qa = globalThis.commentsQA;
      qa.requests.push(input);
      if (qa.mode === 'hold' && !input.root) {
        await new Promise(resolve => { qa.waiting = resolve; });
      }
      if (qa.mode === 'error') throw new Error('B站暂时限制了评论请求，请稍后重试');
      const item = (id, author, message) => ({
        id, author, message, avatar: 'https://i0.hdslb.com/comments-qa.png', likes: 128,
        created: 1780000000, replyCount: 0, replies: [], pinned: false,
        emotes: [{ text: '[喜欢]', url: 'https://i0.hdslb.com/comments-qa.png' }],
      });
      const root = item('9007199254740993123', '夏日来信', '这首歌的前奏一响，就想起了那个夏天。[喜欢]\n戴上耳机，慢慢听。');
      root.pinned = true; root.replyCount = 23;
      root.replies = [item('2', '晚风', '同感，听了好多遍。')];
      const items = qa.mode === 'empty' ? [] : input.root ? [item('3', '远方的朋友', '展开后的回复')]
        : input.page > 1 ? [item('4', '另一页', '第二页评论')]
        : [root, item('5', '听歌的人', input.sort === 'new' ? '刚刚发布的评论' : '路过的朋友，今天也要开心。'),
          item('6', '很长的用户名字也应该能够正确换行显示', '很长的一段文字'.repeat(25)),
          item('7', '安全测试', '<script>window.commentsUnsafe=true</script>')];
      return { items, total: qa.mode === 'empty' ? 0 : 64, page: input.page,
        hasMore: qa.mode !== 'empty' && input.page === 1, nextCursor: input.page === 1 ? 271 : 0 };
    });
    BrowserWindow.getAllWindows().find(win => win.isVisible()).setContentSize(1440, 900);
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const panel = page.getByRole('complementary', { name: 'B站评论', exact: true });
  const rowMenu = async title => { await button(`歌曲操作：${title}`).click(); };
  const openRow = async title => { await rowMenu(title); await page.getByRole('menuitem', { name: '查看B站评论', exact: true }).click(); await panel.waitFor(); };
  await button('听歌').click();
  await button('设置').click();
  await page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name: '浅色', exact: true }).click();
  await button('返回主页面').click();
  await openRow('夜航');
  await panel.getByText('夏日来信', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.commentsUnsafe), undefined, 'comment text is not HTML');
  await page.screenshot({ path: path.join(output, 'comments-light.png'), scale: 'css' });
  await panel.getByRole('button', { name: '最新', exact: true }).click();
  await panel.getByText('刚刚发布的评论', { exact: true }).waitFor();
  await button('下一页评论').click();
  await panel.getByText('第二页评论', { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.commentsQA.requests.at(-1))).cursor, 271);
  await button('上一页评论').click();
  await panel.getByRole('button', { name: '查看全部 23 条回复', exact: true }).click();
  await panel.getByText('展开后的回复', { exact: true }).waitFor();
  await button('下一页回复').click();
  await page.waitForFunction(() => document.querySelector('.comment-pagination')?.textContent.includes('第 2 页'));
  await panel.getByRole('button', { name: '收起回复', exact: true }).click();
  await button('刷新评论').click();
  await panel.getByText('刚刚发布的评论', { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.commentsQA.requests.at(-1))).refresh, true);
  await app.evaluate(() => { globalThis.commentsQA.mode = 'error'; });
  await button('刷新评论').click();
  await panel.getByRole('alert').waitFor();
  await app.evaluate(() => { globalThis.commentsQA.mode = 'empty'; });
  await panel.getByRole('button', { name: '重新加载', exact: true }).click();
  await panel.getByText('暂无评论', { exact: true }).waitFor();
  await app.evaluate(() => { globalThis.commentsQA.mode = 'normal'; });
  await button('刷新评论').click();
  await panel.getByText('夏日来信', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  await rowMenu('本地歌曲');
  assert.equal(await page.getByRole('menuitem', { name: '查看B站评论', exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  // A slow old song response must not replace the newly selected song.
  await app.evaluate(() => { globalThis.commentsQA.mode = 'hold'; });
  await openRow('夜航');
  await panel.getByRole('status').waitFor();
  await app.evaluate(() => { globalThis.commentsQA.mode = 'normal'; });
  await openRow('晴天');
  await panel.getByText('夏日来信', { exact: true }).waitFor();
  await app.evaluate(() => globalThis.commentsQA.waiting());
  assert.equal(await panel.locator('.comments-context > strong').textContent(), '晴天');
  await button('播放队列').click();
  await panel.waitFor({ state: 'hidden' });
  await page.getByRole('complementary', { name: '当前播放队列', exact: true }).waitFor();
  await button('关闭播放队列').click();
  await openRow('夜航');
  await button('设置').click();
  await panel.waitFor({ state: 'hidden' });
  await page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name: '深色', exact: true }).click();
  await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1.3');
  await button('返回主页面').click();
  await openRow('漫长的旅途与不会停下的音乐');
  await panel.getByText('夏日来信', { exact: true }).waitFor();
  await page.screenshot({ path: path.join(output, 'comments-dark-large-font.png'), scale: 'css' });
  const checkLayout = () => page.evaluate(() => {
    const panel = document.querySelector('.comments-panel'), rect = panel.getBoundingClientRect();
    assertFits(panel);
    for (const node of panel.querySelectorAll('button, .comment-message, .comment-author')) assertFits(node);
    function assertFits(node) {
      const bounds = node.getBoundingClientRect();
      if (bounds.width && (bounds.left < rect.left - 1 || bounds.right > innerWidth + 1)) throw new Error(`overflow: ${node.className}`);
    }
    const modes = document.querySelector('.display-modes').getBoundingClientRect();
    const controls = document.querySelector('.playback-buttons').getBoundingClientRect();
    if (modes.left < controls.right - 1 && controls.left < modes.right - 1 &&
        modes.top < controls.bottom - 1 && controls.top < modes.bottom - 1) throw new Error('footer controls overlap');
    return { width: rect.width, scrolls: panel.querySelector('.comments-list').scrollHeight > panel.querySelector('.comments-list').clientHeight };
  });
  assert.ok((await checkLayout()).width > 300);
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
    win.setContentSize(600, 480); win.setPosition(0, 0);
  });
  await page.waitForTimeout(300);
  assert.equal((await checkLayout()).scrolls, true);
  assert.equal(await page.locator('.listen-workspace').isVisible(), false);
  await page.screenshot({ path: path.join(output, 'comments-minimum.png'), scale: 'css' });
  await button('关闭评论').click();
  await button('灵感模式').click();
  assert.equal(await panel.count(), 0);
  await page.keyboard.press('Escape');
  if (!packaged) {
    // Use the existing audio fixture to verify source identity/time survive the sidebar.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.isVisible()).setContentSize(1440, 900));
    await button('播放第 1 首歌曲').click();
    await button('暂停').waitFor();
    const sourceState = () => app.evaluate(async ({ webContents }) => {
      const source = webContents.getAllWebContents().find(wc => wc.getURL().includes('/test-source.html'));
      return source.executeJavaScript(`({ id: performance.timeOrigin, time: document.querySelector('audio').currentTime, paused: document.querySelector('audio').paused })`);
    });
    const before = await sourceState();
    await button('B站评论').click();
    await panel.getByText('夏日来信', { exact: true }).waitFor();
    let after = await sourceState();
    const progressDeadline = Date.now() + 4000;
    while (after.time <= before.time && Date.now() < progressDeadline) {
      await page.waitForTimeout(100);
      after = await sourceState();
    }
    assert.equal(after.id, before.id);
    assert.equal(after.paused, false);
    assert.ok(after.time > before.time, JSON.stringify({ before, after }));
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
      win.setContentSize(600, 480); win.setPosition(0, 0);
    });
    await page.waitForTimeout(300);
    await checkLayout();
    await page.screenshot({ path: path.join(output, 'comments-minimum-playing.png'), scale: 'css' });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.isVisible()).setContentSize(1440, 900));
    await button('下一首').click();
    await page.waitForFunction(() => document.querySelector('.comments-context > strong')?.textContent === '晴天');
    assert.equal(await panel.getByText('夏日来信', { exact: true }).count(), 1);
    await button('关闭评论').click();
    await button('K歌').click();
    await page.getByRole('textbox', { name: '搜索B站伴奏', exact: true }).fill(tracks[0].url);
    await button('搜索').click();
    await page.waitForFunction(() => !document.querySelector('.search-submit').disabled);
    await button('B站评论').click();
    await panel.getByText('夏日来信', { exact: true }).waitFor();
    assert.equal(await page.locator('.app').evaluate(node => node.classList.contains('comments-open')), true);
    const bounds = await page.locator('.stage').first().boundingBox();
    const comments = await panel.boundingBox();
    assert.ok(bounds.x + bounds.width <= comments.x + 1, 'native video stage is beside, not beneath, comments');
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
      win.setContentSize(600, 480); win.setPosition(0, 0);
    });
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.video-workspace').isVisible(), false);
    await checkLayout();
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, live, checks: [
    ...(!skipLive ? ['live authenticated IPC comments and chronological sorting', 'live nested replies and next cursor'] : []),
    'row actions and local exclusion', 'read-only text safety', 'hot/latest and pagination',
    'nested replies', 'refresh, restriction and empty states', 'stale response protection',
    'queue/settings/inspiration exclusivity', 'dark/light and minimum-window fit at 130% font',
    ...(!packaged ? ['playback continuity', 'current comments follow next song', 'karaoke sidebar native view geometry'] : []),
  ], output }, null, 2));
} catch (error) {
  if (app) await (await app.firstWindow()).screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
