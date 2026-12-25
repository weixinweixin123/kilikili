const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const { Readable } = require('node:stream');

const localAudioExtensions = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'];

function byteRange(header, size) {
  if (!header) return { start: 0, end: size - 1 };
  const range = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!range || !range[1] && !range[2]) return null;
  const [, first, last] = range;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1;
  return start <= end ? { start, end } : null;
}

async function serveLocalMedia(request, asset, signal = request.signal) {
  if (!asset || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 });
  const info = await fs.stat(asset.file).catch(() => null);
  if (signal.aborted || !info?.isFile() || !info.size) return new Response(null, { status: 404 });

  const range = request.headers.get('range');
  const bytes = byteRange(range, info.size);
  const headers = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Content-Type': asset.type, 'X-Content-Type-Options': 'nosniff' };
  if (!bytes) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${info.size}` } });
  if (range) headers['Content-Range'] = `bytes ${bytes.start}-${bytes.end}/${info.size}`;
  headers['Content-Length'] = String(bytes.end - bytes.start + 1);
  const stream = request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(asset.file, { ...bytes, signal }), {
    strategy: { highWaterMark: 128 * 1024, size: chunk => chunk.byteLength },
  });
  return new Response(stream, { status: range ? 206 : 200, headers });
}

module.exports = { serveLocalMedia, localAudioExtensions };
