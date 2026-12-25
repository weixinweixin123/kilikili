const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { readJson, writeJson } = require('./library-sync.cjs');
const { MAX_AUDIO_BYTES } = require('./audio-download.cjs');

const MB = 1024 * 1024;
const DEFAULT_LIMIT = 1024 * MB;
const MAX_LIMIT_MB = 100 * 1024;
const validLimitMb = value => Number.isInteger(value) && value >= 1 && value <= MAX_LIMIT_MB;

// Only complete files enter the index. All mutations run in order, including clear.
function createAudioCache({ directory, canonicalVideoUrl, transfer, acceptsLegacyVideo = () => false,
  limitBytes = DEFAULT_LIMIT, now = Date.now, shouldSkip = async () => false }) {
  const entries = new Map();
  const failures = new Map();
  let pinned = '', pending = [], active, disposed = false, clearing = false, generation = 0;
  let tail = Promise.resolve();
  const key = url => createHash('sha256').update(url).digest('hex');
  const file = (url, legacyVideo = false) => path.join(directory, `${key(url)}.${legacyVideo ? 'mp4' : 'm4a'}`);
  const indexPath = path.join(directory, 'index.json');
  const ready = (async () => {
    await fs.mkdir(directory, { recursive: true });
    const saved = await readJson(indexPath).catch(() => null);
    if (validLimitMb(saved?.limitMb)) limitBytes = saved.limitMb * MB;
    for (const item of Array.isArray(saved?.entries) ? saved.entries : []) {
      const url = canonicalVideoUrl(item?.url);
      if (!url || url !== item.url || !Number.isFinite(item.used) || item.discard) continue;
      const validFile = async legacyVideo => {
        const stat = await fs.lstat(file(url, legacyVideo)).catch(() => null);
        return stat?.isFile() && stat.size > 0 && stat.size <= limitBytes && stat.size === item.bytes;
      };
      if (await validFile(false)) {
        entries.set(url, { url, bytes: item.bytes, used: item.used });
      } else if (acceptsLegacyVideo(url) && await validFile(true)) {
        entries.set(url, { url, bytes: item.bytes, used: item.used, legacyVideo: true });
      }
    }
    const known = new Set([...entries.values()].map(entry => path.basename(file(entry.url, entry.legacyVideo))));
    for (const name of await fs.readdir(directory)) {
      if (/^[a-f0-9]{64}\.(?:m4a|mp4)(?:\.[a-zA-Z0-9-]+\.part(?:\.m4a)?)?$/.test(name) && !known.has(name)) {
        await fs.unlink(path.join(directory, name)).catch(() => {});
      }
    }
    await trim();
    await save();
  })();
  void ready.catch(() => {});
  const serial = fn => {
    const result = tail.then(() => ready).then(fn);
    tail = result.catch(() => {});
    return result;
  };
  const bytes = () => [...entries.values()].reduce((sum, item) => sum + item.bytes, 0);
  async function save(limitMb = limitBytes / MB) {
    await writeJson(indexPath, { version: 1, limitMb, entries: [...entries.values()] });
  }
  const stats = () => ({ bytes: bytes(), count: entries.size, limitBytes, active: active?.url || '' });
  async function remove(url) {
    await fs.unlink(file(url, entries.get(url)?.legacyVideo)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    entries.delete(url);
  }
  async function trim() {
    let changed = false, total = bytes();
    const candidates = [...entries.values()];
    if (total > limitBytes) candidates.sort((a, b) =>
      Number(b.bytes > limitBytes) - Number(a.bytes > limitBytes) || a.used - b.used);
    for (const entry of candidates) {
      if (entry.url !== pinned && (total > limitBytes || entry.discard)) {
        await remove(entry.url); total -= entry.bytes; changed = true;
      }
    }
    return changed;
  }
  function pump() {
    if (active || disposed) return;
    const url = pending.shift();
    if (!url) return;
    const task = { url, controller: new AbortController(), generation };
    active = task;
    task.finished = (async () => {
      try {
        const shouldDownload = await serial(async () => {
          if (task.controller.signal.aborted || entries.has(url) || (failures.get(url) || 0) > now() || await shouldSkip(url)) return false;
          return true;
        });
        if (!shouldDownload) return;
        const audio = await transfer.resolve(url, task);
        task.controller.signal.throwIfAborted();
        task.limitBytes = Math.min(limitBytes, MAX_AUDIO_BYTES);
        await transfer.save(audio, file(url), task);
        await serial(async () => {
          if (task.controller.signal.aborted || task.generation !== generation || disposed || await shouldSkip(url)) {
            await fs.unlink(file(url)).catch(() => {});
            return;
          }
          const stat = await fs.stat(file(url));
          if (stat.size > limitBytes) {
            await fs.unlink(file(url));
            return;
          }
          entries.set(url, { url, bytes: stat.size, used: now() });
          await trim();
          await save();
        });
      } catch {
        if (!task.controller.signal.aborted) {
          if (failures.size >= 96) failures.delete(failures.keys().next().value);
          failures.set(url, now() + 5 * 60 * 1000);
        }
      } finally {
        if (active === task) active = undefined;
        pump();
      }
    })();
  }
  async function cachedFileFor(url) {
    if (!url || disposed) return null;
    const entry = entries.get(url);
    if (!entry || entry.discard) return null;
    const cachedFile = file(url, entry.legacyVideo);
    const stat = await fs.lstat(cachedFile).catch(() => null);
    if (stat?.isFile() && stat.size === entry.bytes) return cachedFile;
    entries.delete(url);
    await save();
    return null;
  }
  return {
    async acquire(input) {
      const url = canonicalVideoUrl(input);
      return serial(async () => {
        const cachedFile = await cachedFileFor(url);
        if (!cachedFile) return null;
        pinned = url;
        entries.get(url).used = now();
        await save();
        return cachedFile;
      });
    },
    copy(input, destination) {
      return serial(async () => {
        const cachedFile = await cachedFileFor(canonicalVideoUrl(input));
        if (!cachedFile) return null;
        await fs.copyFile(cachedFile, destination, constants.COPYFILE_EXCL);
        return path.extname(cachedFile);
      });
    },
    async release() {
      return serial(async () => { pinned = ''; if (await trim()) await save(); });
    },
    async sweep() {
      return serial(async () => { if (await trim()) await save(); });
    },
    invalidate(input) {
      return serial(async () => {
        const entry = entries.get(canonicalVideoUrl(input));
        if (!entry) { if (await trim()) await save(); return; }
        entry.discard = true;
        await trim();
        await save();
      });
    },
    plan(inputs) {
      if (disposed || clearing) return;
      pending = [...new Set((Array.isArray(inputs) ? inputs.slice(0, 2) : []).map(canonicalVideoUrl).filter(Boolean))];
      if (active && !pending.includes(active.url)) active.controller.abort();
      pump();
    },
    exclude(inputs) {
      const urls = new Set(inputs);
      pending = pending.filter(url => !urls.has(url));
      if (active && urls.has(active.url)) active.controller.abort();
    },
    async stats() {
      return serial(stats);
    },
    async setLimitMb(value) {
      if (!validLimitMb(value)) throw new Error('缓存上限必须是 1 到 102400 MB 之间的整数');
      return serial(async () => {
        if (value * MB !== limitBytes) {
          await save(value);
          limitBytes = value * MB;
        }
        if (await trim()) await save();
        return stats();
      });
    },
    async clear() {
      clearing = true;
      pending = [];
      generation++;
      const task = active;
      task?.controller.abort();
      await task?.finished;
      return serial(async () => {
        failures.clear();
        for (const entry of [...entries.values()]) {
          if (entry.url === pinned) entry.discard = true;
          else await remove(entry.url);
        }
        await save();
        return { bytes: bytes(), count: entries.size, limitBytes, active: '' };
      }).finally(() => { clearing = false; });
    },
    async dispose() {
      disposed = true;
      pending = [];
      active?.controller.abort();
      await active?.finished;
      await tail;
    },
  };
}

module.exports = { createAudioCache, DEFAULT_LIMIT };
