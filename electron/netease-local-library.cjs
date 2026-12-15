const fs = require('node:fs/promises');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { createWorkspaceStore } = require('./workspace-store.cjs');
const { SCAN_VERSION, EXTENSIONS, inside, fileKey, matchLocalMusic } = require('./netease-local-scan.cjs');
const { qqMusicSongId, qqMusicSongUrl } = require('../shared/qqmusic.mjs');

const paths = value => [...new Set((Array.isArray(value) ? value : []).filter(item =>
  typeof item === 'string' && item.length <= 2048 && path.isAbsolute(item)).map(fileKey))].slice(0, 50);
function normalize(value) {
  const roots = paths(value?.roots);
  return {
    version: 1, enabled: value?.enabled !== false,
    scanVersion: value?.scanVersion === SCAN_VERSION ? SCAN_VERSION : 0,
    directories: paths(value?.directories), excluded: paths(value?.excluded), roots,
    records: (Array.isArray(value?.records) ? value.records : []).slice(0, 10000).filter(record =>
      record && typeof record.file === 'string' && typeof record.root === 'string' && roots.includes(fileKey(record.root))
      && inside(record.root, record.file) && EXTENSIONS.has(path.extname(record.file).toLowerCase())
      && Number.isFinite(record.size) && record.size >= 12 && Number.isFinite(record.mtimeMs)
      && typeof record.id === 'string' && (!record.id || /^[1-9]\d{0,15}$/.test(record.id))
      && (record.qqMusicId === undefined || record.qqMusicId === 'conflict' ||
        typeof record.qqMusicId === 'string' && qqMusicSongUrl(record.qqMusicId))
      && typeof record.title === 'string' && Array.isArray(record.artists) && record.artists.every(artist => typeof artist === 'string')
      && Number.isFinite(record.duration)),
    encrypted: Math.max(0, Number(value?.encrypted) || 0), errors: Math.max(0, Number(value?.errors) || 0),
    truncated: value?.truncated === true, scannedAt: Math.max(0, Number(value?.scannedAt) || 0),
  };
}

function defaultLocalMusicDirectories({ music, home, platform = process.platform }) {
  const roots = [path.join(music, 'CloudMusic'), path.join(home, 'CloudMusic'), path.join(home, 'Downloads', 'CloudMusic'),
    path.join(music, 'QQMusic'), path.join(music, 'QQ音乐'), path.join(home, 'Downloads', 'QQMusic')];
  if (platform === 'win32') {
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      roots.push(`${letter}:\\CloudMusic`, `${letter}:\\网易云下载音乐`, `${letter}:\\网易云音乐`);
    }
  }
  return roots;
}

function createNeteaseLocalLibrary({ filePath, defaults = [], database, WorkerClass = Worker, scanTimeout = 45000 }) {
  const store = createWorkspaceStore(filePath, normalize);
  let value = normalize(null), ready, scanTask, worker, disposed = false, error = '', lastAttempt = 0;
  let tail = Promise.resolve(), configTail = Promise.resolve();
  const rejected = new Set();
  function load() {
    return ready ||= store.load().then(saved => { value = saved; }).catch(() => {
      error = '本地音乐索引读取失败，原文件已保留';
    });
  }
  function status() {
    return { enabled: value.enabled, scanning: Boolean(scanTask), directories: [...new Set([...value.roots, ...value.directories])]
      .filter(dir => !value.excluded.includes(fileKey(dir))), count: value.records.length,
      ncmCount: value.records.filter(record => path.extname(record.file).toLowerCase() === '.ncm').length,
      encrypted: value.encrypted, errors: value.errors, truncated: value.truncated, scannedAt: value.scannedAt, error };
  }
  function persist() {
    const snapshot = value;
    const result = tail.then(() => store.save(snapshot));
    tail = result.catch(() => {});
    return result;
  }
  function scan() {
    if (disposed) return Promise.reject(new Error('应用正在关闭'));
    if (scanTask) return scanTask.then(status);
    scanTask = (async () => {
      await load();
      if (disposed) return;
      lastAttempt = Date.now();
      error = '';
      const result = await new Promise((resolve, reject) => {
        const instance = new WorkerClass(path.join(__dirname, 'netease-local-worker.cjs'), {
          workerData: { defaults, database, directories: value.directories, excluded: value.excluded,
            previous: value.scanVersion === SCAN_VERSION ? value.records.filter(record => !rejected.has(record.file)) : [] },
        });
        worker = instance;
        const timeout = setTimeout(() => finish(new Error('本地音乐扫描超时，可减少扫描目录后重试')), scanTimeout);
        let finished = false;
        function finish(failure, result) {
          if (finished) return;
          finished = true; clearTimeout(timeout);
          if (worker === instance) worker = undefined;
          void instance.terminate().catch(() => {});
          failure ? reject(failure) : resolve(result);
        }
        instance.once('message', message => finish(message.error ? new Error(message.error) : null, message.result));
        instance.once('error', () => finish(new Error('本地音乐扫描失败，请重试')));
        instance.once('exit', () => finish(new Error('本地音乐扫描已停止')));
      });
      if (!disposed) {
        value = normalize({ ...value, ...result }); rejected.clear();
        await persist();
      }
    })().catch(failure => { error = failure.message; }).finally(() => { scanTask = undefined; });
    return scanTask.then(status);
  }
  async function warm() {
    await load();
    if (!disposed && !error && value.enabled && (value.scanVersion !== SCAN_VERSION || !value.scannedAt || Date.now() - value.scannedAt > 300000)) void scan();
    return status();
  }
  async function locate(track) {
    for (const record of matchLocalMusic(value.records, track, [...rejected])) {
      if (value.excluded.includes(fileKey(record.root))) continue;
      const [real, root, stat] = await Promise.all([
        fs.realpath(record.file).catch(() => ''), fs.realpath(record.root).catch(() => ''), fs.stat(record.file).catch(() => null),
      ]);
      if (!real || !root || !inside(root, real) || fileKey(root) !== fileKey(record.root) || fileKey(real) !== fileKey(record.file)
        || !stat?.isFile() || stat.size !== record.size || stat.mtimeMs !== record.mtimeMs) { rejected.add(record.file); continue; }
      return real;
    }
    return null;
  }
  async function find(track, { forReveal = false, backgroundScan = false } = {}) {
    await load();
    if ((!value.enabled && !forReveal) || disposed) return null;
    const requiresUpgrade = value.scanVersion !== SCAN_VERSION;
    const isQQMusic = Boolean(qqMusicSongId(track.url));
    const cached = requiresUpgrade && isQQMusic ? null : await locate(track);
    if (cached) return cached;
    if ((requiresUpgrade || !value.scannedAt || Date.now() - value.scannedAt > 300000)
      && (!error || Date.now() - lastAttempt > 30000)) {
      // Never put successive online selections behind the same full directory scan.
      if (backgroundScan && !forReveal) {
        if (!scanTask) void scan();
        return null;
      }
      await scan();
    }
    return (value.enabled || forReveal) && !disposed && (value.scanVersion === SCAN_VERSION || !isQQMusic) ? locate(track) : null;
  }
  function configure(change) {
    const result = configTail.then(async () => {
      await load();
      if (scanTask) await scanTask;
      if (disposed) throw new Error('应用正在关闭');
      value = normalize({ ...value, ...change(value) });
      await persist();
      return status();
    });
    configTail = result.catch(() => {});
    return result;
  }
  return {
    warm, find, scan,
    async status() { await load(); return status(); },
    async setEnabled(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('无效的本地音乐设置');
      await configure(() => ({ enabled }));
      if (enabled) return warm();
      return status();
    },
    async addDirectory(directory) {
      await load();
      const real = await fs.realpath(directory);
      if (!(await fs.stat(real)).isDirectory()) throw new Error('请选择音乐文件夹');
      await configure(current => {
        if (current.directories.length >= 50) throw new Error('最多添加 50 个音乐文件夹');
        return { directories: [...current.directories, real], excluded: current.excluded.filter(dir => dir !== fileKey(real)) };
      });
      if (!disposed) void scan();
      return status();
    },
    async removeDirectory(directory) {
      await load();
      const real = fileKey(directory);
      if (!status().directories.map(fileKey).includes(real)) throw new Error('音乐文件夹不在索引中');
      await configure(current => ({ directories: current.directories.filter(dir => fileKey(dir) !== real),
        excluded: [...current.excluded, real], records: current.records.filter(record => fileKey(record.root) !== real) }));
      if (!disposed) void scan();
      return status();
    },
    reject(file) { rejected.add(file); },
    async dispose() {
      disposed = true;
      if (worker) await worker.terminate();
      if (scanTask) await scanTask;
      await configTail;
      await tail; await store.flush();
    },
  };
}

module.exports = { createNeteaseLocalLibrary, defaultLocalMusicDirectories };
