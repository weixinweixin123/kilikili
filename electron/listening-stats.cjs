const { randomUUID } = require('node:crypto');
const { createWorkspaceStore } = require('./workspace-store.cjs');
const library = import('../shared/library.mjs');
const listening = import('../shared/listening.mjs');
const syncSchema = import('../shared/listening-sync.mjs');

function dayKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
}

function cutoff(days, now) {
  const date = new Date(now);
  date.setDate(date.getDate() - days + 1);
  return dayKey(date);
}

function createListeningStats(filePath, {
  now = Date.now,
  monotonic = () => performance.now(),
  onHistory = () => {},
  onPlaylistPlay = () => {},
} = {}) {
  const store = createWorkspaceStore(filePath, value => {
    if (!value) return { version: 1, tracks: {}, playlists: {} };
    if (!value.tracks || !value.playlists) throw new Error('无法读取听歌统计，原文件已保留');
    return value;
  });
  const openPeerStore = () => createWorkspaceStore(`${filePath}.sync-cache`, value => value);
  let peerStore = openPeerStore();
  let data;
  let deviceSaved = false;
  let peers = [];
  let peerScope;
  let peerTracks = {};
  let peerPlaylists = {};
  let peerHistory = [];
  let snapshot;
  let loadError;
  let previous;
  let session;
  let dirty = false;
  let timer;
  let pendingWrite = Promise.resolve();
  let trackIdentity, normalizeTrack, resolvedVideoUrl, maxHistory, normalizePlaylistOrigin, syncTools;
  const ready = Promise.all([store.load(), library, listening, syncSchema, peerStore.load().catch(() => {
    peerStore = openPeerStore();
    return null;
  })]).then(([value, tracks, queues, tools, cache]) => {
    ({ trackIdentity, normalizeTrack, resolvedVideoUrl, MAX_PLAYLIST_TRACKS: maxHistory } = tracks);
    ({ normalizePlaylistOrigin } = queues);
    syncTools = tools;
    const history = Array.isArray(value.history) ? value.history.slice(0, maxHistory).map(normalizeTrack).filter(Boolean) : [];
    let previousDate = Infinity;
    const historyDates = Object.fromEntries(history.map((track, index) => {
      const saved = value.historyDates?.[track.url];
      const days = Object.keys(value.tracks[track.url]?.days ?? {}).sort();
      const legacy = Date.parse(days.at(-1) || '') || 0;
      const at = Number.isSafeInteger(saved) && saved >= 0 ? saved : Math.max(0,
        Math.min(previousDate - 1, legacy ? legacy + maxHistory - index : 0));
      previousDate = at;
      return [track.url, at];
    }));
    const device = /^[a-f0-9-]{36}$/.test(value.device) ? value.device : randomUUID();
    deviceSaved = value.device === device;
    data = { ...value, history, historyDates, device, revision: value.revision ?? 0 };
    if (typeof cache?.scope === 'string' && Array.isArray(cache.peers) && cache.peers.length <= 32) {
      try {
        peers = tools.latestListeningSnapshots(cache.peers.map(tools.checkedListeningSnapshot), data.device);
        peerScope = cache.scope;
        aggregatePeers();
      } catch { /* The downloaded cache can be rebuilt from the next successful sync. */ }
    }
  }).catch(error => { loadError = error; });

  function aggregatePeers() {
    peerTracks = {};
    peerPlaylists = {};
    peerHistory = peers.flatMap(peer => peer.history.map(entry => ({ ...entry, device: peer.id })))
      .sort(syncTools.compareListeningHistory);
    for (const peer of peers) {
      syncTools.addListeningRows(peerTracks, peer.tracks);
      syncTools.addListeningRows(peerPlaylists, peer.playlists);
    }
  }

  function historyEntries() {
    return data.history.map(track => ({ track, at: data.historyDates[track.url], device: data.device }));
  }

  function visibleHistory() {
    if (!peers.length) return data.history;
    return syncTools.mergeListeningHistory(historyEntries(), peerHistory);
  }

  function playCounts() {
    const ids = new Set([...Object.keys(data.playlists), ...Object.keys(peerPlaylists)]);
    return [...ids].map(id => [id, (Object.hasOwn(data.playlists, id) ? data.playlists[id].plays : 0) +
      (Object.hasOwn(peerPlaylists, id) ? peerPlaylists[id].plays : 0)]);
  }

  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!dirty) return pendingWrite;
    dirty = false;
    const value = structuredClone(data);
    const write = store.save(value).then(() => { deviceSaved = true; }, error => {
      dirty = true;
      throw error;
    });
    pendingWrite = write;
    return write;
  }

  function add(rows, key, details, day, ms, plays) {
    if (!Object.hasOwn(rows, key)) Object.defineProperty(rows, key, {
      value: { ms: 0, plays: 0, days: {} }, enumerable: true,
    });
    const row = rows[key];
    row.name = String(details.name).slice(0, 300);
    if (details.artist !== undefined) row.artist = String(details.artist).slice(0, 100);
    row.ms += ms;
    row.plays += plays;
    const entry = row.days[day] ??= { ms: 0, plays: 0 };
    entry.ms += ms;
    entry.plays += plays;
    const oldest = cutoff(30, now());
    for (const date of Object.keys(row.days)) if (date < oldest) delete row.days[date];
  }

  function observe(state, origin, track, mediaTrack) {
    if (!data) return;
    const url = trackIdentity(state?.url);
    if (!state?.available || !url || !Number.isFinite(state.time) || state.error) {
      previous = undefined;
      return;
    }
    if (!session || session.url !== url || session.token !== state.requestId) {
      session = { url, token: state.requestId, counted: false, origin: normalizePlaylistOrigin(origin) };
      previous = undefined;
    }
    const elapsedAt = monotonic();
    const before = previous;
    previous = { ...state, elapsedAt };
    if (!before || before.navigation !== state.navigation ||
        before.paused !== false || before.seeking || state.seeking || before.ended) return;
    const elapsed = elapsedAt - before.elapsedAt;
    if (elapsed <= 0 || elapsed > 2500) return;
    const rate = before.rate > 0 ? before.rate : 1;
    const maxAdvance = elapsed / 1000 * Math.max(rate, state.rate || 1) + .12;
    const delta = state.time - before.time;
    const end = before.trimEnd ?? before.duration;
    const start = before.trimStart ?? 0;
    const loopAdvance = end - before.time + state.time - start;
    const wrapped = delta < 0 && before.loop && state.loop && end === (state.trimEnd ?? state.duration) &&
      start === (state.trimStart ?? 0) && end >= before.time && state.time >= start && loopAdvance <= maxAdvance;
    // Credit the elapsed time supported by the media clock, excluding stalls and seeks.
    const advance = wrapped ? loopAdvance : delta;
    if (advance <= 0 || advance > maxAdvance) return;
    const ms = Math.round(Math.min(elapsed, advance * 1000 / rate));
    if (ms <= 0) return;
    const firstPlay = !session.counted;
    const plays = firstPlay || wrapped ? 1 : 0;
    session.counted = true;
    const day = dayKey(new Date(now()));
    add(data.tracks, url, { name: track?.customTitle ? track.title : state.title || track?.title || url,
      artist: track?.customArtist ? track.artist : state.artist || track?.artist || '' }, day, ms, plays);
    if (session.origin) add(data.playlists, session.origin.id, { name: session.origin.name }, day, ms, plays);
    data.revision++;
    dirty = true;
    timer ??= setTimeout(() => void flush().catch(error => console.error('Failed to save listening statistics:', error.message)), 5000);
    if (plays && session.origin) {
      const { id } = session.origin;
      onPlaylistPlay(id, data.playlists[id].plays + (Object.hasOwn(peerPlaylists, id) ? peerPlaylists[id].plays : 0));
    }
    if (firstPlay && mediaTrack) {
      const alias = resolvedVideoUrl(state, state.requestedUrl) ? trackIdentity(state.requestedUrl) : '';
      const played = normalizeTrack({ ...mediaTrack,
        aliases: [alias, ...(track?.aliases ?? [])].filter(Boolean),
        title: track?.customTitle ? track.title : mediaTrack.title,
        artist: track?.customArtist ? track.artist : mediaTrack.artist,
      });
      if (played) {
        const identities = new Set([played.url, ...(played.aliases ?? [])]);
        data.history = [played, ...data.history.filter(item =>
          !identities.has(item.url) && !item.aliases?.some(url => identities.has(url)))].slice(0, maxHistory);
        data.historyDates = Object.fromEntries(data.history.map(item => [item.url, item === played ? now() : data.historyDates[item.url]]));
        onHistory(visibleHistory());
      }
    }
  }

  return {
    observe,
    interrupt() { previous = undefined; },
    flush,
    async syncSnapshot() {
      await ready;
      if (loadError) return undefined;
      if (snapshot?.revision === data.revision && deviceSaved && !dirty) return snapshot;
      const tracks = Object.fromEntries(Object.entries(data.tracks).filter(([url]) => syncTools.onlineTrack(url)));
      const history = historyEntries().filter(entry => syncTools.onlineTrack(entry.track.url));
      if (!Object.keys(tracks).length && !Object.keys(data.playlists).length && !history.length) return undefined;
      const next = syncTools.checkedListeningSnapshot({ version: 1, id: data.device, revision: data.revision,
        tracks, playlists: data.playlists, history });
      // Publish only after the identity and this revision have been persisted locally.
      dirty ||= !deviceSaved;
      await flush();
      snapshot = next;
      return next;
    },
    async applySync(scope, snapshots) {
      await ready;
      if (loadError) return;
      const sameScope = peerScope === scope;
      const incoming = syncTools.latestListeningSnapshots([...snapshots, ...(sameScope ? peers : [])], data.device).slice(0, 32);
      if (sameScope && incoming.length === peers.length &&
          incoming.every((peer, index) => peer.id === peers[index].id && peer.revision === peers[index].revision)) return;
      await peerStore.save({ version: 1, scope, peers: incoming });
      const before = new Map(playCounts());
      peerScope = scope;
      peers = incoming;
      aggregatePeers();
      const after = new Map(playCounts());
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        if ((before.get(id) ?? 0) !== (after.get(id) ?? 0)) onPlaylistPlay(id, after.get(id) ?? 0);
      }
      onHistory(visibleHistory());
    },
    async readHistory() {
      await ready;
      if (loadError) throw loadError;
      return visibleHistory();
    },
    async readPlaylistPlayCounts() {
      await ready;
      if (loadError) throw loadError;
      return playCounts();
    },
    async read(days) {
      await ready;
      if (loadError) throw loadError;
      const oldest = days === 7 || days === 30 ? cutoff(days, now()) : '';
      const rows = (items, synced) => [...new Set([...Object.keys(items), ...Object.keys(synced)])].flatMap(id => {
        const local = Object.hasOwn(items, id) ? items[id] : undefined;
        const remote = Object.hasOwn(synced, id) ? synced[id] : undefined;
        const { name, artist } = local ?? remote;
        let ms = (local?.ms ?? 0) + (remote?.ms ?? 0), plays = (local?.plays ?? 0) + (remote?.plays ?? 0);
        if (oldest) {
          ms = 0;
          plays = 0;
          for (const row of [local, remote]) {
            for (const [day, value] of Object.entries(row?.days ?? {})) {
              if (day < oldest) continue;
              ms += value.ms;
              plays += value.plays;
            }
          }
        }
        return ms > 0 ? [{ id, name, artist, ms, plays }] : [];
      });
      return { tracks: rows(data.tracks, peerTracks), playlists: rows(data.playlists, peerPlaylists) };
    },
  };
}

module.exports = { createListeningStats };
