const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const schema = import('../shared/library-sync.mjs');
const librarySchema = import('../shared/library.mjs');
const settingsSchema = import('../shared/settings-sync.mjs');
const visibilitySchema = import('../shared/netease-visibility-sync.mjs');
const trimSchema = import('../shared/song-trim-sync.mjs');
const categorySchema = import('../shared/sync-categories.mjs');
const playbackSchema = import('../shared/playback-sync.mjs');
const bindingSchema = import('../shared/binding-sync.mjs');
const accompanimentSchema = import('../shared/accompaniment.mjs');
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_SYNC_BYTES = 4 * MAX_BYTES;
const FOLDER = 'kilikili-playlists';

const invalidFile = () => new Error('同步文件不可读取或超过大小上限，已保留本机歌单');

async function readSizedJson(file, limit) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.size > limit) throw invalidFile();
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
  const handle = await fs.open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.size > limit) throw invalidFile();
    let size = 0;
    const chunks = [];
    for await (const chunk of handle.createReadStream({ autoClose: false, start: 0, end: limit })) {
      size += chunk.length;
      if (size > limit) throw invalidFile();
      chunks.push(chunk);
    }
    return { document: JSON.parse(Buffer.concat(chunks, size).toString('utf8')), size };
  } finally { await handle.close(); }
}

async function readJson(file, limit = MAX_BYTES) {
  return (await readSizedJson(file, limit)).document;
}

async function writeJson(file, value) {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Error('歌单同步数据超过 32 MB，请先整理歌单');
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporary, 'wx');
  try {
    try { await handle.writeFile(text, 'utf8'); }
    finally { await handle.close(); }
    await fs.rename(temporary, file);
  }
  finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
}

function createLibrarySync({ filePath, store, cloud, settings, visibility, order, songTrimSync, studyStore, listeningSync, playback, accompanimentStore,
  qqMusicPreferences = {}, onQQMusicPreference = () => {},
  onOrder = () => {}, onLibrary = () => {}, onSyncedLibrary = () => {}, onVisibility = () => {}, onStatus = () => {},
  intervalMs = 30000, now = Date.now }) {
  let state, loading, tail = Promise.resolve(), timer, disposed = false, busy = false, error = '', revision = 0;
  let blocked = false, lastSyncedAt = 0, reconnectSyncPending = false;
  let bindingStore;
  const fresh = async () => ({ version: 1, device: randomUUID(), enabled: false, backend: 'folder', scope: '', directory: '', baseline: null,
    document: null, categories: (await categorySchema).normalizeSyncCategories(), settingsBaseline: null, playbackBaseline: null, lastSyncedAt: 0 });
  const status = () => ({ enabled: Boolean(state?.enabled), directory: state?.directory || '', busy,
    backend: state?.backend || 'folder', settingsEnabled: state?.categories.settings !== false, categories: state?.categories, lastSyncedAt, error, devices: state?.devices || 0 });
  const notify = () => onStatus(status());
  const serial = fn => {
    const result = tail.then(() => { if (disposed) throw new Error('应用正在关闭'); return fn(); });
    tail = result.catch(() => {});
    return result;
  };
  async function load() {
    return loading ||= (async () => {
      state = await fresh();
      try {
        const saved = await readJson(filePath);
        const tools = await schema;
        const backend = saved.backend || 'folder';
        if (saved.version !== 1 || typeof saved.enabled !== 'boolean' || typeof saved.directory !== 'string' ||
            !['folder', 'baidu'].includes(backend) || backend === 'baidu' && !/^[a-f0-9]{64}$/.test(saved.scope) ||
            backend === 'folder' && saved.directory && !path.isAbsolute(saved.directory) ||
            saved.device !== saved.document?.device) throw new Error('同步设置不正确');
        const document = tools.checkedSyncDocument(saved.document);
        const baseline = saved.baseline ? tools.portableLibrary(saved.baseline) : null;
        state = { version: 1, device: saved.device, enabled: saved.enabled, backend, scope: saved.scope || '', directory: saved.directory,
          document, baseline, categories: (await categorySchema).normalizeSyncCategories(saved.categories, saved.settingsEnabled !== false),
          playbackBaseline: saved.playbackBaseline ? (await playbackSchema).portablePlayback(saved.playbackBaseline) : null,
          settingsBaseline: saved.settingsBaseline ? (await settingsSchema).checkedSettings(saved.settingsBaseline) : null,
          lastSyncedAt: Math.max(0, Number(saved.lastSyncedAt) || 0) };
        lastSyncedAt = state.lastSyncedAt;
      } catch (value) {
        if (value.code !== 'ENOENT') { blocked = true; error = '同步设置读取失败，原文件已保留；请重新配置同步方式'; }
      }
      state.document ||= (await schema).emptySyncDocument(state.device);
    })();
  }
  const persist = () => writeJson(filePath, { ...state, settingsEnabled: state.categories.settings, lastSyncedAt });
  function cancelScheduledSync() {
    if (timer) clearTimeout(timer.handle);
    timer = undefined;
  }
  function runScheduledSync(scheduled) {
    if (timer !== scheduled) return false;
    cancelScheduledSync();
    void sync().catch(() => {});
    return true;
  }
  function later(delay = intervalMs) {
    if (disposed || !state?.enabled || intervalMs <= 0) return;
    const at = now() + delay;
    // New changes can bring synchronization forward, but should never postpone it.
    if (timer && timer.at <= at) return;
    cancelScheduledSync();
    const scheduled = { at, handle: setTimeout(() => runScheduledSync(scheduled), delay) };
    timer = scheduled;
    scheduled.handle.unref?.();
  }
  async function checkpoint(library) {
    if (!state.enabled || blocked) return;
    const tools = await schema;
    if (library && state.categories.playlists) {
      state.document = tools.captureLibraryEdits(state.document, state.baseline, library, now());
      state.baseline = tools.portableLibrary(library);
    }
    if (settings && state.categories.settings) {
      const { values, qqMusicRefreshExplicit } = await settings.read();
      const preferences = await settingsSchema;
      state.document = preferences.captureSettingsEdits(state.document, state.settingsBaseline, values, now(), false, { qqMusicRefreshExplicit });
      // Keep null until the first successful cloud read, so a new device adopts cloud preferences.
      if (state.settingsBaseline !== null) state.settingsBaseline = preferences.materializeSettings(state.document, state.settingsBaseline);
    }
    await persist();
  }
  async function snapshot() {
    return { library: await store.load(), revision };
  }
  async function commit(library) {
    const saved = await store.save(library);
    const result = { library: saved, revision: ++revision };
    onLibrary(result);
    return result;
  }
  async function settingsBackup() {
    const snapshot = { version: 1, values: await settings.load() };
    if (visibility) snapshot.neteaseVisibility = await visibility.snapshot();
    return snapshot;
  }
  async function backup(library) {
    const directory = path.join(path.dirname(filePath), 'library-sync-backups');
    const preferences = settings ? { settings: await settingsBackup() } : {};
    await writeJson(path.join(directory, `${now()}-${randomUUID()}.json`), { ...library, ...preferences });
    const files = (await fs.readdir(directory)).filter(name => /^\d+-[a-f0-9-]{36}\.json$/.test(name)).sort();
    for (const name of files.slice(0, -10)) await fs.rm(path.join(directory, name), { force: true });
  }
  async function run() {
    await load();
    if (!state.enabled || blocked || state.backend === 'folder' && !state.directory) throw new Error('请先配置并启用歌单同步');
    const tools = await schema;
    const current = await store.load() || (await librarySchema).emptyLibrary();
    await checkpoint(current);
    let entries, transport;
    const directory = path.join(state.directory, FOLDER);
    if (state.backend === 'baidu') {
      if (!cloud) throw new Error('此版本不支持百度网盘直连，请更新应用');
      transport = await cloud.openTransport(state.scope);
      entries = await transport.read();
    } else {
      const folderInfo = await fs.lstat(directory);
      if (!folderInfo.isDirectory() || folderInfo.isSymbolicLink()) throw new Error('同步目录已变化，请重新选择文件夹');
      const files = (await fs.readdir(directory, { withFileTypes: true })).filter(entry => entry.name.endsWith('.json'));
      if (files.length > 32) throw new Error('同步目录中的设备文件过多，请检查网盘冲突副本后重试');
      entries = [];
      let total = 0;
      // Read and validate every peer before changing either the library or shared files.
      for (const entry of files) {
        if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('同步目录包含不支持的文件链接');
        const { document, size } = await readSizedJson(path.join(directory, entry.name), Math.min(MAX_BYTES, MAX_SYNC_BYTES - total));
        total += size;
        entries.push({ name: entry.name, document });
      }
    }
    if (!Array.isArray(entries) || entries.length > 32) throw new Error('同步设备文件过多或格式无效');
    const documents = entries.map(entry => tools.checkedSyncDocument(entry.document));
    const categories = state.categories;
    const { filterSyncDocument } = await categorySchema;
    const peers = documents.map(document => filterSyncDocument(document, categories));
    const sessions = await playbackSchema;
    const localPlayback = categories.playback ? await playback?.snapshot() : undefined;
    // Capture playback after the network read so edits made during that read are included.
    let localDocument = sessions.capturePlaybackSession(state.document, state.playbackBaseline, localPlayback,
      playback?.updatedAt?.() || now());
    const syncBindings = bindingStore && categories.playlists;
    const bindings = syncBindings ? await bindingSchema : null;
    if (bindings) {
      const localBindings = await bindingStore.snapshot();
      localDocument = bindings.withBindingRecords(localDocument,
        bindings.mergeBindingRecords(localDocument.playlistBindings ?? [], localBindings));
    }
    const localAccompaniments = categories.playlists ? accompanimentStore?.syncSnapshot() : undefined;
    const accompaniments = localAccompaniments && await accompanimentSchema;
    if (accompaniments && localAccompaniments.length) {
      localDocument = accompaniments.withAccompanimentRecords(localDocument,
        accompaniments.mergeAccompanimentRecords(localDocument.songAccompaniments ?? [], localAccompaniments));
    }
    let document = tools.mergeSyncDocuments(localDocument, peers);
    if (categories.study && studyStore) {
      const notes = await studyStore.merge(document.study);
      if (notes.study?.length) document = { ...document, clock: Math.max(document.clock, notes.clock), study: notes.study };
    }
    if (bindings) document = tools.retireDeletedPlaylistBindings(document);
    document = sessions.capturePlaybackSession(document, null, localPlayback, now(), true);
    const localTrims = categories.trims ? await songTrimSync?.read() : undefined;
    if (localTrims && (localTrims.songTrims || document.songTrims)) {
      document = { ...document, clock: Math.max(document.clock, localTrims.clock),
        songTrims: (await trimSchema).mergeTrimRecords([document, localTrims]) };
    }
    const merged = categories.playlists ? tools.materializeLibrary(document, current) : current;
    let mergedSettings, settingsChanged = false;
    let visibilityUpdates = [];
    if (visibility && categories.netease) {
      const local = await visibility.snapshot();
      const preferences = await visibilitySchema;
      document = preferences.captureVisibilityEdits(document, local, now(), true);
      const selections = new Map(local.map(account => [account.id, account.selected]));
      visibilityUpdates = (document.neteaseVisibility || []).filter(({ id, selected }) =>
        JSON.stringify(selections.get(id)) !== JSON.stringify(selected));
    }
    let orderUpdates = [];
    if (order && categories.netease) {
      const local = await order.snapshot();
      document = (await visibilitySchema).captureVisibilityEdits(document,
        local.map(({ id, order }) => ({ id, selected: order })), now(), true, 'neteaseOrder');
      const previous = new Map(local.map(account => [account.id, account.order]));
      orderUpdates = (document.neteaseOrder || []).filter(({ id, selected }) =>
        !sessions.samePlayback(previous.get(id), selected));
    }
    if (categories.netease) {
      const preferences = await visibilitySchema;
      for (const [field, store] of Object.entries(qqMusicPreferences)) {
        document = preferences.captureVisibilityEdits(document, await store.snapshot(), now(), true, field);
      }
    }
    if (settings && categories.settings) {
      const values = await settings.load(), preferences = await settingsSchema;
      document = preferences.captureSettingsEdits(document, state.settingsBaseline, values, now(), true);
      mergedSettings = preferences.materializeSettings(document, values);
      settingsChanged = JSON.stringify(mergedSettings) !== JSON.stringify(values);
    }
    // Journal first with the old baseline; a crash can safely replay the remote changes.
    state.document = document;
    await persist();
    if (localTrims && document.songTrims) await songTrimSync.apply(document);
    if (merged !== current || settingsChanged || visibilityUpdates.length) await backup(current);
    if (merged !== current) {
      await commit(merged);
    }
    if (bindings && document.playlistBindings) {
      document = bindings.withBindingRecords(document, await bindingStore.apply(document.playlistBindings));
      state.document = document;
    }
    if (accompaniments && document.songAccompaniments) {
      document = accompaniments.withAccompanimentRecords(document, await accompanimentStore.applySync(document.songAccompaniments));
      state.document = document;
    }
    if (mergedSettings) {
      await settings.apply(mergedSettings);
      state.settingsBaseline = mergedSettings;
    }
    if (merged !== current) onSyncedLibrary(current, merged);
    if (visibilityUpdates.length) {
      for (const account of await visibility.apply(visibilityUpdates)) onVisibility(account);
    }
    for (const { id, selected } of orderUpdates) onOrder({ id, order: await order.save(id, selected) });
    if (categories.netease) {
      for (const [field, store] of Object.entries(qqMusicPreferences)) {
        const records = (document[field] || []).map(({ id, selected }) => ({ id, selected }));
        for (const account of await store.apply(records)) onQQMusicPreference({ field, ...account });
      }
    }
    if (localPlayback) {
      const remote = document.playbackSession?.state;
      state.playbackBaseline = remote && !sessions.samePlayback(remote, localPlayback)
        ? await playback.apply(remote, localPlayback) || localPlayback : localPlayback;
    }
    if (categories.playlists) state.baseline = tools.portableLibrary(merged);
    await persist();
    const target = path.join(directory, `${state.device}.json`);
    const existing = documents[entries.findIndex(entry => entry.name === `${state.device}.json`)];
    const listening = categories.listening ? await listeningSync?.snapshot() : undefined;
    const outgoing = tools.checkedSyncDocument(filterSyncDocument({ ...document, listening: listening ?? existing?.listening }, categories, existing));
    if (categories.listening) await listeningSync?.apply(state.device, peers.flatMap(peer => peer.listening ? [peer.listening] : []));
    if (JSON.stringify(existing) !== JSON.stringify(outgoing)) {
      if (transport) await transport.write(outgoing);
      else await writeJson(target, tools.wireSyncDocument(outgoing));
    }
    state.devices = new Set([...documents.map(item => item.device), state.device]).size;
    lastSyncedAt = now();
    await persist();
    error = '';
    return status();
  }
  function sync(afterReconnect = false) {
    return serial(async () => {
      if (afterReconnect) {
        await load();
        if (blocked || !state.enabled || state.backend !== 'baidu') return status();
      }
      cancelScheduledSync();
      busy = true; notify();
      try { await run(); }
      catch (value) {
        error = value instanceof SyntaxError ? '网盘同步文件不完整，请等待网盘传输完成后重试'
          : value.code === 'ENOENT' ? '网盘同步文件夹或文件暂不可用，请等待网盘完成同步后重试'
          : ['EACCES', 'EPERM'].includes(value.code) ? '无法读写网盘同步文件夹，请检查访问权限或稍后重试' : value.message;
        throw new Error(error, { cause: value });
      }
      finally { busy = false; notify(); later(); }
      return status();
    });
  }
  function retryAfterReconnect() {
    if (disposed || intervalMs <= 0 || reconnectSyncPending) return false;
    reconnectSyncPending = true;
    void sync(true).catch(() => {}).finally(() => { reconnectSyncPending = false; });
    return true;
  }
  function setCategory(category, enabled, linkedCategory) {
    return serial(async () => {
      await load();
      if (!Object.hasOwn(state.categories, category) || typeof enabled !== 'boolean' || blocked) throw new Error('同步项目设置无效');
      const previous = state;
      state = { ...state, categories: { ...state.categories, [category]: enabled, ...(linkedCategory ? { [linkedCategory]: enabled } : {}) } };
      if (enabled && category === 'settings') state.settingsBaseline = null;
      if (enabled && category === 'playback') state.playbackBaseline = null;
      try { await persist(); } catch (value) { state = previous; throw value; }
      notify(); later(0); return status();
    });
  }
  async function saveQQMusicPreference(field, id, values) {
    await load();
    const saved = await qqMusicPreferences[field].save(id, values);
    if (!blocked && state.categories.netease && (state.scope || state.directory)) {
      state.document = (await visibilitySchema).captureVisibilityEdits(state.document,
        [{ id, selected: saved }], now(), false, field);
      try { await persist(); }
      catch (value) { error = `QQ 音乐歌单设置已保存，同步待重试：${value.message}`; notify(); }
      later(1000);
    }
    return saved;
  }
  const updateLibrary = (action, afterSave) => serial(async () => {
    await load();
    const current = await store.load() || (await librarySchema).emptyLibrary();
    const next = (await schema).checkedLibrary(await action(current));
    const changed = JSON.stringify(next) !== JSON.stringify(current);
    const result = changed ? await commit(next) : { library: current, revision };
    if (changed) {
      try { await checkpoint(result.library); }
      catch (value) { error = `歌单已在本机保存，同步待重试：${value.message}`; notify(); }
      later(1000);
    }
    // A cloud sync queued by the library change must also see its completed binding update.
    await afterSave?.();
    return result;
  });

  return {
    start: async () => { await load(); notify(); later(1500); },
    retryAfterReconnect,
    refreshIfDue: () => timer && now() >= timer.at ? runScheduledSync(timer) : false,
    status: async () => { await load(); return status(); },
    attachPlaylistBindingStore: value => { bindingStore = value; },
    playlistBindingsChanged: () => { if (state?.categories.playlists) later(1000); },
    accompanimentsChanged: () => { if (state?.categories.playlists) later(1000); },
    loadSettings: () => serial(async () => (await settingsSchema).expandSettings(await settings.load())),
    songTrimsChanged: () => { if (state?.categories.trims) later(1000); },
    studyChanged: () => { if (state?.categories.study) later(1500); },
    playbackChanged: () => { if (state?.categories.playback && !busy) later(1000); },
    saveSettings: action => serial(async () => {
      await load();
      const result = await action();
      // A preference write cannot change the playlist baseline. Avoid loading and
      // diffing the entire music library on every switch or slider update.
      if (!state.enabled || blocked || !state.categories.settings) return result;
      try { await checkpoint(null); }
      catch (value) { error = `设置已在本机保存，同步待重试：${value.message}`; notify(); }
      later(1000);
      return result;
    }),
    saveNeteaseVisibility: (id, selected) => serial(async () => {
      await load();
      const saved = await visibility.save(id, selected);
      // Queue explicit changes even while the configured transport is paused.
      if (!blocked && state.categories.netease && (state.scope || state.directory)) {
        const preferences = await visibilitySchema;
        state.document = preferences.captureVisibilityEdits(state.document, [{ id, selected: saved }], now());
        try { await persist(); }
        catch (value) { error = `网易云歌单显示设置已保存，同步待重试：${value.message}`; notify(); }
        later(1000);
      }
      return saved;
    }),
    saveNeteaseOrder: (id, values) => serial(async () => {
      await load();
      const saved = await order.save(id, values);
      if (!blocked && state.categories.netease && (state.scope || state.directory)) {
        state.document = (await visibilitySchema).captureVisibilityEdits(state.document,
          [{ id, selected: saved }], now(), false, 'neteaseOrder');
        try { await persist(); }
        catch (value) { error = `网易云歌单顺序已保存，同步待重试：${value.message}`; notify(); }
        later(1000);
      }
      return saved;
    }),
    saveQQMusicPreference: (field, id, values) => serial(() => saveQQMusicPreference(field, id, values)),
    updateQQMusicVisibility: (id, playlistId, show) => serial(async () => {
      const field = 'qqMusicVisibility';
      const current = await qqMusicPreferences[field].load(id);
      if (current === null || current.includes(playlistId) === show) return;
      const next = show ? [...current, playlistId] : current.filter(value => value !== playlistId);
      const selected = await saveQQMusicPreference(field, id, next);
      onQQMusicPreference({ field, id, selected });
    }),
    setCategory: setCategory,
    setSettingsEnabled: enabled => setCategory('settings', enabled, 'netease'),
    loadLibrary: () => serial(snapshot),
    updateLibrary,
    moveTracks: (source, target, urls) => updateLibrary(async current =>
      (await librarySchema).movePlaylistTracks(current, source, target, urls)),
    async appendTracks(id, values) {
      const { addPlaylistTracks, MAX_PLAYLIST_TRACKS } = await librarySchema;
      if (typeof id !== 'string' || !Array.isArray(values) || values.length > MAX_PLAYLIST_TRACKS) {
        throw new Error('要添加的歌曲列表无效');
      }
      let added, skipped;
      const snapshot = await updateLibrary(current => {
        const result = addPlaylistTracks(current, id, values);
        ({ added, skipped } = result);
        return result.library;
      });
      return { snapshot, added, skipped };
    },
    saveLibrary: (value, base) => serial(async () => {
      await load();
      const tools = await schema;
      const input = tools.checkedLibrary(value);
      const current = await store.load();
      const merged = base && current ? tools.mergeLibraryEdits(tools.checkedLibrary(base), input, current) : input;
      const result = JSON.stringify(current) === JSON.stringify(merged) ? { library: current, revision } : await commit(merged);
      try { await checkpoint(result.library); }
      catch (value) { error = `歌单已在本机保存，同步待重试：${value.message}`; notify(); }
      later(1000);
      return result;
    }),
    configure: directory => serial(async () => {
      await load();
      if (typeof directory !== 'string' || !path.isAbsolute(directory) || directory.length > 4096) throw new Error('请选择有效的本机网盘同步文件夹');
      const selected = await fs.realpath(directory);
      if (!(await fs.stat(selected)).isDirectory()) throw new Error('请选择文件夹');
      const destination = path.join(selected, FOLDER);
      await fs.mkdir(destination, { recursive: true });
      if ((await fs.lstat(destination)).isSymbolicLink()) throw new Error('请选择不包含同步目录链接的文件夹');
      const probe = path.join(destination, `${randomUUID()}.tmp`);
      try { await fs.writeFile(probe, '', { flag: 'wx' }); } finally { await fs.rm(probe, { force: true }); }
      if (blocked) await fs.copyFile(filePath, `${filePath}.corrupt-${randomUUID()}`);
      const previous = state, previousTime = lastSyncedAt;
      if (state.backend !== 'folder' || state.directory !== selected || blocked) {
        state = { ...await fresh(), categories: previous.categories };
        state.document = (await schema).emptySyncDocument(state.device);
        lastSyncedAt = 0;
      }
      state = { ...state, directory: selected, enabled: true };
      try { await persist(); } catch (value) { state = previous; lastSyncedAt = previousTime; throw value; }
      if (state.device !== previous.device) await listeningSync?.apply(state.device, []);
      blocked = false; error = ''; notify(); later(0);
      return status();
    }),
    configureCloud: () => serial(async () => {
      await load();
      const account = await cloud?.status();
      if (!account?.loggedIn || !/^[a-f0-9]{64}$/.test(account.scope)) throw new Error('请先在 kilikili 中登录百度网盘');
      if (blocked) await fs.copyFile(filePath, `${filePath}.corrupt-${randomUUID()}`);
      const previous = state, previousTime = lastSyncedAt;
      if (state.backend !== 'baidu' || state.scope !== account.scope || blocked) {
        state = { ...await fresh(), categories: previous.categories };
        state.document = (await schema).emptySyncDocument(state.device);
        lastSyncedAt = 0;
      }
      state = { ...state, backend: 'baidu', scope: account.scope, directory: '', enabled: true };
      try { await persist(); } catch (value) { state = previous; lastSyncedAt = previousTime; throw value; }
      if (state.device !== previous.device) await listeningSync?.apply(state.device, []);
      blocked = false; error = ''; notify(); later(0); return status();
    }),
    setEnabled: enabled => serial(async () => {
      await load();
      if (typeof enabled !== 'boolean' || blocked || enabled && state.backend === 'folder' && !state.directory)
        throw new Error('请先配置歌单同步');
      if (enabled && state.backend === 'baidu') await cloud.openTransport(state.scope);
      const previous = state.enabled;
      state.enabled = enabled;
      try { await persist(); } catch (value) { state.enabled = previous; throw value; }
      if (enabled) later(0); else cancelScheduledSync();
      error = ''; notify(); return status();
    }),
    sync,
    exportLibrary: () => serial(async () => {
      await load();
      const backup = (await schema).libraryBackup(await store.load() || (await librarySchema).emptyLibrary());
      if (settings && state.categories.settings) backup.settings = await settingsBackup();
      return backup;
    }),
    importLibrary: value => serial(async () => {
      await load();
      const tools = await schema;
      const current = await store.load() || (await librarySchema).emptyLibrary();
      const merged = tools.importLibrary(current, value);
      let preferences, selections;
      if (value?.settings !== undefined) {
        if (value.settings.version !== 1) throw new Error('不支持的设置备份格式');
        preferences = (await settingsSchema).checkedSettings(value.settings.values);
        if (value.settings.neteaseVisibility !== undefined) {
          selections = (await visibilitySchema).checkedVisibilityAccounts(value.settings.neteaseVisibility);
        }
      }
      await backup(current);
      const result = await commit(merged);
      if (settings && state.categories.settings && preferences) {
        // Explicit imports are local edits and must propagate to other devices.
        state.settingsBaseline ||= await settings.load();
        await settings.apply(preferences);
      }
      if (visibility && state.categories.netease && selections?.length) {
        for (const account of await visibility.apply(selections)) onVisibility(account);
        if (!blocked && state.categories.netease && (state.scope || state.directory)) {
          state.document = (await visibilitySchema).captureVisibilityEdits(state.document, selections, now());
          await persist();
        }
      }
      try { await checkpoint(result.library); }
      catch (value) { error = `已导入到本机，同步待重试：${value.message}`; notify(); }
      later(1000);
      return result;
    }),
    async dispose() { disposed = true; cancelScheduledSync(); await tail; await store.flush(); },
  };
}

module.exports = { createLibrarySync, readJson, writeJson, MAX_BYTES, MAX_SYNC_BYTES, FOLDER };
