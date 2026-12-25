const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createWorkspaceStore } = require('./workspace-store.cjs');
const { localAudioExtensions } = require('./local-media.cjs');
const librarySchema = import('../shared/library.mjs');
const accompanimentSchema = import('../shared/accompaniment.mjs');

function isAudioFile(file) {
  return typeof file === 'string' && file.length <= 4096 && path.isAbsolute(file) &&
    localAudioExtensions.includes(path.extname(file).slice(1).toLowerCase());
}

function createAccompanimentStore(filePath, onChange) {
  let library, schema;
  const store = createWorkspaceStore(filePath, value => {
    const local = Object.entries(value?.local ?? {});
    if (local.length > schema.MAX_ACCOMPANIMENTS || local.some(([url, source]) =>
      !url || library.trackIdentity(url) !== url ||
      !(source?.kind === 'file' && isAudioFile(source.file) ||
        source?.kind === 'link' && source.url && schema.onlineAccompanimentUrl(source.url) === source.url && source.url !== url))) {
      throw new Error('本机伴奏数据无效');
    }
    return { version: 1, device: value?.device ?? randomUUID(), local: Object.fromEntries(local),
      records: schema.checkedAccompanimentRecords(value?.records ?? []) };
  });
  let state;
  let bindings = {};
  let snapshot = {};
  const load = (async () => {
    library = await librarySchema;
    schema = await accompanimentSchema;
    assign(await store.load());
  })().catch(error => {
    console.error('Failed to load accompaniment bindings:', error.message);
    return null;
  });
  let pending = load;

  function assign(value) {
    state = value;
    const online = Object.fromEntries(state.records.filter(record => record.source !== null)
      .map(({ url, source }) => [url, { kind: 'link', url: source }]));
    bindings = { ...online, ...state.local };
    snapshot = Object.fromEntries(Object.entries(bindings).map(([url, source]) => [
      url, source.kind === 'file' ? { kind: 'file', name: path.basename(source.file) }
        : { kind: 'link', url: library.officialSongPage(source.url) || source.url },
    ]));
  }

  function update(change) {
    const write = pending.then(async () => {
      if (!state) throw new Error('伴奏绑定读取失败，暂时无法保存');
      const next = change(state);
      if (next !== state) {
        assign(await store.save(next));
        onChange(snapshot);
      }
      return snapshot;
    });
    pending = write.catch(() => {});
    return write;
  }

  function set(track, source, now = Date.now()) {
    return update(current => {
      const urls = schema.accompanimentTrackUrls(track);
      const local = { ...current.local };
      for (const url of urls) delete local[url];
      // A file on this PC overrides an online binding on this PC.
      if (source?.kind === 'file' || track.kind === 'local') {
        if (source) local[track.url] = source;
        return { ...current, local };
      }
      const records = new Map(current.records.map(record => [record.url, record]));
      const at = current.records.reduce((clock, record) => Math.max(clock, record.at + 1), now);
      for (const url of urls) {
        const value = url === track.url ? source?.url ?? null : null;
        const old = records.get(url);
        if (old?.source === value || !old && value === null) continue;
        records.set(url, { url, source: value, at, by: current.device });
      }
      return { ...current, local, records: schema.mergeAccompanimentRecords([...records.values()]) };
    });
  }

  return {
    set,
    async load() {
      await load;
      if (!state) throw new Error('伴奏绑定读取失败');
      return snapshot;
    },
    get: track => state && schema.trackAccompaniment(bindings, track),
    syncSnapshot: () => state?.records,
    async applySync(incoming) {
      await update(current => {
        const records = schema.mergeAccompanimentRecords(current.records, incoming);
        return JSON.stringify(records) === JSON.stringify(current.records) ? current : { ...current, records };
      });
      return state.records;
    },
    flush: () => pending,
  };
}

module.exports = { createAccompanimentStore, isAudioFile };
