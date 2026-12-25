const { randomUUID } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { audioFilename, MAX_AUDIO_BYTES } = require('./audio-download.cjs');
const { exportTrimmedAudio } = require('./audio-convert.cjs');
const { serveLocalMedia } = require('./local-media.cjs');
const formats = import('../shared/download-format.mjs');

const SCHEME = 'kilikili-song-trim';
const mediaTypes = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', aac: 'audio/aac',
  ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac' };

function localAudioAsset(file) {
  const extension = file && path.extname(file).slice(1).toLowerCase();
  return extension && Object.hasOwn(mediaTypes, extension) ? { file, type: mediaTypes[extension] } : null;
}

async function saveStreamAudio(response, file, signal) {
  const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  const length = Number(response.headers.get('content-length')) || 0;
  if (response.status !== 200 || !response.body ||
      !/^(?:audio\/[\w.+-]+|video\/mp4|application\/(?:octet-stream|mp4))$/.test(type || '') || length < 0 || length > MAX_AUDIO_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new Error('平台未提供可读取的完整音频');
  }
  let bytes = 0;
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      bytes += chunk.length;
      if (bytes > MAX_AUDIO_BYTES) throw new Error('音频文件超过 2 GB');
      yield chunk;
    }
  }, createWriteStream(file, { flags: 'wx' }), { signal });
  if (bytes < 12 || (length && bytes !== length)) throw new Error('音频读取不完整，请重试');
  return { file, type: type === 'application/mp4' ? 'audio/mp4' : type };
}

function createSongTrimAudio({ normalizeTrack, resolveSource, choosePath }) {
  let active, disposed = false;
  const cleaning = new Set();

  async function clearFiles(job) {
    if (job.temporary) {
      await fs.unlink(job.temporary).catch(() => {});
      await fs.rmdir(path.dirname(job.temporary)).catch(() => {});
    }
  }

  function release(id) {
    const job = active;
    if (!job || (id !== undefined && job.id !== id)) return;
    active = undefined;
    job.controller.abort();
    const cleanup = Promise.allSettled([job.ready, job.exporting]).then(() => clearFiles(job));
    cleaning.add(cleanup);
    void cleanup.finally(() => cleaning.delete(cleanup));
    return cleanup;
  }

  async function prepare(id, input) {
    const track = normalizeTrack(input);
    if (disposed || !track || typeof id !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(id)) throw new Error('歌曲信息无效');
    if (active?.id === id && active.track.url === track.url) return active.ready;
    if (active) throw new Error('已有歌曲正在裁剪');
    const job = { id, track, controller: new AbortController(), url: `${SCHEME}://audio/${randomUUID()}` };
    active = job;
    job.ready = (async () => {
      const asset = await resolveSource(track, async () => {
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-song-trim-'));
        return job.temporary = path.join(directory, 'audio');
      }, job.controller);
      job.controller.signal.throwIfAborted();
      const stat = asset && await fs.stat(asset.file).catch(() => null);
      if (!stat?.isFile() || !stat.size) throw new Error('找不到可读取的歌曲音频');
      job.controller.signal.throwIfAborted();
      job.asset = asset;
      return job.url;
    })();
    try { return await job.ready; }
    catch (error) {
      if (active === job) await release(id);
      if (error.name === 'TimeoutError') throw new Error('准备音源超时，请重试');
      throw error;
    }
  }

  async function serve(request) {
    const job = active;
    if (!job?.asset || request.url !== job.url) return new Response(null, { status: 404 });
    return serveLocalMedia(request, job.asset, AbortSignal.any([request.signal, job.controller.signal]));
  }

  async function saveClip(job, format, { start, end }) {
    const signal = job.controller.signal;
    const extension = `.${format}`;
    const suggestion = `${audioFilename(job.track.title).slice(0, -4)} - 裁剪${extension}`;
    const picked = await choosePath(suggestion, format);
    signal.throwIfAborted();
    if (picked.canceled || !picked.filePath) return null;
    const destination = picked.filePath;
    if (path.extname(destination).toLowerCase() !== extension) throw new Error(`请使用 ${extension} 扩展名保存`);
    const source = job.asset.file;
    const original = await fs.stat(source, { bigint: true });
    const existing = await fs.stat(destination, { bigint: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (existing && original.dev === existing.dev && original.ino === existing.ino) throw new Error('请选择不同的文件名，保留原始音频');
    const temporary = path.join(path.dirname(destination), `.kilikili-trim-${randomUUID()}.part`);
    try {
      await exportTrimmedAudio(source, temporary, format, { start, end }, signal);
      const { size } = await fs.stat(temporary);
      if (size >= MAX_AUDIO_BYTES) throw new Error('导出的音频超过 2 GB，请缩短范围或更换格式');
      signal.throwIfAborted();
      await fs.rename(temporary, destination);
      return path.basename(destination);
    } catch (error) {
      if (['ENOSPC', 'EACCES', 'EPERM'].includes(error.code)) throw new Error('无法导出音频，请检查磁盘空间和目录权限');
      throw error;
    } finally {
      await fs.unlink(temporary).catch(() => {});
    }
  }

  async function exportClip(input) {
    const { start, end, format, id } = input ?? {};
    const { isDownloadFormat } = await formats;
    const job = active;
    if (!job?.asset || job.id !== id || job.exporting || !isDownloadFormat(format) ||
        !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 86400 || end - start < 1 - 1e-8) {
      throw new Error('请选择有效的导出格式，并至少保留 1 秒');
    }
    const task = saveClip(job, format, { start, end });
    job.exporting = task;
    try { return await task; }
    finally { job.exporting = undefined; }
  }

  return { prepare, serve, release, exportClip, async dispose() {
    disposed = true;
    release();
    await Promise.allSettled(cleaning);
  } };
}

module.exports = { SCHEME, createSongTrimAudio, localAudioAsset, saveStreamAudio };
