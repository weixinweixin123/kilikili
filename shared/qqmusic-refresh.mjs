import { saveQQMusicPlaylist } from './library.mjs';
import { qqMusicPlaylistId, qqMusicPlaylistUrl } from './qqmusic.mjs';

const RETRY_DELAY_MS = 60_000;
const MAX_REFRESH_RETRY_DELAY_MS = 240_000;
// Keep an older snapshot out of every early retry, including the one after 1 + 2 + 4 minutes.
const SUPERSEDED_PLAYLIST_TTL_MS = MAX_REFRESH_RETRY_DELAY_MS * 2;
const MAX_RECENT_PLAYLIST_CONTENTS = 4;
const alwaysCurrent = () => true;

export const followedQQMusicRefreshError = '歌单同步未完成，正在显示上次保存的歌曲';

/** @param {Set<string>} previous @param {string} id @param {boolean} failed */
export function updateFollowedQQMusicFailures(previous, id, failed) {
  if (previous.has(id) === failed) return previous;
  const next = new Set(previous);
  if (failed) next.add(id);
  else next.delete(id);
  return next;
}

/** @param {Pick<PlaylistResult, 'name' | 'tracks'>} playlist */
const playlistContents = ({ name, tracks }) => JSON.stringify([name, tracks.map(track => track.url)]);

/** @typedef {{account: boolean, preview?: boolean, ids: Set<string> | null, regularAt: number, lastDelay: number}} RefreshRetry */
/** @typedef {import('./library.mjs').Playlist & {partial?: boolean, isCurrent?: () => boolean}} PlaylistResult */

/**
 * @param {(id: string, shouldContinue: () => boolean) => Promise<PlaylistResult>} lookup
 * @param {(result: PlaylistResult, id: string) => void} publish
 * @param {(id: string) => void} [publishFailure]
 */
export function createQQMusicPreviewRefresh(lookup, publish, publishFailure) {
  /** @type {{id: string} | undefined} */
  let visible;
  let latestRequest = 0;
  return {
    /** @param {string | undefined} id */
    select(id) {
      if (visible?.id !== id) visible = id && qqMusicPlaylistUrl('qqmusic-' + id) ? { id } : undefined;
    },
    /** @param {() => boolean} shouldContinue @param {(result: PlaylistResult) => boolean} canPublish */
    async refresh(shouldContinue, canPublish = alwaysCurrent) {
      const selection = visible;
      if (!selection || !shouldContinue()) return true;
      const { id } = selection;
      const request = ++latestRequest;
      const result = await lookup(id, shouldContinue).catch(() => null);
      if (visible !== selection || request !== latestRequest || !shouldContinue()) return true;
      if (!result || result.partial || result.id !== 'qqmusic-' + id) {
        publishFailure?.(id);
        return false;
      }
      if (result.isCurrent?.() === false || !canPublish(result)) return false;
      publish(result, id);
      return true;
    },
  };
}

/**
 * @param {{
 *   loadLibrary(): Promise<import('./library.mjs').MusicLibrary | null>,
 *   lookup(url: string, shouldContinue: () => boolean): Promise<PlaylistResult>,
 *   updateLibrary(change: (library: import('./library.mjs').MusicLibrary) => import('./library.mjs').MusicLibrary): Promise<unknown>,
 *   refreshAccount?: (shouldContinue: () => boolean, onPlaylist: (result: PlaylistResult) => void, sourceIds: string[], onDirectoryReady?: () => void, scanUnopened?: 'batch' | 'all') => Promise<boolean | void>,
 *   isAccountPlaylist?: (id: string) => boolean | undefined,
 *   refreshPreview?: (shouldContinue: () => boolean, canPublish: (result: PlaylistResult) => boolean) => Promise<boolean>,
 *   onSourceRefreshed?: (id: string, result: PlaylistResult) => void,
 *   onFollowedRefresh?: (id: string, failed: boolean) => void,
 *   loadBoundSourceIds?: () => Promise<string[]>,
 *   guardSourceSnapshot?: () => () => boolean,
 *   setTimer?: typeof setTimeout, clearTimer?: typeof clearTimeout,
 *   now?: () => number,
 * }} options
 */
export function createQQMusicRefresh({ loadLibrary, lookup, updateLibrary, refreshAccount, isAccountPlaylist = () => true, refreshPreview, onSourceRefreshed, onFollowedRefresh, loadBoundSourceIds, guardSourceSnapshot, setTimer = setTimeout,
  clearTimer = clearTimeout, now = Date.now }) {
  let minutes = 0, timer, cycle, stopped = false;
  let refreshGeneration = 0;
  let wakeRequested = false;
  /** @type {Map<'account' | 'preview', () => boolean>} */
  const pendingVisibleRetries = new Map();
  let nextRefreshAt = Infinity;
  /** @type {RefreshRetry | undefined} */
  let scheduledRetry;
  /** @type {RefreshRetry | undefined} */
  let failedRefresh;
  const pending = new Map();
  const inFlight = new Set();
  /** @type {Map<string, number | null>} Previous retry delay, or null for a single reconnect attempt. */
  const receivedIds = new Map();
  /** @type {Map<string, {at: number, delay: number, previousDelay: number}>} */
  const receivedRetries = new Map();
  /** @type {Set<string>} */
  const playlistFailures = new Set();
  /** @type {Map<string, Map<string, number>>} */
  const supersededContents = new Map();
  let reconnectRevision = 0;
  /** @type {{at: number, timer?: ReturnType<typeof setTimeout>} | undefined} */
  let receivedRetry;
  /** @type {Promise<void> | undefined} */
  let receivedRefresh;

  const autoActive = generation => !stopped && minutes > 0 && generation === refreshGeneration;
  const captureSource = guardSourceSnapshot ?? (() => alwaysCurrent);

  function recentSuperseded(id, at) {
    const versions = supersededContents.get(id);
    if (!versions) return undefined;
    for (const [contents, until] of versions) {
      if (until <= at) versions.delete(contents);
    }
    if (!versions.size) supersededContents.delete(id);
    return versions;
  }

  /** @param {string} id @param {string} previous @param {string} current */
  function rememberSuperseded(id, previous, current) {
    const at = now();
    const versions = recentSuperseded(id, at) ?? new Map();
    versions.delete(current);
    versions.delete(previous);
    versions.set(previous, at + SUPERSEDED_PLAYLIST_TTL_MS);
    if (versions.size > MAX_RECENT_PLAYLIST_CONTENTS) versions.delete(versions.keys().next().value);
    supersededContents.set(id, versions);
  }

  /** @param {PlaylistResult} result */
  function isSuperseded(result) {
    const versions = recentSuperseded(result.id, now());
    return Boolean(versions?.size && !result.partial && versions.has(playlistContents(result)));
  }

  function replaceFollowed(library, snapshot, result) {
    const current = library.playlists.find(list => list.id === result.id);
    if (!current) return { library, conflict: false };
    const updated = saveQQMusicPlaylist(library, result, true);
    // An identical update may have reached the followed copy while this check was running.
    const conflict = updated !== library && JSON.stringify(current) !== snapshot;
    return { library: conflict ? library : updated, conflict };
  }

  /** @param {string} id @param {string} snapshot @param {PlaylistResult} result @param {() => boolean} isCurrent @param {() => boolean} isSourceCurrent */
  async function applyResult(id, snapshot, result, isCurrent, isSourceCurrent) {
    if (!isCurrent()) return { partial: false };
    if (!isSourceCurrent()) return { partial: false, stale: true };
    if (id !== result.id) throw new Error('QQ 音乐返回了其他歌单');
    if (result.partial) return { partial: true };
    if (isSuperseded(result)) return { partial: false, conflict: true };
    let conflict = false;
    await updateLibrary(library => {
      if (!isCurrent() || !isSourceCurrent()) return library;
      if (isSuperseded(result)) { conflict = true; return library; }
      // A sync or local edit may have replaced the playlist while this request was in flight.
      const updated = replaceFollowed(library, snapshot, result);
      conflict = updated.conflict;
      return updated.library;
    });
    if (!isSourceCurrent()) return { partial: false, stale: true };
    if (isCurrent() && !conflict) {
      if (receivedRetries.delete(id)) scheduleReceivedRetry();
      playlistFailures.delete(id);
    }
    return { partial: false, conflict };
  }

  /** @param {string} id @param {import('./library.mjs').Playlist} [previous] @param {number} [generation] @param {PlaylistResult} [accountPlaylist] */
  function refresh(id, previous, generation, accountPlaylist, visible = false) {
    const url = qqMusicPlaylistUrl(id);
    if (!url) return Promise.reject(new Error('无效的 QQ 音乐歌单'));
    if (stopped) return Promise.reject(new Error('QQ 音乐歌单刷新已结束'));
    const existing = pending.get(id);
    const reusable = existing && (existing.manual || autoActive(existing.generation));
    if (reusable && existing.isSourceCurrent() && (!accountPlaylist || existing.account)) {
      if (generation === undefined) existing.manual = true;
      if (visible) existing.visible = true;
      return existing.result;
    }
    const entry = { generation, manual: generation === undefined || Boolean(reusable && existing.manual),
      visible: visible || Boolean(reusable && existing.visible),
      account: Boolean(accountPlaylist), isSourceCurrent: accountPlaylist ? accountPlaylist.isCurrent ?? captureSource() : alwaysCurrent,
      replacement: null, result: null };
    const startedGeneration = refreshGeneration, connection = reconnectRevision;
    function retryFailedRead() {
      if (!(entry.manual || entry.visible) || entry.replacement || !autoActive(startedGeneration)) return;
      playlistFailures.add(id);
      if (receivedIds.has(id)) return;
      // The initial request can fail after connectivity has already returned.
      if (connection !== reconnectRevision) {
        receivedIds.set(id, receivedRetries.get(id)?.previousDelay ?? 0);
        void drainReceived();
      } else if (!receivedRetries.has(id)) {
        retryReceived(id, 0);
      }
    }
    const currentRequest = () => !stopped && !entry.replacement && (entry.manual || autoActive(generation));
    let hasFollowedPlaylist = false;
    const task = Promise.resolve().then(async () => {
      if (entry.replacement) return entry.replacement;
      const baseline = previous ?? (await loadLibrary())?.playlists.find(list => list.id === id);
      if (entry.replacement) return entry.replacement;
      if (!currentRequest() || !baseline) return { partial: false };
      hasFollowedPlaylist = true;
      const snapshot = JSON.stringify(baseline);
      const result = accountPlaylist ?? await lookup(url, currentRequest);
      if (!accountPlaylist) entry.isSourceCurrent = result.isCurrent ?? captureSource();
      const updated = await applyResult(id, snapshot, result, currentRequest, entry.isSourceCurrent);
      if (!updated.partial && !updated.conflict && !updated.stale && currentRequest() && entry.isSourceCurrent() && !isSuperseded(result)) {
        onSourceRefreshed?.(qqMusicPlaylistId(id), result);
      }
      return updated;
    }).then(updated => entry.replacement ?? updated, error => {
      if (entry.replacement) return entry.replacement;
      throw error;
    }).finally(() => {
      if (pending.get(id) === entry) pending.delete(id);
      inFlight.delete(task);
    }).then(result => {
      const failed = Boolean(result.partial || result.conflict || result.stale);
      if (hasFollowedPlaylist && currentRequest()) onFollowedRefresh?.(id, failed);
      if (failed) retryFailedRead();
      return result;
    }, error => {
      if (currentRequest()) onFollowedRefresh?.(id, true);
      retryFailedRead();
      throw error;
    });
    entry.result = task;
    // A lookup started before the account refresh can still return an older playlist snapshot.
    if (reusable) existing.replacement = task;
    pending.set(id, entry);
    inFlight.add(task);
    return task;
  }

  /**
   * @template T
   * @param {(onPlaylist: (result: PlaylistResult, isCurrent?: () => boolean) => void, followedIds: string[]) => Promise<T>} readAccount
   * @param {{ids?: string[], onCopyError?: (error: unknown) => void, onConflict?: (id: string) => void, verifiedEdit?: boolean}} [options]
   */
  async function syncAccount(readAccount, { ids, onCopyError, onConflict, verifiedEdit = false } = {}) {
    const copyError = error => {
      if (!onCopyError) throw error;
      onCopyError(error);
    };
    const snapshots = new Map();
    const library = await loadLibrary().catch(copyError);
    const included = ids && new Set(ids);
    for (const list of library?.playlists ?? []) {
      const id = qqMusicPlaylistId(list.id);
      if (id && (!included || included.has(id))) {
        snapshots.set(id, { serialized: JSON.stringify(list), contents: verifiedEdit ? playlistContents(list) : undefined });
      }
    }
    /** @type {Map<string, {playlist: PlaylistResult, isCurrent: () => boolean}>} */
    const results = new Map();
    const result = await readAccount((playlist, isCurrent = captureSource()) => {
      if (!playlist.partial && snapshots.has(qqMusicPlaylistId(playlist.id))) results.set(playlist.id, { playlist, isCurrent });
    }, [...snapshots.keys()]);
    if (results.size && !stopped) {
      const updatedIds = new Set();
      await updateLibrary(library => {
        if (stopped) return library;
        for (const [id, { playlist, isCurrent }] of results) {
          if (!isCurrent()) continue;
          const sourceId = qqMusicPlaylistId(id);
          if (!verifiedEdit && isSuperseded(playlist)) {
            onConflict?.(sourceId);
            continue;
          }
          const snapshot = snapshots.get(sourceId);
          const updated = replaceFollowed(library, snapshot.serialized, playlist);
          if (updated.conflict) onConflict?.(sourceId);
          if (!updated.conflict) {
            updatedIds.add(id);
            if (updated.library !== library && snapshot.contents !== undefined) {
              const contents = playlistContents(playlist);
              if (snapshot.contents !== contents) rememberSuperseded(id, snapshot.contents, contents);
            }
          }
          library = updated.library;
        }
        return library;
      }).then(() => {
        for (const id of updatedIds) {
          receivedRetries.delete(id);
          playlistFailures.delete(id);
          if (!stopped && results.get(id)?.isCurrent()) onFollowedRefresh?.(id, false);
        }
        scheduleReceivedRetry();
      }, copyError);
    }
    return result;
  }

  /** @param {string} id
   * @param {(shouldContinue: () => boolean) => Promise<PlaylistResult | null>} read
   * @param {() => boolean} shouldContinue
   * @param {() => void} [onIncomplete] */
  async function syncAccountPlaylist(id, read, shouldContinue = alwaysCurrent, onIncomplete) {
    const sourceIsCurrent = captureSource();
    const canRead = () => !stopped && shouldContinue() && sourceIsCurrent();
    let conflict = false;
    let resultIsCurrent = canRead;
    const result = await syncAccount(async onPlaylist => {
      if (!canRead()) return null;
      const playlist = await read(canRead);
      if (playlist?.id === 'qqmusic-' + id) {
        resultIsCurrent = () => canRead() && playlist.isCurrent?.() !== false && !isSuperseded(playlist);
        onPlaylist(playlist, resultIsCurrent);
      }
      return playlist;
    }, { ids: [id], onConflict: () => { conflict = true; } });
    if (result?.id === 'qqmusic-' + id && !result.partial && !conflict && resultIsCurrent()) {
      onSourceRefreshed?.(id, { ...result, isCurrent: resultIsCurrent });
    } else {
      onIncomplete?.();
    }
    return result;
  }

  /** @param {(sources: Map<string, import('./playlist-bindings.mjs').BindingCollectionSnapshot>, deferredIds: ReadonlySet<string>) => Promise<boolean>} [syncBindings] */
  async function syncAll(syncBindings) {
    if (stopped) return false;
    const shouldContinue = () => !stopped;
    let bindingSourcesRead = true;
    const boundIds = new Set(syncBindings ? await loadBoundSourceIds?.().catch(() => {
      bindingSourcesRead = false;
      return [];
    }) : []);
    /** @type {Map<string, import('./playlist-bindings.mjs').BindingCollectionSnapshot>} */
    const boundResults = new Map();
    /** @type {Map<string, () => boolean>} */
    const received = new Map();
    /** @type {Set<string>} */
    const deferredIds = new Set();
    const allCurrent = () => [...received.values()].every(isCurrent => isCurrent());
    const complete = await syncAccount(async (onPlaylist, followedIds) => {
      /** @param {PlaylistResult} result */
      const publish = result => {
        if (!shouldContinue() || result.partial) return;
        const sourceId = qqMusicPlaylistId(result.id);
        if (!sourceId) return;
        const isSourceCurrent = result.isCurrent ?? captureSource();
        const isCurrent = () => isSourceCurrent() && !isSuperseded(result);
        received.set(sourceId, isCurrent);
        onPlaylist(result, isCurrent);
        if (boundIds.has(sourceId)) boundResults.set(sourceId, {
          collection: { ...result, id: sourceId }, at: now(), isCurrent,
        });
      };
      async function readFollowed(id) {
        if (!shouldContinue()) return false;
        if (received.get(id)?.()) return true;
        const playlistId = 'qqmusic-' + id;
        const isCurrent = captureSource();
        const result = await lookup(qqMusicPlaylistUrl(playlistId), shouldContinue).catch(() => null);
        if (received.get(id)?.()) return true;
        if (!result || result.partial || result.id !== playlistId || !(result.isCurrent ?? isCurrent)()) return false;
        publish({ ...result, isCurrent: result.isCurrent ?? isCurrent });
        return true;
      }
      const publicIds = new Set();
      let publicReads;
      // Refresh the directory first so followed private playlists use current account access.
      const sourceIds = [...new Set([...followedIds, ...boundIds])];
      let complete = await refreshAccount?.(shouldContinue, publish, sourceIds, () => {
        if (publicReads || !shouldContinue()) return;
        for (const id of followedIds) if (isAccountPlaylist(id) === false) publicIds.add(id);
        publicReads = (async () => {
          for (const id of publicIds) await readFollowed(id);
        })();
      }, 'all').catch(() => false) !== false;
      for (const id of followedIds) {
        if (!shouldContinue()) break;
        if (!publicIds.has(id) && !await readFollowed(id)) complete = false;
      }
      await publicReads;
      if ([...publicIds].some(id => !received.get(id)?.())) complete = false;
      return complete && shouldContinue();
    }, { onConflict: id => { deferredIds.add(id); } });
    for (const [id, isCurrent] of received) if (!isCurrent()) deferredIds.add(id);
    const bindingsComplete = !syncBindings || !shouldContinue() || await syncBindings(boundResults, deferredIds).catch(() => false);
    const previewComplete = await refreshPreview?.(shouldContinue, result =>
      !deferredIds.has(qqMusicPlaylistId(result.id)) && !isSuperseded(result)) !== false;
    return complete && bindingSourcesRead && bindingsComplete && previewComplete && !deferredIds.size && shouldContinue() && allCurrent();
  }

  function drainReceived() {
    if (!stopped && !receivedRefresh && receivedIds.size) {
      receivedRefresh = (async () => {
        for (const [id, previousDelay] of receivedIds) {
          // A later sync can enqueue this ID again while the provider lookup is pending.
          receivedIds.delete(id);
          // This attempt supersedes any timed retry left by an earlier cloud update.
          if (receivedRetries.delete(id)) scheduleReceivedRetry();
          playlistFailures.delete(id);
          const generation = refreshGeneration;
          const connection = reconnectRevision;
          const library = await loadLibrary().catch(() => null);
          if (!autoActive(generation)) continue;
          const playlist = library?.playlists.find(list => list.id === id);
          if (library && !playlist) {
            playlistFailures.delete(id);
            supersededContents.delete(id);
            continue;
          }
          const result = playlist && await refresh(id, playlist, generation).catch(() => null);
          if (autoActive(generation) && !receivedIds.has(id) && (!result || result.partial || result.conflict || result.stale)) {
            playlistFailures.add(id);
            if (connection !== reconnectRevision) receivedIds.set(id, previousDelay);
            else if (previousDelay !== null) retryReceived(id, previousDelay);
          }
        }
      })().finally(() => {
        receivedRefresh = undefined;
        if (receivedIds.size) return drainReceived();
      });
    }
    return receivedRefresh ?? Promise.resolve();
  }

  function retryReceived(id, previousDelay) {
    const delay = previousDelay ? previousDelay * 2 : RETRY_DELAY_MS;
    if (stopped || delay >= minutes * 60000 || delay > MAX_REFRESH_RETRY_DELAY_MS) return;
    receivedRetries.set(id, { at: now() + delay, delay, previousDelay });
    scheduleReceivedRetry();
  }

  function scheduleReceivedRetry() {
    const next = Math.min(...Array.from(receivedRetries.values(), retry => retry.at));
    if (next === (receivedRetry?.at ?? Infinity)) return;
    clearReceivedRetry();
    if (!Number.isFinite(next)) return;
    const retry = receivedRetry = { at: next, timer: undefined };
    retry.timer = setTimer(() => runReceivedRetry(retry), Math.max(0, next - now()));
    if (typeof retry.timer === 'object') retry.timer.unref?.();
  }

  function clearReceivedRetry() {
    const timer = receivedRetry?.timer;
    receivedRetry = undefined;
    if (timer !== undefined) clearTimer(timer);
  }

  function runReceivedRetry(retry) {
    if (retry !== receivedRetry) return false;
    clearReceivedRetry();
    const at = Math.max(now(), retry.at);
    let due = false;
    for (const [id, check] of receivedRetries) {
      if (check.at > at) continue;
      receivedRetries.delete(id);
      if (!receivedIds.has(id)) receivedIds.set(id, check.delay);
      due = true;
    }
    scheduleReceivedRetry();
    if (due) void drainReceived();
    return due;
  }

  function clearReceived() {
    receivedIds.clear();
    receivedRetries.clear();
    playlistFailures.clear();
    clearReceivedRetry();
  }

  /** @param {import('./library.mjs').MusicLibrary} before @param {import('./library.mjs').MusicLibrary} after */
  function refreshReceived(before, after) {
    if (stopped || before === after) return Promise.resolve();
    const previous = new Map(before.playlists.map(list => [list.id, list]));
    const currentIds = new Set(after.playlists.map(playlist => playlist.id));
    for (const id of supersededContents.keys()) {
      if (!currentIds.has(id)) supersededContents.delete(id);
    }
    for (const playlist of after.playlists) {
      const { id } = playlist;
      if (!qqMusicPlaylistUrl(id)) continue;
      const old = previous.get(id);
      const previousContents = old && playlistContents(old);
      const currentContents = playlistContents(playlist);
      if (previousContents === currentContents) continue;
      if (previousContents) rememberSuperseded(id, previousContents, currentContents);
      if (minutes) receivedIds.set(id, 0);
    }
    return drainReceived();
  }

  /** @param {number} [delay] @param {RefreshRetry} [retry] */
  function schedule(delay = minutes * 60000, retry) {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    nextRefreshAt = Infinity;
    scheduledRetry = undefined;
    if (stopped || !minutes || cycle) return;
    scheduledRetry = retry;
    nextRefreshAt = now() + delay;
    timer = setTimer(() => {
      timer = undefined;
      void refreshFollowed(retry).catch(() => {});
    }, delay);
    if (typeof timer === 'object') timer.unref?.();
  }

  /** @param {'account' | 'preview'} kind @param {() => boolean} isCurrent @param {boolean} [afterReconnect] */
  function retryVisibleRead(kind, isCurrent, afterReconnect = false) {
    if (!isCurrent()) return;
    if (cycle) {
      pendingVisibleRetries.set(kind, isCurrent);
      return;
    }
    const at = now();
    const delay = afterReconnect ? 0 : Math.max(0, Math.min(RETRY_DELAY_MS, nextRefreshAt - at));
    const retry = scheduledRetry ?? failedRefresh;
    const regularAt = retry?.regularAt ?? nextRefreshAt;
    if (regularAt <= at + delay) return;
    schedule(delay, {
      account: kind === 'account' || Boolean(retry?.account),
      preview: kind === 'preview' || Boolean(retry?.preview),
      ids: retry ? retry.ids : new Set(),
      regularAt,
      lastDelay: retry?.lastDelay || RETRY_DELAY_MS,
    });
  }

  /** @param {RefreshRetry} [retry] */
  function refreshFollowed(retry) {
    if (stopped || !minutes) return Promise.resolve();
    if (cycle) return cycle;
    wakeRequested = false;
    const interval = minutes * 60000;
    const generation = refreshGeneration;
    const connection = reconnectRevision;
    let accountFailed = false;
    let previewFailed = false;
    let libraryFailed = false;
    /** @type {Set<string>} */
    const failedIds = new Set();
    const checkPreview = Promise.resolve().then(async () => {
      if (!refreshPreview || retry && !retry.preview || !autoActive(generation)) return;
      previewFailed = await refreshPreview(() => autoActive(generation), result => !isSuperseded(result)).catch(() => false) === false;
    });
    const checkPlaylists = (async () => {
      // Capture the local state before network requests so concurrent edits still win.
      const library = await loadLibrary().catch(() => { libraryFailed = true; return null; });
      if (!autoActive(generation)) return;
      const followed = (library?.playlists ?? []).filter(list => qqMusicPlaylistId(list.id));
      /** @param {PlaylistResult} list @param {PlaylistResult} [accountPlaylist] */
      async function checkPlaylist(list, accountPlaylist) {
        if (!autoActive(generation)) return;
        // The retry limits fallback requests. Apply complete snapshots already returned by the account refresh.
        if (!accountPlaylist && retry?.ids && !retry.ids.has(list.id)) return;
        const result = await refresh(list.id, list, generation, accountPlaylist).catch(() => null);
        if (!result || result.partial || result.conflict || result.stale) failedIds.add(list.id);
      }
      /** @param {PlaylistResult[]} lists */
      async function checkFollowed(lists) {
        for (const list of lists) {
          if (!autoActive(generation)) return;
          await checkPlaylist(list);
        }
      }
      /** @type {Set<string>} */
      const independentIds = new Set();
      /** @type {Promise<void> | undefined} */
      let checkIndependent;
      /** @type {Map<string, Promise<void>>} */
      const accountUpdates = new Map();
      if (refreshAccount && (!retry || retry.account)) {
        const followedLists = new Map(followed.map(list => [list.id, list]));
        let boundSourcesFailed = false;
        const boundIds = await loadBoundSourceIds?.().catch(() => {
          boundSourcesFailed = true;
          return [];
        }) ?? [];
        if (!autoActive(generation)) return;
        const sourceIds = [...new Set([...followed.map(playlist => qqMusicPlaylistId(playlist.id)), ...boundIds])];
        accountFailed = await refreshAccount(() => autoActive(generation), result => {
          if (!autoActive(generation) || result.partial) return;
          const id = qqMusicPlaylistId(result.id);
          const list = followedLists.get(result.id);
          if (list) {
            if (!accountUpdates.has(list.id)) accountUpdates.set(list.id, checkPlaylist(list, result));
          } else if (id && result.isCurrent?.() !== false && !isSuperseded(result)) {
            onSourceRefreshed?.(id, result);
          }
        }, sourceIds, () => {
          if (checkIndependent || !autoActive(generation)) return;
          // Classify follows after refreshing ownership. Public reads can then run alongside account track reads.
          const independentLists = followed.filter(list => isAccountPlaylist(qqMusicPlaylistId(list.id)) === false);
          for (const list of independentLists) independentIds.add(list.id);
          checkIndependent = checkFollowed(independentLists);
        }, retry ? undefined : 'batch').catch(() => false) === false || boundSourcesFailed;
      }
      const fallback = followed.filter(list => !accountUpdates.has(list.id) && !independentIds.has(list.id));
      await Promise.all([checkIndependent, ...accountUpdates.values(), checkFollowed(fallback)]);
    })();
    cycle = Promise.all([checkPreview, checkPlaylists]).then(() => {}).finally(() => {
      accountFailed ||= Boolean(pendingVisibleRetries.get('account')?.());
      previewFailed ||= Boolean(pendingVisibleRetries.get('preview')?.());
      pendingVisibleRetries.clear();
      cycle = undefined;
      const regularAt = retry?.regularAt ?? now() + interval;
      const lastDelay = retry?.lastDelay ?? 0;
      const nextDelay = lastDelay ? lastDelay * 2 : RETRY_DELAY_MS;
      const untilRegular = Math.max(0, regularAt - now());
      if (autoActive(generation)) {
        failedRefresh = accountFailed || previewFailed || libraryFailed || failedIds.size
          ? { account: accountFailed, preview: previewFailed, ids: libraryFailed ? null : failedIds, regularAt, lastDelay }
          : undefined;
      }
      if (wakeRequested) schedule(0);
      else if (generation !== refreshGeneration) schedule(Math.min(5000, minutes * 60000));
      else if (interval !== minutes * 60000) schedule();
      else if (failedRefresh && connection !== reconnectRevision && untilRegular > 0) schedule(0, failedRefresh);
      else if (failedRefresh && nextDelay <= MAX_REFRESH_RETRY_DELAY_MS && nextDelay < untilRegular) {
        schedule(nextDelay, { ...failedRefresh, lastDelay: nextDelay });
      } else schedule(untilRegular);
    });
    return cycle;
  }

  return {
    refresh, refreshFollowed, refreshReceived, syncAccount, syncAccountPlaylist, syncAll,
    /** @param {string} id @param {(shouldContinue: () => boolean) => Promise<PlaylistResult | null>} read */
    refreshVisibleAccountPlaylist(id, read) {
      const generation = refreshGeneration;
      if (!autoActive(generation)) return;
      const connection = reconnectRevision;
      const isSourceCurrent = captureSource();
      const isCurrent = () => autoActive(generation) && isSourceCurrent();
      const retry = () => retryVisibleRead('account', isCurrent, connection !== reconnectRevision);
      return syncAccountPlaylist(id, read, isCurrent, retry).catch(error => {
        retry();
        throw error;
      });
    },
    retryVisiblePreview() {
      if (!refreshPreview) return;
      const generation = refreshGeneration;
      retryVisibleRead('preview', () => autoActive(generation));
    },
    /** @param {string} id */
    async refreshVisible(id) {
      if (!autoActive(refreshGeneration)) return { partial: false };
      return refresh(id, undefined, refreshGeneration, undefined, true);
    },
    refreshIfDue() {
      if (stopped || !minutes) return false;
      const at = now();
      const retriedReceived = receivedRetry && at >= receivedRetry.at ? runReceivedRetry(receivedRetry) : false;
      if (cycle || wakeRequested || at < nextRefreshAt) return retriedReceived;
      wakeRequested = true;
      schedule(0, scheduledRetry);
      return true;
    },
    /** @param {'account' | 'preview' | 'both'} [failedRead] */
    retryAfterReconnect(failedRead) {
      if (stopped || !minutes) return false;
      reconnectRevision++;
      const hasPlaylistFailures = playlistFailures.size > 0;
      if (hasPlaylistFailures) {
        for (const id of playlistFailures) {
          if (!receivedIds.has(id)) receivedIds.set(id, receivedRetries.get(id)?.previousDelay ?? null);
        }
        playlistFailures.clear();
        receivedRetries.clear();
        clearReceivedRetry();
        void drainReceived();
      }
      if (failedRead && !wakeRequested) {
        if (cycle) {
          let queued = false;
          for (const kind of /** @type {const} */ (['account', 'preview'])) {
            if (failedRead !== kind && failedRead !== 'both' || pendingVisibleRetries.has(kind)) continue;
            pendingVisibleRetries.set(kind, () => true);
            queued = true;
          }
          return queued || hasPlaylistFailures;
        }
        wakeRequested = true;
        const at = now();
        const retry = nextRefreshAt <= at ? scheduledRetry : failedRefresh;
        const regularAt = retry?.regularAt ?? nextRefreshAt;
        schedule(0, regularAt <= at ? undefined : {
          account: failedRead !== 'preview' || Boolean(retry?.account),
          preview: failedRead !== 'account' || Boolean(retry?.preview),
          ids: retry ? retry.ids : new Set(),
          regularAt,
          lastDelay: retry?.lastDelay ?? 0,
        });
        return true;
      }
      if (cycle || wakeRequested || !failedRefresh) return hasPlaylistFailures;
      wakeRequested = true;
      schedule(0, nextRefreshAt <= now() ? scheduledRetry : failedRefresh);
      return true;
    },
    requestRefresh() {
      if (stopped || !minutes) return false;
      wakeRequested = true;
      if (!cycle) schedule(0);
      return true;
    },
    setMinutes(value) {
      if (minutes === value) return;
      minutes = value;
      failedRefresh = undefined;
      if (!minutes) {
        refreshGeneration++;
        wakeRequested = false;
        clearReceived();
      }
      schedule(Math.min(5000, minutes * 60000));
    },
    async dispose() {
      stopped = true;
      clearReceived();
      supersededContents.clear();
      schedule();
      await Promise.allSettled([cycle, receivedRefresh, ...inFlight]);
    },
  };
}
/** @template {{partial?: boolean}} T
 * @param {() => Promise<T | null>} readPublic
 * @param {(recoverDirectory: boolean) => Promise<T | null>} retryAccount
 * @param {() => boolean} shouldContinue
 * @param {() => Promise<T | null>} [readSignedIn] */
export async function readQQMusicPlaylistAfterDirectoryMiss(readPublic, retryAccount, shouldContinue, readSignedIn) {
  if (!shouldContinue()) return null;
  let result, failure;
  try { result = await readPublic(); } catch (error) { failure = error; }
  if (!shouldContinue()) return null;
  // A concurrent directory refresh may have found an account source while the public read was pending.
  const accountResult = await retryAccount(!result || Boolean(result.partial));
  if (!shouldContinue()) return null;
  if (accountResult) return accountResult;
  if (readSignedIn && (!result || result.partial)) {
    try {
      const signedInResult = await readSignedIn();
      if (!shouldContinue()) return null;
      if (signedInResult && !signedInResult.partial) return signedInResult;
    } catch (error) {
      if (!shouldContinue()) return null;
      failure ??= error;
    }
  }
  if (failure) throw failure;
  return result ?? null;
}

