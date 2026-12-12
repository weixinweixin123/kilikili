const { setTimeout: wait } = require('node:timers/promises');

const origin = 'https://www.douyin.com';
const listPath = '/aweme/v1/web/comment/list/';
const replyPath = '/aweme/v1/web/comment/list/reply/';
const emoteListUrl = origin + '/aweme/v1/web/emoji/list?aid=6383&device_platform=webapp';
const emotePattern = /\[[^\]\n]{1,48}\]/g;
const hasEmote = /\[[^\]\n]{1,48}\]/;
const sortedSourcePageLimit = 8;
const sortedPageSize = 20;
const cursorValue = value => typeof value === 'string' || Number.isSafeInteger(value) ? String(value) : '';
const decimal = value => /^[1-9]\d{0,24}$/.test(cursorValue(value)) ? cursorValue(value) : '';
const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const scrollToMore = `(() => {
  const list = document.querySelector('[data-e2e="comment-list"]');
  list?.lastElementChild?.scrollIntoView({ block: 'end' });
})()`;
const expandReply = `(({ author, message, pictures = [] }) => {
  const list = document.querySelector('[data-e2e="comment-list"]');
  const rows = [...(list?.querySelectorAll('[data-e2e="comment-item"]') || [])];
  const normalize = value => value.replace(/\\s+/g, '');
  const imageKey = value => {
    try { return new URL(value).pathname.split('~')[0]; }
    catch { return ''; }
  };
  const pictureKeys = new Set(pictures.map(imageKey).filter(Boolean));
  const normalizedMessage = normalize(message);
  const matches = rows.filter(row => {
    if (row.querySelector('.comment-item-info-wrap a')?.textContent.trim() !== author) return false;
    if (normalizedMessage) return normalize(row.innerText).includes(normalizedMessage);
    return [...row.querySelectorAll('img')].some(image => pictureKeys.has(imageKey(image.currentSrc || image.src)));
  });
  const row = matches.length === 1 ? matches[0] : null;
  const button = row && [...row.querySelectorAll('.comment-reply-expand-btn')]
    .find(item => /展开|查看更多/.test(item.textContent) && !item.disabled);
  if (!button) return 'waiting';
  button.scrollIntoView({ block: 'center', behavior: 'instant' });
  const rect = button.getBoundingClientRect();
  const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  if (!button.contains(target)) {
    return document.querySelector('#douyin_login_comp_flat_panel')?.getClientRects().length ? 'login' : 'waiting';
  }
  button.click();
  return 'clicked';
})`;

const commentKey = (root, cursor) => root ? root + ':' + cursor : cursor;

function commentPictures(values, douyinCover) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.slice(0, 9).map(image => {
    for (const version of [image?.thumb_url, image?.origin_url, image]) {
      const candidates = version?.url_list;
      if (!Array.isArray(candidates)) continue;
      const url = candidates.slice(0, 4).map(douyinCover).find(Boolean);
      if (url) return url;
    }
    return '';
  }).filter(Boolean))];
}

function readPage(raw, video, cursor, douyinCover, root) {
  const data = JSON.parse(raw, (key, value, context) =>
    ['aweme_id', 'cid', 'cursor'].includes(key) && typeof value === 'number' ? context.source : value);
  if (data?.status_code !== 0 || ![0, 1, false, true].includes(data?.has_more) ||
      !(Array.isArray(data.comments) || data.comments === null && !data.has_more && (!data.total || root))) {
    throw new Error('抖音暂时未返回评论，请稍后重试');
  }
  function normalize(item, preview = true) {
    const id = decimal(item?.cid);
    if (!id || (item.aweme_id == null ? !root && preview : decimal(item.aweme_id) !== video)) return null;
    const pictures = commentPictures(item.image_list, douyinCover);
    if (typeof item.text !== 'string' && !pictures.length) return null;
    const avatar = item.user?.avatar_thumb?.url_list;
    const message = text(item.text, 12000);
    return {
      id, message: message || (!pictures.length && item.image_list?.length ? '[图片评论]' : ''),
      ...(pictures.length ? { pictures } : {}),
      author: text(item.user?.nickname, 100) || '抖音用户',
      avatar: Array.isArray(avatar) ? avatar.slice(0, 4).map(douyinCover).find(Boolean) || '' : '',
      created: count(item.create_time), likes: count(item.digg_count), replyCount: count(item.reply_comment_total),
      emotes: [], pinned: Number(item.stick_position) > 0,
      replies: preview && Array.isArray(item.reply_comment)
        ? item.reply_comment.slice(0, 3).map(reply => normalize(reply, false)).filter(Boolean) : [],
    };
  }
  const sourceItems = data.comments ?? [];
  const normalized = sourceItems.slice(0, 100).map(item => normalize(item)).filter(Boolean);
  const items = [...new Map(normalized.map(item => [item.id, item])).values()];
  const nextCursor = cursorValue(data.cursor);
  const hasMore = Boolean(data.has_more) && /^\d{1,25}$/.test(nextCursor) && nextCursor !== cursor;
  const incomplete = Boolean(data.has_more) && !hasMore || normalized.length !== sourceItems.length;
  return { items, total: count(data.total), hasMore, nextCursor: hasMore ? nextCursor : undefined,
    ...(incomplete ? { incomplete: true } : {}) };
}

function createDouyinComments({ BrowserWindow, session, douyin, fetchEmotes }) {
  let active, idle, disposed = false, queued = 0;
  let snapshotRevision = 0;
  let tail = Promise.resolve();
  let emoteTask, emotes, emotesExpireAt = 0;

  async function addEmotes(result) {
    if (!fetchEmotes || !result.items.some(comment => hasEmote.test(comment.message) ||
      comment.replies.some(reply => hasEmote.test(reply.message)))) return result;
    if (Date.now() >= emotesExpireAt) {
      emoteTask ||= Promise.resolve().then(async () => {
        const response = await fetchEmotes(emoteListUrl, { credentials: 'omit', redirect: 'error',
          signal: AbortSignal.timeout(3000), headers: { Referer: origin + '/' } });
        if (!response.ok) throw new Error('Invalid emoji response');
        const data = await response.json();
        if (data?.status_code !== 0 || !Array.isArray(data.emoji_list)) throw new Error('Invalid emoji data');
        const next = new Map();
        for (const item of data.emoji_list.slice(0, 1000)) {
          const label = item?.display_name;
          const urls = item?.emoji_url?.url_list;
          if (typeof label !== 'string' || !/^\[[^\]\n]{1,48}\]$/.test(label) || !Array.isArray(urls)) continue;
          const url = urls.slice(0, 4).map(douyin.douyinCover).find(Boolean);
          if (url) next.set(label, url);
        }
        emotes = next;
        emotesExpireAt = Date.now() + 24 * 60 * 60 * 1000;
      }).catch(() => { emotesExpireAt = Date.now() + 60_000; }).finally(() => { emoteTask = undefined; });
      await emoteTask;
    }
    if (!emotes?.size) return result;
    const copy = comment => ({ ...comment, replies: comment.replies.map(copy),
      emotes: [...new Set(comment.message.match(emotePattern) ?? [])].flatMap(label => {
        const url = emotes.get(label);
        return url ? [{ text: label, url }] : [];
      }) });
    return { ...result, items: result.items.map(copy) };
  }

  function close() {
    clearTimeout(idle);
    const previous = active;
    active = undefined;
    if (previous && !previous.window.isDestroyed()) previous.window.destroy();
  }

  async function open(url, video, signal) {
    close();
    signal.throwIfAborted();
    const window = new BrowserWindow({ show: false, webPreferences: { session, sandbox: true,
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const wc = window.webContents;
    const debug = wc.debugger;
    const state = active = { window, url, pages: new Map(), failure: null };
    const requests = new Map();
    wc.setAudioMuted(true);
    wc.setUserAgent(wc.getUserAgent().replace(/\s(?:Electron|shengban|kilikili)\/\S+/gi, ''));
    const allow = (event, next) => {
      if (![origin + '/', url].includes(event.url || next)) event.preventDefault();
    };
    wc.on('will-navigate', allow);
    wc.on('will-redirect', allow);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    await wc.loadURL('about:blank');
    debug.attach('1.3');
    await debug.sendCommand('Network.enable');
    debug.on('message', (_event, method, data) => {
      if (method === 'Network.responseReceived') {
        const reply = new URL(data.response.url);
        if (reply.origin !== origin) return;
        const cursor = reply.searchParams.get('cursor') || '0';
        const root = reply.pathname === replyPath ? decimal(reply.searchParams.get('comment_id')) : '';
        const matches = reply.pathname === listPath && reply.searchParams.get('aweme_id') === video ||
          root && reply.searchParams.get('item_id') === video;
        if (matches && /^\d{1,25}$/.test(cursor) && requests.size < 20) {
          requests.set(data.requestId, { root, cursor, status: data.response.status });
        }
      } else if (method === 'Network.loadingFinished' && requests.has(data.requestId)) {
        const { cursor, root, status } = requests.get(data.requestId);
        const key = commentKey(root, cursor);
        requests.delete(data.requestId);
        if (state.pages.has(key) || state.pages.size >= 1000) return;
        const body = status === 200 ? debug.sendCommand('Network.getResponseBody', { requestId: data.requestId })
          .then(response => {
            const raw = response.base64Encoded ? Buffer.from(response.body, 'base64').toString('utf8') : response.body;
            if (raw.length > 4 * 1024 * 1024) throw new Error('抖音评论响应超出大小限制');
            return readPage(raw, video, cursor, douyin.douyinCover, root);
          })
          .catch(error => ({ error: error instanceof SyntaxError ? '抖音评论数据暂不可用' : error.message }))
          : Promise.resolve({ error: [403, 429].includes(status) ? '抖音暂时限制了评论请求，请稍后重试' : '抖音评论加载失败' });
        state.pages.set(key, body);
      } else if (method === 'Network.loadingFailed') {
        requests.delete(data.requestId);
      }
    });
    // Visit the public landing page first so the site can initialize its own session.
    await Promise.race([wc.loadURL(origin + '/'), wait(8500, undefined, { signal })]);
    signal.throwIfAborted();
    void wc.loadURL(url).catch(error => { state.failure = error; });
    return state;
  }

  async function readReplies(url, video, root, cursor, page, parentPage, parentCursor) {
    const comments = await read(url, video, parentCursor, parentPage, false);
    const parent = comments.items.find(item => item.id === root);
    if (!parent?.replyCount) throw new Error('这条抖音评论已变化，请刷新评论');
    const { window, pages } = active;
    clearTimeout(idle);
    const signal = AbortSignal.timeout(11000);
    let now = '0';
    try {
      for (let number = 1; number <= page; number++) {
        if (number === page && now !== cursor) throw new Error('抖音回复已变化，请重新展开');
        const key = commentKey(root, now);
        while (!pages.has(key)) {
          const status = await window.webContents.executeJavaScript(expandReply + '(' +
            JSON.stringify({ author: parent.author, message: parent.message, pictures: parent.pictures }) + ')');
          if (status === 'login') throw new Error('请在抖音登录后重新展开回复');
          await wait(status === 'clicked' ? 1300 : 500, undefined, { signal });
        }
        const result = await pages.get(key);
        if (result.error) {
          pages.delete(key);
          throw new Error(result.error);
        }
        if (number === page) return { ...result, page, total: result.total || parent.replyCount };
        if (!result.hasMore) throw new Error('抖音已无更多回复');
        now = result.nextCursor;
      }
    } catch (error) {
      if (signal.aborted) throw new Error('抖音回复暂未加载，请在抖音网页查看或重试');
      throw error;
    } finally {
      if (active) {
        idle = setTimeout(close, 90000);
        idle.unref?.();
      }
    }
  }

  async function readSourcePage(state, cursor, page, signal) {
    while (!state.pages.has(cursor)) {
      if (state.failure) throw state.failure;
      if (page > 1) await state.window.webContents.executeJavaScript(scrollToMore);
      await wait(page > 1 ? 650 : 250, undefined, { signal });
    }
    const result = await state.pages.get(cursor);
    if (result.error) throw new Error(result.error);
    return result;
  }

  async function readSorted(state, sort, cursor, page, signal) {
    if (!state.snapshot) {
      if (page > 1) throw new Error('评论列表已刷新，请从第一页重新加载');
      const comments = new Map();
      const visited = new Set();
      let sourceCursor = '0', complete = true, total = 0;
      for (let sourcePage = 1; sourcePage <= sortedSourcePageLimit; sourcePage++) {
        visited.add(sourceCursor);
        const result = await readSourcePage(state, sourceCursor, sourcePage, signal);
        total = Math.max(total, result.total);
        for (const item of result.items) {
          if (!comments.has(item.id)) comments.set(item.id, { ...item, parentPage: sourcePage, parentCursor: sourceCursor });
        }
        if (result.incomplete) complete = false;
        if (!result.hasMore) break;
        if (sourcePage === sortedSourcePageLimit || visited.has(result.nextCursor)) {
          complete = false;
          break;
        }
        sourceCursor = result.nextCursor;
      }
      const latest = [...comments.values()].sort((a, b) => b.created - a.created || b.id.length - a.id.length || b.id.localeCompare(a.id));
      const popular = [...latest].sort((a, b) => b.likes - a.likes);
      state.snapshot = { latest, popular, total, complete: complete && comments.size >= total, revision: ++snapshotRevision };
    }
    const { latest, popular, total, complete, revision } = state.snapshot;
    const items = sort === 'likes' ? popular : latest;
    const pageCursor = index => `${revision}${sort === 'likes' ? 1 : 2}${String(index).padStart(3, '0')}`;
    if (page > 1 && cursor !== pageCursor(page)) throw new Error('评论列表已刷新，请从第一页重新加载');
    const end = page * sortedPageSize;
    const hasMore = end < items.length;
    return { items: items.slice(end - sortedPageSize, end), total, page, hasMore,
      nextCursor: hasMore ? pageCursor(page + 1) : undefined, ...(!complete ? { collectedCount: items.length } : {}) };
  }

  async function read(url, video, cursor, page, reload, sort = 'hot') {
    if (disposed) throw new Error('应用正在关闭');
    clearTimeout(idle);
    const signal = AbortSignal.timeout(26000);
    signal.addEventListener('abort', close, { once: true });
    try {
      const state = active?.url === url && !active.window.isDestroyed() && !reload ? active : await open(url, video, signal);
      if (sort !== 'hot') return await readSorted(state, sort, cursor, page, signal);
      let now = '0';
      for (let number = 1; number <= page; number++) {
        const result = await readSourcePage(state, now, number, signal);
        if (number === page) {
          if (now !== cursor) throw new Error('抖音评论列表已变化，请从第一页重新加载');
          return { ...result, page };
        }
        if (!result.hasMore) throw new Error('抖音已无更多评论');
        now = result.nextCursor;
      }
    } catch (error) {
      close();
      if (signal.aborted) throw new Error('抖音评论加载超时，请稍后重试');
      throw error;
    } finally {
      signal.removeEventListener('abort', close);
      if (active) {
        idle = setTimeout(close, 90000);
        idle.unref?.();
      }
    }
  }

  return {
    get(input) {
      const url = douyin.canonicalDouyinUrl(input?.url);
      const page = input?.page ?? 1;
      const cursor = cursorValue(input?.cursor ?? 0);
      const root = input?.root === undefined ? '' : decimal(input.root);
      const parentPage = input?.parentPage ?? 1;
      const parentCursor = cursorValue(input?.parentCursor ?? 0);
      if (!url || !Number.isSafeInteger(page) || page < 1 || page > 1000 ||
          input?.root !== undefined && !root || !['hot', 'new', 'likes', undefined].includes(input?.sort) ||
          root && input?.sort !== undefined && input.sort !== 'hot' ||
          !/^\d{1,25}$/.test(cursor) || page === 1 && cursor !== '0' ||
          root && (!Number.isSafeInteger(parentPage) || parentPage < 1 || parentPage > 1000 ||
            !/^\d{1,25}$/.test(parentCursor) || parentPage === 1 && parentCursor !== '0')) {
        return Promise.reject(new Error('无效的抖音评论请求'));
      }
      if (queued >= 5) return Promise.reject(new Error('评论加载中，请稍后再试'));
      queued++;
      const video = url.split('/').at(-1);
      const task = tail.then(() => root ? readReplies(url, video, root, cursor, page, parentPage, parentCursor)
        : read(url, video, cursor, page, page === 1 && input?.refresh, input?.sort))
        .finally(() => { queued--; });
      tail = task.catch(() => {});
      return task.then(addEmotes);
    },
    dispose() {
      disposed = true;
      close();
    },
  };
}

module.exports = { createDouyinComments };
