(function (requestedId, candidateIndex) {
  'use strict';
  if (window !== window.top || location.origin !== 'https://www.douyin.com') return;

  const foldersPath = '/aweme/v1/web/collects/list/';
  const favoritesPath = '/aweme/v1/web/aweme/listcollection/';
  const videosPath = '/aweme/v1/web/collects/video/list/';
  const loginExpired = '抖音登录已失效，请在应用内重新登录';
  const maxPages = 500;
  const paths = new Set([foldersPath, favoritesPath, videosPath]);
  const allFavorites = requestedId.startsWith('favorites-');
  const pages = new Map();
  const emptyFolderGraceMs = 3000;
  const selected = { folder: false, name: '', count: undefined, at: 0 };
  let requestedFolderPage = false;
  let otherFolders = new Set(), maySelectEmpty = false, otherFolderSeen = false, retryCandidate = false;
  let progress = 0;
  const pending = state => ({ progress, requestError: state?.requestError ?? '' });

  function collectionUrl(input) {
    try {
      const url = new URL(input, location.href);
      if (url.origin === location.origin && paths.has(url.pathname)) return url;
    } catch { /* Other site requests are unrelated. */ }
    return null;
  }

  function noteFolderRequest(url) {
    if (requestedId && url?.pathname === videosPath && url.searchParams.get('collects_id') === requestedId &&
        (url.searchParams.get('cursor') ?? url.searchParams.get('max_cursor') ?? '0') === '0') requestedFolderPage = true;
  }

  function applyPageFailure(state, status) {
    if (status === 401) state.error = loginExpired;
    else if (status === 429) state.requestError = '抖音收藏夹请求过于频繁，请稍后重试';
    else if (status >= 500) state.requestError ||= '抖音收藏夹服务暂不可用，请稍后重试';
  }

  function observe(url, text, status = 200) {
    if (text.length > 8 * 1024 * 1024) return;
    const folderId = url.searchParams.get('collects_id');
    const path = url.pathname;
    const requestedCursor = url.searchParams.get('cursor') ?? url.searchParams.get('max_cursor') ?? '0';
    if (allFavorites !== (path === favoritesPath)) return;
    if (path === videosPath && !requestedId || path === foldersPath && selected.folder) return;
    if (path === videosPath && folderId !== requestedId) {
      if (selected.folder && status === 200 && requestedCursor === '0' && otherFolders.has(folderId)) otherFolderSeen = true;
      return;
    }
    if (!/^\d{1,25}$/.test(requestedCursor)) return;
    const state = pages.get(path) || { rows: new Map(), pending: new Map(), failures: new Map(), cursor: '0',
      cursors: new Set(['0']), total: 0, unavailable: 0, complete: false, error: '', requestError: '' };
    if (state.complete || state.error || state.pending.has(requestedCursor) ||
        state.cursors.has(requestedCursor) && requestedCursor !== state.cursor) return;
    function noteFailure(status) {
      if (requestedCursor === state.cursor) applyPageFailure(state, status);
      // A response body can finish reading before the page that identifies its cursor.
      else if (state.failures.has(requestedCursor) || state.failures.size < maxPages) {
        const previous = state.failures.get(requestedCursor);
        if (previous === undefined || (status === 401 && previous !== 401) || (status === 429 && previous >= 500)) {
          state.failures.set(requestedCursor, status);
        }
      }
      pages.set(path, state);
    }
    if (status !== 200) {
      if (status === 401 || status === 429 || status >= 500) noteFailure(status);
      return;
    }
    const precision = /"(?:[^"\\]|\\.)*"(?:\s*:\s*\d+(?=\s*[,}]))?/g;
    let data;
    try {
      data = JSON.parse(text.replace(precision, token =>
        token.replace(/^("(?:collects_id|aweme_id|cursor|max_cursor)"\s*:\s*)(\d+)$/, '$1"$2"')));
    } catch { return; }
    if (data?.status_code !== 0 && typeof data?.status_msg === 'string' &&
        /未登录|登录(?:状态)?已过期|登录(?:状态)?已失效/.test(data.status_msg)) {
      noteFailure(401);
      return;
    }
    const rows = data?.[path === foldersPath ? 'collects_list' : 'aweme_list'];
    if (data?.status_code !== 0 || ![0, 1, true, false].includes(data.has_more) ||
        !(Array.isArray(rows) || rows === null && !data.has_more)) return;
    state.failures.delete(requestedCursor);
    state.pending.set(requestedCursor, { rows: rows ?? [], more: Boolean(data.has_more),
      cursor: String(data.cursor ?? data.max_cursor ?? '') });
    pages.set(path, state);
    while (state.pending.has(state.cursor)) {
      const page = state.pending.get(state.cursor);
      state.pending.delete(state.cursor);
      state.requestError = '';
      state.total += page.rows.length;
      if (state.total > 10000 || page.more && state.cursors.size >= maxPages) {
        state.error = '抖音收藏内容超过读取上限';
        return;
      }
      const emptyFinalPage = !page.rows.length && !page.more && state.cursor !== '0';
      const missingRows = !page.rows.length && (page.more || emptyFinalPage && path !== videosPath);
      if (missingRows || page.more && (!/^\d{1,25}$/.test(page.cursor) || state.cursors.has(page.cursor))) {
        state.error = '抖音收藏夹未完整读取';
        return;
      }
      const before = state.rows.size + state.unavailable;
      const idsBefore = state.rows.size;
      state.unavailable += appendRows(path, state.rows, page.rows);
      if (page.rows.length && before === state.rows.size + state.unavailable) {
        state.error = '抖音收藏夹分页没有新内容，请稍后重试';
        return;
      }
      progress++;
      if (!page.more) {
        state.complete = true;
        state.emptyFinalPage = emptyFinalPage;
        state.terminalHasNewVideos = state.rows.size > idsBefore;
        state.pending.clear();
        state.failures.clear();
        return;
      }
      state.cursor = page.cursor;
      state.cursors.add(state.cursor);
      const failure = state.failures.get(state.cursor);
      if (failure !== undefined) {
        state.failures.delete(state.cursor);
        applyPageFailure(state, failure);
      }
    }
    if (state.pending.size >= maxPages) state.error = '抖音收藏内容超过读取上限';
  }

  function appendRows(path, items, rows) {
    let unavailable = 0;
    for (const row of rows) {
      if (path === foldersPath) {
        const id = String(row?.collects_id ?? '');
        const name = typeof row?.collects_name === 'string' ? row.collects_name.trim() : '';
        if (/^[1-9]\d{9,24}$/.test(id) && name) {
          const total = row.collects_total ?? row.total_number;
          const numeric = typeof total === 'number' || typeof total === 'string' && /^\d+$/.test(total);
          const count = numeric ? Number(total) : NaN;
          items.set(id, { id, name, ...(Number.isSafeInteger(count) && count >= 0 ? { count } : {}) });
        } else unavailable++;
      } else {
        const video = row?.aweme_info ?? row;
        const id = String(video?.aweme_id ?? '');
        if (!/^[1-9]\d{9,24}$/.test(id)) unavailable++;
        else items.set(id, { url: location.origin + '/video/' + id,
          title: String(video.desc ?? '').slice(0, 300), artist: String(video.author?.nickname ?? '').slice(0, 100),
          duration: Number(video.video?.duration ?? video.duration) / 1000,
          cover: String(video.video?.cover?.url_list?.[0] ?? '').slice(0, 2000) });
      }
    }
    return unavailable;
  }

  const fetchOriginal = window.fetch;
  window.fetch = function (...args) {
    const url = collectionUrl(typeof args[0] === 'object' && args[0] && 'url' in args[0] ? args[0].url : args[0]);
    noteFolderRequest(url);
    const response = Reflect.apply(fetchOriginal, this, args);
    if (url) void response.then(result => {
      if (result.ok) return result.clone().text().then(text => observe(url, text));
      observe(url, '', result.status);
    }).catch(() => {});
    return response;
  };
  const openOriginal = XMLHttpRequest.prototype.open;
  const sendOriginal = XMLHttpRequest.prototype.send;
  const xhrUrls = new WeakMap();
  XMLHttpRequest.prototype.open = function (...args) {
    const result = Reflect.apply(openOriginal, this, args);
    xhrUrls.set(this, collectionUrl(args[1]));
    return result;
  };
  XMLHttpRequest.prototype.send = function (...args) {
    const url = xhrUrls.get(this);
    noteFolderRequest(url);
    if (url) this.addEventListener('load', () => {
      if (this.status === 200 && (this.responseType === '' || this.responseType === 'text')) observe(url, this.responseText);
      else if (this.status !== 200) observe(url, '', this.status);
    }, { once: true });
    return Reflect.apply(sendOriginal, this, args);
  };

  function scrollForMore() {
    const links = document.querySelectorAll('a[href*="/video/"],a[href*="modal_id="]');
    links[links.length - 1]?.scrollIntoView({ block: 'end' });
    const main = document.querySelector('main') || document.body;
    const nested = main ? main.querySelectorAll('div,section') : [];
    for (const element of [document.scrollingElement, main, ...nested]) {
      if (element && element.scrollHeight > element.clientHeight + 32 &&
          (element === document.scrollingElement || /^(auto|scroll)$/.test(getComputedStyle(element).overflowY))) {
        element.scrollTop = element.scrollHeight;
      }
    }
  }

  function completeVideos(page, name, count) {
    // Check the count here because a video response can arrive before its directory entry.
    if (page.emptyFinalPage && (count === undefined || count === 0 || page.rows.size !== count)) {
      return { error: '抖音收藏夹未完整读取，请稍后重试' };
    }
    // A matching terminal page with new videos can be newer than the directory count.
    if (count !== undefined && page.rows.size + page.unavailable < count && !page.terminalHasNewVideos) {
      return { error: '抖音收藏夹未完整读取，请稍后重试' };
    }
    return { id: requestedId, name, tracks: [...page.rows.values()], unavailable: page.unavailable };
  }

  window.kilikiliReadCollection = attempt => {
    if (attempt !== candidateIndex) return null;
    if (!requestedId || !allFavorites && !selected.folder) {
      const directory = pages.get(foldersPath);
      if (directory?.error) return { error: directory.error };
      if (directory?.complete) {
        const folders = [...directory.rows.values()];
        if (!requestedId) return { folders };
        const folder = directory.rows.get(requestedId);
        if (!folder) return { error: '当前抖音账号无法访问这个收藏夹' };
        const prefetched = pages.get(videosPath);
        if (prefetched?.error) return { error: prefetched.error };
        if (prefetched?.complete) return completeVideos(prefetched, folder.name, folder.count);
        const sameName = folders.filter(item => item.id !== folder.id && item.name === folder.name);
        otherFolders = new Set(sameName.map(item => item.id));
        maySelectEmpty = sameName.some(item => item.count === 0);
        if (candidateIndex > otherFolders.size) {
          // All same-name candidates were tried without a video request for this empty folder.
          if (folder.count === 0) return { id: requestedId, name: folder.name, tracks: [], unavailable: 0 };
          return { error: '无法确认所选抖音收藏夹，请稍后重试' };
        }
        const matches = new Set();
        for (const label of document.querySelectorAll('a,button,[role=button],li,span,div')) {
          if (label.childElementCount === 0 && label.textContent.trim() === folder.name && label.getClientRects().length > 0) {
            matches.add(label.closest('a,button,[role=button],li') || label);
          }
        }
        const candidate = [...matches][candidateIndex];
        if (candidate) {
          selected.folder = true;
          selected.name = folder.name;
          selected.count = folder.count;
          selected.at = Date.now();
          progress++;
          candidate.click();
        }
      }
      if (!selected.folder) scrollForMore();
      return pending(directory);
    }
    const path = allFavorites ? favoritesPath : videosPath;
    const page = pages.get(path);
    if (page?.error) return { error: page.error };
    if (page?.complete) return completeVideos(page, selected.name || '全部收藏', selected.count);
    if (otherFolderSeen && !requestedFolderPage) {
      if (retryCandidate) return { nextCandidate: true };
      retryCandidate = true;
    }
    if (selected.folder && (selected.count === 0 || maySelectEmpty) && !requestedFolderPage &&
        Date.now() - selected.at >= emptyFolderGraceMs) {
      if (otherFolders.size) return { nextCandidate: true };
      return { id: requestedId, name: selected.name, tracks: [], unavailable: 0 };
    }
    scrollForMore();
    return pending(page);
  };
})(KILIKILI_COLLECTION_ID, KILIKILI_COLLECTION_ATTEMPT);
