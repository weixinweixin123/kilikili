const schema = import('../shared/netease.mjs');

function createNeteaseService({ auth, api: suppliedApi, timeout = 15000 }) {
  let api, cookie = '', loaded = false, loadTask, loginTask, profile = null, qrKey = '', loginRevision = 0;
  let authRevision = 0;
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
  async function call(name, input = {}, checkCode = true) {
    await load();
    api ||= suppliedApi || require('./netease-api.cjs').createNeteaseApi();
    let timer;
    try {
      const response = await Promise.race([
        api[name]({ ...input, cookie, timestamp: Date.now() }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeout); }),
      ]);
      const body = response?.body;
      if (!body || typeof body !== 'object') throw new Error('response');
      const code = body.code ?? body.data?.code;
      if (checkCode && code !== 200) {
        if (code === 301 || code === 302) throw Object.assign(new Error('auth'), { expired: true });
        if (code === -460) throw Object.assign(new Error('risk'), { restricted: true });
        throw new Error('response');
      }
      return body;
    } catch (error) {
      if (error?.expired || [301, 302].includes(error?.body?.code)) throw new Error('网易云登录已失效，请重新扫码登录');
      if (error?.restricted || error?.body?.code === -460) throw new Error('网易云暂时限制了当前网络的请求，请稍后重试');
      throw new Error('网易云请求失败，请检查网络后重试');
    } finally { clearTimeout(timer); }
  }
  const pageNumber = value => Number.isInteger(value) && value > 0 && value <= 1000 ? value : 1;
  const safeProfile = async value => {
    const { neteaseId, neteaseCover } = await schema;
    const id = neteaseId(value?.userId);
    return id ? { id, name: String(value.nickname || '网易云用户').slice(0, 100), avatar: neteaseCover(value.avatarUrl) } : null;
  };
  async function account() {
    const revision = authRevision;
    const body = await call('login_status', {}, false);
    const next = await safeProfile(body.data?.profile || body.profile);
    if (revision === authRevision) profile = next;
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
    cookie = ''; profile = null; loaded = true;
    await auth.save('');
    return { profile: null };
  }
  async function playlists(page = 1) {
    page = pageNumber(page);
    const revision = authRevision;
    const state = profile ? { profile } : await account();
    if (!state.profile) throw new Error('请先登录网易云音乐');
    const body = await call('user_playlist', { uid: state.profile.id, limit: 30, offset: (page - 1) * 30 });
    if (revision !== authRevision) throw new Error('网易云账号已变更，请刷新歌单');
    const { neteaseId, neteaseCover } = await schema;
    return { page, hasMore: body.more === true, items: (body.playlist || []).flatMap(item => {
      const id = neteaseId(item?.id);
      return id ? [{ id, name: String(item.name || '网易云歌单').slice(0, 80), cover: neteaseCover(item.coverImgUrl),
        count: Math.max(0, Number(item.trackCount) || 0), owner: String(item.creator?.nickname || '').slice(0, 100) }] : [];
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
  async function playlist(input, page = 1, all = false) {
    const { neteasePlaylistId, neteaseId, neteaseTrack, neteaseCover } = await schema;
    const id = neteasePlaylistId(input);
    if (!id) throw new Error('请输入有效的网易云歌单链接或 ID');
    page = pageNumber(page);
    const body = await call('playlist_detail', { id });
    const list = body.playlist;
    if (!list || neteaseId(list.id) !== id || !Array.isArray(list.trackIds)) throw new Error('网易云歌单暂不可访问，请检查登录和歌单权限');
    const ids = list.trackIds.map(item => neteaseId(item.id));
    if (ids.some(value => !value) || ids.length > 10000) throw new Error('网易云歌单数据异常或超过 10000 首');
    if (Number(list.trackCount) > ids.length) throw new Error('网易云歌单未能完整读取，请登录后重试');
    const requested = all ? ids : ids.slice((page - 1) * 50, page * 50);
    const songs = new Map();
    for (let i = 0; i < requested.length; i += 200) {
      const details = await call('song_detail', { ids: requested.slice(i, i + 200).join(',') });
      for (const song of details.songs || []) {
        const track = neteaseTrack(song);
        if (track) songs.set(neteaseId(song.id), track);
      }
    }
    const tracks = requested.map(id => songs.get(id));
    if (tracks.some(track => !track)) throw new Error('部分网易云歌曲未能读取，未导入不完整歌单，请重试');
    return { id, name: String(list.name || '网易云歌单').slice(0, 80), cover: neteaseCover(list.coverImgUrl),
      tracks, total: ids.length, page, hasMore: !all && page * 50 < ids.length };
  }
  async function stream(identity) {
    const { neteaseSongId, neteaseStreamUrl } = await schema;
    const id = neteaseSongId(identity);
    if (!id) throw new Error('无效的网易云歌曲');
    const body = await call('song_url_v1', { id, level: 'standard' });
    const song = body.data?.find(item => String(item.id) === id);
    if (!song || song.code !== 200 || !song.url) throw new Error('这首网易云歌曲暂不可播放，请检查登录、会员或版权权限');
    if (song.freeTrialInfo) throw new Error('这首歌曲仅可试听，请在网易云确认播放权限');
    const url = neteaseStreamUrl(song.url);
    if (!url) throw new Error('网易云音频地址不可用，请重试');
    return url;
  }
  return { account, startLogin, checkLogin, cancelLogin, logout, playlists, search, playlist, stream,
    flush: async () => { cancelLogin(); await loginTask?.catch(() => {}); await auth.flush(); await api?.close?.(); } };
}
module.exports = { createNeteaseService };
