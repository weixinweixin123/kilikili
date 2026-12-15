const musicQualitySchema = import('../shared/music-quality.mjs');
const schema = import('../shared/netease.mjs');
const { createNeteaseContent } = require('./netease-content.cjs');
const writeEndpoints = new Set(['playlist_tracks', 'playlist_create', 'playlist_delete', 'playlist_name_update', 'song_order_update']);
const management = list => ({ canManage: Number.isInteger(list?.specialType) && list.specialType !== 5 });
const isRateLimit = code => code === -460 || code === 429;
const rateLimitPauseMs = 60000;
const unconfirmedWrite = '未能确认网易云歌单修改结果，请先刷新歌单核实后再操作';

function createNeteaseService({ auth, api: suppliedApi, timeout = 15000, directoryRetryDelayMs = 800, now = Date.now }) {
  let api, cookie = '', loaded = false, loadTask, loginTask, profile = null, qrKey = '', loginRevision = 0;
  let authRevision = 0, editing = false;
  const limits = new Map();
  function activeLimit(name) {
    const endpoint = limits.get(name), shared = limits.get('*');
    return (endpoint?.until ?? 0) > (shared?.until ?? 0) ? endpoint : shared;
  }
  function rateLimitedUntil(names = [...limits.keys()]) {
    return Math.max(0, limits.get('*')?.until ?? 0, ...names.map(name => limits.get(name)?.until ?? 0));
  }
  function limitError(name, writeSent = false) {
    const limit = activeLimit(name);
    const seconds = Math.max(1, Math.ceil(((limit?.until ?? 0) - now()) / 1000));
    const reason = limit?.code === 429 ? '网易云请求过于频繁，已暂停应用请求'
      : name === 'song_url_v1' ? '网易云暂时限制了播放请求' : '网易云暂时限制了当前操作的请求';
    const action = writeSent ? '刷新歌单核实修改结果' : '重试';
    return Object.assign(new Error(`${reason}，约 ${seconds} 秒后可${action}`), { code: 'NETEASE_RATE_LIMITED' });
  }
  const checkAuth = revision => {
    if (revision !== authRevision) throw new Error('网易云账号已变更，请重新选择歌单');
  };
  const load = async () => {
    if (loaded) return;
    if (!loadTask) {
      const revision = authRevision;
      loadTask = auth.load().then(value => {
        if (revision === authRevision) cookie = value;
        loaded = true;
      }).finally(() => { loadTask = undefined; });
    }
    await loadTask;
  };
  async function call(name, input = {}, checkCode = true, revision) {
    await load();
    if (revision !== undefined) checkAuth(revision);
    const requestedAt = now();
    if (requestedAt < (activeLimit(name)?.until ?? 0)) throw limitError(name);
    api ||= suppliedApi || require('./netease-api.cjs').createNeteaseApi();
    let timer;
    try {
      const response = await Promise.race([
        api[name]({ ...input, cookie, timestamp: requestedAt }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), timeout); }),
      ]);
      // playlist_tracks wraps the request result once more on its normal success path.
      const body = name === 'playlist_tracks' && response?.body?.body
        ? response.body.body : response?.body;
      if (!body || typeof body !== 'object') throw new Error('response');
      const code = Number(body.code ?? body.data?.code);
      // QR and account endpoints accept special codes, but must still report a restriction.
      if (isRateLimit(code)) throw { body: { code } };
      if (checkCode && code !== 200) {
        throw Object.assign(new Error('response'), { body: { code } });
      }
      return body;
    } catch (error) {
      const code = Number(error?.body?.code) || 0;
      if (isRateLimit(code)) {
        // -460 may reject a particular endpoint even when other APIs work normally.
        // Keep HTTP-style frequency limits shared, and do not extend pauses for old in-flight calls.
        const key = code === 429 ? '*' : name;
        if (requestedAt >= (limits.get(key)?.until ?? 0)) {
          limits.set(key, { until: now() + rateLimitPauseMs, code });
        }
        throw limitError(name, writeEndpoints.has(name));
      }
      if (code === 301 || code === 302) throw new Error('网易云登录已失效，请重新扫码登录');
      if (writeEndpoints.has(name)) throw new Error(unconfirmedWrite);
      const timedOut = ['ETIMEDOUT', 'ECONNABORTED'].includes(error?.code);
      const network = ['ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'].includes(error?.code);
      const server = code >= 500 && code < 600;
      const text = timedOut ? '网易云请求超时，请稍后刷新'
        : server ? `网易云服务暂不可用（${code}），请稍后刷新`
        : code ? `网易云接口返回异常（${code}），请稍后刷新`
        : error?.message === 'response' ? '网易云返回的数据异常，请稍后刷新'
        : '网易云连接失败，请检查网络后重试';
      throw Object.assign(new Error(text), { retryable: timedOut || network || server });
    } finally { clearTimeout(timer); }
  }
  const pageNumber = value => Number.isInteger(value) && value > 0 && value <= 1000 ? value : 1;
  const content = createNeteaseContent({ call });
  const safeProfile = async value => {
    const { neteaseId, neteaseCover } = await schema;
    const id = neteaseId(value?.userId);
    return id ? { id, name: String(value.nickname || '网易云用户').slice(0, 100), avatar: neteaseCover(value.avatarUrl) } : null;
  };
  async function account() {
    const revision = authRevision;
    const body = await call('login_status', {}, false);
    const next = await safeProfile(body.data?.profile || body.profile);
    if (revision === authRevision) {
      if (profile?.id !== next?.id) content.clear();
      profile = next;
    }
    return { profile: revision === authRevision ? next : profile };
  }
  async function startLogin() {
    const revision = ++loginRevision;
    qrKey = '';
    const key = (await call('login_qr_key')).data?.unikey;
    if (typeof key !== 'string' || !key || key.length > 512) throw new Error('网易云二维码生成失败，请重试');
    const image = (await call('login_qr_create', { key, qrimg: true })).data?.qrimg;
    if (typeof image !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 1000000) {
      throw new Error('网易云二维码生成失败，请重试');
    }
    if (revision !== loginRevision) return null;
    qrKey = key;
    return { image };
  }
  function checkLogin() {
    if (!loginTask) loginTask = pollLogin().finally(() => { loginTask = undefined; });
    return loginTask;
  }
  async function pollLogin() {
    const key = qrKey, revision = loginRevision;
    if (!key) return { status: 'expired' };
    const body = await call('login_qr_check', { key, noCookie: true }, false);
    if (revision !== loginRevision || key !== qrKey) return { status: 'expired' };
    if (body.code === 803) {
      if (typeof body.cookie !== 'string' || !body.cookie.includes('MUSIC_U=') || body.cookie.length > 50000) {
        throw new Error('网易云登录未返回有效凭据，请重新扫码');
      }
      // Do not publish or persist a login that the user canceled while waiting.
      const nextCookie = body.cookie;
      await auth.save(nextCookie);
      if (revision !== loginRevision) { await auth.save(cookie); return { status: 'expired' }; }
      cookie = nextCookie;
      qrKey = '';
      authRevision++;
      content.clear();
      const state = await account();
      if (revision !== loginRevision) return { status: 'expired' };
      if (!state.profile) throw new Error('网易云登录未完成，请重新扫码');
      return { status: 'authorized', ...state };
    }
    if (body.code === 800) { qrKey = ''; return { status: 'expired' }; }
    if (body.code === 801) return { status: 'waiting' };
    if (body.code === 802) return { status: 'scanned' };
    throw new Error('网易云登录检查失败，请重试');
  }
  function cancelLogin() { loginRevision++; qrKey = ''; }
  async function logout() {
    cancelLogin();
    authRevision++;
    content.clear();
    cookie = ''; profile = null; loaded = true;
    await auth.save('');
    return { profile: null };
  }
  async function playlists(page = 1) {
    page = pageNumber(page);
    const revision = authRevision;
    const state = profile ? { profile } : await account();
    if (!state.profile) throw new Error('请先登录网易云音乐');
    checkAuth(revision);
    const input = { uid: state.profile.id, limit: 30, offset: (page - 1) * 30 };
    let body;
    try { body = await call('user_playlist', input, true, revision); }
    catch (error) {
      // Retry only this read once. Never repeat a successful or uncertain write.
      if (!error.retryable) throw error;
      await new Promise(resolve => setTimeout(resolve, directoryRetryDelayMs));
      checkAuth(revision);
      body = await call('user_playlist', input, true, revision);
    }
    if (revision !== authRevision) throw new Error('网易云账号已变更，请刷新歌单');
    const { neteaseId, neteaseCover } = await schema;
    return { page, hasMore: body.more === true, items: (body.playlist || []).flatMap(item => {
      const id = neteaseId(item?.id);
      return id ? [{ id, name: String(item.name || '网易云歌单').slice(0, 80), cover: neteaseCover(item.coverImgUrl),
        count: Math.max(0, Number(item.trackCount) || 0), owner: String(item.creator?.nickname || '').slice(0, 100),
        ...(neteaseId(item.creator?.userId) ? { creatorId: neteaseId(item.creator.userId) } : {}), ...management(item) }] : [];
    }) };
  }
  async function search(keywords, page = 1) {
    if (typeof keywords !== 'string' || !keywords.trim() || keywords.length > 200) throw new Error('请输入 1–200 字的搜索关键词');
    page = pageNumber(page);
    const body = await call('cloudsearch', { keywords: keywords.trim(), type: 1, limit: 30, offset: (page - 1) * 30 });
    const { neteaseTrack } = await schema;
    const total = Math.max(0, Number(body.result?.songCount) || 0);
    return { tracks: (body.result?.songs || []).map(neteaseTrack).filter(Boolean), page, total, hasMore: page * 30 < total };
  }
  async function matchAudio(audioFP, duration) {
    if (typeof audioFP !== 'string' || !/^[A-Za-z0-9+/=]{4,100000}$/.test(audioFP) ||
        !Number.isFinite(duration) || duration < 3 || duration > 9) throw new Error('无效的识曲指纹');
    const body = await call('audio_match', { audioFP, duration });
    const { neteaseTrack } = await schema;
    const seen = new Set();
    return (Array.isArray(body.data?.result) ? body.data.result : []).slice(0, 20).flatMap(item => {
      const track = neteaseTrack(item?.song);
      if (!track || seen.has(track.url)) return [];
      seen.add(track.url);
      return [track];
    }).slice(0, 5);
  }
  async function playlist(input, page = 1, all = false, pinnedUrl = '') {
    const revision = authRevision;
    const { neteasePlaylistId, neteaseId, neteaseTrack, neteaseCover, NETEASE_PLAYLIST_PAGE_SIZE } = await schema;
    const id = neteasePlaylistId(input);
    if (!id) throw new Error('请输入有效的网易云歌单链接或 ID');
    page = pageNumber(page);
    const body = await call('playlist_detail', { id });
    if (revision !== authRevision) throw new Error('网易云账号已变更，请刷新歌单');
    const list = body.playlist;
    if (!list || neteaseId(list.id) !== id || !Array.isArray(list.trackIds)) throw new Error('网易云歌单暂不可访问，请检查登录和歌单权限');
    const ids = list.trackIds.map(item => neteaseId(item.id));
    if (ids.some(value => !value) || ids.length > 10000) throw new Error('网易云歌单数据异常或超过 10000 首');
    if (Number(list.trackCount) > ids.length) throw new Error('网易云歌单未能完整读取，请登录后重试');
    // Move just the ID before paging, so pinning never requires all song details.
    const pin = !all && pinnedUrl ? ids.indexOf((await schema).neteaseSongId(pinnedUrl)) : -1;
    if (pin > 0) ids.unshift(...ids.splice(pin, 1));
    const start = (page - 1) * NETEASE_PLAYLIST_PAGE_SIZE;
    const adjacent = index => ids[index] ? 'kilikili-netease:' + ids[index] : undefined;
    const requested = all ? ids : ids.slice(start, start + NETEASE_PLAYLIST_PAGE_SIZE);
    const requestedIds = new Set(requested);
    const songs = new Map();
    // Playlist detail often carries complete metadata for the first songs.
    for (const song of Array.isArray(list.tracks) ? list.tracks : []) {
      const songId = neteaseId(song?.id);
      if (!requestedIds.has(songId) || !Array.isArray(song.ar || song.artists) ||
          !(Number(song.dt || song.duration) > 0)) continue;
      const track = neteaseTrack(song);
      if (track) songs.set(songId, track);
    }
    const missing = [...requestedIds].filter(songId => !songs.has(songId));
    for (let i = 0; i < missing.length; i += 200) {
      const details = await call('song_detail', { ids: missing.slice(i, i + 200).join(',') });
      if (revision !== authRevision) throw new Error('网易云账号已变更，请刷新歌单');
      for (const song of details.songs || []) {
        const track = neteaseTrack(song);
        if (track) songs.set(neteaseId(song.id), track);
      }
    }
    const tracks = requested.map(id => songs.get(id));
    if (tracks.some(track => !track)) throw new Error('部分网易云歌曲未能读取，未导入不完整歌单，请重试');
    return { id, name: String(list.name || '网易云歌单').slice(0, 80), cover: neteaseCover(list.coverImgUrl),
      ...(neteaseId(list.creator?.userId) ? { creatorId: neteaseId(list.creator.userId) } : {}),
      ...management(list),
      ...(pinnedUrl && !all ? { beforePage: adjacent(start - 1), afterPage: adjacent(start + requested.length) } : {}),
      tracks, total: ids.length, page, hasMore: !all && page * NETEASE_PLAYLIST_PAGE_SIZE < ids.length };
  }
  async function mutation(input, action) {
    if (editing) throw new Error('正在修改网易云歌单，请等待完成');
    editing = true;
    const revision = authRevision;
    try {
      const tools = await schema;
      checkAuth(revision);
      const accountId = tools.neteaseId(input?.account);
      if (!accountId) throw new Error('请选择有效的网易云账号');
      await load(); checkAuth(revision);
      if (!cookie) throw new Error('请先登录网易云音乐');
      const state = await account(); checkAuth(revision);
      if (!state.profile) throw new Error('网易云登录已失效，请重新扫码登录');
      if (state.profile.id !== accountId) throw new Error('网易云账号已变更，请重新选择歌单');
      const owned = async (value, full = false) => {
        const id = tools.neteasePlaylistId(value);
        if (!id) throw new Error('请选择有效的网易云歌单');
        const body = await call('playlist_detail', { id }, true, revision);
        checkAuth(revision);
        const list = body.playlist;
        if (tools.neteaseId(list?.id) !== id) throw new Error('网易云歌单暂不可访问，请刷新后重试');
        if (tools.neteaseId(list.creator?.userId) !== accountId) throw new Error('只能修改当前网易云账号自己创建的歌单');
        let ids;
        if (full) {
          if (!Array.isArray(list.trackIds)) throw new Error('网易云歌单未能完整读取，请刷新后重试');
          ids = list.trackIds.map(item => tools.neteaseId(item?.id));
          if (ids.some(id => !id) || ids.length > 10000 || new Set(ids).size !== ids.length ||
              Number(list.trackCount) > ids.length) throw new Error('网易云歌单未能完整读取或数据异常，未修改歌曲顺序');
        }
        return { id, list, ids };
      };
      return await action({ ...tools, accountId, revision, owned, check: () => checkAuth(revision) });
    } finally { editing = false; }
  }
  async function managePlaylist(input) {
    if (!['create', 'rename', 'delete'].includes(input?.operation)) throw new Error('无效的网易云歌单操作');
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (input.operation !== 'delete' && (!name || name.length > 80 || /[\u0000-\u001f]/.test(name))) {
      throw new Error('请输入 1–80 字的网易云歌单名称');
    }
    return mutation(input, async ({ accountId, revision, owned, neteaseId, neteaseCover }) => {
      if (input.operation === 'create') {
        const body = await call('playlist_create', { name, privacy: '0', type: 'NORMAL' }, true, revision);
        const id = neteaseId(body.playlist?.id || body.id);
        if (!id) throw new Error('网易云已返回创建结果，但歌单 ID 未确认，请刷新歌单核实后再操作');
        return { account: accountId, id, operation: 'create', created: { id, name,
          cover: neteaseCover(body.playlist?.coverImgUrl), count: 0, owner: '', creatorId: accountId, canManage: true } };
      }
      const { id, list } = await owned(input.id);
      if (!management(list).canManage) throw new Error('网易云系统歌单不可删除或重命名，或当前歌单类型尚未确认');
      await call(input.operation === 'delete' ? 'playlist_delete' : 'playlist_name_update',
        input.operation === 'delete' ? { id } : { id, name }, true, revision);
      return { account: accountId, id, operation: input.operation,
        ...(input.operation === 'delete' ? { deleted: true } : { renamed: name }) };
    });
  }
  async function moveTracks(input) {
    const { neteasePlaylistId, neteaseSongId } = await schema;
    const source = neteasePlaylistId(input?.source), target = neteasePlaylistId(input?.target);
    if (!source || !target || source === target || !Array.isArray(input?.urls) || !input.urls.length || input.urls.length > 500) {
      throw new Error('请选择不同的网易云来源、目标歌单和 1–500 首歌曲');
    }
    const selected = [...new Set(input.urls.map(neteaseSongId))];
    if (selected.some(id => !id)) throw new Error('只能移动网易云歌曲');
    return mutation(input, async ({ accountId, revision, owned, check }) => {
      const from = await owned(source, true), to = await owned(target, true);
      const sourceIds = new Set(from.ids), targetIds = new Set(to.ids);
      if (selected.some(id => !sourceIds.has(id))) throw new Error('部分歌曲已不在原网易云歌单中，请刷新后重新选择');
      const missing = selected.filter(id => !targetIds.has(id));
      if (to.ids.length + missing.length > 10000) throw new Error('目标网易云歌单歌曲数量超过上限，未移动');
      const result = { account: accountId, id: source, ids: [source, target], operation: 'move', count: selected.length };
      let stage = 'add';
      try {
        if (missing.length) await call('playlist_tracks', { pid: target, op: 'add', tracks: missing.join(',') }, true, revision);
        check();
        stage = 'verify';
        const verified = await owned(target, true);
        if (!selected.every(id => verified.ids.includes(id))) throw new Error('unconfirmed');
        check();
        stage = 'remove';
        // Recheck source access after target verification, before removing its memberships.
        await owned(source);
        await call('playlist_tracks', { pid: source, op: 'del', tracks: selected.join(',') }, true, revision);
        return result;
      } catch {
        return { ...result, warning: stage === 'remove'
          ? '已确认歌曲在目标歌单中，但原歌单的移除结果未确认。请刷新两个歌单核实，不要重复移动。'
          : '目标歌单的加入结果未确认，未执行原歌单移除。请先刷新两个歌单核实。' };
      }
    });
  }
  async function reorderTracks(input) {
    const { neteasePlaylistId, neteaseSongId } = await schema;
    const id = neteasePlaylistId(input?.id), song = neteaseSongId(input?.url);
    const direction = input?.direction, anchor = neteaseSongId(input?.target);
    if (!id || !song || !(direction === -1 || direction === 1 ||
        direction === undefined && anchor && anchor !== song && typeof input?.after === 'boolean')) {
      throw new Error('请选择有效的网易云歌曲排序位置');
    }
    return mutation(input, async ({ accountId, revision, owned }) => {
      const { ids } = await owned(id, true);
      const index = ids.indexOf(song);
      if (index < 0) throw new Error('歌曲已不在网易云歌单中，请刷新后重新排序');
      if (direction === -1 || direction === 1) {
        const next = index + direction;
        if (next >= 0 && next < ids.length) [ids[index], ids[next]] = [ids[next], ids[index]];
      } else {
        if (!ids.includes(anchor)) throw new Error('目标歌曲已不在网易云歌单中，请刷新后重新排序');
        ids.splice(index, 1);
        ids.splice(ids.indexOf(anchor) + (input.after ? 1 : 0), 0, song);
      }
      await call('song_order_update', { pid: id, ids: JSON.stringify(ids) }, true, revision);
      return { account: accountId, id, operation: 'reorder' };
    });
  }
  async function changeTracks(input) {
    if (editing) throw new Error('正在修改网易云歌单，请等待完成');
    editing = true;
    const revision = authRevision;
    try {
      const { neteaseId, neteasePlaylistId, neteaseSongId } = await schema;
      checkAuth(revision);
      const id = neteasePlaylistId(input?.id), accountId = neteaseId(input?.account);
      if (!id || !accountId || !['add', 'del'].includes(input?.operation) ||
          !Array.isArray(input?.urls) || !input.urls.length || input.urls.length > 500) {
        throw new Error('请选择有效的网易云歌单和 1–500 首网易云歌曲');
      }
      const ids = [...new Set(input.urls.map(neteaseSongId))];
      if (ids.some(value => !value)) throw new Error('只能将网易云歌曲同步到网易云歌单，不支持 B 站或本地文件');
      await load();
      checkAuth(revision);
      if (!cookie) throw new Error('请先登录网易云音乐');
      const state = await account();
      checkAuth(revision);
      if (!state.profile) throw new Error('网易云登录已失效，请重新扫码登录');
      if (state.profile.id !== accountId) throw new Error('网易云账号已变更，请重新选择歌单');
      const body = await call('playlist_detail', { id }, true, revision);
      checkAuth(revision);
      if (neteaseId(body.playlist?.id) !== id) throw new Error('网易云歌单暂不可访问，请刷新后重试');
      if (neteaseId(body.playlist.creator?.userId) !== accountId) throw new Error('只能修改当前网易云账号自己创建的歌单');
      await call('playlist_tracks', { pid: id, op: input.operation, tracks: ids.join(',') }, true, revision);
      return { account: accountId, id, operation: input.operation, count: ids.length };
    } finally { editing = false; }
  }
  async function stream(identity, quality, reportQuality, signal) {
    const { neteaseQuality, isNeteaseQuality, qualityLabels } = await musicQualitySchema;
    const level = neteaseQuality(quality);
    const { neteaseSongId, neteaseStreamUrl } = await schema;
    const id = neteaseSongId(identity);
    if (!id) throw new Error('无效的网易云歌曲');
    const revision = authRevision;
    // This desktop app authenticates with a web QR session. Select its web protocol
    // explicitly; the dependency defaults to mobile EAPI, which can return -460
    // for a song whose web request succeeds with the same account and permissions.
    if (signal?.aborted) return null;
    const body = await call('song_url_v1', { id, level, crypto: 'weapi' }, true, revision);
    if (signal?.aborted) return null;
    checkAuth(revision);
    const song = Array.isArray(body.data) ? body.data.find(item => String(item?.id) === id) : null;
    const unavailable = '这首网易云歌曲暂不可播放，请检查登录、会员或版权权限';
    if (song && isRateLimit(song.code)) throw new Error('网易云暂时限制了播放请求，请稍后重试');
    // Only the standard request can classify a track as unavailable. A higher tier
    // may be missing or trial-only even when the full standard stream is allowed.
    if (level !== 'standard' && song && [200, 403, 404].includes(song.code) &&
        (!song.url || song.freeTrialInfo || song.code !== 200)) return null;
    if (song?.freeTrialInfo && song.code === 200) {
      throw Object.assign(new Error('这首歌曲仅可试听，请在网易云确认播放权限'), { code: 'NETEASE_TRACK_UNAVAILABLE' });
    }
    if (song && [200, 404].includes(song.code) && !song.url) {
      const [result] = await checkTracks([identity], revision);
      if (result.status === 'invalid') throw Object.assign(new Error('网易云提示这首歌曲因版权或下架而无法播放'),
        { code: 'NETEASE_TRACK_UNAVAILABLE' });
    }
    if (!song || song.code !== 200 || !song.url) throw new Error(unavailable);
    const url = neteaseStreamUrl(song.url);
    if (!url) throw new Error('网易云音频地址不可用，请重试');
    const bitrate = Number.isFinite(song.br) && song.br >= 1000 && song.br <= 10000000 ? Math.round(song.br / 1000) : 0;
    const actual = isNeteaseQuality(song.level) ? qualityLabels[song.level].split(' · ')[0] : '';
    reportQuality?.(bitrate && bitrate <= 320 && !['lossless', 'hires', 'jymaster'].includes(song.level)
      ? bitrate + ' kbps' : actual || (song.type === 'flac' ? 'FLAC' : ''));
    return url;
  }
  async function checkTracks(urls, revision = authRevision) {
    const { neteaseId, neteaseSongId, neteaseTrack } = await schema;
    if (!Array.isArray(urls) || !urls.length || urls.length > 200) throw new Error('请选择 1–200 首网易云歌曲');
    const ids = urls.map(neteaseSongId);
    if (ids.some(id => !id)) throw new Error('无效的网易云歌曲');
    const body = await call('song_detail', { ids: [...new Set(ids)].join(',') }, true, revision);
    checkAuth(revision);
    const songs = new Map((Array.isArray(body.songs) ? body.songs : []).map(song => [neteaseId(song?.id), neteaseTrack(song)]));
    const privileges = new Map((Array.isArray(body.privileges) ? body.privileges : [])
      .filter(entry => entry && typeof entry === 'object').map(entry => [neteaseId(entry.id), entry]));
    return ids.map(id => {
      const track = songs.get(id);
      const privilege = privileges.get(id);
      const invalid = privilege?.cs !== true && typeof privilege?.st === 'number' && privilege.st < 0 &&
        !(Number(privilege.pl) > 0);
      const available = Boolean(track && privilege?.st === 0 && (privilege.cs === true || Number(privilege.pl) > 0));
      return { url: `kilikili-netease:${id}`, ...(track ? { track } : {}),
        ...(invalid ? { status: 'invalid', reason: 'netease-unavailable' }
          : available ? { status: 'valid', reason: 'available' } : { status: 'unknown', reason: 'unverified' }) };
    });
  }
  async function cleanupPlaylist(input) {
    const revision = authRevision;
    const { neteaseId, neteasePlaylistId } = await schema;
    const id = neteasePlaylistId(input?.id), accountId = neteaseId(input?.account);
    if (!id || !accountId) throw new Error('请选择有效的网易云歌单');
    const state = await account();
    checkAuth(revision);
    if (state.profile?.id !== accountId) throw new Error('网易云账号已变更或未登录，请重新选择歌单');
    const body = await call('playlist_detail', { id }, true, revision);
    checkAuth(revision);
    const list = body.playlist;
    if (neteaseId(list?.id) !== id || neteaseId(list.creator?.userId) !== accountId) {
      throw new Error('只能清理当前网易云账号自己创建的歌单');
    }
    const ids = Array.isArray(list.trackIds) ? list.trackIds.map(track => neteaseId(track?.id)) : null;
    if (!ids || ids.length > 10000 || Number(list.trackCount) > ids.length || ids.some(id => !id)) {
      throw new Error('网易云歌单未能完整读取，请稍后重试');
    }
    return [...new Set(ids)].map(id => `kilikili-netease:${id}`);
  }
  return { account, startLogin, checkLogin, cancelLogin, logout, playlists, search, playlist, changeTracks,
    managePlaylist, moveTracks, reorderTracks, stream, checkTracks, cleanupPlaylist, matchAudio,
    rateLimitedUntil,
    hasCredentials: async () => { await load(); return Boolean(cookie); },
    lyrics: content.lyrics, comments: content.comments,
    flush: async () => { cancelLogin(); await loginTask?.catch(() => {}); await auth.flush(); await api?.close?.(); } };
}
module.exports = { createNeteaseService };
