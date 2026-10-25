const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function normalize(tracks, isBilibiliUrl) {
  if (!Array.isArray(tracks)) return [];
  const result = [];
  const seen = new Set();
  for (const track of tracks) {
    if (!track || typeof track.title !== 'string' || typeof track.url !== 'string') continue;
    const title = track.title.trim().slice(0, 300);
    let url;
    try {
      url = new URL(track.url);
      if (!isBilibiliUrl(track.url) || !url.pathname.startsWith('/video/')) continue;
    } catch { continue; }
    const canonicalUrl = url.href;
    if (!title || seen.has(canonicalUrl)) continue;
    seen.add(canonicalUrl);
    result.push({ title, url: canonicalUrl });
    if (result.length === 12) break;
  }
  return result;
}

function createRecentStore(filePath) {
  let pending = Promise.resolve();
  return {
    async load(isBilibiliUrl) {
      await pending;
      let contents;
      try { contents = await fs.readFile(filePath, 'utf8'); }
      catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      try { return normalize(JSON.parse(contents), isBilibiliUrl); }
      catch { return null; }
    },
    save(tracks, isBilibiliUrl) {
      const normalized = normalize(tracks, isBilibiliUrl);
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

module.exports = { createRecentStore };
