const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { audioFilename, MAX_AUDIO_BYTES } = require('./audio-download.cjs');

function createSongDownloads({ directory, canonicalVideoUrl, transfer, onProgress = () => {}, onChange = () => {},
  saveDirectory = async () => {} }) {
  let indexPath = path.join(directory, '.downloads.json');
  const hash = url => createHash('sha256').update(url).digest('hex').slice(0, 16);
  let entries = new Map(), active, switching = false, disposed = false, tail = Promise.resolve();
  async function readIndex(folder) {
    await fs.mkdir(folder, { recursive: true });
    const saved = await fs.readFile(path.join(folder, '.downloads.json'), 'utf8').then(JSON.parse).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw new Error('下载记录读取失败，原文件已保留，请检查下载文件夹');
    });
    if (saved && (saved.version !== 1 || !Array.isArray(saved.entries))) throw new Error('下载记录格式无效，原文件已保留');
    const result = new Map();
    for (const item of saved?.entries || []) {
      const url = canonicalVideoUrl(item?.url);
      if (!url || url !== item.url || typeof item.filename !== 'string' ||
          path.basename(item.filename) !== item.filename || /[<>:"/\\|?*\x00-\x1f]/.test(item.filename) ||
          !item.filename.endsWith(`--${hash(url)}-${item.token}.m4a`) ||
          !/^[a-f0-9-]{36}$/.test(item.token) || !Number.isSafeInteger(item.bytes) ||
          item.bytes < 12 || item.bytes > MAX_AUDIO_BYTES) continue;
      result.set(url, { ...item, aliases: [...new Set((Array.isArray(item.aliases) ? item.aliases : [])
        .map(canonicalVideoUrl).filter(Boolean))].slice(0, 2) });
    }
    return result;
  }
  let ready = readIndex(directory).then(value => { entries = value; });
  void ready.catch(() => {});
  const serial = fn => {
    const result = tail.then(() => ready).then(fn);
    tail = result.catch(() => {});
    return result;
  };
  async function persist(next) {
    try {
      await fs.writeFile(`${indexPath}.tmp`, JSON.stringify({ version: 1, entries: [...next.values()] }));
      await fs.rename(`${indexPath}.tmp`, indexPath);
      entries = next;
    } finally { await fs.unlink(`${indexPath}.tmp`).catch(() => {}); }
  }
  async function valid(item) {
    const file = path.join(directory, item.filename);
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile() || stat.size !== item.bytes) return false;
    let handle;
    try {
      handle = await fs.open(file, 'r');
      const header = Buffer.alloc(12);
      const { bytesRead } = await handle.read(header, 0, 12, 0);
      return bytesRead === 12 && header.toString('ascii', 4, 8) === 'ftyp';
    } catch { return false; }
    finally { await handle?.close(); }
  }
  const matches = (item, url) => item.url === url || item.aliases.includes(url);
  async function find(url) {
    const item = [...entries.values()].find(item => matches(item, url));
    if (!item) return null;
    if (await valid(item)) return path.join(directory, item.filename);
    const next = new Map(entries);
    next.delete(item.url);
    await persist(next);
    onChange();
    return null;
  }
  return {
    get directory() { return directory; },
    async setDirectory(input) {
      if (disposed) throw new Error('应用正在关闭');
      if (active) throw new Error('歌曲正在下载，请完成或取消后再更改位置');
      if (switching) throw new Error('正在更改下载文件夹，请稍候');
      if (typeof input !== 'string' || !path.isAbsolute(input)) throw new Error('请选择有效的下载文件夹');
      switching = true;
      const change = tail.then(async () => {
        await ready.catch(() => {});
        const nextDirectory = path.resolve(input);
        const nextEntries = await readIndex(nextDirectory);
        const temporary = path.join(nextDirectory, `.kilikili-write-${randomUUID()}.tmp`);
        const handle = await fs.open(temporary, 'wx');
        try { await handle.close(); }
        finally { await fs.unlink(temporary); }
        if (disposed) throw new Error('应用正在关闭');
        await saveDirectory(nextDirectory);
        // Switch only after validation and persistence; existing files stay in their original folder.
        directory = nextDirectory;
        indexPath = path.join(directory, '.downloads.json');
        entries = nextEntries;
        ready = Promise.resolve();
      });
      tail = change.catch(() => {});
      try { await change; }
      finally { switching = false; }
      onChange();
      return directory;
    },
    find(input) { return serial(() => find(canonicalVideoUrl(input))); },
    list() {
      return serial(async () => {
        const next = new Map(entries);
        for (const item of entries.values()) if (!await valid(item)) next.delete(item.url);
        if (next.size !== entries.size) { await persist(next); onChange(); }
        return [...new Set([...entries.values()].flatMap(item => [item.url, ...item.aliases]))];
      });
    },
    invalidate(input) {
      return serial(async () => {
        const url = canonicalVideoUrl(input);
        const next = new Map([...entries].filter(([, item]) => !matches(item, url)));
        if (next.size !== entries.size) { await persist(next); onChange(); }
        // A user download is never deleted by cache eviction or decode fallback.
      });
    },
    async download(input) {
      if (disposed) throw new Error('应用正在关闭');
      if (switching) throw new Error('正在更改下载文件夹，请稍候');
      if (active) throw new Error('已有歌曲正在下载，请等待完成或取消');
      const url = canonicalVideoUrl(input?.url);
      if (!url || typeof input?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(input.id)) throw new Error('请选择有效的 B站歌曲');
      const task = { id: input.id, controller: new AbortController() };
      task.onProgress = (phase, received = 0, total = 0) => onProgress({ id: task.id, phase, received, total });
      task.finished = new Promise(resolve => { task.finish = resolve; });
      active = task;
      let destination, committed = false;
      try {
        const existing = await serial(() => find(url));
        task.controller.signal.throwIfAborted();
        if (existing) return { canceled: false, filePath: existing };
        task.onProgress('resolving');
        const audio = await transfer.resolve(url, task);
        task.controller.signal.throwIfAborted();
        const token = randomUUID();
        const filename = `${audioFilename(input.title || audio.title).slice(0, -4)}--${hash(url)}-${token}.m4a`;
        destination = path.join(directory, filename);
        await transfer.save(audio, destination, task);
        task.controller.signal.throwIfAborted();
        const item = { url, filename, token, bytes: (await fs.stat(destination)).size,
          aliases: [...new Set((audio.aliases || []).map(canonicalVideoUrl).filter(Boolean))].slice(0, 2) };
        if (!await valid(item)) throw new Error('下载文件不完整，请重试');
        await serial(async () => {
          task.controller.signal.throwIfAborted();
          const next = new Map(entries);
          next.set(url, item);
          await persist(next);
          committed = true;
        });
        onChange();
        return { canceled: false, filePath: destination };
      } catch (error) {
        if (task.controller.signal.aborted) return { canceled: true };
        if (['ENOSPC', 'EACCES', 'EPERM'].includes(error.code)) throw new Error('无法保存歌曲，请检查磁盘空间和目录权限');
        if (error.name === 'TimeoutError') throw new Error('B站响应超时，请稍后重试');
        throw error;
      } finally {
        if (destination && !committed) await fs.unlink(destination).catch(() => {});
        if (active === task) active = undefined;
        task.finish();
      }
    },
    cancel(id) { if (active && (!id || active.id === id)) active.controller.abort(); },
    async dispose() {
      disposed = true;
      const task = active;
      task?.controller.abort();
      await task?.finished;
      await tail;
    },
  };
}

module.exports = { createSongDownloads };
