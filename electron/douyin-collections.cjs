const { setTimeout: wait } = require('node:timers/promises');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const library = import('../shared/library.mjs');
const bindings = import('../shared/playlist-bindings.mjs');
const douyin = import('../shared/douyin.mjs');

const origin = 'https://www.douyin.com';
const profile = origin + '/user/self?from_tab_name=main&showTab=favorite_collection';
const accountProfileUrl = origin + '/aweme/v1/web/user/profile/self/?aid=6383&device_platform=webapp';
const paths = {
  folders: '/aweme/v1/web/collects/list/',
  favorites: '/aweme/v1/web/aweme/listcollection/',
  videos: '/aweme/v1/web/collects/video/list/',
};
const MAX_COLLECTION_PAGES = 500;
const COLLECTION_IDLE_MS = 30_000;
const COLLECTION_MAX_MS = 360_000;
const EMPTY_FOLDER_GRACE_MS = 3_000;
const COLLECTION_RATE_LIMIT = '抖音收藏夹请求过于频繁，请稍后重试';
const COLLECTION_LOGIN_EXPIRED = '抖音登录已失效，请在应用内重新登录';
const pageCursor = value => /^\d{1,25}$/.test(value ?? '');
const collectionId = value => /^[1-9]\d{9,24}$/.test(value ?? '') ? String(value) : '';

function requiresLogin(body) {
  return body?.status_code !== 0 && typeof body?.status_msg === 'string' && /未登录|登录(?:状态)?已过期|登录(?:状态)?已失效/.test(body.status_msg);
}

function readCollectionPage(body, field) {
  if (body?.status_code !== 0 || ![0, 1, true, false].includes(body?.has_more)) {
    throw new Error('抖音收藏夹暂不可用，请检查登录状态后重试');
  }
  const rows = body[field];
  if (!Array.isArray(rows) && !(rows === null && !body.has_more)) throw new Error('抖音收藏夹返回数据异常');
  return { rows: rows ?? [], more: Boolean(body.has_more), cursor: String(body.cursor ?? body.max_cursor ?? '') };
}

function parseResponse(data) {
  return JSON.parse(data.base64Encoded ? Buffer.from(data.body, 'base64').toString('utf8') : data.body,
    (key, value, context) => ['collects_id', 'aweme_id', 'cursor', 'max_cursor'].includes(key) &&
      typeof value === 'number' ? context.source : value);
}

const selectFolder = `((name, index) => {
  const elements = document.querySelectorAll('a,button,[role=button],li,span,div');
  const matches = new Set();
  for (const label of elements) {
    if (label.childElementCount === 0 && label.textContent.trim() === name && label.getClientRects().length > 0) {
      matches.add(label.closest('a,button,[role=button],li') || label);
    }
  }
  const candidate = [...matches][index];
  if (!candidate) return false;
  candidate.click();
  return true;
})`;
const advancePage = `(() => {
  const links = [...document.querySelectorAll('a[href*="/video/"], a[href*="modal_id="]')];
  links.at(-1)?.scrollIntoView({ block: 'end' });
  const main = document.querySelector('main') || document.body;
  for (const element of [document.scrollingElement, main, ...main.querySelectorAll('div,section')]) {
    if (!element || element.scrollHeight <= element.clientHeight + 32) continue;
    if (element === document.scrollingElement || /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)) {
      element.scrollTop = element.scrollHeight;
    }
  }
})()`;

function createDouyinCollections({ BrowserWindow, session, cookies }) {
  const windows = new Set();
  const pendingReads = new Map();
  const accountCookies = new Map();
  let disposed = false;
  let accountChange = new AbortController();
  function invalidateSession() {
    accountChange.abort(new Error('抖音账号已变化，请重新刷新'));
    accountChange = new AbortController();
    pendingReads.clear();
  }
  function readOnce(source, read) {
    const existing = pendingReads.get(source);
    if (existing) return existing;
    const task = read().finally(() => {
      if (pendingReads.get(source) === task) pendingReads.delete(source);
    });
    pendingReads.set(source, task);
    return task;
  }
  function accountCookieChanged(_event, cookie, cause, removed) {
    if (!/(?:^|\.)douyin\.com$/.test(cookie.domain || '')) return;
    // Chromium reports an overwrite as removal of the old cookie followed by insertion of its replacement.
    if (removed && cause === 'overwrite') return;
    if (/^uid_tt(?:_ss)?$/.test(cookie.name)) {
      if (!removed && cookie.value && cookie.value === accountCookies.get(cookie.name)) return;
      if (removed || !cookie.value) accountCookies.delete(cookie.name);
      else accountCookies.set(cookie.name, cookie.value);
      invalidateSession();
    } else if (removed && /^sessionid(?:_ss)?$/.test(cookie.name)) {
      invalidateSession();
    }
  }
  session.cookies.on('changed', accountCookieChanged);
  async function accountId() {
    const signal = accountChange.signal;
    const values = await cookies();
    signal.throwIfAborted();
    accountCookies.clear();
    for (const name of ['uid_tt', 'uid_tt_ss']) {
      const value = values.find(cookie => cookie.name === name)?.value;
      if (value !== undefined) accountCookies.set(name, value);
    }
    const id = accountCookies.get('uid_tt') ?? accountCookies.get('uid_tt_ss');
    if (!id || !values.some(cookie => /^sessionid(?:_ss)?$/.test(cookie.name) && cookie.value)) {
      throw new Error('请先在设置中的账号控制登录抖音');
    }
    return createHash('sha256').update(id).digest('hex').slice(0, 24);
  }

  async function guardDirectoryAccount(expectedId) {
    const signal = accountChange.signal;
    const currentId = await accountId().catch(() => '');
    if (!currentId || currentId !== expectedId) throw new Error('抖音账号已变化，请重新刷新');
    const assertCurrent = () => {
      signal.throwIfAborted();
      if (disposed) throw new Error('应用正在关闭');
    };
    assertCurrent();
    return assertCurrent;
  }

  async function account() {
    const signal = accountChange.signal;
    const id = await accountId().catch(() => '');
    signal.throwIfAborted();
    if (!id) return { profile: null };
    let name = '已登录抖音', avatar = '', signedOut = false;
    try {
      const response = await session.fetch(accountProfileUrl, {
        credentials: 'include', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]), headers: { Referer: profile },
      });
      signedOut = response.status === 401;
      if (response.ok) {
        const body = await response.json();
        signedOut = requiresLogin(body);
        const { status_code, user } = body;
        if (status_code === 0 && user) {
          if (typeof user.nickname === 'string') {
            name = user.nickname.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100) || name;
          }
          const { douyinCover } = await douyin;
          for (const field of [user.avatar_thumb, user.avatar_medium, user.avatar_larger]) {
            if (!Array.isArray(field?.url_list)) continue;
            avatar = field.url_list.map(douyinCover).find(Boolean) || '';
            if (avatar) break;
          }
        }
      }
    } catch { /* The collection session can still be usable when profile details fail. */ }
    signal.throwIfAborted();
    if (disposed || id !== await accountId().catch(() => '')) throw new Error('抖音账号已变化，请重新刷新');
    signal.throwIfAborted();
    return { profile: signedOut ? null : { id, name, avatar } };
  }

  async function readInBrowser(collect, expectedAccount) {
    const { incompleteBindingCollection } = await bindings;
    const accountSignal = accountChange.signal;
    const isCurrent = () => !disposed && !accountSignal.aborted;
    const account = await accountId();
    accountSignal.throwIfAborted();
    if (expectedAccount && expectedAccount !== account) throw new Error('请登录绑定时使用的抖音账号');
    if (disposed) throw new Error('应用正在关闭');
    const window = new BrowserWindow({ show: false, webPreferences: { session, sandbox: true,
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const idle = new AbortController();
    let idleTimer = setTimeout(() => idle.abort(), COLLECTION_IDLE_MS);
    const signal = AbortSignal.any([accountSignal, idle.signal, AbortSignal.timeout(COLLECTION_MAX_MS)]);
    const markProgress = () => {
      signal.throwIfAborted();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => idle.abort(), COLLECTION_IDLE_MS);
    };
    windows.add(window);
    const wc = window.webContents;
    const debug = wc.debugger;
    const requests = new Map();
    const responses = [];
    const requestedFolders = new Set();
    const close = () => { if (!window.isDestroyed()) window.destroy(); };
    signal.addEventListener('abort', close, { once: true });
    async function openProfile() {
      const ready = new AbortController();
      try {
        // Collection requests can finish while unrelated page assets are still loading.
        await Promise.race([
          once(wc, 'dom-ready', { signal: AbortSignal.any([signal, ready.signal]) }),
          Promise.resolve().then(() => wc.loadURL(profile)),
        ]);
      } finally {
        ready.abort();
      }
    }
    const intercept = (event, next) => {
      try { if (new URL(event.url || next).origin === origin) return; } catch { /* Invalid URL. */ }
      event.preventDefault();
    };
    wc.on('will-navigate', intercept);
    wc.on('will-redirect', intercept);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.setAudioMuted(true);
    function noteFolderRequest(url) {
      if (url.origin !== origin || url.pathname !== paths.videos ||
          (url.searchParams.get('cursor') ?? url.searchParams.get('max_cursor') ?? '0') !== '0') return;
      const id = collectionId(url.searchParams.get('collects_id'));
      if (id) requestedFolders.add(id);
    }
    function receive(_event, method, data) {
      if (method === 'Network.requestWillBeSent') {
        noteFolderRequest(new URL(data.request.url));
      } else if (method === 'Network.responseReceived') {
        const url = new URL(data.response.url);
        if (url.origin === origin && Object.values(paths).includes(url.pathname)) {
          noteFolderRequest(url);
          const cursor = url.searchParams.get('cursor') ?? url.searchParams.get('max_cursor') ?? '0';
          if (pageCursor(cursor)) {
            const item = {
              path: url.pathname, folder: url.searchParams.get('collects_id'), cursor, status: data.response.status,
            };
            if (item.status !== 200) responses.push({ ...item, body: null });
            else requests.set(data.requestId, item);
          }
        }
      } else if (method === 'Network.loadingFinished' && requests.has(data.requestId)) {
        const item = requests.get(data.requestId);
        requests.delete(data.requestId);
        const body = debug.sendCommand('Network.getResponseBody', { requestId: data.requestId })
          .then(parseResponse)
          .catch(() => null);
        responses.push({ ...item, body });
      } else if (method === 'Network.loadingFailed') requests.delete(data.requestId);
    }
    async function read(path, field, { from = 0, folder, otherFolders, maySelectEmpty, select, expectedCount } = {}) {
      const rows = [], cursors = new Set(['0']), seenIds = new Set();
      let cursor = '0';
      let rawCount = 0;
      let selectedFrom;
      let selectedAt;
      let otherFolderSeen = false;
      let failure;
      while (!signal.aborted) {
        const response = responses.find((item, index) => index >= from && item.path === path && !item.rejected &&
          item.cursor === cursor && (!folder || item.folder === folder));
        if (response) {
          if (response.status === 401) throw new Error(COLLECTION_LOGIN_EXPIRED);
          if (response.status === 429) {
            response.rejected = true;
            failure = new Error(COLLECTION_RATE_LIMIT);
            continue;
          }
          if (response.status !== 200) {
            response.rejected = true;
            failure ??= Object.assign(new Error('抖音收藏夹服务暂不可用，请稍后重试'), { httpStatus: response.status });
            continue;
          }
          const body = await response.body;
          if (requiresLogin(body)) throw new Error(COLLECTION_LOGIN_EXPIRED);
          let page;
          try { page = readCollectionPage(body, field); }
          catch (error) {
            // The official page can retry the same cursor after a temporary error.
            response.rejected = true;
            failure ??= error;
            continue;
          }
          failure = undefined;
          // An empty final page is only usable when the directory confirms the video count.
          const confirmedEnd = folder && expectedCount > 0 && seenIds.size === expectedCount;
          if (!page.rows.length && (page.more || cursor !== '0' && !confirmedEnd)) {
            throw incompleteBindingCollection('抖音收藏夹未完整读取，请稍后重试');
          }
          rawCount += page.rows.length;
          if (rawCount > 10000) throw new Error('抖音收藏夹超过 10000 项');
          const before = rows.length;
          const idsBefore = seenIds.size;
          for (const item of page.rows) {
            const id = collectionId(field === 'collects_list' ? item?.collects_id : (item?.aweme_info ?? item)?.aweme_id);
            if (id && seenIds.has(id)) continue;
            if (id) seenIds.add(id);
            rows.push(item);
          }
          if (page.rows.length && rows.length === before) throw incompleteBindingCollection('抖音收藏夹分页没有新内容，请稍后重试');
          markProgress();
          if (!page.more) {
            // The directory count can lag behind the folder's live contents.
            if (expectedCount !== undefined && rows.length < expectedCount && seenIds.size === idsBefore) {
              throw incompleteBindingCollection('抖音收藏夹未完整读取，请稍后重试');
            }
            return rows;
          }
          if (!pageCursor(page.cursor) || cursors.has(page.cursor)) {
            throw incompleteBindingCollection('抖音收藏夹未完整读取，请稍后重试');
          }
          if (cursors.size >= MAX_COLLECTION_PAGES) throw new Error('抖音收藏夹分页过多');
          cursors.add(page.cursor);
          cursor = page.cursor;
          continue;
        }
        if (!failure && !requestedFolders.has(folder) && selectedFrom !== undefined && otherFolders?.size && responses.some((item, index) =>
          index >= selectedFrom && item.path === path && item.cursor === '0' && item.status === 200 && otherFolders.has(item.folder))) {
          // Give the requested response priority if both pages are in flight.
          if (otherFolderSeen) return null;
          otherFolderSeen = true;
        }
        if ((expectedCount === 0 || maySelectEmpty) && selectedAt !== undefined && !requestedFolders.has(folder) &&
            Date.now() - selectedAt >= EMPTY_FOLDER_GRACE_MS) {
          // Some empty folders render without making a video request.
          return otherFolders.size ? null : [];
        }
        try {
          if (select && selectedFrom === undefined) {
            const beforeSelect = responses.length;
            if (await select()) {
              selectedFrom = beforeSelect;
              selectedAt = Date.now();
              markProgress();
              continue;
            }
            await wc.executeJavaScript(advancePage);
          } else if (rows.length || !select) await wc.executeJavaScript(advancePage);
          await wait(600, undefined, { signal });
        } catch (error) {
          throw signal.aborted ? failure ?? signal.reason : error;
        }
      }
      throw failure ?? signal.reason;
    }
    try {
      // Electron needs a committed renderer before Network.enable can complete.
      await wc.loadURL('about:blank');
      debug.attach('1.3');
      debug.on('message', receive);
      await debug.sendCommand('Network.enable');
      await debug.sendCommand('Network.setCacheDisabled', { cacheDisabled: true });
      await openProfile();
      const result = await collect({ account, isCurrent, read, wc, responses, openProfile });
      if (account !== await accountId() || !isCurrent()) throw new Error('抖音账号已变化，请重新刷新');
      signal.throwIfAborted();
      return result;
    } catch (error) {
      accountSignal.throwIfAborted();
      if (signal.aborted && (error === signal.reason || error?.name === 'AbortError')) {
        throw Object.assign(new Error('抖音收藏夹读取超时，请在抖音页面确认登录状态后重试'), { code: 'ETIMEDOUT' });
      }
      throw error;
    } finally {
      clearTimeout(idleTimer);
      debug.removeListener('message', receive);
      signal.removeEventListener('abort', close);
      windows.delete(window);
      close();
    }
  }
  const folders = async read => {
    const rows = await read(paths.folders, 'collects_list');
    const distinct = new Map();
    for (const row of rows) {
      const id = String(row?.collects_id ?? '');
      const name = String(row?.collects_name || '').trim().slice(0, 100);
      if (!collectionId(id) || !name) continue;
      const total = row.collects_total ?? row.total_number;
      const numeric = typeof total === 'number' || typeof total === 'string' && /^\d+$/.test(total);
      const count = numeric ? Number(total) : NaN;
      distinct.set(id, { id, name, ...(Number.isSafeInteger(count) && count >= 0 ? { count } : {}) });
    }
    return [...distinct.values()];
  };
  const favoritesId = account => 'favorites-' + account;
  return {
    account,
    accountId,
    guardDirectoryAccount,
    invalidateSession,
    invalidateDirectory() { pendingReads.delete(''); },
    async resolve(id) { return id === 'favorites' ? favoritesId(await accountId()) : id; },
    list() {
      return readOnce('', async () => {
        const accountSignal = accountChange.signal;
        const account = await accountId();
        accountSignal.throwIfAborted();
        const all = { id: favoritesId(account), name: '全部收藏' };
        try {
          const items = await readInBrowser(async ({ read }) => [all, ...await folders(read)], account);
          return { items, accountId: account };
        } catch (error) {
          accountSignal.throwIfAborted();
          if (disposed || account !== await accountId().catch(() => '')) throw error;
          accountSignal.throwIfAborted();
          return { items: [all], accountId: account, error: error?.message || '无法读取抖音收藏夹，请重试' };
        }
      });
    },
    read: async input => {
      const { bindingSourceId } = await bindings;
      const id = bindingSourceId('douyin', input);
      if (!id || id === 'favorites') throw new Error('请选择有效的抖音收藏夹');
      const { normalizeTrack } = await library;
      return readOnce(id, () => readInBrowser(async ({ account, isCurrent, read, wc, responses, openProfile }) => {
        const all = id === favoritesId(account);
        let name = '全部收藏', rows;
        if (all) rows = await read(paths.favorites, 'aweme_list');
        else {
          const directory = await folders(read);
          const folder = directory.find(item => item.id === id);
          if (!folder) throw new Error('当前抖音账号无法访问这个收藏夹');
          name = folder.name;
          const sameName = directory.filter(item => item.id !== id && item.name === name);
          const otherFolders = new Set(sameName.map(item => item.id));
          const maySelectEmpty = sameName.some(item => item.count === 0);
          let from = 0;
          for (let index = 0; index <= otherFolders.size; index++) {
            if (index) {
              from = responses.length;
              await openProfile();
            }
            rows = await read(paths.videos, 'aweme_list', { from, folder: id, otherFolders, maySelectEmpty, expectedCount: folder.count,
              select: () => wc.executeJavaScript(selectFolder + '(' + JSON.stringify(name) + ',' + index + ')'),
            });
            if (rows) break;
          }
          if (!rows) {
            if (folder.count !== 0) throw new Error('无法确认所选抖音收藏夹，请稍后重试');
            // An empty folder may never request a video page, even after its namesakes have been tried.
            rows = [];
          }
        }
        const tracks = new Map();
        let unavailable = 0;
        for (const item of rows) {
          const video = item?.aweme_info ?? item;
          const track = typeof video?.aweme_id === 'string' && normalizeTrack({ url: origin + '/video/' + video.aweme_id,
            title: video.desc, artist: video.author?.nickname, duration: Number(video.video?.duration ?? video.duration) / 1000,
            cover: video.video?.cover?.url_list?.[0] });
          if (track) tracks.set(track.url, track); else unavailable++;
        }
        return { id, name, tracks: [...tracks.values()], unavailable, isCurrent };
      }, id.startsWith('favorites-') ? id.slice('favorites-'.length) : undefined));
    },
    dispose() {
      disposed = true;
      session.cookies.removeListener('changed', accountCookieChanged);
      for (const window of windows) if (!window.isDestroyed()) window.destroy();
    },
  };
}

module.exports = { createDouyinCollections, readCollectionPage };
