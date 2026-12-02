const { createWorkspaceStore } = require('./workspace-store.cjs');
const library = import('../shared/library.mjs');
const listening = import('../shared/listening.mjs');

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
  let data;
  let loadError;
  let previous;
  let session;
  let dirty = false;
  let timer;
  let trackIdentity, normalizeTrack, resolvedVideoUrl, maxHistory, normalizePlaylistOrigin;
  const ready = Promise.all([store.load(), library, listening]).then(([value, tracks, queues]) => {
    ({ trackIdentity, normalizeTrack, resolvedVideoUrl, MAX_PLAYLIST_TRACKS: maxHistory } = tracks);
    ({ normalizePlaylistOrigin } = queues);
    const history = Array.isArray(value.history) ? value.history.slice(0, maxHistory).map(normalizeTrack).filter(Boolean) : [];
    data = { ...value, history };
  }).catch(error => { loadError = error; });

  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!dirty) return store.flush();
    dirty = false;
    try { await store.save(structuredClone(data)); }
    catch (error) { dirty = true; throw error; }
  }

  function add(rows, key, details, day, ms, plays) {
    if (!Object.hasOwn(rows, key)) Object.defineProperty(rows, key, {
      value: { ms: 0, plays: 0, days: {} }, enumerable: true,
    });
    const row = rows[key];
    Object.assign(row, details);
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
    dirty = true;
    timer ??= setTimeout(() => void flush().catch(error => console.error('Failed to save listening statistics:', error.message)), 5000);
    if (plays && session.origin) {
      const { id } = session.origin;
      onPlaylistPlay(id, data.playlists[id].plays);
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
        onHistory(data.history);
      }
    }
  }

  return {
    observe,
    interrupt() { previous = undefined; },
    flush,
    async readHistory() {
      await ready;
      if (loadError) throw loadError;
      return data.history;
    },
    async readPlaylistPlayCounts() {
      await ready;
      if (loadError) throw loadError;
      return Object.entries(data.playlists).map(([id, row]) => [id, row.plays]);
    },
    async read(days) {
      await ready;
      if (loadError) throw loadError;
      const oldest = days === 7 || days === 30 ? cutoff(days, now()) : '';
      const rows = items => Object.entries(items).flatMap(([id, { name, artist, ms, plays, days }]) => {
        if (oldest) {
          ms = 0;
          plays = 0;
          for (const [day, value] of Object.entries(days)) {
            if (day < oldest) continue;
            ms += value.ms;
            plays += value.plays;
          }
        }
        return ms > 0 ? [{ id, name, artist, ms, plays }] : [];
      });
      return { tracks: rows(data.tracks), playlists: rows(data.playlists) };
    },
  };
}

module.exports = { createListeningStats };
