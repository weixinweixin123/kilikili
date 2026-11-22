const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const schema = import('../shared/playlist-bindings.mjs');
const library = import('../shared/library.mjs');

function createPlaylistBindings({ filePath, librarySync, providers, onChange = () => {}, now = Date.now,
  intervalMs = 600000, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let entries = [], loading, tail = Promise.resolve(), timer, started = false, disposed = false, busy = false;
  const status = () => ({ busy, bindings: entries.map(({ seen, ...entry }) => ({ ...entry })) });
  const notify = () => onChange(status());
  const serial = action => {
    const task = tail.then(async () => { if (disposed) throw new Error('应用正在关闭'); await load(); return action(); });
    tail = task.catch(() => {}); return task;
  };
  async function load() {
    return loading ||= (async () => {
      try {
        if ((await fs.stat(filePath)).size > 32 * 1024 * 1024) throw new Error('oversize');
        const value = JSON.parse(await fs.readFile(filePath, 'utf8'));
        const { bindingSourceId, MAX_BOUND_TRACKS } = await schema;
        const { canonicalTrackUrl } = await library;
        if (value?.version !== 1 || !Array.isArray(value.bindings) || value.bindings.length > 100) throw new Error('format');
        const ids = new Set();
        entries = value.bindings.map(entry => {
          if (!/^[a-f0-9-]{36}$/.test(entry?.id) || ids.has(entry.id) || !/^[a-zA-Z0-9_-]{1,80}$/.test(entry.playlistId) ||
              entry.playlistId === 'recycle-bin' || !entry.sourceId || bindingSourceId(entry.provider, entry.sourceId) !== entry.sourceId ||
              !Array.isArray(entry.seen) || entry.seen.length > MAX_BOUND_TRACKS ||
              entry.seen.some(url => canonicalTrackUrl(url) !== url || (entry.provider === 'netease' ? !url.startsWith('kilikili-netease:') : !url.startsWith('https://www.bilibili.com/video/')))) throw new Error('format');
          ids.add(entry.id);
          return { id: entry.id, playlistId: entry.playlistId, provider: entry.provider, sourceId: entry.sourceId,
            name: String(entry.name || '').slice(0, 100), seen: [...new Set(entry.seen)], lastCheckedAt: Math.max(0, Number(entry.lastCheckedAt) || 0),
            added: 0, unavailable: 0, error: '' };
        });
      } catch (error) { if (error.code !== 'ENOENT') throw new Error('歌单绑定配置读取失败，原文件已保留'); }
    })();
  }
  async function persist(next = entries) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.${randomUUID()}.tmp`;
    try { await fs.writeFile(temporary, JSON.stringify({ version: 1, bindings: next }), 'utf8'); await fs.rename(temporary, filePath); }
    finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
  }
  function schedule(delay = intervalMs) {
    if (timer) clearTimer(timer);
    if (!started || disposed || !intervalMs || !entries.length) return;
    timer = setTimer(() => { timer = undefined; void sync().catch(() => {}); }, delay);
    timer?.unref?.();
  }
  async function refresh(entry) {
    const result = await providers[entry.provider].read(entry.sourceId);
    const { normalizeTrack, libraryTrackEdits, editTrackFields, appendUniqueTracks } = await library;
    const { MAX_BOUND_TRACKS } = await schema;
    if (result.id !== entry.sourceId || !Array.isArray(result.tracks) || result.tracks.length > MAX_BOUND_TRACKS) throw new Error('远端歌单返回数据异常');
    const tracks = result.tracks.map(normalizeTrack);
    if (tracks.some(track => !track || (entry.provider === 'netease' ? track.kind !== 'netease' : track.kind))) throw new Error('远端歌单包含无效歌曲');
    const seen = new Set(entry.seen), incoming = tracks.filter(track => !seen.has(track.url));
    const allSeen = [...new Set([...entry.seen, ...tracks.map(track => track.url)])];
    if (allSeen.length > MAX_BOUND_TRACKS) throw new Error('此绑定累计歌曲超过 10000 首，请重新绑定或整理来源');
    let added = 0, exists = true;
    await librarySync.updateLibrary(current => {
      if (disposed) throw new Error('应用正在关闭');
      const playlist = current.playlists.find(list => list.id === entry.playlistId);
      if (!playlist) { exists = false; return current; }
      const edits = libraryTrackEdits(current);
      const merged = appendUniqueTracks(playlist.tracks, incoming.map(track => {
        const custom = edits.get(track.url) || track.aliases?.map(url => edits.get(url)).find(Boolean);
        return custom ? editTrackFields(track, custom) : track;
      }));
      added = merged.added;
      return !added ? current : { ...current, playlists: current.playlists.map(list => list === playlist ? { ...list, tracks: merged.tracks } : list) };
    });
    if (!exists) { entries = entries.filter(item => item !== entry); await persist(); return; }
    const next = { ...entry, name: String(result.name || entry.name).slice(0, 100), seen: allSeen,
      lastCheckedAt: now(), added, unavailable: Math.max(0, Number(result.unavailable) || 0), error: '' };
    await persist(entries.map(item => item === entry ? next : item));
    entries = entries.map(item => item === entry ? next : item);
  }
  function sync(playlistId) {
    return serial(async () => {
      busy = true; notify();
      try {
        // Network reads run outside the library write queue. Each append uses its latest snapshot.
        for (const entry of [...entries]) {
          if (disposed) break;
          if (playlistId && entry.playlistId !== playlistId) continue;
          if (!(await librarySync.loadLibrary()).library?.playlists.some(list => list.id === entry.playlistId)) {
            entries = entries.filter(item => item !== entry); await persist(); continue;
          }
          try { await refresh(entry); }
          catch (error) { entry.error = error.message || '绑定更新失败，请重试'; }
          notify();
        }
      } finally { busy = false; notify(); schedule(); }
      return status();
    });
  }
  return {
    status: () => serial(status),
    list: provider => serial(async () => {
      if (!providers[provider]) throw new Error('请选择网易云或B站');
      return providers[provider].list();
    }),
    bind: input => serial(async () => {
      const { bindingSourceId } = await schema;
      const sourceId = bindingSourceId(input?.provider, input?.source);
      const current = (await librarySync.loadLibrary()).library;
      if (!sourceId || !current?.playlists.some(list => list.id === input?.playlistId)) throw new Error('请选择有效的歌单和远端来源');
      if (entries.some(entry => entry.playlistId === input.playlistId && entry.provider === input.provider && entry.sourceId === sourceId)) throw new Error('这个来源已绑定到当前歌单');
      if (entries.length >= 100) throw new Error('最多绑定 100 个来源');
      const entry = { id: randomUUID(), playlistId: input.playlistId, provider: input.provider, sourceId, name: '', seen: [], lastCheckedAt: 0, added: 0, unavailable: 0, error: '' };
      // Persist the binding first, so an initial network failure remains visible and can retry.
      await persist([...entries, entry]); entries.push(entry); busy = true; notify();
      try { await refresh(entry); } catch (error) { entry.error = error.message || '初次导入失败，请重试'; }
      finally { busy = false; notify(); schedule(); }
      return status();
    }),
    remove: id => serial(async () => { const next = entries.filter(entry => entry.id !== id); await persist(next); entries = next; notify(); schedule(); return status(); }),
    sync,
    async start() { await load(); started = true; schedule(5000); },
    async dispose() { disposed = true; if (timer) clearTimer(timer); await tail; },
  };
}
module.exports = { createPlaylistBindings };
