const { BrowserWindow, session, dialog } = require('electron');
const path = require('node:path');
const { createDouyinPlayer } = require('./douyin-player.cjs');
const { createDouyinCollections } = require('./douyin-collections.cjs');
const { createDouyinComments } = require('./douyin-comments.cjs');

async function setupDouyin({
  handle, send, mainWindow, douyin, webTheme, browser, ses, getBindings, isClosing, getSourceView,
}) {
  const douyinPlayer = createDouyinPlayer({ BrowserWindow, session: ses, douyin });
  let douyinWindow, managingDouyinAccount = false;
  const isDouyinAuthCookie = cookie => /(?:^|\.)douyin\.com$/.test(cookie.domain || '') &&
    /^(?:sessionid(?:_ss)?|sid_guard|sid_tt|uid_tt(?:_ss)?|sid_ucp_v1|ssid_ucp_v1|passport_auth_status(?:_ss)?)$/.test(cookie.name);
  const douyinCookies = async () => (await ses.cookies.get({ domain: 'douyin.com' })).filter(isDouyinAuthCookie);
  const douyinCollections = createDouyinCollections({ BrowserWindow, session: ses, cookies: douyinCookies });
  const douyinComments = createDouyinComments({ BrowserWindow, session: ses, douyin,
    fetchEmotes: (url, options) => ses.fetch(url, options) });
  handle('douyin:read-comments', input => douyinComments.get(input));
  const readDouyinAccountId = () => douyinCollections.accountId().catch(() => '');
  let douyinAccountId = await readDouyinAccountId();
  let douyinAccountTimer, douyinAccountRevision = 0, douyinRecheckBindings = false;
  function refreshDouyinAccount(recheckBindings = false) {
    if (recheckBindings) douyinCollections.invalidateDirectory();
    douyinRecheckBindings ||= recheckBindings;
    const revision = ++douyinAccountRevision;
    clearTimeout(douyinAccountTimer);
    douyinAccountTimer = setTimeout(async () => {
      const id = await readDouyinAccountId();
      if (isClosing() || revision !== douyinAccountRevision) return;
      const recheck = douyinRecheckBindings;
      douyinRecheckBindings = false;
      if (id === douyinAccountId && !recheck) return;
      douyinAccountId = id;
      send('douyin:account-changed');
      if (id) getBindings()?.requestProviderRefresh('douyin');
    }, 350);
  }
  const douyinAccountChanged = (_event, cookie, _cause, removed) => {
    if (!isDouyinAuthCookie(cookie) || !/^(?:sessionid|uid_tt)(?:_ss)?$/.test(cookie.name)) return;
    refreshDouyinAccount();
    const usingDouyin = (douyinWindow && !douyinWindow.isDestroyed() && douyinWindow.isVisible()) ||
      [getSourceView(), browser.active ? browser.view : undefined].some(view => {
        const contents = view?.webContents;
        return contents && !contents.isDestroyed() && douyin.isDouyinUrl(contents.getURL());
      });
    if (usingDouyin && !removed && douyinAccountId && /^sessionid(?:_ss)?$/.test(cookie.name)) {
      getBindings()?.retryFailedBindings('douyin');
    }
  };
  ses.cookies.on('changed', douyinAccountChanged);
  const douyinAccount = douyinCollections.account;
  async function openDouyinPage(url, manageAccount = false) {
    if (!douyin.isDouyinUrl(url)) throw new Error('无效的抖音页面');
    if (!douyinWindow || douyinWindow.isDestroyed()) {
      douyinWindow = new BrowserWindow({ parent: mainWindow, title: '抖音', width: 1140, height: 790, show: false,
        autoHideMenuBar: true, webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false } });
      webTheme.attach(douyinWindow);
      const wc = douyinWindow.webContents;
      douyinWindow.once('closed', () => {
        if (managingDouyinAccount) douyinCollections.invalidateSession();
        managingDouyinAccount = false;
        if (!isClosing()) refreshDouyinAccount(true);
      });
      wc.setAudioMuted(true);
      wc.setUserAgent(wc.getUserAgent().replace(/\s(?:Electron|shengban|kilikili)\/\S+/gi, ''));
      const intercept = (event, next) => { if (!douyin.isDouyinUrl(event.url || next)) event.preventDefault(); };
      wc.on('will-navigate', intercept);
      wc.on('will-redirect', intercept);
      wc.setWindowOpenHandler(({ url: next }) => {
        if (douyin.isDouyinUrl(next)) void wc.loadURL(next).catch(() => {});
        return { action: 'deny' };
      });
    }
    managingDouyinAccount ||= manageAccount;
    const window = douyinWindow;
    await window.loadURL(url);
    if (!window.isDestroyed()) { window.show(); window.focus(); }
  }
  async function openDouyinVideo(input) {
    const url = douyin.canonicalDouyinUrl(input);
    if (!url) throw new Error('无效的抖音视频');
    await openDouyinPage(url);
    return url;
  }
  handle('douyin:open-video', async input => { await openDouyinVideo(input); });
  handle('douyin:comments', async input => {
    const url = await openDouyinVideo(input);
    const wc = douyinWindow?.webContents;
    if (!wc || wc.isDestroyed() || douyin.canonicalDouyinUrl(wc.getURL()) !== url) return;
    await wc.executeJavaScript(`(async () => {
      const original = location.href;
      for (let attempt = 0; attempt < 24 && location.href === original; attempt++) {
        const heading = [...document.querySelectorAll('div,span,h2,h3')].find(element =>
          element.childElementCount === 0 && element.textContent.trim().startsWith('全部评论'));
        if (heading) { heading.scrollIntoView({ block: 'start' }); return; }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    })()`).catch(() => {});
  });
  handle('douyin:account', douyinAccount);
  handle('douyin:login', async () => { await openDouyinPage('https://www.douyin.com/user/self?showTab=favorite_collection', true); return douyinAccount(); });
  handle('douyin:logout', async () => {
    const answer = await dialog.showMessageBox(mainWindow, { type: 'question', title: '退出抖音账号',
      message: '确定退出本应用中的抖音账号？', buttons: ['取消', '退出登录'], defaultId: 0, cancelId: 0, noLink: true });
    if (answer.response !== 1) return null;
    douyinWindow?.close();
    for (const cookie of await douyinCookies()) {
      await ses.cookies.remove(`https://${cookie.domain.replace(/^\./, '')}${cookie.path || '/'}`, cookie.name);
    }
    await ses.cookies.flushStore();
    return douyinAccount();
  });

  function dispose() {
    clearTimeout(douyinAccountTimer);
    douyinCollections.dispose();
    douyinComments.dispose();
    ses.cookies.removeListener('changed', douyinAccountChanged);
  }

  return { douyinPlayer, douyinCollections, refreshDouyinAccount, dispose };
}

module.exports = { setupDouyin };
