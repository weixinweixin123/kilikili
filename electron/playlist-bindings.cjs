const { randomUUID } = require('node:crypto');
const { readJson, writeJson } = require('./library-sync.cjs');
const schema = import('../shared/playlist-bindings.mjs');
const library = import('../shared/library.mjs');
const bindingSchema = import('../shared/binding-sync.mjs');
const BINDING_RETRY_MS = 60_000;
const MAX_BINDING_RETRY_MS = 240_000;
const transientNetworkCodes = new Set([
  'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ENETDOWN', 'ENETUNREACH', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT',
  'ERR_INTERNET_DISCONNECTED', 'ERR_NETWORK_CHANGED', 'ERR_NAME_NOT_RESOLVED', 'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT',
]);

function isRetryableReadError(error) {
  const chromiumCodes = [error?.message, error?.cause?.message].map(message => /\bnet::(ERR_[A-Z_]+)\b/.exec(message)?.[1]);
  const status = error?.httpStatus;
  return error?.code === 'INCOMPLETE_BINDING_COLLECTION' || error?.name === 'TimeoutError' || error?.cause?.name === 'TimeoutError' ||
    status === 408 || (status >= 500 && status <= 599) ||
    [error?.code, error?.cause?.code, ...chromiumCodes].some(code => transientNetworkCodes.has(code));
}

function createPlaylistBindings({ filePath, librarySync, providers, onChange = () => {}, now = Date.now,
  intervalMs = 600000, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let records = [], loading, storageTail = Promise.resolve(), timer;
  let providerTimer, retryTimer, startupRetry;
  let started = false, disposed = false;
  let failedProviders = new Set();
  const progress = new Map();
  const checking = new Map();
  const retryChecks = new Map();
  const requestedProviders = new Map();
  const requestedCollections = new Map();
  const receivedBindings = new Set();
  const operations = new Set();
  const providerTails = new Map();
  const deferredPeriodic = new Map();
  const active = () => records.filter(record => !record.removed);
  const status = () => ({ busy: checking.size > 0, bindings: active().map(({ id, playlistId, provider, sourceId, name }) => ({
    id, playlistId, provider, sourceId, name, lastCheckedAt: 0, added: 0, unavailable: 0, error: '', ...progress.get(id), checking: checking.has(id),
  })) });
  const notify = () => onChange(status());
  async function run(action) {
    if (disposed) throw new Error('应用正在关闭');
    const task = load().then(() => {
      if (disposed) throw new Error('应用正在关闭');
      return action();
    });
    operations.add(task);
    try { return await task; }
    finally { operations.delete(task); }
  }
  function runProvider(provider, entries, action) {
    const remaining = new Set(entries.map(entry => entry.id));
    for (const id of remaining) checking.set(id, (checking.get(id) ?? 0) + 1);
    const finish = id => {
      if (!remaining.delete(id)) return;
      const count = checking.get(id) - 1;
      if (count) checking.set(id, count);
      else checking.delete(id);
    };
    const previous = providerTails.get(provider) ?? Promise.resolve();
    const task = previous.then(() => {
      if (!disposed) return action(id => { finish(id); notify(); });
    }).finally(() => {
      if (!remaining.size) return;
      for (const id of remaining) finish(id);
      notify();
    });
    const queued = task.catch(() => {}).finally(() => {
      if (providerTails.get(provider) === queued) {
        providerTails.delete(provider);
        const dueAt = deferredPeriodic.get(provider);
        if (dueAt !== undefined) {
          deferredPeriodic.delete(provider);
          if (!disposed) void sync(undefined, { deferredPeriodic: { provider, dueAt } }).catch(() => {});
        }
        scheduleRetry();
      }
    });
    providerTails.set(provider, queued);
    notify();
    return task;
  }
  const storage = action => {
    const task = storageTail.then(async () => { await load(); return action(); });
    storageTail = task.catch(() => {});
    return task;
  };
  async function load() {
    return loading ||= (async () => {
      try {
        const value = await readJson(filePath);
        const { checkedBindingRecords } = await bindingSchema;
        if (value?.version !== 1 || !Array.isArray(value.bindings)) throw new Error('format');
        records = checkedBindingRecords([...value.bindings.map(entry => ({ ...entry, at: entry.at ?? 0, by: entry.by ?? entry.id })),
          ...(value.removed ?? [])]);
        for (const entry of value.bindings) {
          progress.set(entry.id, { lastCheckedAt: Math.max(0, Number(entry.lastCheckedAt) || 0) });
        }
      } catch (error) { if (error.code !== 'ENOENT') throw new Error('歌单绑定配置读取失败，原文件已保留'); }
    })().catch(error => {
      loading = undefined;
      throw error;
    });
  }
  async function persist(next, checked) {
    const { checkedBindingRecords } = await bindingSchema;
    const normalized = checkedBindingRecords(next);
    const bindings = normalized.filter(record => !record.removed);
    await writeJson(filePath, { version: 1, bindings: bindings.map(record => ({ ...record,
      lastCheckedAt: record.id === checked?.id ? checked.lastCheckedAt : progress.get(record.id)?.lastCheckedAt ?? 0,
    })), removed: normalized.filter(record => record.removed) });
    records = normalized;
    const live = new Set(bindings.map(record => record.id));
    for (const id of progress.keys()) if (!live.has(id)) progress.delete(id);
    for (const id of retryChecks.keys()) if (!live.has(id)) retryChecks.delete(id);
    if (checked && live.has(checked.id)) progress.set(checked.id, checked);
    schedule();
  }
  const nextTimestamp = () => records.reduce((time, record) => Math.max(time, record.at + 1), now());
  const localChange = () => librarySync.playlistBindingsChanged();
  async function remove(id) {
    return storage(async () => {
      const record = active().find(item => item.id === id);
      if (!record) return;
      await persist(records.map(item => item === record ? { ...item, at: nextTimestamp(), removed: true } : item));
      localChange();
    });
  }
  function schedule(delay = intervalMs) {
    if (!started || disposed || !intervalMs || !active().length) {
      if (timer) clearTimer(timer.handle);
      timer = undefined;
      return;
    }
    if (timer) return;
    const scheduled = { at: now() + delay };
    timer = scheduled;
    scheduled.handle = setTimer(() => runScheduledRefresh(scheduled), delay);
    scheduled.handle?.unref?.();
  }
  function runScheduledRefresh(scheduled) {
    if (timer !== scheduled || disposed) return;
    timer = undefined;
    schedule();
    return sync(undefined, { periodic: true }).catch(() => {});
  }
  function refreshIfDue() {
    if (disposed) return;
    const scheduled = timer;
    const retry = retryTimer;
    const at = now();
    if (scheduled && at >= scheduled.at) {
      if (retry && at >= retry.at) {
        clearTimer(retry.handle);
        retryTimer = undefined;
      }
      clearTimer(scheduled.handle);
      return runScheduledRefresh(scheduled);
    }
    if (retry && at >= retry.at) {
      clearTimer(retry.handle);
      return runScheduledRetry(retry);
    }
  }
  function scheduleRetry() {
    if (!started || disposed || intervalMs <= BINDING_RETRY_MS) return;
    const next = Math.min(...active().filter(entry => !providerTails.has(entry.provider))
      .map(entry => retryChecks.get(entry.id)?.at ?? Infinity));
    if (next === (retryTimer?.at ?? Infinity)) return;
    if (retryTimer) clearTimer(retryTimer.handle);
    retryTimer = undefined;
    if (!Number.isFinite(next)) return;
    const scheduled = { at: next };
    retryTimer = scheduled;
    scheduled.handle = setTimer(() => runScheduledRetry(scheduled), Math.max(0, next - now()));
    scheduled.handle?.unref?.();
  }
  function runScheduledRetry(scheduled) {
    if (retryTimer !== scheduled || disposed) return;
    retryTimer = undefined;
    return sync(undefined, { retryDue: true }).catch(() => {});
  }
  function markFailure(entry, error, fallback, previousRetry) {
    if (!active().some(record => record.id === entry.id)) return;
    progress.set(entry.id, { ...progress.get(entry.id), error: error?.message || fallback });
    if (previousRetry && !isRetryableReadError(error)) return;
    const delay = previousRetry ? previousRetry.delay * 2 : BINDING_RETRY_MS;
    if (delay <= MAX_BINDING_RETRY_MS && delay < intervalMs) retryChecks.set(entry.id, { at: now() + delay, delay });
  }
  async function refresh(entry, read = () => providers[entry.provider].read(entry.sourceId), assertSourceCurrent) {
    progress.set(entry.id, { ...progress.get(entry.id), lastAttemptAt: now() });
    const result = await read();
    const { assertBindingCollectionCurrent, incompleteBindingCollection, MAX_BOUND_TRACKS } = await schema;
    if (result.partial === true) throw incompleteBindingCollection();
    const { normalizeTrack, libraryTrackEdits, editTrackFields, insertUniqueTracks } = await library;
    const { isBindingTrack, withBindingName } = await bindingSchema;
    if (result.id !== entry.sourceId || !Array.isArray(result.tracks) || result.tracks.length > MAX_BOUND_TRACKS) throw new Error('远端歌单返回数据异常');
    const tracks = result.tracks.map(normalizeTrack);
    if (tracks.some(track => !track || !isBindingTrack(entry.provider, track.url))) throw new Error('远端歌单包含无效歌曲');
    let added = 0, exists = true, seenAfter;
    await librarySync.updateLibrary(current => {
      if (disposed) throw new Error('应用正在关闭');
      const live = active().find(item => item.id === entry.id && item.at === entry.at && item.by === entry.by);
      if (!live) return current;
      assertSourceCurrent?.();
      assertBindingCollectionCurrent(result);
      const playlist = current.playlists.find(list => list.id === entry.playlistId);
      if (!playlist) { exists = false; return current; }
      const seen = new Set(live.seen);
      const incoming = tracks.filter(track => !seen.has(track.url));
      seenAfter = [...new Set([...live.seen, ...tracks.map(track => track.url)])];
      if (seenAfter.length > MAX_BOUND_TRACKS) throw new Error('此绑定累计歌曲超过 10000 首，请重新绑定或整理来源');
      const edits = libraryTrackEdits(current);
      const merged = insertUniqueTracks(playlist.tracks, incoming.map(track => {
        const custom = edits.get(track.url) || track.aliases?.map(url => edits.get(url)).find(Boolean);
        return custom ? editTrackFields(track, custom) : track;
      }));
      added = merged.added;
      return !added ? current : { ...current, playlists: current.playlists.map(list => list === playlist ? { ...list, tracks: merged.tracks } : list) };
    }, async () => {
      if (!exists) { await remove(entry.id); return; }
      if (!seenAfter) return;
      await storage(async () => {
        const live = active().find(item => item.id === entry.id && item.at === entry.at && item.by === entry.by);
        if (!live) return;
        const seen = [...new Set([...live.seen, ...seenAfter])];
        const checkedAt = now();
        const named = withBindingName(live, result.name, checkedAt, entry);
        await persist(records.map(item => item === live ? { ...named, seen } : item), {
          id: live.id, lastCheckedAt: checkedAt, lastAttemptAt: checkedAt, added, unavailable: Math.max(0, Number(result.unavailable) || 0), error: '',
        });
        if (seen.length !== live.seen.length || named !== live) localChange();
      });
    });
  }
  function sync(playlistId, selection, bindingId) {
    return run(async () => {
      try {
        const { BINDING_OPEN_REFRESH_MS } = await schema;
        const retryProvider = provider =>
          selection?.failedProviders === null || selection?.failedProviders?.has(provider);
        const matches = entry => {
          if (selection?.provider && entry.provider !== selection.provider) return false;
          if (selection?.deferredSourceIds?.has(entry.sourceId)) return false;
          if (!selection || selection.periodic) return true;
          if (selection.opened) {
            const state = progress.get(entry.id);
            const lastAttemptAt = state?.lastAttemptAt ?? (state?.lastCheckedAt || -Infinity);
            return now() >= Math.max(lastAttemptAt + BINDING_OPEN_REFRESH_MS, retryChecks.get(entry.id)?.at ?? 0);
          }
          if (selection.retryDue) return (retryChecks.get(entry.id)?.at ?? Infinity) <= now();
          if (selection.deferredPeriodic) {
            const { provider, dueAt } = selection.deferredPeriodic;
            return entry.provider === provider && (progress.get(entry.id)?.lastCheckedAt ?? 0) < dueAt;
          }
          const requested = selection.providers.get(entry.provider);
          return selection.received.has(entry.id) || requested === null || requested?.has(entry.sourceId) ||
            retryProvider(entry.provider) && progress.get(entry.id)?.error;
        };
        if (selection?.periodic) {
          const dueAt = now();
          for (const { provider } of active()) {
            if (providerTails.has(provider)) deferredPeriodic.set(provider, dueAt);
          }
        }
        const affected = active().filter(entry => (!playlistId || entry.playlistId === playlistId) &&
          (bindingId === undefined || entry.id === bindingId) && ((selection && !selection.opened) || !checking.has(entry.id)) &&
          (!(selection?.periodic || selection?.retryDue) || !providerTails.has(entry.provider)) &&
          (matches(entry) || retryProvider(entry.provider) && providerTails.has(entry.provider)));
        const byProvider = Map.groupBy(affected, entry => entry.provider);
        await Promise.all([...byProvider].map(([provider, group]) => runProvider(provider, group, async checked => {
          const reads = new Map();
          const readSource = sourceId => {
            if (!reads.has(sourceId)) reads.set(sourceId, Promise.resolve().then(async () => {
              const snapshot = selection?.collections?.get(provider)?.get(sourceId);
              if (snapshot) {
                const { recentBindingCollection } = await schema;
                const lastChecked = Math.max(0, ...group.filter(binding => binding.sourceId === sourceId)
                  .map(binding => progress.get(binding.id)?.lastCheckedAt ?? 0));
                const collection = recentBindingCollection(snapshot, lastChecked, now(), selection.manual ? Infinity : undefined);
                if (collection) return collection;
              }
              return providers[provider].read(sourceId);
            }));
            return reads.get(sourceId);
          };
          for (const entry of group) {
            if (disposed) break;
            const live = active().find(record => record.id === entry.id);
            if (!live || !matches(live)) { checked(entry.id); continue; }
            const previousRetry = selection?.retryDue ? retryChecks.get(live.id) : undefined;
            retryChecks.delete(live.id);
            try {
              const { library } = await librarySync.loadLibrary();
              if (library?.playlists.some(list => list.id === live.playlistId)) await refresh(live, () => readSource(live.sourceId));
              else await remove(live.id);
            }
            catch (error) { markFailure(live, error, '绑定更新失败，请重试', previousRetry); }
            checked(entry.id);
          }
        })));
      } finally {
        scheduleRetry();
      }
      return status();
    });
  }
  function scheduleRequestedRefresh() {
    if (providerTimer !== undefined) return;
    providerTimer = setTimer(() => {
      providerTimer = undefined;
      const selection = { providers: new Map(requestedProviders), collections: new Map(requestedCollections),
        received: new Set(receivedBindings), failedProviders };
      requestedProviders.clear();
      requestedCollections.clear();
      receivedBindings.clear();
      failedProviders = new Set();
      return sync(undefined, selection).catch(() => {});
    }, 1000);
    providerTimer?.unref?.();
  }
  async function start() {
    if (started || disposed) return;
    try { await load(); }
    catch (error) {
      if (!disposed && intervalMs && startupRetry === undefined) {
        startupRetry = setTimer(() => {
          startupRetry = undefined;
          return start().catch(() => {});
        }, BINDING_RETRY_MS);
        startupRetry?.unref?.();
      }
      throw error;
    }
    if (startupRetry !== undefined) clearTimer(startupRetry);
    startupRetry = undefined;
    if (disposed) return;
    started = true;
    schedule(5000);
  }
  return {
    async status() { await load(); return status(); },
    async list(provider, force) {
      if (disposed) throw new Error('应用正在关闭');
      if (!Object.hasOwn(providers, provider)) throw new Error('请选择有效的来源平台');
      const result = await providers[provider].list(force === true);
      return Array.isArray(result) ? { items: result } : result;
    },
    bind: (input, assertSourceCurrent) => run(async () => {
      const { bindingSourceId } = await schema;
      const sourceId = bindingSourceId(input?.provider, input?.source);
      const current = (await librarySync.loadLibrary()).library;
      if (!sourceId || !current?.playlists.some(list => list.id === input?.playlistId)) throw new Error('请选择有效的歌单和远端来源');
      // Persist the binding first, so an initial network failure remains visible and can retry.
      const entry = await storage(async () => {
        const { bindingKey, MAX_BINDINGS } = await bindingSchema;
        const id = randomUUID();
        const record = { id, by: id, at: nextTimestamp(), playlistId: input.playlistId, provider: input.provider, sourceId, name: '', seen: [] };
        const matches = item => bindingKey(item) === bindingKey(record);
        if (active().some(matches)) throw new Error('这个来源已绑定到当前歌单');
        if (active().length >= MAX_BINDINGS) throw new Error('最多绑定 100 个来源');
        assertSourceCurrent?.();
        await persist([...records.filter(item => !matches(item)), record]);
        localChange();
        return record;
      });
      await runProvider(entry.provider, [entry], async () => {
        if (!active().some(item => item.id === entry.id)) return;
        try {
          assertSourceCurrent?.();
          await refresh(entry, undefined, assertSourceCurrent);
        }
        catch (error) { markFailure(entry, error, '初次导入失败，请重试'); }
      });
      return status();
    }),
    remove: id => run(async () => { await remove(id); notify(); scheduleRetry(); return status(); }),
    snapshot: () => storage(() => records),
    apply: incoming => storage(async () => {
      const { mergeBindingRecords, newActiveBindingIds } = await bindingSchema;
      const merged = mergeBindingRecords(records, incoming);
      if (JSON.stringify(merged) === JSON.stringify(records)) return records;
      const received = newActiveBindingIds(records, merged);
      await persist(merged);
      notify();
      if (started && !disposed && intervalMs && received.length) {
        for (const id of received) receivedBindings.add(id);
        scheduleRequestedRefresh();
      }
      scheduleRetry();
      return records;
    }),
    sync: playlistId => sync(playlistId),
    async refreshOpenedPlaylist(playlistId) {
      if (!intervalMs || typeof playlistId !== 'string' || !playlistId) return;
      await sync(playlistId, { opened: true });
    },
    refreshBilibiliOnFocus() {
      if (!started || disposed || !intervalMs) return;
      return sync(undefined, { opened: true, provider: 'bilibili' });
    },
    syncBinding(id) {
      if (typeof id !== 'string' || !id) throw new Error('请选择要检查的绑定来源');
      return sync(undefined, undefined, id);
    },
    async syncProvider(provider, collections, deferredSourceIds) {
      const result = await sync(undefined, {
        providers: new Map([[provider, null]]), collections: new Map([[provider, collections]]),
        received: new Set(), failedProviders: new Set(), manual: true, deferredSourceIds,
      });
      return result.bindings.every(binding => binding.provider !== provider || !binding.error);
    },
    requestProviderRefresh(provider, sourceIds, collection, isCurrent) {
      if (!started || disposed || !intervalMs) return;
      const bound = active().filter(entry => entry.provider === provider && (!sourceIds || sourceIds.includes(entry.sourceId)));
      if (!bound.length) return;
      const queued = requestedProviders.get(provider);
      if (!sourceIds) requestedProviders.set(provider, null);
      else if (queued !== null) requestedProviders.set(provider, new Set([...(queued ?? []), ...bound.map(entry => entry.sourceId)]));
      if (collection && !collection.partial && bound.some(entry => entry.sourceId === collection.id)) {
        if (!requestedCollections.has(provider)) requestedCollections.set(provider, new Map());
        requestedCollections.get(provider).set(collection.id, { collection, at: now(), isCurrent });
      }
      scheduleRequestedRefresh();
    },
    retryFailedBindings(provider) {
      if (!started || disposed || !intervalMs ||
          !active().some(entry => (!provider || entry.provider === provider) &&
            (providerTails.has(entry.provider) || progress.get(entry.id)?.error))) return;
      if (provider) failedProviders?.add(provider);
      else failedProviders = null;
      scheduleRequestedRefresh();
    },
    start,
    refreshIfDue,
    async dispose() {
      disposed = true;
      deferredPeriodic.clear();
      if (timer) clearTimer(timer.handle);
      if (providerTimer !== undefined) clearTimer(providerTimer);
      if (retryTimer) clearTimer(retryTimer.handle);
      if (startupRetry !== undefined) clearTimer(startupRetry);
      await Promise.allSettled(operations);
      await storageTail;
    },
  };
}
module.exports = { createPlaylistBindings };
