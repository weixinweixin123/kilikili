const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { readJson } = require('./library-sync.cjs');
const { normalizeNeteaseRefreshMinutes } = require('./ui-settings-store.cjs');
const schema = import('../shared/netease.mjs');
const CACHE_BYTES = 8 * 1024 * 1024;
const FULL_PLAYLIST_BYTES = 1024 * 1024;

// Persist only public metadata, never cookies, local paths or expiring audio URLs.
function createNeteaseRefresh({ filePath, service, loadMinutes, onAccount = () => {}, onUpdate = () => {},
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, startupDelay = 1500 }) {
  let profile = null, entries = new Map(), generation = 0, minutes = 30;
  let loading, accountTask, cycle, timer, writeTimer, writes = Promise.resolve(), started = false, disposed = false;
  let settingsRevision = 0, retryAt = 0, metadataRevision = 0;
  const pending = new Map(), attempts = new Map();
  const interval = () => minutes * 60000;
  const pauseRemaining = () => (service.rateLimitedUntil?.(['login_status', 'user_playlist', 'playlist_detail', 'song_detail']) ?? 0) - now();
  const pageRetryAt = key => (attempts.get(key) ?? -Infinity) + Math.min(interval(), 300000);
  const pageNumber = page => Number.isInteger(page) && page > 0 && page <= 1000 ? page : 1;
  const isCurrent = revision => !disposed && revision === generation;
  async function cleanProfile(value) {
    const { neteaseId, neteaseCover } = await schema;
    return neteaseId(value?.id) ? { id: neteaseId(value.id), name: String(value.name || '网易云用户').slice(0, 100),
      avatar: neteaseCover(value.avatar) } : null;
  }
  async function cleanValue(key, value) {
    const { neteaseId, neteaseCover, neteaseSongId, NETEASE_PLAYLIST_PAGE_SIZE } = await schema;
    const parts = key.split(':'), page = Number(parts.at(-1));
    if (pageNumber(page) !== page || value?.page !== page) return null;
    // The upstream first page may include extra system playlists beyond its requested limit.
    if (parts[0] === 'd' && parts.length === 2 && Array.isArray(value.items) && value.items.length <= 100) {
      const items = value.items.map(item => neteaseId(item?.id) ? {
        id: neteaseId(item.id), name: String(item.name || '网易云歌单').slice(0, 80), cover: neteaseCover(item.cover),
        count: Math.max(0, Math.min(10000, Number(item.count) || 0)), owner: String(item.owner || '').slice(0, 100),
        ...(neteaseId(item.creatorId) ? { creatorId: neteaseId(item.creatorId) } : {}),
        ...(typeof item.canManage === 'boolean' ? { canManage: item.canManage } : {}),
      } : null);
      return items.every(Boolean) ? { page, hasMore: value.hasMore === true, items } : null;
    }
    const full = parts[0] === 'f';
    if ((!full && parts[0] !== 'p') || parts.length !== 3 || !neteaseId(parts[1]) || neteaseId(parts[1]) !== value?.id ||
        !Array.isArray(value.tracks) || (full ? page !== 1 || value.hasMore || value.tracks.length !== value.total
          : value.tracks.length > NETEASE_PLAYLIST_PAGE_SIZE) ||
        !Number.isInteger(value.total) || value.total < 0 || value.total > 10000) return null;
    const tracks = value.tracks.map(track => {
      const id = neteaseSongId(track?.url);
      return id && typeof track.title === 'string' ? { url: `kilikili-netease:${id}`, kind: 'netease',
        title: track.title.slice(0, 300), artist: String(track.artist || '').slice(0, 100),
        duration: Math.max(0, Math.min(86400, Number(track.duration) || 0)), cover: neteaseCover(track.cover) } : null;
    });
    return tracks.every(Boolean) ? { id: value.id, name: String(value.name || '网易云歌单').slice(0, 80),
      ...(neteaseId(value.creatorId) ? { creatorId: neteaseId(value.creatorId) } : {}),
      ...(typeof value.canManage === 'boolean' ? { canManage: value.canManage } : {}),
      cover: neteaseCover(value.cover), tracks, total: value.total, page, hasMore: value.hasMore === true } : null;
  }
  function trim() {
    for (const [prefix, limit] of [['f:', 2], ['p:', 20], ['d:', 100]]) {
      const keys = [...entries.keys()].filter(key => key.startsWith(prefix));
      while (keys.length > limit) {
        const key = keys.shift(); entries.delete(key); attempts.delete(key);
      }
    }
  }
  function load() {
    loading ||= (async () => {
      try {
        const data = await readJson(filePath, CACHE_BYTES);
        if (data?.version !== 1 || !Array.isArray(data.entries)) return;
        profile = await cleanProfile(data.profile);
        if (!profile) return;
        for (const entry of data.entries.slice(-122)) {
          if (typeof entry?.key !== 'string' || !Number.isFinite(entry.at) || entry.at < 0) continue;
          const value = await cleanValue(entry.key, entry.value);
          if (value) entries.set(entry.key, { value, at: Math.min(entry.at, now()) });
        }
        trim();
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('NetEase metadata cache unavailable:', error.message);
      }
    })();
    return loading;
  }
  function save() {
    if (writeTimer) clearTimer(writeTimer);
    writeTimer = setTimer(() => { writeTimer = undefined; queueWrite(); }, 250);
    writeTimer?.unref?.();
  }
  function queueWrite() {
    const snapshot = [...entries].map(([key, entry]) => ({ key, ...entry }));
    let text = JSON.stringify({ version: 1, profile, entries: snapshot });
    if (Buffer.byteLength(text) > CACHE_BYTES) {
      text = JSON.stringify({ version: 1, profile, entries: snapshot.filter(entry => !entry.key.startsWith('f:')) });
    }
    const task = writes.then(async () => {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const temporary = `${filePath}.${randomUUID()}.tmp`;
      try { await fs.writeFile(temporary, text, 'utf8'); await fs.rename(temporary, filePath); }
      finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
    });
    writes = task.catch(error => console.warn('NetEase metadata cache save failed:', error.message));
    return writes;
  }
  async function acceptAccount(state, revision = generation) {
    await load();
    const next = await cleanProfile(state.profile);
    if (!isCurrent(revision)) throw new Error('网易云账号已变更，请刷新歌单');
    const changed = profile?.id !== next?.id;
    if (changed) {
      generation++; entries.clear(); pending.clear(); attempts.clear();
    }
    profile = next; save();
    if (changed && started && minutes) wake(0);
    return { profile };
  }
  async function account(force = false) {
    await load();
    if (!force && profile) return { profile };
    if (accountTask) return accountTask;
    const revision = generation;
    const task = service.account().then(async state => {
      if (!isCurrent(revision)) throw new Error('网易云账号已变更，请刷新歌单');
      const previous = profile?.id;
      const result = await acceptAccount(state, revision);
      if (previous !== profile?.id) onAccount(result);
      return result;
    }).finally(() => { if (accountTask === task) accountTask = undefined; });
    accountTask = task;
    return task;
  }
  async function invalidateAccount() {
    await load();
    generation++; profile = null; entries.clear(); pending.clear(); attempts.clear(); accountTask = undefined; retryAt = 0;
    save();
  }
  function due(key) {
    const entry = entries.get(key);
    return (!entry || now() - entry.at >= interval()) && now() >= pageRetryAt(key);
  }
  function fetchKey(key, notify = false) {
    const existing = pending.get(key);
    if (existing) return existing;
    const revision = generation, accountId = profile?.id;
    const parts = key.split(':'), page = Number(parts.at(-1));
    const full = parts[0] === 'f';
    attempts.set(key, now());
    while (attempts.size > 240) attempts.delete(attempts.keys().next().value);
    const task = Promise.resolve().then(() => parts[0] === 'd'
      ? service.playlists(page) : service.playlist(parts[1], page, full)).then(async result => {
      const value = await cleanValue(key, result);
      if (!isCurrent(revision) || accountId !== profile?.id) throw new Error('网易云账号已变更，请刷新歌单');
      if (pending.get(key) !== task) throw new Error('网易云歌单已更新，请重新读取');
      if (!value) throw new Error('网易云歌单数据异常，请重试');
      entries.delete(key);
      if (!full || Buffer.byteLength(JSON.stringify(value)) <= FULL_PLAYLIST_BYTES) entries.set(key, { value, at: now() });
      trim(); save();
      if (notify && parts[0] === 'p') onUpdate({ account: accountId, kind: 'playlist', result: value });
      return value;
    }).catch(error => {
      // The shared pause already throttles restricted reads. Keep this page due when it ends.
      if (error?.code === 'NETEASE_RATE_LIMITED' && pending.get(key) === task) attempts.set(key, null);
      throw error;
    }).finally(() => { if (pending.get(key) === task) pending.delete(key); });
    pending.set(key, task);
    return task;
  }
  async function playlists(page = 1, force = false) {
    await load();
    if (!profile) await account();
    page = pageNumber(page);
    const key = `d:${page}`, cached = entries.get(key);
    if (cached && !force) {
      entries.delete(key); entries.set(key, cached);
      if (started && minutes && due(key)) wake(0);
      return cached.value;
    }
    return fetchKey(key);
  }
  async function playlist(input, page = 1, all = false, force = false, pinnedUrl = '') {
    await load();
    const { neteasePlaylistId } = await schema;
    const id = neteasePlaylistId(input);
    if (!id) throw new Error('请输入有效的网易云歌单链接或 ID');
    // A customized page cannot replace the shared, original-order page cache.
    if (!all && pinnedUrl && (await schema).neteaseSongId(pinnedUrl)) return service.playlist(id, pageNumber(page), false, pinnedUrl);
    if (all && !profile) return service.playlist(id, page, true);
    page = all ? 1 : pageNumber(page);
    const key = `${all ? 'f' : 'p'}:${id}:${page}`, cached = entries.get(key);
    if (cached && !force && (!all || !minutes || now() - cached.at < interval())) {
      entries.delete(key); entries.set(key, cached);
      if (!all && started && minutes && due(key)) wake(0);
      return cached.value;
    }
    return fetchKey(key);
  }
  async function changeTracks(input) {
    return mutate('changeTracks', input);
  }
  async function mutate(method, input) {
    await load();
    const revision = generation;
    const result = await service[method](input);
    if (!isCurrent(revision) || profile?.id !== result.account) return result;
    metadataRevision++;
    const ids = result.ids || [result.id];
    const affected = key => key.startsWith('d:') || ids.some(id => key.startsWith(`p:${id}:`) || key === `f:${id}:1`);
    for (const map of [entries, pending, attempts]) {
      for (const key of map.keys()) if (affected(key)) map.delete(key);
    }
    save();
    onUpdate({ account: result.account, kind: 'invalidated', id: result.id,
      ...(result.ids ? { ids: result.ids } : {}), ...(result.deleted ? { deleted: true } : {}),
      ...(typeof result.renamed === 'string' ? { renamed: result.renamed.slice(0, 80) } : {}),
      ...(result.created ? { created: result.created } : {}) });
    return result;
  }
  function wake(delay) {
    if (!started || disposed) return;
    if (timer) clearTimer(timer);
    timer = setTimer(() => {
      timer = undefined;
      void refreshDue().catch(() => { retryAt = now() + Math.min(interval(), 300000); })
        .finally(() => { if (started && minutes && !disposed) schedule(); });
    }, Math.max(delay, pauseRemaining()));
    timer?.unref?.();
  }
  function schedule() {
    const pause = pauseRemaining();
    if (pause > 0) { wake(Math.max(1000, pause, retryAt - now())); return; }
    const keys = profile ? ['d:1', ...entries.keys(), ...attempts.keys()] : [];
    const next = keys.map(key => {
      const entry = entries.get(key);
      return Math.max(entry ? entry.at + interval() : 0, pageRetryAt(key)) - now();
    });
    wake(Math.max(1000, retryAt - now(), Math.min(interval(), ...next)));
  }
  async function runCycle() {
    await load();
    if (!minutes || disposed || now() < retryAt || pauseRemaining() > 0) return;
    // Account verification is background-only; cached UI reads never await this network call.
    try {
      if (service.hasCredentials && !await service.hasCredentials()) {
        if (profile) { await invalidateAccount(); onAccount({ profile: null }); }
        return;
      }
      await account(true); retryAt = 0;
    }
    catch (error) {
      if (error?.code !== 'NETEASE_RATE_LIMITED') retryAt = now() + Math.min(interval(), 300000);
      return;
    }
    if (!profile || !minutes || disposed) return;
    const revision = generation, directoryRevision = metadataRevision;
    const directoryDue = due('d:1') || [...entries.keys(), ...attempts.keys()].some(key => key.startsWith('d:') && due(key));
    if (directoryDue) {
      try {
        const pages = [];
        for (let page = 1; page <= 100 && isCurrent(revision) && minutes; page++) {
          if (pauseRemaining() > 0) return;
          const key = `d:${page}`;
          const value = due(key) ? await fetchKey(key) : entries.get(key)?.value;
          if (!value) break;
          pages.push(value);
          if (!value.hasMore) {
            for (const key of entries.keys()) if (key.startsWith('d:') && Number(key.slice(2)) > page) entries.delete(key);
            save(); break;
          }
        }
        if (isCurrent(revision) && directoryRevision === metadataRevision && pages.length && !pages.at(-1).hasMore)
          onUpdate({ account: profile.id, kind: 'directory', pages });
      } catch { /* Keep the last usable directory and retry with backoff. */ }
    }
    const keys = [...entries.keys()].filter(key => key.startsWith('p:') && due(key));
    for (const key of keys) {
      if (!isCurrent(revision) || !minutes || pauseRemaining() > 0) break;
      try { await fetchKey(key, true); } catch { /* A failed page must not block other cached playlists. */ }
    }
  }
  function refreshDue() {
    if (!cycle) cycle = runCycle().finally(() => { cycle = undefined; });
    return cycle;
  }
  return {
    account, acceptAccount, invalidateAccount, playlists, playlist, changeTracks, refreshDue,
    managePlaylist: input => mutate('managePlaylist', input),
    moveTracks: input => mutate('moveTracks', input),
    reorderTracks: input => mutate('reorderTracks', input),
    start() {
      if (started || disposed) return;
      started = true;
      const revision = settingsRevision;
      void Promise.resolve().then(loadMinutes).then(value => {
        if (revision !== settingsRevision) return;
        minutes = normalizeNeteaseRefreshMinutes(value);
        if (minutes && !disposed) wake(startupDelay);
      }).catch(() => { if (!disposed && minutes && revision === settingsRevision) wake(startupDelay); });
    },
    setMinutes(value) {
      settingsRevision++;
      minutes = normalizeNeteaseRefreshMinutes(value);
      if (timer) { clearTimer(timer); timer = undefined; }
      if (minutes) wake(0);
    },
    async dispose() {
      disposed = true; generation++;
      if (timer) clearTimer(timer);
      if (writeTimer) { clearTimer(writeTimer); writeTimer = undefined; }
      await load(); await queueWrite();
    },
  };
}
module.exports = { createNeteaseRefresh };
