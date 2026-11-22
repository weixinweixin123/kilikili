const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function isTheme(theme) {
  return theme === 'light' || theme === 'dark';
}

function createAppearanceStore(filePath) {
  let pending = Promise.resolve();
  return {
    async load() {
      await pending;
      let contents;
      try { contents = await fs.readFile(filePath, 'utf8'); }
      catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      try {
        const value = JSON.parse(contents);
        return isTheme(value?.theme) ? value.theme : null;
      } catch { return null; }
    },
    save(theme, { allowSystem = false } = {}) {
      if (!(allowSystem && theme === null) && !isTheme(theme)) return Promise.reject(new Error('无效的主题'));
      const write = pending.then(async () => {
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
        try {
          await fs.writeFile(temporaryPath, JSON.stringify({ theme }), 'utf8');
          await fs.rename(temporaryPath, filePath);
        } catch (error) {
          await fs.rm(temporaryPath, { force: true }).catch(() => {});
          throw error;
        }
        return theme;
      });
      pending = write.catch(() => {});
      return write;
    },
    flush() { return pending; },
  };
}

module.exports = { createAppearanceStore };
