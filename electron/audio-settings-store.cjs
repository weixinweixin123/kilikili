const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { normalizeEqualizer } = require('../shared/equalizer.mjs');

function normalize(value) {
  return {
    volume: typeof value?.volume === 'number' && Number.isFinite(value.volume)
      ? Math.max(0, Math.min(1, value.volume)) : 0.75,
    muted: typeof value?.muted === 'boolean' ? value.muted : false,
    volumeLeveling: value?.volumeLeveling === true,
    pauseOnLeaveVideo: value?.pauseOnLeaveVideo === true,
    equalizer: normalizeEqualizer(value?.equalizer),
  };
}

function createAudioSettingsStore(filePath) {
  let pending = Promise.resolve();
  return {
    async load() {
      await pending;
      let contents;
      try { contents = await fs.readFile(filePath, 'utf8'); }
      catch (error) {
        if (error.code === 'ENOENT') return normalize(null);
        throw error;
      }
      try { return normalize(JSON.parse(contents)); }
      catch { return normalize(null); }
    },
    save(settings) {
      const normalized = normalize(settings);
      const write = pending.then(async () => {
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
        try {
          await fs.writeFile(temporaryPath, JSON.stringify(normalized), 'utf8');
          await fs.rename(temporaryPath, filePath);
        } catch (error) {
          await fs.rm(temporaryPath, { force: true }).catch(() => {});
          throw error;
        }
        return normalized;
      });
      pending = write.catch(() => {});
      return write;
    },
    flush() { return pending; },
  };
}

module.exports = { createAudioSettingsStore };
