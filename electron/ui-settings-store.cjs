const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function normalizeFontScale(value) {
  const scale = typeof value === 'number' && Number.isFinite(value) ? value : 1;
  return Math.round(Math.max(0.8, Math.min(1.3, scale)) * 100) / 100;
}

function normalizePageScale(value) {
  const scale = typeof value === 'number' && Number.isFinite(value) ? value : 1;
  return Math.round(Math.max(0.75, Math.min(1.5, scale)) * 100) / 100;
}

function createUiSettingsStore(filePath) {
  let pending = Promise.resolve();
  const defaults = () => ({ fontScale: 1, pageScale: 1, webTheme: 'app' });
  async function read() {
    let contents;
    try { contents = await fs.readFile(filePath, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return defaults();
      throw error;
    }
    try {
      const value = JSON.parse(contents);
      return { fontScale: normalizeFontScale(value?.fontScale),
        pageScale: normalizePageScale(value?.pageScale),
        webTheme: ['app', 'light', 'dark'].includes(value?.webTheme) ? value.webTheme : 'app' };
    } catch { return defaults(); }
  }
  function save(patch) {
    const write = pending.then(async () => {
      const settings = { ...await read(), ...patch };
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporaryPath, JSON.stringify(settings), 'utf8');
        await fs.rename(temporaryPath, filePath);
      } catch (error) {
        await fs.rm(temporaryPath, { force: true }).catch(() => {});
        throw error;
      }
      return settings;
    });
    pending = write.catch(() => {});
    return write;
  }
  return {
    async loadFontScale() {
      await pending;
      return (await read()).fontScale;
    },
    saveFontScale(value) {
      return save({ fontScale: normalizeFontScale(value) }).then(settings => settings.fontScale);
    },
    async loadPageScale() {
      await pending;
      return (await read()).pageScale;
    },
    savePageScale(value) {
      return save({ pageScale: normalizePageScale(value) }).then(settings => settings.pageScale);
    },
    async loadWebTheme() {
      await pending;
      return (await read()).webTheme;
    },
    saveWebTheme(value) {
      if (!['app', 'light', 'dark'].includes(value)) return Promise.reject(new Error('无效的网页外观'));
      return save({ webTheme: value }).then(settings => settings.webTheme);
    },
    flush() { return pending; },
  };
}

module.exports = { createUiSettingsStore, normalizeFontScale, normalizePageScale };
