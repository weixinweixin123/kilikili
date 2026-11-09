import assert from 'node:assert/strict';

export async function verifyNeteaseVisibility({ app, page, capture, calls, media }) {
  const button = name => page.getByRole('button', { name, exact: true });
  const ids = () => page.locator('.netease-collection').evaluateAll(nodes => nodes.map(node => node.dataset.collectionId));
  const collection = id => page.locator(`.netease-collection[data-collection-id="${id}"]`);
  const checkbox = id => page.locator(`input[data-picker-id="${id}"]`);
  const picker = page.getByRole('region', { name: '管理网易云歌单', exact: true });
  const open = async () => {
    await button('管理显示的网易云歌单').click();
    await picker.waitFor();
    await button('保存').waitFor({ state: 'visible' });
    await page.waitForFunction(() => ![...document.querySelectorAll('.netease-picker-footer button')].at(-1)?.disabled);
  };
  await collection(99).click();
  await page.getByText('网易歌曲 1', { exact: true }).waitFor();
  const originalIds = await ids();
  const beforeDetails = await calls('playlist_detail'), beforeStreams = await calls('song_url_v1');
  await open();
  assert.equal(await checkbox(100).count(), 1, 'picker includes second-page playlist');
  assert.equal(await page.getByRole('checkbox').count(), 10);
  await page.getByRole('searchbox', { name: '搜索网易云歌单' }).fill('第二页');
  assert.equal(await page.getByRole('checkbox').count(), 1);
  await checkbox(100).uncheck();
  await page.keyboard.press('Escape');
  assert.equal(await picker.count(), 0);
  assert.deepEqual(await ids(), originalIds, 'Escape discards changes');
  assert.equal(await button('管理显示的网易云歌单').evaluate(node => node === document.activeElement), true);
  assert.equal(await page.evaluate(() => window.shengban.loadNeteaseVisibility('42')), null);
  assert.equal(await calls('playlist_detail'), beforeDetails, 'management never loads songs');
  assert.equal(await calls('song_url_v1'), beforeStreams, 'management never resolves audio');

  await open();
  await button('全不选').click();
  await checkbox(99).check();
  await page.getByRole('searchbox', { name: '搜索网易云歌单' }).fill('第二页');
  await checkbox(100).check();
  await button('保存').click();
  await picker.waitFor({ state: 'detached' });
  assert.deepEqual(await ids(), ['99', '100'], 'chosen playlists from all pages appear together');
  assert.deepEqual(await page.evaluate(() => window.shengban.loadNeteaseVisibility('42')), ['99', '100']);
  assert.equal(await button('网易云歌单下一页').count(), 0);

  // Play real fixture audio, then hide its playlist without touching the queue or source.
  await collection(99).click();
  await page.getByText('网易歌曲 1', { exact: true }).waitFor();
  await button('播放当前页').click();
  for (let attempt = 0; attempt < 100 && !(await media())?.time; attempt++) await page.waitForTimeout(100);
  const playing = await media();
  assert.ok(playing && !playing.paused && playing.time > 0);
  const details = await calls('playlist_detail'), streams = await calls('song_url_v1');
  await open();
  await checkbox(99).uncheck();
  await button('保存').click();
  await picker.waitFor({ state: 'detached' });
  assert.deepEqual(await ids(), ['100']);
  const after = await media();
  assert.equal(after.src, playing.src);
  assert.equal(after.paused, false);
  assert.ok(after.time >= playing.time);
  assert.equal(await calls('playlist_detail'), details);
  assert.equal(await calls('song_url_v1'), streams);
  assert.equal(await page.locator('.netease-page').getByText('网易歌曲 1', { exact: true }).count(), 1, 'hidden current view remains intact');

  await open();
  await button('全不选').click();
  await button('取消').click();
  assert.deepEqual(await ids(), ['100'], 'cancel leaves saved selection alone');
  await open();
  await button('全不选').click();
  await button('保存').click();
  await page.getByText('未选择显示的歌单', { exact: true }).waitFor();
  assert.deepEqual(await ids(), []);
  await button('刷新网易云账号').click();
  await page.waitForFunction(() => !document.querySelector('[aria-label="管理显示的网易云歌单"]').disabled);
  assert.deepEqual(await ids(), [], 'refresh does not turn an empty preference into show-all');
  await page.reload();
  await page.waitForSelector('.mode-switch button:enabled');
  await page.getByText('未选择显示的歌单', { exact: true }).waitFor();
  assert.deepEqual(await ids(), [], 'reload preserves explicitly empty selection');

  await open();
  await button('全选').click();
  assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 10);
  await button('全不选').click();
  await checkbox(100).check();
  await button('保存').click();
  await collection(100).waitFor();
  await app.evaluate(() => { globalThis.neteaseQA.extraPlaylist = true; });
  await button('刷新网易云账号').click();
  await collection(100).waitFor();
  assert.deepEqual(await ids(), ['100'], 'new remote playlists remain unselected');
  await open();
  assert.equal(await checkbox(109).isChecked(), false);
  await checkbox(99).check();
  await button('保存').click();
  await collection(99).waitFor();
  assert.deepEqual(await ids(), ['99', '100']);
  await collection(99).focus();
  await page.keyboard.press('Alt+ArrowRight');
  assert.deepEqual(await ids(), ['100', '99'], 'only visible entries are reordered');

  await app.evaluate(() => { globalThis.neteaseQA.account = 43; });
  await button('刷新网易云账号').click();
  await collection(99).waitFor();
  assert.equal((await ids()).length, 8, 'new account retains default display');
  await open();
  await button('全不选').click();
  await checkbox(102).check();
  await button('保存').click();
  await collection(102).waitFor();
  assert.deepEqual(await ids(), ['102']);
  await app.evaluate(() => { globalThis.neteaseQA.account = 42; });
  await button('刷新网易云账号').click();
  await collection(100).waitFor();
  assert.deepEqual(await ids(), ['100', '99'], 'returning account restores display and ordering');

  // An incomplete directory or failed save must not accidentally hide playlists.
  await app.evaluate(({ ipcMain }) => {
    const qa = globalThis.neteaseQA;
    qa.saveVisibility = ipcMain._invokeHandlers.get('netease:visibility:save');
    ipcMain.removeHandler('netease:visibility:save');
    ipcMain.handle('netease:visibility:save', () => { throw new Error('fixture: save failed'); });
  });
  await open();
  await button('全不选').click();
  await button('保存').click();
  await picker.getByRole('alert').filter({ hasText: 'fixture: save failed' }).waitFor();
  assert.deepEqual(await ids(), ['100', '99']);
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('netease:visibility:save');
    ipcMain.handle('netease:visibility:save', globalThis.neteaseQA.saveVisibility);
  });
  await button('取消').click();
  await app.evaluate(() => { globalThis.neteaseQA.playlistsFail = true; });
  await button('刷新网易云账号').click();
  await page.getByRole('alert').filter({ hasText: '网易云请求失败' }).waitFor();
  assert.equal(await button('管理显示的网易云歌单').isDisabled(), false,
    'failed refresh retains the complete cached directory and existing visibility controls');
  assert.deepEqual(await ids(), ['100', '99'], 'offline refresh must not hide the last usable sidebar');
  await app.evaluate(() => { globalThis.neteaseQA.playlistsFail = false; });
  await button('刷新网易云账号').click();
  await collection(100).waitFor();
  assert.deepEqual(await ids(), ['100', '99']);

  await open();
  await capture('playlist-picker-dark');
  await button('取消').click();
  await button('设置').click();
  await page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name: '浅色', exact: true }).click();
  await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1.3');
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  await button('返回主页面').click();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(600, 480);
  });
  await open();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(await picker.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return [...node.querySelectorAll('button,input')].every(control => {
      const box = control.getBoundingClientRect();
      return box.width > 0 && box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
    });
  }), true, 'controls fit at minimum window size and maximum zoom');
  for (const name of ['保存', '取消']) {
    assert.equal(await button(name).evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= document.querySelector('.transport').getBoundingClientRect().top;
    }), true, `${name} remains visible at minimum window size`);
  }
  await capture('playlist-picker-light-small-zoom');
  await button('取消').click();
  await button('设置').click();
  await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1');
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1');
  await button('返回主页面').click();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(1250, 820);
  });
  await page.reload();
  await page.waitForSelector('.mode-switch button:enabled');
  await collection(100).waitFor();
  assert.deepEqual(await ids(), ['100', '99']);
  await capture('playlist-visibility-saved');
}
