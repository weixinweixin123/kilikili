const fs = require('node:fs/promises');
const { createDecipheriv, randomUUID } = require('node:crypto');

const SCHEME = 'kilikili-ncm';
const MAX_FILE_SIZE = 2 * 1024 ** 3;
const CHUNK_SIZE = 64 * 1024;
const validId = value => /^[1-9]\d{0,15}$/.test(String(value || '')) && Number.isSafeInteger(Number(value));

function audioType(bytes) {
  const signature = bytes.toString('ascii', 0, 4);
  if (signature === 'fLaC') return 'audio/flac';
  if (bytes.toString('ascii', 0, 3) === 'ID3') return 'audio/mpeg';
  if (signature === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav';
  if (signature === 'OggS') return 'audio/ogg';
  if (bytes.toString('ascii', 4, 8) === 'ftyp') return 'audio/mp4';
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return 'audio/aac';
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mpeg';
  return '';
}

function decryptAes(bytes, key) {
  const decipher = createDecipheriv('aes-128-ecb', Buffer.from(key), null);
  return Buffer.concat([decipher.update(bytes), decipher.final()]);
}

// The NCM audio mask repeats every 256 bytes, so seeking needs no preceding audio.
// Format reference: taurusxin/ncmdump (MIT); see THIRD_PARTY_NOTICES.md.
function audioMask(key) {
  const box = Uint8Array.from({ length: 256 }, (_, index) => index);
  let last = 0;
  for (let index = 0; index < 256; index++) {
    last = (box[index] + last + key[index % key.length]) & 255;
    [box[index], box[last]] = [box[last], box[index]];
  }
  return Buffer.from(Array.from({ length: 256 }, (_, index) => {
    const next = (index + 1) & 255;
    return box[(box[next] + box[(box[next] + next) & 255]) & 255];
  }));
}
function transformAudio(bytes, mask, offset = 0) {
  for (let index = 0; index < bytes.length; index++) bytes[index] ^= mask[(offset + index) & 255];
  return bytes;
}

async function openNcm(filePath) {
  const file = await fs.open(filePath, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 32 || stat.size > MAX_FILE_SIZE) throw new Error('无效的 NCM 文件');
    let position = 0;
    const read = async length => {
      if (position + length > stat.size) throw new Error('NCM 文件不完整');
      const bytes = Buffer.alloc(length);
      let count = 0;
      while (count < length) {
        const result = await file.read(bytes, count, length - count, position + count);
        if (!result.bytesRead) throw new Error('NCM 文件不完整');
        count += result.bytesRead;
      }
      position += length;
      return bytes;
    };
    const integer = async () => (await read(4)).readUInt32LE();
    if ((await read(10)).toString('ascii', 0, 8) !== 'CTENFDAM') throw new Error('不是支持的 NCM 文件');
    const keyLength = await integer();
    if (!keyLength || keyLength > 4096 || keyLength % 16) throw new Error('NCM 密钥信息损坏');
    const keyBytes = await read(keyLength);
    for (let i = 0; i < keyBytes.length; i++) keyBytes[i] ^= 0x64;
    const decodedKey = decryptAes(keyBytes, 'hzHRAmso5kInbaxW');
    if (decodedKey.toString('ascii', 0, 17) !== 'neteasecloudmusic' || decodedKey.length <= 17) throw new Error('NCM 密钥信息损坏');
    const mask = audioMask(decodedKey.subarray(17));
    const metadataLength = await integer();
    if (metadataLength > 1024 * 1024) throw new Error('NCM 歌曲信息过大');
    let metadata = {};
    if (metadataLength) {
      const bytes = await read(metadataLength);
      for (let i = 0; i < bytes.length; i++) bytes[i] ^= 0x63;
      const text = bytes.toString('utf8'), prefix = "163 key(Don't modify):";
      if (!text.startsWith(prefix) || !/^[a-zA-Z0-9+/]+={0,2}$/.test(text.slice(prefix.length))) throw new Error('NCM 歌曲信息损坏');
      const decoded = decryptAes(Buffer.from(text.slice(prefix.length), 'base64'), "#14ljk_!\\]&0U<'(").toString('utf8');
      if (!decoded.startsWith('music:')) throw new Error('NCM 歌曲信息损坏');
      const value = JSON.parse(decoded.slice(6));
      metadata = {
        id: validId(value?.musicId) ? String(value.musicId) : '',
        title: typeof value?.musicName === 'string' ? value.musicName.slice(0, 300) : '',
        artists: Array.isArray(value?.artist) ? value.artist.slice(0, 100).filter(item => Array.isArray(item) && typeof item[0] === 'string')
          .map(item => item[0].slice(0, 100)).filter(Boolean) : [],
        duration: Number.isFinite(value?.duration) && value.duration > 0 ? Math.min(86400, value.duration / 1000) : 0,
      };
    }
    await read(5);
    const coverSpace = await integer(), coverLength = await integer();
    if (coverSpace > 64 * 1024 * 1024 || coverLength > coverSpace || position + coverSpace + 12 > stat.size) throw new Error('NCM 封面信息损坏');
    position += coverSpace;
    const offset = position;
    const header = transformAudio(await read(Math.min(512, stat.size - offset)), mask);
    const mimeType = audioType(header);
    if (!mimeType) throw new Error('NCM 中的音频格式暂不支持');
    return { file, stat, offset, size: stat.size - offset, mask, mimeType, metadata };
  } catch (error) {
    await file.close();
    throw error;
  }
}

async function readNcmMetadata(filePath) {
  const source = await openNcm(filePath);
  try { return source.metadata; }
  finally { await source.file.close(); }
}

function byteRange(header, size) {
  if (!header) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || !match[1] && !match[2]) return null;
  const first = Number(match[1]), last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
  const start = match[1] ? first : Math.max(0, size - last);
  const end = match[1] && match[2] ? Math.min(last, size - 1) : size - 1;
  return start >= size || end < start || !match[1] && !last ? null : { start, end, partial: true };
}

function createNcmAudioSource() {
  let active, generation = 0, disposed = false;
  const retiring = new Set();
  function retire(source) {
    if (!source) return Promise.resolve();
    for (const abort of [...source.streams]) abort();
    const task = source.file.close().catch(() => {}).finally(() => retiring.delete(task));
    retiring.add(task);
    return task;
  }
  async function clear() {
    generation++;
    const previous = active;
    active = undefined;
    await retire(previous);
  }
  async function open(filePath, isCurrent = () => true) {
    const revision = ++generation;
    const source = await openNcm(filePath);
    if (disposed || revision !== generation || !isCurrent()) { await source.file.close(); return null; }
    const previous = active;
    active = { ...source, url: `${SCHEME}://audio/${randomUUID()}`, streams: new Set() };
    void retire(previous);
    return active.url;
  }
  async function handle(request) {
    const source = active;
    if (!source || disposed || request.url !== source.url) return new Response(null, { status: 404 });
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    const range = byteRange(request.headers.get('range'), source.size);
    if (!range) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${source.size}` } });
    const headers = { 'Content-Type': source.mimeType, 'Content-Length': String(range.end - range.start + 1),
      'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
    if (range.partial) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${source.size}`;
    const status = range.partial ? 206 : 200;
    if (request.method === 'HEAD') return new Response(null, { status, headers });
    const current = await source.file.stat().catch(() => null);
    if (source !== active || !current || current.size !== source.stat.size || current.mtimeMs !== source.stat.mtimeMs) {
      return new Response(null, { status: 410 });
    }
    if (source.streams.size >= 8) return new Response(null, { status: 503 });
    let position = range.start, finished = false, controller;
    const cleanup = () => {
      finished = true;
      source.streams.delete(abort);
      request.signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      if (finished) return;
      cleanup();
      controller?.error(new Error('NCM 音频读取已取消'));
    };
    const body = new ReadableStream({
      start(value) {
        controller = value;
        source.streams.add(abort);
        request.signal?.addEventListener('abort', abort, { once: true });
        if (request.signal?.aborted) abort();
      },
      async pull(value) {
        if (finished) return;
        try {
          const bytes = Buffer.alloc(Math.min(CHUNK_SIZE, range.end - position + 1));
          const { bytesRead } = await source.file.read(bytes, 0, bytes.length, source.offset + position);
          if (finished) return;
          if (!bytesRead) throw new Error('NCM 音频读取不完整');
          value.enqueue(transformAudio(bytes.subarray(0, bytesRead), source.mask, position));
          position += bytesRead;
          if (position > range.end) { cleanup(); value.close(); }
        } catch (error) { if (!finished) { cleanup(); value.error(error); } }
      },
      cancel() { cleanup(); },
    });
    return new Response(body, { status, headers });
  }
  return { open, handle, clear, async dispose() { disposed = true; await clear(); await Promise.all([...retiring]); } };
}

module.exports = { SCHEME, audioType, readNcmMetadata, createNcmAudioSource };
