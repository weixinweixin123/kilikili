// Run after npm run build, or set KILIKILI_ELECTRON_PATH to a packaged executable.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const packaged = process.env.KILIKILI_ELECTRON_PATH;
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-selection-'));
const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
delete env.ELECTRON_RUN_AS_NODE;
delete env.VITE_DEV_SERVER_URL;
const songUrl = i => 'https://y.qq.com/n/ryqq/songDetail/' + String(i).padStart(14, '0');
const errors = [];
let app;

async function start() {
  app = await _electron.launch({
    executablePath: packaged || require('electron'), cwd: path.resolve(import.meta.dirname, '..'), env,
    args: [...(packaged ? [] : ['.']), '--smoke-test', '--hidden', '--mute-audio', '--noerrdialogs',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  });
  const page = await mainPage(app);
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('.app.listen-mode .listen-backdrop').waitFor({ state: 'attached' });
  await app.evaluate(({ ipcMain, BrowserWindow }) => {
    const dir = { accountId: '42', items: [
      { id: '12345678', name: 'Fresh', count: 99, canManage: true },
      { id: '12345679', name: 'Earlier', count: 6, canManage: true },
      { id: '12345680', name: 'Hidden', count: 0, canManage: true },
    ] };
    const qa = globalThis.qqMoveTest = { order: [], edits: [], sorts: [] };
    const lists = ['91','92','93'].map(id => ({id, name:'Cloud '+id, cover:'', count:3, owner:'QA', creatorId:id==='93'?'44':'42', canManage:id!=='93'}));
    const handlers = {
      'netease:account': () => ({profile:{id:'42',name:'QA',avatar:''}}),
      'netease:visibility:load': () => ['91','92','93'],
      'netease:playlists': () => ({page:1, hasMore:false, items:lists}),
      'netease:playlist': (_,id) => ({...lists.find(item=>item.id===id),page:1,total:3,hasMore:false,
        tracks:[1,2,3].map(i=>({url:'kilikili-netease:'+i,kind:'netease',title:'Cloud song '+i,artist:'QA',duration:90,cover:''}))}),
      'netease:playlist-move-tracks': (_,input) => {qa.edits.push(input); return {};},
      'library:open-song-page': (_,url) => {qa.opened=url;},
      'audio-download:start': (_,input) => {qa.downloaded=input.url; return {canceled:false};},
      'qqmusic:account': (_, details) => ({ profile: details ? { id: '42', name: '测试昵称', avatar: './assets/kilikili-modes.svg' } : { id: '42' } }),
      'qqmusic:directory': () => dir,
      'qqmusic:preferences': () => ({ selected: ['12345678', '12345679'], order: qa.order }),
      'qqmusic:save-preference': (_, field, account, order) => {
        if (field !== 'qqMusicOrder' || account !== '42') throw Error('Unexpected preference');
        qa.order = order;
        return order;
      },
      'qqmusic:change-tracks': (_, input) => { qa.edits.push(input); return {}; },
      'qqmusic:reorder-tracks': (_, input) => { qa.sorts.push(input); return {}; },
      'qqmusic:account-playlist': (_, account, id, force) => {
        if (account !== '42') throw Error('Unexpected account');
        const entry = dir.items.find(item => item.id === id);
        const partial = id === '12345678' && !force;
        const tracks = Array.from({ length: partial ? 98 : entry.count }, (_, i) => ({
          kind: 'qqmusic', url: 'https://y.qq.com/n/ryqq/songDetail/' + String(i + 1).padStart(14, '0'),
          title: 'Example ' + (i + 1), artist: 'Example', duration: 180 + i,
        }));
        return { id: 'qqmusic-' + id, name: entry.name, partial, tracks };
      },
    };
    for (const [key, handler] of Object.entries(handlers)) {
      ipcMain.removeHandler(key);
      ipcMain.handle(key, handler);
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isVisible()) throw Error('Test windows must stay hidden');
      if (!win.webContents.getURL().endsWith('#taskbar-popup')) win.webContents.send('qqmusic:directory-changed', dir);
    }
  });
  // Start the renderer with fixture handlers already installed. A late real
  // startup directory result can otherwise replace the simulated account.
  await page.reload();
  await page.locator('[data-collection-id="12345678"]').waitFor();
  return page;
}

try {
  await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
    version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'favorites',
  }));
  const tracks = [100,101,102].map(id => ({url: 'https://www.bilibili.com/video/av'+id+'/', title:'Local '+id, artist:'test'}));
  await writeFile(path.join(profile,'library.json'), JSON.stringify({version:1, playlists:[
    {id:'favorites',name:'我喜欢的',tracks}, {id:'custom',name:'目标',tracks:[tracks[0]]}],trash:[]}));
  const page = await start();
  page.setDefaultTimeout(7000);
  const fixture = () => app.evaluate(() => globalThis.qqMoveTest);
  const bar = page.locator('.playlist-page:visible .track-selection-bar');
  const rows = page.locator('.playlist-page:visible tr[data-track-url]');
  const modal = page.getByRole('dialog');
  const action = i => bar.locator('button').nth(i);
  const check = async (readonly = false) => {
    await rows.first().locator('.track-title-name').click();
    await bar.waitFor();
    const state = await bar.locator('button').evaluateAll(buttons => buttons.map(b => [b.querySelector('svg').getAttribute('class'),b.disabled,b.title]));
    console.log(state);
    assert.equal(state.length,6);
    ['check-check','download','list-plus','move-right','trash','lucide-x'].forEach((icon,i) => {
      assert.ok(state[i][0].includes(icon));
      assert.equal(state[i][1],readonly && (i===3||i===4));
      assert.ok(state[i][2]);
    });
    assert.ok(await bar.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
  };
  await page.setViewportSize({width:700,height:720});
  await check();
  await action(1).click();
  await page.waitForFunction(()=>document.querySelector('.track-selection-bar button[aria-label="下载所选歌曲"]')?.disabled);
  assert.equal((await fixture()).downloaded,tracks[0].url);
  await action(2).click();
  await modal.locator('select').waitFor();
  await modal.getByText('取消').click();
  await action(0).click();
  await bar.getByText('已选 3 首').waitFor();
  await action(3).click();
  assert.equal(await modal.locator('option').count(),1);
  await modal.getByRole('button',{name:'确定',exact:true}).click();
  await modal.waitFor({state:'hidden'});
  await bar.waitFor({state:'hidden'});
  const lib = await page.evaluate(()=>window.shengban.loadLibraryState());
  assert.equal(lib.library.playlists[0].tracks.length,0);
  assert.equal(lib.library.playlists[1].tracks.length,3);
  assert.equal(lib.library.trash.length,0);
  for (const [id,song] of [['91','kilikili-netease:1'],['12345678',songUrl(1)],['93',null]]) {
    await page.locator('[data-collection-id="'+id+'"]').click();
    await page.getByRole('heading',{name:id==='12345678'?'Fresh':'Cloud '+id,exact:true}).waitFor();
    await check(!song);
    if(!song) break;
    await action(1).click();
    await modal.getByRole('button',{name:/^打开/}).click();
    assert.equal((await fixture()).opened,song);
    await modal.getByRole('button',{name:'关闭下载窗口'}).click();
    await action(4).click();
    await modal.getByText('取消').click();
    await action(3).click();
    await modal.locator('select:enabled').waitFor();
    await modal.getByRole('button',{name:'确定',exact:true}).click();
    await modal.waitFor({state:'hidden'});
    assert.deepEqual((await fixture()).edits.at(-1).urls,[song]);
  }
  await action(5).click();
  await bar.waitFor({state:'hidden'});
  assert.deepEqual(errors,[]);
  console.log('Passed local, NetEase, QQ, read-only selection and compact layout');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 4 });
}
