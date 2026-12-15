const { changedQQMusicPlaylistCounts, isEditableQQMusicDirectory, isReadableQQMusicDirectory, qqMusicPlaylistNeedsUpdate,
  queuePendingQQMusicPlaylists, queueUnopenedQQMusicPlaylists, QQ_MUSIC_DIRECTORY_RECHECK_MS, QQ_MUSIC_LIKED_DIRECTORY_ID, qqMusicPlaylistCover, qqMusicPlaylistId,
  readQQMusicDirectoryPages } = require('../shared/qqmusic.mjs');
const alwaysContinue = () => true;
const { readJson, writeJson } = require('./library-sync.cjs');
const { LOGIN_EXPIRED, loginExpiredError, qqMusicAvatar } = require('./qqmusic.cjs');
const origin = 'https://y.qq.com';
const api = 'https://c.y.qq.com';
const validId = value => /^[1-9]\d{0,17}$/.test(String(value)) ? String(value) : '';
const playlistIdFields = new Set(['tid', 'dissid', 'disstid']);
const navigationHosts = new Set(['y.qq.com', 'i.y.qq.com', 'xui.ptlogin2.qq.com', 'ssl.ptlogin2.qq.com', 'graph.qq.com', 'open.weixin.qq.com']);
const identityCookies = ['uin', 'p_uin', 'wxuin'];
const sessionCookies = ['qqmusic_key', 'qm_keyst', 'musickey'];
const MAX_CACHED_PLAYLISTS = 20;
const CACHE_BYTES = 8 * 1024 * 1024;
const MAX_TRACKS_PER_EDIT = 500;
const TRACK_WRITE_BATCH_SIZE = 100;
const DEFAULT_PLAYLIST_NAME = 'QQ 音乐歌单';

function withDirectoryName(playlist, entry) {
  const name = entry?.name;
  return name && name !== playlist.name ? { ...playlist, name } : playlist;
}

async function qqMusicIdentity(session) {
  for (const url of [api, origin]) {
    const cookies = await session.cookies.get({ url });
    const id = identityCookies.map(name => cookies.find(cookie => cookie.name === name)?.value)
      .map(value => validId(value?.replace(/^o?0*/, ''))).find(Boolean);
    if (id && cookies.some(cookie => sessionCookies.includes(cookie.name) && cookie.value)) return id;
  }
  return '';
}

function allowedPage(input) {
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && navigationHosts.has(url.hostname) && !url.username && !url.password && !url.port;
  } catch { return false; }
}

function ownedDirectoryId(row) {
  const id = Number(row?.dirid);
  return isReadableQQMusicDirectory(id) ? id : 0;
}

function accountPlaylists(rows, owned) {
  return rows.flatMap(row => {
    const id = validId(row?.tid ?? row?.dissid ?? row?.disstid);
    if (!id) return owned && [205, 206].includes(Number(row?.dirid)) ? [null] : [];
    const rawCount = row.song_cnt ?? row.songnum;
    const count = typeof rawCount === 'string' && /^\d+$/.test(rawCount) ? Number(rawCount) : rawCount;
    const name = String(row.diss_name ?? row.dissname ?? row.title ?? '').trim().slice(0, 80);
    const cover = qqMusicPlaylistCover(row.imgurl ?? row.logo ?? row.pic ?? row.diss_cover);
    return [{ id, name, ...(Number.isSafeInteger(count) && count >= 0 ? { count } : {}),
      dirId: owned ? ownedDirectoryId(row) : 0, ...(cover ? { cover } : {}) }];
  });
}

function publicDirectory(directory, error = '') {
  return { accountId: directory.accountId, items: directory.items.map(({ dirId, ...entry }) =>
    ({ ...entry, name: entry.name || DEFAULT_PLAYLIST_NAME, canManage: isEditableQQMusicDirectory(dirId),
      ...(dirId === QQ_MUSIC_LIKED_DIRECTORY_ID ? { canEditTracks: true } : {}) })), ...(error ? { error } : {}) };
}

function writeSongType(songType) {
  if (songType <= 1) return 0;
  return [5, 111, 112, 113].includes(songType) ? songType : 1;
}

async function readCache(filePath) {
  const data = await readJson(filePath, CACHE_BYTES);
  if (data?.version !== 1 || !validId(data.directory?.accountId) ||
      !Array.isArray(data.directory.items) || data.directory.items.length > 2000 || !Array.isArray(data.playlists)) return null;
  const items = data.directory.items.filter(item => typeof item?.id === 'string' && validId(item.id) === item.id)
    .map(item => {
      const cover = qqMusicPlaylistCover(item.cover);
      return { id: item.id, name: typeof item.name === 'string' ? item.name.slice(0, 80) : '',
        ...(Number.isSafeInteger(item.count) && item.count >= 0 ? { count: item.count } : {}),
        dirId: ownedDirectoryId({ dirid: item.dirId }), ...(cover ? { cover } : {}) };
    });
  const available = new Set(items.map(item => item.id));
  const { normalizeTrack, MAX_PLAYLIST_TRACKS } = await import('../shared/library.mjs');
  const playlists = [];
  for (const result of data.playlists.slice(-MAX_CACHED_PLAYLISTS)) {
    if (!available.has(qqMusicPlaylistId(result?.id)) || result.partial ||
        !Array.isArray(result.tracks) || result.tracks.length > MAX_PLAYLIST_TRACKS) continue;
    const tracks = result.tracks.map(normalizeTrack);
    if (tracks.some(track => track?.kind !== 'qqmusic')) continue;
    const name = typeof result.name === 'string' && result.name.slice(0, 80) || 'QQ 音乐歌单';
    playlists.push({ id: result.id, name, tracks, partial: false });
  }
  const stale = new Set(Array.isArray(data.stale) ? data.stale.filter(id => available.has(id)) : []);
  const nextUnopened = Number.isSafeInteger(data.nextUnopened) && data.nextUnopened >= 0 ? data.nextUnopened : 0;
  return { directory: { accountId: String(data.directory.accountId), items }, playlists, stale, nextUnopened };
}

function createQQMusicAccount({ session, BrowserWindow, parent, cacheFilePath, onChange, onBrowseClosed, lookupPlaylist, lookupTrackReference,
  checkTracks, onDirectory = () => {}, onPlaylist = () => {} }) {
  let window, generation = 0, changeTimer;
  let pendingLoginWindow;
  let directory, directoryTask, activeAccount = '', disposed = false, writing = false;
  let profileRequest;
  let directoryError = '';
  let directoryRecoveryAt = -Infinity;
  let directoryVerifiedAt = -Infinity;
  let visiblePlaylist;
  let expiredGeneration = -1;
  const playlists = new Map(), playlistTasks = new Map();
  const stalePlaylists = new Set();
  const unopenedRetries = new Set();
  let nextUnopened = 0;
  let cacheLoad, cacheTimer, cacheWrites = Promise.resolve(), lastSaved = '';

  function saveCache() {
    if (!cacheFilePath) return cacheWrites;
    clearTimeout(cacheTimer);
    cacheTimer = undefined;
    const snapshot = { version: 1, directory, stale: [...stalePlaylists], nextUnopened,
      playlists: [...playlists.values()].filter(result => !result.partial) };
    let encoded = JSON.stringify(snapshot);
    while (Buffer.byteLength(encoded) > CACHE_BYTES && snapshot.playlists.length) {
      snapshot.playlists.shift();
      encoded = JSON.stringify(snapshot);
    }
    if (encoded === lastSaved) return cacheWrites;
    lastSaved = encoded;
    cacheWrites = cacheWrites.then(() => writeJson(cacheFilePath, snapshot)).catch(() => {
      if (lastSaved === encoded) lastSaved = '';
    });
    return cacheWrites;
  }
  function scheduleCacheSave() {
    if (!cacheFilePath || disposed) return;
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(saveCache, 250);
    cacheTimer.unref?.();
  }
  function change() {
    generation++;
    profileRequest = undefined;
    directoryVerifiedAt = -Infinity;
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      onChange?.();
      if (pendingLoginWindow) void finishLogin(pendingLoginWindow);
    }, 350);
  }
  const authNames = new Set([...identityCookies, ...sessionCookies]);
  const overwrittenCookies = new Map();
  const changed = (_event, cookie, cause, removed) => {
    if (!/(?:^|\.)qq\.com$/i.test(cookie.domain || '') || !authNames.has(cookie.name)) return;
    const key = JSON.stringify([cookie.domain.toLowerCase(), cookie.path || '/', cookie.name]);
    // Chromium emits a removal for the old cookie before inserting its replacement.
    if (removed && cause === 'overwrite') {
      overwrittenCookies.set(key, cookie.value);
      return;
    }
    const previous = overwrittenCookies.get(key);
    overwrittenCookies.delete(key);
    if (!removed && previous && previous === cookie.value && expiredGeneration !== generation) return;
    change();
  };
  session.cookies.on('changed', changed);

  const identity = () => qqMusicIdentity(session);
  async function json(path, parameters) {
    const url = new URL(path, api);
    url.search = new URLSearchParams({ ...parameters, format: 'json' }).toString();
    const response = await session.fetch(url.href, { credentials: 'include', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(12000), headers: { Referer: origin + '/' } });
    if (!response.ok) throw Object.assign(new Error('QQ 音乐账号服务暂不可用，请稍后重试'), { httpStatus: response.status });
    const result = JSON.parse(await response.text(), (key, value, context) =>
      playlistIdFields.has(key) && typeof value === 'number' ? context.source : value);
    if (result?.code === LOGIN_EXPIRED) throw loginExpiredError();
    if (result?.code !== 0 || !result.data) throw new Error('QQ 音乐账号数据读取失败，请稍后重试');
    return result.data;
  }
  async function readProfile(id) {
    const data = await json('/rsc/fcgi-bin/fcg_get_profile_homepage.fcg', {
      cid: 205360838, ct: 20, userid: id, loginUin: id, reqfrom: 1, platform: 'yqq.json',
    });
    const creator = data.creator;
    if (!creator || (validId(creator.uin) && String(creator.uin) !== id)) return null;
    const nick = creator.nick || creator.nickname;
    const name = typeof nick === 'string' ? nick.trim().slice(0, 100) : '';
    const picture = creator.headpic || creator.avatar;
    const avatar = typeof picture === 'string' ? qqMusicAvatar(picture.replace(/^(?:http:)?\/\//i, 'https://')) : '';
    return name || avatar ? { id, name: name || 'QQ 音乐用户', avatar } : null;
  }
  // Only display surfaces need profile data. Keep login and write checks local.
  async function account(details = false) {
    const id = await currentAccount();
    if (!id) return { profile: null };
    const fallback = { id, name: 'QQ 音乐用户', avatar: '' };
    if (details !== true) return { profile: fallback };
    const revision = generation;
    if (!profileRequest || Date.now() >= profileRequest.until) {
      profileRequest = { until: Date.now() + 300000, task: readProfile(id).catch(() => null) };
    }
    const request = profileRequest;
    const profile = await request.task;
    await assertAccount(id, revision);
    if (!profile && profileRequest === request) profileRequest = undefined;
    return { profile: profile ?? fallback };
  }
  async function readDirectory(id) {
    const collected = new Map();
    for (const source of [
      { path: '/rsc/fcgi-bin/fcg_user_created_diss', query: { hostuin: id, loginUin: id, hostUin: 0, platform: 'yqq.json', needNewCode: 0 }, rows: 'disslist', total: 'total', size: 100, owned: true },
      { path: '/fav/fcgi-bin/fcg_get_profile_order_asset.fcg', query: { ct: 20, cid: 205360956, userid: id, reqtype: 3 }, rows: 'cdlist', total: 'totaldiss', size: 50 },
    ]) {
      const entries = await readQQMusicDirectoryPages(source.size, async start => {
        const data = await json(source.path, { ...source.query, sin: start,
          ...(source.owned ? { size: source.size } : { ein: start + source.size }) });
        const total = data[source.total] ?? (source.owned ? data.totoal : undefined);
        const rows = data[source.rows] ?? (total === 0 || total === '0' ? [] : null);
        if (!Array.isArray(rows) || rows.length > source.size) throw new Error('QQ 音乐歌单目录返回数据异常');
        return { total, items: accountPlaylists(rows, source.owned), received: rows.length };
      });
      for (const entry of entries) if (!collected.has(entry.id)) collected.set(entry.id, entry);
    }
    return { accountId: id, items: [...collected.values()] };
  }
  async function currentAccount() {
    const revision = generation;
    const id = expiredGeneration === revision ? '' : await identity();
    const loaded = cacheFilePath && await (cacheLoad ||= readCache(cacheFilePath).catch(() => null));
    if (disposed) throw new Error('应用正在关闭');
    if (revision !== generation) throw new Error('QQ 音乐账号已变化，请重新刷新');
    if (loaded) cacheLoad = Promise.resolve(null);
    if (id !== activeAccount) {
      activeAccount = id;
      profileRequest = undefined;
      directory = loaded?.directory.accountId === id ? loaded.directory : undefined;
      directoryTask = undefined;
      directoryError = '';
      directoryRecoveryAt = -Infinity;
      directoryVerifiedAt = -Infinity;
      playlists.clear();
      playlistTasks.clear();
      stalePlaylists.clear();
      unopenedRetries.clear();
      nextUnopened = directory ? loaded.nextUnopened : 0;
      if (directory) {
        for (const id of loaded.stale) stalePlaylists.add(id);
        for (const result of loaded.playlists) {
          const playlistId = result.id.slice('qqmusic-'.length);
          playlists.set(playlistId, result);
        }
      }
      onDirectory(directory ? publicDirectory(directory) : { accountId: id, items: [], ...(id ? { loading: true } : {}) });
      scheduleCacheSave();
    } else if (loaded && !id) {
      scheduleCacheSave();
    }
    return id;
  }
  async function assertAccount(id, revision) {
    if (await currentAccount() !== id || revision !== generation) throw new Error('QQ 音乐账号已变化，请重新刷新');
  }
  async function expireAccount(id, revision, shouldContinue = alwaysContinue) {
    // A response already in flight must not expire a different session.
    await assertAccount(id, revision);
    if (disposed || revision !== generation || !shouldContinue()) return;
    generation++;
    expiredGeneration = generation;
    await currentAccount();
    onChange?.();
  }
  async function readAccountPlaylist(id, owner, revision, includeReferences = false, shouldContinue = alwaysContinue, isStale, verifyMembers = false) {
    try { return await lookupPlaylist(id, owner, includeReferences, isStale, verifyMembers); }
    catch (error) {
      if (error.code === LOGIN_EXPIRED) await expireAccount(owner.accountId, revision, shouldContinue);
      throw error;
    }
  }
  async function collections(force = false, shouldContinue = alwaysContinue) {
    const id = await currentAccount();
    if (!id) return { accountId: '', items: [] };
    if (directory && !force) return directory;
    const revision = generation;
    if (directoryTask?.revision === revision) {
      directoryTask.consumers.add(shouldContinue);
      return directoryTask.result;
    }
    if (!shouldContinue()) return directory ?? { accountId: id, items: [] };
    const consumers = new Set([shouldContinue]);
    const canApply = () => [...consumers].some(continueReading => continueReading());
    const task = { revision, consumers, result: readDirectory(id).then(async result => {
      await assertAccount(id, revision);
      if (directoryTask !== task) throw new Error('QQ 音乐歌单目录已更新，请重新读取');
      if (!canApply()) return directory ?? { accountId: id, items: [] };
      const previous = new Map(directory?.items.map(item => [item.id, item]));
      const entries = new Map(result.items.map(item => [item.id, item]));
      for (const id of stalePlaylists) if (!entries.has(id)) stalePlaylists.delete(id);
      for (const id of unopenedRetries) if (!entries.has(id)) unopenedRetries.delete(id);
      for (const [id, cached] of playlists) {
        const before = previous.get(id), after = entries.get(id);
        if (!before || !after || before.dirId !== after.dirId) {
          playlists.delete(id);
        } else {
          playlists.set(id, withDirectoryName(cached, after));
        }
      }
      for (const id of changedQQMusicPlaylistCounts(directory?.items, result.items)) stalePlaylists.add(id);
      directory = result;
      directoryVerifiedAt = Date.now();
      directoryError = '';
      onDirectory(publicDirectory(result));
      scheduleCacheSave();
      return result;
    }).catch(async error => {
      if (generation === revision && directoryTask === task && !disposed && canApply()) {
        if (error.code === LOGIN_EXPIRED) {
          await expireAccount(id, revision, canApply);
          if (!canApply()) return directory ?? { accountId: id, items: [] };
        } else {
          directoryError = 'QQ 音乐歌单目录读取失败，请重试';
          onDirectory(publicDirectory(directory ?? { accountId: id, items: [] }, directoryError));
        }
      }
      throw error;
    }) };
    directoryTask = task;
    try { return await task.result; }
    finally { if (directoryTask === task) directoryTask = undefined; }
  }
  async function musicu(accountId, module, method, param, revision) {
    await assertAccount(accountId, revision);
    const response = await session.fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST', credentials: 'include', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', Origin: origin, Referer: origin + '/' },
      body: JSON.stringify({ comm: { uin: accountId, format: 'json', ct: 24, cv: 0 }, req: { module, method, param } }),
    });
    if (!response.ok) throw new Error('QQ 音乐歌单服务暂不可用，请刷新后重试');
    const result = JSON.parse(await response.text(), (key, value, context) =>
      ['tid', 'id'].includes(key) && typeof value === 'number' && !Number.isSafeInteger(value) ? context.source : value);
    await assertAccount(accountId, revision);
    if (result?.code === LOGIN_EXPIRED || result?.req?.code === LOGIN_EXPIRED) {
      await expireAccount(accountId, revision);
      throw loginExpiredError();
    }
    if (result?.code !== 0 || result?.req?.code !== 0 || !result.req.data) throw new Error('QQ 音乐歌单操作失败，请刷新后重试');
    return result.req.data;
  }

  async function managePlaylist(input, onRefreshed) {
    const { account: accountId, operation, id } = input ?? {};
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    if (!['create', 'rename', 'delete'].includes(operation) || typeof accountId !== 'string' || validId(accountId) !== accountId ||
        operation !== 'create' && (typeof id !== 'string' || validId(id) !== id) ||
        operation !== 'delete' && (!name || [...name].length > 20 || /[\x00-\x1f\x7f]/.test(name))) {
      throw new Error('请填写有效的 QQ 音乐歌单名称或选择有效歌单，名称最多 20 个字符');
    }
    if (writing) throw new Error('正在同步 QQ 音乐歌单，请稍后重试');
    writing = true;
    try {
      const revision = generation;
      await assertAccount(accountId, revision);
      const method = operation === 'create' ? 'AddPlaylist' : operation === 'rename' ? 'EditPlaylist' : 'DelPlaylist';
      let param = { dirName: name };
      if (operation !== 'create') {
        const current = await collections(true);
        const dirId = current.items.find(item => item.id === id)?.dirId;
        if (!isEditableQQMusicDirectory(dirId) || current.accountId !== accountId) throw new Error('只能修改当前 QQ 音乐账号的自建歌单');
        param = { dirId };
        if (operation === 'rename') {
          const data = await musicu(accountId, 'music.srfDissInfo.aiDissInfo', 'uniform_get_Dissinfo',
            { dirid: dirId, optype: 3, tag: 1, userinfo: 0, song_begin: 0, song_num: 1, onlysong: 0 }, revision);
          const info = data.dirinfo;
          if (data.code !== 0 || String(info?.id) !== id || Number(info?.dirid) !== dirId ||
              typeof info.desc !== 'string' || typeof info.picurl !== 'string' || typeof info.picurl2 !== 'string' ||
              !Array.isArray(info.tag) || ![0, 1, 2].includes(info.dir_show)) {
            throw new Error('无法确认 QQ 音乐歌单详情，请刷新后重试');
          }
          param = { dirId, mask: 95, dirNewName: name, dirNewDesc: info.desc, dirNewPicUrl: info.picurl,
            dirNewPicUrl2: info.picurl2, dirNewtaglist: info.tag.map(item => String(item.id)).join(','), dirShow: info.dir_show };
        }
      }
      const data = await musicu(accountId, 'music.musicasset.PlaylistBaseWrite', method, param, revision);
      if (data.retCode !== 0) throw new Error('QQ 音乐未确认歌单修改，请先刷新歌单目录');
      const createdId = operation === 'create' ? validId(data.result?.tid) : '';
      if (id) {
        playlistTasks.delete(id);
        if (operation === 'delete') {
          playlists.delete(id);
          stalePlaylists.delete(id);
        }
      }
      directoryTask = undefined;
      const updated = await collections(true).catch(() => null);
      const matching = updated?.accountId === accountId && updated.items.find(item => item.id === (createdId || id));
      const refreshed = updated?.accountId === accountId && (operation === 'delete' ? !matching : matching?.name === name);
      if (refreshed && operation === 'rename' && onRefreshed) {
        const result = await playlist(accountId, id).catch(() => null);
        if (result && result.name === name && activeAccount === accountId && generation === revision) onRefreshed(result);
      }
      return createdId ? { refreshed, createdId } : { refreshed };
    } finally { writing = false; }
  }

  async function changeTracks(input, cleanup = false, onRefreshed) {
    const { account: accountId, operation, id, target, urls } = input ?? {};
    const valid = value => typeof value === 'string' && validId(value) === value && Boolean(value);
    if (!valid(accountId) || !valid(id) || !['add', 'del', 'move'].includes(operation) ||
        operation === 'move' && (!valid(target) || target === id) || !Array.isArray(urls) ||
        !urls.length || urls.length > MAX_TRACKS_PER_EDIT || urls.some(url => typeof url !== 'string' || url.length > 1000)) {
      throw new Error('请选择 QQ 音乐歌单和 1–500 首歌曲');
    }
    if (writing) throw new Error('正在同步 QQ 音乐歌单，请稍后重试');
    writing = true;
    try {
      const revision = generation;
      await assertAccount(accountId, revision);
      async function readOwnership() {
        const current = await collections(true);
        await assertAccount(accountId, revision);
        const source = current.items.find(item => item.id === id);
        const destination = operation === 'move' ? current.items.find(item => item.id === target) : undefined;
        if (!isReadableQQMusicDirectory(source?.dirId) ||
            operation === 'move' && (!isReadableQQMusicDirectory(destination?.dirId) || destination.dirId === source.dirId)) {
          throw new Error('只能修改当前 QQ 音乐账号的自建歌单或「我喜欢」');
        }
        return { source, destination };
      }
      const { source: sourceEntry, destination: targetEntry } = await readOwnership();
      const sourceDir = sourceEntry.dirId, targetDir = targetEntry?.dirId;
      let songsByUrl = new Map();
      const inputs = [...new Set(urls)];
      async function readTracks(playlistId, dirId, includeReferences = false, expectedCount) {
        await assertAccount(accountId, revision);
        const verifyMembers = !cleanup && expectedCount !== undefined && isEditableQQMusicDirectory(dirId);
        const result = await readAccountPlaylist(playlistId, { accountId, dirId }, revision, includeReferences || verifyMembers,
          alwaysContinue, verifyMembers ? count => count < expectedCount : undefined, verifyMembers);
        await assertAccount(accountId, revision);
        const verifiedSubset = verifyMembers && result.tracks.length < expectedCount && result.songReferences?.size > 0;
        if (result.id !== 'qqmusic-' + playlistId || result.partial && !verifiedSubset) {
          throw new Error('QQ 音乐歌单未完整读取，请刷新后重试');
        }
        return { urls: new Set(result.tracks.map(track => track.url)), tracks: result.tracks, songReferences: result.songReferences };
      }
      const source = await readTracks(id, sourceDir, operation !== 'add', sourceEntry.count);
      const sourceTracks = source.urls;
      const incompleteSource = sourceTracks.size < sourceEntry.count;
      if (sourceDir === QQ_MUSIC_LIKED_DIRECTORY_ID && sourceTracks.size !== sourceEntry.count) {
        throw new Error('QQ 音乐未完整读取「我喜欢」，请刷新后重试');
      }
      if (incompleteSource && cleanup) throw new Error('QQ 音乐歌单未完整读取，请刷新后重试');
      if (operation !== 'add' && incompleteSource &&
          inputs.some(url => !sourceTracks.has(url) || !source.songReferences?.has(url))) {
        throw new Error('QQ 音乐暂时无法核实所选歌曲，原歌单已保留，请刷新后重试');
      }
      if (cleanup) {
        const checked = await checkTracks(inputs, source.tracks.filter(track => inputs.includes(track.url)));
        await assertAccount(accountId, revision);
        if (checked.length !== inputs.length || checked.some(result => result.status !== 'invalid' || !sourceTracks.has(result.url))) {
          throw new Error('部分歌曲已变化，请重新检查失效歌曲');
        }
        songsByUrl = new Map(checked.map(({ url }) => [url, source.songReferences?.get(url)]));
        if ([...songsByUrl.values()].some(reference => !reference)) {
          throw new Error('QQ 音乐未返回部分失效歌曲的曲目编号，无法移除');
        }
      } else {
        for (let offset = 0; offset < inputs.length; offset += 6) {
          const batch = await Promise.all(inputs.slice(offset, offset + 6).map(url => {
            const reference = source.songReferences?.get(url);
            return reference ? { url, ...reference } : lookupTrackReference(url);
          }));
          for (const { url, songId, songType } of batch) songsByUrl.set(url, { songId, songType });
        }
      }
      const selected = [...songsByUrl.keys()];
      if (operation !== 'add' && selected.some(url => !sourceTracks.has(url))) {
        throw new Error('部分歌曲已不在原歌单中，请刷新后重新选择');
      }
      const attempted = new Set();
      async function write(playlistId, dirId, method, list) {
        for (let offset = 0; offset < list.length; offset += TRACK_WRITE_BATCH_SIZE) {
          const songs = list.slice(offset, offset + TRACK_WRITE_BATCH_SIZE).map(url => {
            const { songId, songType } = songsByUrl.get(url);
            return { songId, songType: writeSongType(songType) };
          });
          attempted.add(playlistId);
          const data = await musicu(accountId, 'music.musicasset.PlaylistDetailWrite', method,
            { dirId, tid: 0, bFmtUtf8: true, v_songInfo: songs }, revision);
          const result = data.result;
          if (data.retCode !== 0 || result &&
              !((result.dirId === dirId && String(result.tid) === playlistId) ||
                (result.dirId === 0 && String(result.tid) === '0'))) throw new Error('QQ 音乐未确认曲目修改');
        }
      }
      try {
        if (operation !== 'del') {
          const destination = operation === 'move' ? target : id;
          const before = operation === 'move' ? (await readTracks(target, targetDir, false, targetEntry.count)).urls : sourceTracks;
          if (targetDir === QQ_MUSIC_LIKED_DIRECTORY_ID && before.size !== targetEntry.count) {
            throw new Error('QQ 音乐未完整读取目标「我喜欢」，请刷新后重试');
          }
          const missing = selected.filter(url => !before.has(url));
          const destinationCount = (targetEntry ?? sourceEntry).count;
          if (Math.max(before.size, destinationCount ?? 0) + missing.length > 10000) throw new Error('目标 QQ 音乐歌单已达到 10000 首上限');
          await write(destination, operation === 'move' ? targetDir : sourceDir, 'AddSonglist', missing);
          const after = missing.length ? (await readTracks(destination, operation === 'move' ? targetDir : sourceDir,
            false, destinationCount === undefined ? undefined : destinationCount + missing.length)).urls : before;
          if (selected.some(url => !after.has(url))) throw new Error('未能确认目标歌单包含所选歌曲');
        }
        if (operation !== 'add') {
          const current = await readOwnership();
          if (current.source.dirId !== sourceDir || operation === 'move' && current.destination?.dirId !== targetDir) {
            throw new Error('QQ 音乐歌单归属已变化');
          }
          if (incompleteSource) {
            const fresh = await readTracks(id, sourceDir, true, current.source.count);
            if (selected.some(url => {
              const before = songsByUrl.get(url), latest = fresh.songReferences?.get(url);
              return !fresh.urls.has(url) || !latest || before.songId !== latest.songId || before.songType !== latest.songType;
            })) throw new Error('QQ 音乐所选曲目已变化，原歌单已保留');
          }
          await write(id, sourceDir, 'DelSonglist', selected);
          const after = await readTracks(id, sourceDir, false,
            sourceEntry.count === undefined ? undefined : Math.max(0, sourceEntry.count - selected.length));
          if (selected.some(url => after.urls.has(url))) throw new Error('未能确认原歌单已移除所选歌曲');
          if ([...sourceTracks].some(url => !songsByUrl.has(url) && !after.urls.has(url))) {
            throw new Error('QQ 音乐未能确认原歌单的其他歌曲，请刷新后核对');
          }
          if (!after.urls.size && (incompleteSource || sourceDir === QQ_MUSIC_LIKED_DIRECTORY_ID) &&
              (await readOwnership()).source.count !== 0) {
            throw new Error('QQ 音乐未返回完整的歌单，请刷新后核对');
          }
          // A stale directory may keep serving the previous full snapshot.
          // Exclude only verified removals from that fallback, never other missing rows.
          const cached = playlists.get(id);
          if (cached && revision === generation && activeAccount === accountId) {
            playlists.set(id, { ...cached, tracks: cached.tracks.filter(track => !songsByUrl.has(track.url)) });
          }
        }
        return cleanup ? { count: selected.length } : {};
      } catch (error) {
        if (!attempted.size) throw error;
        if (operation === 'move') return { warning: attempted.has(id)
          ? '已确认歌曲在目标歌单中，原歌单的移除结果未确认。请先刷新两个歌单。'
          : '未能完成移动，原歌单已保留。请先刷新两个歌单。' };
        return { warning: 'QQ 音乐尚未确认修改结果，请先刷新歌单再核对。' };
      } finally {
        for (const playlistId of attempted) {
          playlistTasks.delete(playlistId);
          if (playlists.has(playlistId)) stalePlaylists.add(playlistId);
        }
        if (attempted.size) {
          scheduleCacheSave();
          directoryTask = undefined;
          await collections(true).catch(() => {});
          await Promise.allSettled([...attempted].map(async playlistId => {
            const result = await playlist(accountId, playlistId, true);
            if (result && activeAccount === accountId && generation === revision) onRefreshed?.(result);
          }));
        }
      }
    } finally { writing = false; }
  }

  async function reorderTracks(input, onRefreshed) {
    const { account: accountId, id, from, target, after } = input ?? {};
    if (typeof accountId !== 'string' || validId(accountId) !== accountId || typeof id !== 'string' ||
        validId(id) !== id || typeof from !== 'string' || typeof target !== 'string' || typeof after !== 'boolean') {
      throw new Error('请选择有效的 QQ 音乐歌单和歌曲');
    }
    if (writing) throw new Error('正在同步 QQ 音乐歌单，请稍后重试');
    writing = true;
    try {
      const revision = generation;
      await assertAccount(accountId, revision);
      const current = await collections(true);
      await assertAccount(accountId, revision);
      const entry = current.items.find(item => item.id === id);
      if (current.accountId !== accountId || !isEditableQQMusicDirectory(entry?.dirId)) {
        throw new Error('只能修改当前 QQ 音乐账号的自建歌单');
      }
      const owner = { accountId, dirId: entry.dirId };
      const snapshot = await readAccountPlaylist(id, owner, revision, true);
      await assertAccount(accountId, revision);
      if (snapshot.id !== 'qqmusic-' + id || snapshot.partial ||
          (entry.count !== undefined && snapshot.tracks.length !== entry.count) ||
          new Set(snapshot.tracks.map(track => track.url)).size !== snapshot.tracks.length) {
        throw new Error('QQ 音乐歌单未完整读取，请刷新后重试');
      }
      if (from === target) return {};
      const { reorderTracks: moveTrack } = await import('../shared/library.mjs');
      const ordered = moveTrack(snapshot.tracks, from, target, after);
      if (ordered === snapshot.tracks) throw new Error('部分歌曲已不在歌单中，请刷新后重试');
      if (ordered.every((track, index) => track === snapshot.tracks[index])) return {};
      const pairs = [];
      const keys = new Set();
      for (const track of ordered) {
        const reference = snapshot.songReferences?.get(track.url);
        if (!reference || !Number.isSafeInteger(reference.songId) || reference.songId <= 0 ||
            !Number.isInteger(reference.songType) || reference.songType < 0 || reference.songType > 255) {
          throw new Error('QQ 音乐未返回完整的曲目编号，无法排序');
        }
        // The reader and writer use different song types.
        const { songId, songType } = reference;
        const writeType = writeSongType(songType);
        const key = songId + ':' + writeType;
        if (keys.has(key)) throw new Error('QQ 音乐返回了重复的曲目编号，无法排序');
        keys.add(key);
        pairs.push({ songId, songType: writeType });
      }
      const warning = { warning: 'QQ 音乐尚未确认新顺序，请刷新歌单后核对。' };
      try {
        const data = await musicu(accountId, 'music.musicasset.PlaylistDetailWrite', 'SeqSonglist',
          { dirId: entry.dirId, tid: JSON.rawJSON(id), v_songPair: pairs }, revision);
        if (data.retCode !== 0) return warning;
        const fetched = await readAccountPlaylist(id, owner, revision);
        await assertAccount(accountId, revision);
        const result = withDirectoryName(fetched, directory?.items.find(item => item.id === id));
        if (result.id !== snapshot.id || result.partial || result.tracks.length !== ordered.length ||
            result.tracks.some((track, index) => track.url !== ordered[index].url)) return warning;
        playlistTasks.delete(id);
        cachePlaylist(id, result);
        onPlaylist({ accountId, playlistId: id, result });
        onRefreshed?.(result);
        return {};
      } catch {
        return warning;
      }
    } finally { writing = false; }
  }

  function cachePlaylist(id, result) {
    playlists.delete(id);
    playlists.set(id, result);
    stalePlaylists.delete(id);
    while (playlists.size > MAX_CACHED_PLAYLISTS) {
      const visibleId = visiblePlaylist?.accountId === activeAccount ? visiblePlaylist.id : undefined;
      const oldest = [...playlists.keys()].find(id => id !== visibleId);
      playlists.delete(oldest);
    }
    scheduleCacheSave();
  }

  async function playlist(accountId, id, force = false, shouldContinue = alwaysContinue, opportunistic = false) {
    const revision = generation;
    if (!id || validId(id) !== id || await currentAccount() !== accountId || !accountId) {
      throw new Error('QQ 音乐账号歌单已不可用，请重新选择');
    }
    const listed = await collections(false, shouldContinue);
    await assertAccount(accountId, revision);
    if (!shouldContinue()) return null;
    const entry = listed.items.find(item => item.id === id);
    if (listed.accountId !== accountId || !entry) throw new Error('此 QQ 音乐歌单已从账号中移除');
    const cached = playlists.get(id);
    const stale = stalePlaylists.has(id);
    if (cached && !force && !stale) {
      playlists.delete(id);
      playlists.set(id, cached);
      return cached;
    }
    const pending = playlistTasks.get(id);
    if (pending?.revision === revision) {
      // A forced refresh must read again if the older lookup started before this directory snapshot.
      if (force && pending.directory !== listed) {
        await pending.result.catch(() => {});
        return playlist(accountId, id, true, shouldContinue, opportunistic);
      }
      const existing = pending.consumers.get(shouldContinue);
      pending.consumers.set(shouldContinue, { notify: force || existing?.notify, opportunistic: opportunistic && (existing?.opportunistic ?? true) });
      return pending.result;
    }
    const consumers = new Map([[shouldContinue, { notify: force, opportunistic }]]);
    const task = { revision, directory: listed, consumers, result: (async () => {
      let result;
      try {
        result = await readAccountPlaylist(id, { accountId, dirId: entry.dirId }, revision, false,
          () => [...consumers.keys()].some(continueReading => continueReading()),
          count => qqMusicPlaylistNeedsUpdate(entry.count, count, cached?.tracks.length, stale));
      } catch (error) {
        if (error.code === LOGIN_EXPIRED) throw error;
        await assertAccount(accountId, revision);
        const latest = directory?.items.find(item => item.id === id);
        if (!force && stale && cached?.tracks.length && latest?.dirId === entry.dirId && playlistTasks.get(id) === task) {
          return withDirectoryName({ ...cached, partial: true }, latest);
        }
        if (latest?.dirId === entry.dirId && playlistTasks.get(id) === task &&
            visiblePlaylist?.accountId === accountId && visiblePlaylist.id === id &&
            [...consumers].some(([continues, consumer]) => consumer.notify && continues())) {
          onPlaylist({ accountId, playlistId: id, error: 'QQ 音乐歌单更新失败，请稍后重试' });
        }
        throw error;
      }
      await assertAccount(accountId, revision);
      if (playlistTasks.get(id) !== task) throw new Error('QQ 音乐歌单已更新，请重新读取');
      const activeConsumers = [...consumers].filter(([continueReading]) => continueReading());
      if (!activeConsumers.length) return null;
      const latest = directory?.items.find(item => item.id === id);
      if (!latest || latest.dirId !== entry.dirId) throw new Error('QQ 音乐歌单已变化，请刷新后重试');
      if (result.id !== `qqmusic-${id}`) throw new Error('QQ 音乐返回了其他歌单');
      if (latest.count > 0 && !result.tracks.length) {
        if (!cached?.tracks.length || cached.partial) {
          const { incompleteBindingCollection } = await import('../shared/playlist-bindings.mjs');
          throw incompleteBindingCollection('QQ 音乐歌单未完整读取，请稍后重试');
        }
        result = { ...result, partial: true };
      }
      // Directory and song responses can reflect different upstream snapshots.
      const countChanged = stale || latest.count !== entry.count;
      if (qqMusicPlaylistNeedsUpdate(latest.count, result.tracks.length, cached?.tracks.length, countChanged)) {
        result = { ...result, partial: true };
      }
      const retain = activeConsumers.some(([, consumer]) => !consumer.opportunistic);
      if (result.partial) {
        if (retain || stale) stalePlaylists.add(id);
        result = withDirectoryName(cached?.tracks.length ? { ...cached, partial: true } : result, latest);
        scheduleCacheSave();
      } else {
        result = withDirectoryName(result, latest);
        if (playlists.size < MAX_CACHED_PLAYLISTS || playlists.has(id) || retain) {
          cachePlaylist(id, result);
        }
      }
      if (activeConsumers.some(([, consumer]) => consumer.notify)) onPlaylist({ accountId, playlistId: id, result });
      return result;
    })() };
    playlistTasks.set(id, task);
    try { return await task.result; }
    finally { if (playlistTasks.get(id) === task) playlistTasks.delete(id); }
  }
  function matchesPlaylistSource(id, sourceEntry) {
    const latest = directory?.items.find(item => item.id === id);
    return latest?.dirId === sourceEntry?.dirId && latest?.count === sourceEntry?.count && latest?.name === sourceEntry?.name;
  }
  async function readSourcePlaylist(id, shouldContinue = alwaysContinue, { confirmDirectory = false, guardBinding = false, identifyAccount = false } = {}) {
    if (!validId(id) || !shouldContinue()) return null;
    const accountId = await currentAccount();
    const revision = generation;
    const isCurrent = () => !disposed && shouldContinue() && revision === generation && activeAccount === accountId;
    const accountEntry = () => directory?.accountId === accountId ? directory.items.find(item => item.id === id) : undefined;
    if (!isCurrent()) return null;
    let directoryFailure;
    if (confirmDirectory && accountId && !directory?.items.some(item => item.id === id) &&
        (directoryTask || Date.now() - directoryVerifiedAt >= QQ_MUSIC_DIRECTORY_RECHECK_MS)) {
      try { await collections(true, isCurrent); }
      catch (error) {
        if (error.code === LOGIN_EXPIRED) throw error;
        directoryFailure = error;
      }
      if (!isCurrent()) return null;
    }
    let sourceEntry;
    const readAccountSource = async () => {
      const entry = accountEntry();
      if (!entry) return null;
      const result = await playlist(accountId, id, true, isCurrent);
      if (!result || !isCurrent()) return null;
      sourceEntry = entry;
      return identifyAccount ? { ...result, accountPlaylist: { accountId, playlistId: id } } : result;
    };
    const readSignedIn = async () => {
      await assertAccount(accountId, revision);
      const linked = await readAccountPlaylist(id, { accountId }, revision, false, shouldContinue);
      await assertAccount(accountId, revision);
      if (!isCurrent()) return null;
      if (accountEntry()) return readAccountSource();
      return linked?.id === 'qqmusic-' + id ? linked : null;
    };
    let result;
    if (accountEntry()) {
      result = await readAccountSource();
    } else if (directoryFailure) {
      result = await readSignedIn();
      if (!result || result.partial) throw directoryFailure;
    } else {
      const { readQQMusicPlaylistAfterDirectoryMiss } = await import('../shared/qqmusic-refresh.mjs');
      result = await readQQMusicPlaylistAfterDirectoryMiss(() => lookupPlaylist(id), async recoverDirectory => {
        if (!accountId) return null;
        if (accountEntry()) return readAccountSource();
        if (!recoverDirectory) return null;
        await assertAccount(accountId, revision);
        // Concurrent misses can share a directory read. A recent attempt also covers other inaccessible lists.
        const refreshDirectory = directoryTask || Date.now() - directoryRecoveryAt >= QQ_MUSIC_DIRECTORY_RECHECK_MS;
        if (refreshDirectory && !directoryTask) directoryRecoveryAt = Date.now();
        const latest = refreshDirectory ? await collections(true, isCurrent).catch(() => null) : directory;
        await assertAccount(accountId, revision);
        if (!latest?.items.some(item => item.id === id) || !isCurrent()) return null;
        return readAccountSource();
      }, isCurrent, accountId ? readSignedIn : undefined);
    }
    return result && guardBinding ? { ...result, isCurrent: () => isCurrent() && matchesPlaylistSource(id, sourceEntry) } : result;
  }
  async function followPlaylist(id, expectedAccount, updateLibrary) {
    const accountId = await currentAccount();
    const revision = generation;
    const isCurrent = () => !disposed && revision === generation && accountId === activeAccount;
    const changed = () => new Error('QQ 音乐账号或歌单已变化，请重新打开歌单');
    if (expectedAccount !== undefined && accountId !== expectedAccount) throw changed();
    const result = await readSourcePlaylist(id, isCurrent, { confirmDirectory: true, guardBinding: true });
    if (!result || result.id !== 'qqmusic-' + id || !result.isCurrent()) throw changed();
    if (result.partial) throw new Error('QQ 音乐歌单未完整读取，请刷新后再关注');
    const { saveQQMusicPlaylist } = await import('../shared/library.mjs');
    return updateLibrary(async current => {
      if (await currentAccount() !== accountId || !result.isCurrent()) throw changed();
      if (current.playlists.some(playlist => playlist.id === result.id)) return current;
      return saveQQMusicPlaylist(current, result);
    });
  }
  async function refreshPlaylist(accountId, id, shouldContinue = alwaysContinue) {
    // Update the directory before a user-initiated read. The new song count may
    // already be visible when a newly-created playlist was cached as empty.
    const revision = generation;
    await assertAccount(accountId, revision);
    try {
      await collections(true, shouldContinue);
    } catch (error) {
      if (error.code === LOGIN_EXPIRED || [401, 403, 429].includes(error.httpStatus) ||
          directory?.accountId !== accountId || !directory.items.some(entry => entry.id === id)) throw error;
    }
    if (!shouldContinue()) return null;
    await assertAccount(accountId, revision);
    return playlist(accountId, id, true, shouldContinue);
  }
  async function refresh(shouldContinue = alwaysContinue, onRefreshed, sourceIds = [], onDirectoryReady, scanUnopened) {
    const previous = await currentAccount();
    if (!shouldContinue()) return false;
    let directoryRefreshed = true;
    const current = await collections(true, shouldContinue).catch(error => {
      if (error.code === LOGIN_EXPIRED || [401, 403, 429].includes(error.httpStatus) ||
          !directory || directory.accountId !== previous) throw error;
      directoryRefreshed = false;
      return directory;
    });
    if (!shouldContinue()) return false;
    if (current.accountId !== previous) return false;
    const revision = generation;
    const isCurrent = () => !disposed && shouldContinue() && revision === generation && activeAccount === current.accountId;
    if (directoryRefreshed) onDirectoryReady?.();
    const refreshIds = new Set();
    if (visiblePlaylist?.accountId === current.accountId && current.items.some(entry => entry.id === visiblePlaylist.id)) {
      refreshIds.add(visiblePlaylist.id);
    }
    const accountIds = new Set(current.items.map(entry => entry.id));
    for (const id of sourceIds) if (accountIds.has(id)) refreshIds.add(id);
    for (const id of playlists.keys()) refreshIds.add(id);
    queuePendingQQMusicPlaylists(stalePlaylists, refreshIds);
    const priority = new Set(refreshIds);
    if (scanUnopened !== 'all') queuePendingQQMusicPlaylists(unopenedRetries, refreshIds);
    if (scanUnopened === 'all' && directoryRefreshed) {
      for (const id of accountIds) refreshIds.add(id);
    } else if (scanUnopened === 'batch' && directoryRefreshed) {
      nextUnopened = queueUnopenedQQMusicPlaylists(current.items, refreshIds, nextUnopened);
      scheduleCacheSave();
    }
    let complete = directoryRefreshed;
    for (const id of refreshIds) {
      if (!isCurrent()) return false;
      const backgroundScan = !priority.has(id);
      const sourceEntry = directory?.items.find(item => item.id === id);
      const isSourceCurrent = () => isCurrent() && matchesPlaylistSource(id, sourceEntry);
      const result = await playlist(current.accountId, id, true, isCurrent, backgroundScan).catch(() => null);
      if (!isCurrent()) return false;
      if (!result || result.partial || !isSourceCurrent()) {
        if (backgroundScan) unopenedRetries.add(id);
        complete = false;
      } else {
        unopenedRetries.delete(id);
        onRefreshed?.({ ...result, isCurrent: isSourceCurrent });
      }
    }
    return complete && !stalePlaylists.size && !unopenedRetries.size;
  }
  async function finishLogin(pending) {
    const current = () => !pending.isDestroyed() && pendingLoginWindow === pending;
    try {
      const id = await currentAccount();
      if (!id || !current()) return;
      const revision = generation;
      const result = await collections(true, current);
      if (result.accountId === id && generation === revision && current()) pending.close();
    } catch { /* Keep the login page open while the account cannot be confirmed. */ }
  }
  async function login() {
    const initial = await account();
    if (!window || window.isDestroyed()) {
      const page = new BrowserWindow({ parent, title: initial.profile ? 'QQ 音乐账号' : '登录 QQ 音乐', width: 960, height: 720, show: false,
        autoHideMenuBar: true, webPreferences: { session, contextIsolation: true, sandbox: true, nodeIntegration: false } });
      window = page;
      if (!initial.profile) pendingLoginWindow = page;
      page.once('closed', () => {
        if (pendingLoginWindow === page) pendingLoginWindow = undefined;
        if (window !== page) return;
        window = undefined;
        if (initial.profile && !disposed) onBrowseClosed?.();
      });
      const wc = page.webContents;
      wc.setAudioMuted(true);
      wc.setUserAgent(wc.getUserAgent().replace(/\s(?:Electron|shengban|kilikili)\/\S+/gi, ''));
      const intercept = (event, next) => { if (!allowedPage(event.url || next)) event.preventDefault(); };
      wc.on('will-navigate', intercept);
      wc.on('will-redirect', intercept);
      wc.setWindowOpenHandler(({ url }) => {
        if (allowedPage(url)) void page.loadURL(url).catch(() => {});
        return { action: 'deny' };
      });
      try { await page.loadURL(origin + '/'); }
      catch (error) {
        if (window === page) window = undefined;
        if (!page.isDestroyed()) page.destroy();
        throw error;
      }
    }
    if (window && !window.isDestroyed()) { window.show(); window.focus(); }
    return account();
  }
  return {
    account,
    async collections(force, shouldContinue) {
      const result = await collections(force, shouldContinue);
      return publicDirectory(result, result.accountId === activeAccount ? directoryError : '');
    },
    cachedDirectory() {
      return publicDirectory(directory ?? { accountId: activeAccount, items: [] }, directoryError || 'QQ 音乐歌单目录暂不可用，请重试');
    },
    managePlaylist, changeTracks, reorderTracks, playlist, refreshPlaylist, readSourcePlaylist, followPlaylist, refresh, login,
    isAccountPlaylist: id => directory?.items.some(entry => entry.id === id),
    guardSourceSnapshot() {
      const revision = generation;
      return () => !disposed && revision === generation;
    },
    setVisiblePlaylist(accountId, id) {
      visiblePlaylist = accountId && validId(accountId) === accountId && id && validId(id) === id
        ? { accountId, id } : undefined;
    },
    async logout() {
      const page = window;
      window = undefined;
      if (page && !page.isDestroyed()) page.destroy();
      await session.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers'] });
      await currentAccount();
      change();
      await saveCache();
      return { profile: null };
    },
    dispose() {
      disposed = true;
      clearTimeout(changeTimer);
      session.cookies.removeListener('changed', changed);
      if (window && !window.isDestroyed()) window.destroy();
      return cacheTimer ? saveCache() : cacheWrites;
    },
  };
}

module.exports = { createQQMusicAccount, qqMusicIdentity };
