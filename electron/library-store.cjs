const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const schema = import('../shared/library.mjs');

function createLibraryStore(filePath) {
  let pending = Promise.resolve();
  const backupPath = `${filePath}.bak`;
  const invalid = () => Object.assign(new Error('歌单读取失败，原数据已保留，未覆盖保存'), { code: 'LIBRARY_INVALID' });

  async function validate(value) {
    if (value && 'version' in Object(value) && value.version !== 1) {
      throw Object.assign(new Error('歌单版本不兼容，请使用较新的程序打开；原数据已保留'), { code: 'LIBRARY_VERSION' });
    }
    if (value?.version !== 1 || !Array.isArray(value.playlists)) throw invalid();
    const { normalizeLibrary } = await schema;
    const normalized = normalizeLibrary(value);
    const trackCounts = new Map(normalized.playlists.map(list => [list.id, list.tracks.length]));
    // Disk data must not silently lose playlists or tracks during normalization.
    if (new Set(value.playlists.map(item => item?.id)).size !== value.playlists.length ||
        !value.playlists.every(item => item && Array.isArray(item.tracks) &&
          trackCounts.get(item.id) === item.tracks.length)) throw invalid();
    if ('trash' in value && (!Array.isArray(value.trash) || value.trash.length !== normalized.trash.length)) throw invalid();
    return normalized;
  }

  async function read(target) {
    const contents = await fs.readFile(target, 'utf8');
    let value;
    try { value = JSON.parse(contents); } catch { throw invalid(); }
    return validate(value);
  }

  async function writeAtomic(target, value) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temporaryPath = `${target}.${randomUUID()}.tmp`;
    const handle = await fs.open(temporaryPath, 'wx');
    try {
      try { await handle.writeFile(JSON.stringify(value), 'utf8'); }
      finally { await handle.close(); }
      await fs.rename(temporaryPath, target);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true }).catch(() => {});
      throw error;
    }
  }

  async function load() {
    try { return await read(filePath); }
    catch (error) {
      // Never replace data from a newer version, or a file we cannot access.
      if (error.code !== 'ENOENT' && error.code !== 'LIBRARY_INVALID') throw error;
      let backup;
      try { backup = await read(backupPath); }
      catch (backupError) {
        if (error.code === 'ENOENT' && backupError.code === 'ENOENT') return null;
        throw error.code === 'ENOENT' ? backupError : error;
      }
      if (error.code !== 'ENOENT') {
        await fs.copyFile(filePath, `${filePath}.corrupt-${randomUUID()}`, fs.constants.COPYFILE_EXCL);
      }
      await writeAtomic(filePath, backup);
      return backup;
    }
  }

  function enqueue(operation) {
    const task = pending.then(operation);
    pending = task.catch(() => {});
    return task;
  }

  return {
    load: () => enqueue(load),
    save: value => enqueue(async () => {
      const normalized = await validate(value);
      const previous = await load();
      await writeAtomic(backupPath, previous ?? normalized);
      await writeAtomic(filePath, normalized);
      return normalized;
    }),
    flush: () => pending,
  };
}

module.exports = { createLibraryStore };
