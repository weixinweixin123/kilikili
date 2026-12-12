const fs = require('node:fs/promises');
const path = require('node:path');
const { createDecipheriv } = require('node:crypto');
const { readNcmMetadata } = require('./netease-ncm.cjs');
const { qqMusicSongId, qqMusicSongUrl } = require('../shared/qqmusic.mjs');

const SCAN_VERSION = 3;
const EXTENSIONS = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.ncm']);
const validId = value => /^[1-9]\d{0,15}$/.test(String(value || '')) && Number.isSafeInteger(Number(value));
const key = value => String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const fileKey = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
const inside = (root, file) => {
  const relative = path.relative(fileKey(root), fileKey(file));
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
};
function artistsKey(artists) { return artists.map(key).filter(Boolean).sort().join('\0'); }
function commentSongId(text) {
  const prefix = "163 key(Don't modify):";
  if (!text.startsWith(prefix) || text.length > 65536) return '';
  try {
    const encoded = text.slice(prefix.length);
    if (!/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)) return '';
    // This is the ID tag on an already playable file, never an encrypted audio payload.
    const decoder = createDecipheriv('aes-128-ecb', Buffer.from("#14ljk_!\\]&0U<'("), null);
    const decoded = Buffer.concat([decoder.update(Buffer.from(encoded, 'base64')), decoder.final()]).toString('utf8');
    if (!decoded.startsWith('music:')) return '';
    const value = JSON.parse(decoded.slice(6));
    return validId(value.musicId) ? String(value.musicId) : '';
  } catch { return ''; }
}
function embeddedId(metadata) {
  const ids = new Set();
  for (const tags of Object.values(metadata.native || {})) {
    for (const tag of tags) {
      if (/^(?:TXXX:)?(?:NETEASE(?:_SONG)?_?ID|MUSIC163_?ID)$/i.test(tag.id) && validId(tag.value)) ids.add(String(tag.value));
      const text = typeof tag.value === 'string' ? tag.value : tag.value?.text;
      if (typeof text !== 'string' || text.length > 65536) continue;
      const commentId = commentSongId(text);
      if (commentId) ids.add(commentId);
      const match = text.match(/^https:\/\/music\.163\.com\/(?:#\/)?song\?id=([1-9]\d{0,15})(?:&[^ ]*)?$/);
      if (match && validId(match[1])) ids.add(match[1]);
    }
  }
  return ids.size === 1 ? [...ids][0] : ids.size > 1 ? 'conflict' : '';
}

function embeddedQQMusicId(metadata) {
  const ids = new Set();
  for (const tags of Object.values(metadata.native || {})) {
    for (const { id, value } of tags) {
      const text = typeof value === 'string' ? value.trim() : value?.text;
      if (typeof text !== 'string' || text.length > 2000) continue;
      if (/^(?:TXXX:)?QQMUSIC_(?:SONG_)?MID$/i.test(id) && qqMusicSongUrl(text)) ids.add(text);
      if (/^https:\/\/\S+$/.test(text)) {
        const mid = qqMusicSongId(text);
        if (mid) ids.add(mid);
      }
    }
  }
  return ids.size === 1 ? [...ids][0] : ids.size > 1 ? 'conflict' : '';
}

function readNeteaseDatabase(database) {
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(database, { readOnly: true, timeout: 200 });
    return db.prepare('SELECT file, tid, title, artist, duration, filesize FROM track LIMIT 10000').all()
      .filter(row => typeof row.file === 'string' && path.isAbsolute(row.file) && validId(row.tid));
  } catch { return []; }
  finally { db?.close(); }
}

async function discoverDirectories({ defaults = [], database }) {
  const rows = database ? readNeteaseDatabase(database) : [];
  const directories = [...defaults, ...rows.map(row => path.dirname(row.file))];
  const found = [];
  for (const directory of [...new Set(directories.map(fileKey))].slice(0, 100)) {
    const stat = await fs.lstat(directory).catch(() => null);
    if (stat?.isDirectory() && !stat.isSymbolicLink()) found.push(await fs.realpath(directory));
  }
  return { directories: [...new Set(found)], rows };
}

async function scanNeteaseLocal({ defaults, database, directories = [], excluded = [], previous = [], maxFiles = 10000, maxEntries = 30000 }) {
  const discovered = await discoverDirectories({ defaults, database });
  const omitted = new Set(excluded.map(fileKey));
  const candidates = [...new Set([...discovered.directories, ...directories].map(fileKey))].filter(dir => !omitted.has(dir));
  const roots = [];
  for (const candidate of candidates.slice(0, 50)) {
    const stat = await fs.lstat(candidate).catch(() => null);
    if (stat?.isDirectory() && !stat.isSymbolicLink()) roots.push(await fs.realpath(candidate));
  }
  const cached = new Map(previous.map(record => [fileKey(record.file), record]));
  const dbFiles = new Map();
  for (const row of discovered.rows) {
    const basename = key(path.basename(row.file));
    const list = dbFiles.get(basename) || [];
    list.push(row); dbFiles.set(basename, list);
  }
  const { parseFromTokenizer } = await import('music-metadata');
  const { fromFile } = await import('strtok3');
  const records = [], seen = new Set(), visited = new Set();
  let encrypted = 0, errors = 0, entries = 0, audioFiles = 0, truncated = false;
  async function walk(directory, root, depth) {
    if (depth > 10) { truncated = true; return; }
    if (visited.has(fileKey(directory))) return;
    visited.add(fileKey(directory));
    let children;
    try { children = await fs.opendir(directory); }
    catch { errors++; return; }
    try {
      for await (const child of children) {
        if (++entries > maxEntries || audioFiles >= maxFiles) { truncated = true; return; }
        if (child.isSymbolicLink()) continue;
        const file = path.join(directory, child.name);
        if (child.isDirectory()) { await walk(file, root, depth + 1); continue; }
        if (!child.isFile()) continue;
        const extension = path.extname(file).toLowerCase();
        if (!EXTENSIONS.has(extension) || seen.has(fileKey(file))) continue;
        seen.add(fileKey(file)); audioFiles++;
        try {
          const real = await fs.realpath(file);
          if (!inside(root, real)) continue;
          const stat = await fs.stat(real);
          if (!stat.isFile() || stat.size < 12 || stat.size > 2 * 1024 ** 3) continue;
          const old = cached.get(fileKey(real));
          if (old && old.size === stat.size && old.mtimeMs === stat.mtimeMs) { records.push({ ...old, root }); continue; }
          if (extension === '.ncm') {
            const metadata = await readNcmMetadata(real);
            if (metadata.id || metadata.title && metadata.artists.length && metadata.duration > 0) {
              records.push({ file: real, root, size: stat.size, mtimeMs: stat.mtimeMs, ...metadata });
            } else encrypted++;
            continue;
          }
          // Content detection avoids selecting the MP3 parser for FLAC files named .mp3.
          const tokenizer = await fromFile(real, { regularFileOnly: true });
          delete tokenizer.fileInfo.path;
          let metadata;
          try { metadata = await parseFromTokenizer(tokenizer, { skipCovers: true, duration: false }); }
          finally { await tokenizer.close(); }
          if (!metadata.format.container || !metadata.format.codec) continue;
          const title = metadata.common.title || '';
          const artists = metadata.common.artists || (metadata.common.artist ? metadata.common.artist.split(/\s*\/\s*|;\s*/) : []);
          let id = embeddedId(metadata);
          if (id === 'conflict') continue;
          const matching = (dbFiles.get(key(path.basename(real))) || []).filter(row =>
            Number(row.filesize) === stat.size && (!title || key(row.title) === key(title)));
          const databaseIds = new Set(matching.map(row => String(row.tid)));
          if (id && databaseIds.size && !databaseIds.has(id)) continue;
          if (!id && databaseIds.size > 1) continue;
          const row = matching[0];
          if (!id && databaseIds.size === 1) id = [...databaseIds][0];
          const qqMusicId = embeddedQQMusicId(metadata);
          const record = { file: real, root, size: stat.size, mtimeMs: stat.mtimeMs, id,
            ...(qqMusicId ? { qqMusicId } : {}),
            title: title || row?.title || '', artists: artists.length ? artists : String(row?.artist || '').split(',').filter(Boolean),
            duration: Number(metadata.format.duration) || Number(row?.duration) / 1000 || 0 };
          if (id || qqMusicSongUrl(qqMusicId) || record.title && record.artists.length && record.duration > 0) records.push(record);
        } catch { if (extension === '.ncm') encrypted++; else errors++; }
      }
    } catch { errors++; }
  }
  for (const root of roots) {
    await walk(root, root, 0);
    if (truncated) break;
  }
  return { scanVersion: SCAN_VERSION, roots, records, encrypted, errors, truncated, scannedAt: Date.now() };
}

function matchLocalMusic(records, track, rejected = []) {
  const neteaseId = String(track.url || '').match(/^kilikili-netease:([1-9]\d{0,15})$/)?.[1];
  const id = neteaseId || qqMusicSongId(track.url);
  if (!id) return [];
  const idField = neteaseId ? 'id' : 'qqMusicId';
  const omitted = new Set(rejected.map(fileKey));
  const isNcm = record => path.extname(record.file).toLowerCase() === '.ncm';
  const eligible = records.filter(record => (neteaseId || !isNcm(record)) && !omitted.has(fileKey(record.file)));
  const exact = eligible.filter(record => record[idField] === id);
  if (exact.length) return exact.sort((a, b) =>
    Number(isNcm(a)) - Number(isNcm(b)) || b.size - a.size);
  const artist = artistsKey(String(track.artist || '').split(' / '));
  if (!key(track.title) || !artist || !(track.duration > 0)) return [];
  const matches = eligible.filter(record => !record[idField] && key(record.title) === key(track.title)
    && artistsKey(record.artists) === artist && record.duration > 0 && Math.abs(record.duration - track.duration) <= 1.5);
  return matches.length === 1 ? matches : [];
}

module.exports = { SCAN_VERSION, EXTENSIONS, inside, fileKey, scanNeteaseLocal, matchLocalMusic, embeddedId, embeddedQQMusicId, readNeteaseDatabase };
