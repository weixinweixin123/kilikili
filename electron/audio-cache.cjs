const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

const DEFAULT_LIMIT = 1024 * 1024 * 1024;

// Only complete files enter the index. All mutations run in order, including clear.
function createAudioCache({ directory, canonicalVideoUrl, transfer, limitBytes = DEFAULT_LIMIT, now = Date.now, shouldSkip = async () => false }) {
  const entries = new Map();
  const failures = new Map();
  let pinned = '', pending = [], active, disposed = false, clearing = false, generation = 0;
  let tail = Promise.resolve();
  const key = url => createHash('sha256').update(url).digest('hex');
  const file = url => path.join(directory, `${key(url)}.m4a`);
  const indexPath = path.join(directory, 'index.json');
  const ready = (async () => {
    await fs.mkdir(directory, { recursive: true });
    const saved = await fs.readFile(indexPath, 'utf8').then(JSON.parse).catch(() => null);
    for (const item of Array.isArray(saved?.entries) ? saved.entries : []) {
      const url = canonicalVideoUrl(item?.url);
      if (!url || url !== item.url || !Number.isFinite(item.used) || item.discard) continue;
      const stat = await fs.stat(file(url)).catch(() => null);
      if (stat?.isFile() && stat.size > 0 && stat.size <= limitBytes && stat.size === item.bytes) {
        entries.set(url, { url, bytes: stat.size, used: item.used });
      }
    }
    const known = new Set([...entries.keys()].map(url => path.basename(file(url))));
    for (const name of await fs.readdir(directory)) {
      if (/^[a-f0-9]{64}\.m4a(?:\.[a-zA-Z0-9-]+\.part)?$/.test(name) && !known.has(name)) {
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
  async function save() {
    await fs.writeFile(`${indexPath}.tmp`, JSON.stringify({ version: 1, entries: [...entries.values()] }));
    await fs.rename(`${indexPath}.tmp`, indexPath);
  }
  async function remove(url) {
    await fs.unlink(file(url)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    entries.delete(url);
  }
  async function trim() {
    let changed = false, total = bytes();
    const candidates = [...entries.values()];
    if (total > limitBytes) candidates.sort((a, b) => a.used - b.used);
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
        task.limitBytes = limitBytes;
        await transfer.save(audio, file(url), task);
        await serial(async () => {
          if (task.controller.signal.aborted || task.generation !== generation || disposed || await shouldSkip(url)) {
            await fs.unlink(file(url)).catch(() => {});
            return;
          }
          const stat = await fs.stat(file(url));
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
  return {
    async acquire(input) {
      const url = canonicalVideoUrl(input);
      return serial(async () => {
        if (!url || disposed) return null;
        const entry = entries.get(url);
        const stat = entry && await fs.stat(file(url)).catch(() => null);
        if (!entry || entry.discard || !stat?.isFile() || stat.size !== entry.bytes) {
          if (entry && !entry.discard) { entries.delete(url); await save(); }
          return null;
        }
        pinned = url;
        entry.used = now();
        await save();
        return file(url);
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
      return serial(() => ({ bytes: bytes(), count: entries.size, limitBytes, active: active?.url || '' }));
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
