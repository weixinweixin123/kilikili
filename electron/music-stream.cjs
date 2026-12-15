const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { qqMusicSongId } = require('../shared/qqmusic.mjs');

const musicQualitySchema = import('../shared/music-quality.mjs');

async function resolveOnline(track, netease, qqMusic, isCurrent, quality, reportQuality, signal) {
  if (track.kind === 'qqmusic') {
    const { sources, status, reason } = await qqMusic.resolvePlayback(qqMusicSongId(track.url), quality, isCurrent, signal);
    if (!isCurrent()) return false;
    if (sources.length) {
      const prefix = /^https:\/\/[^/]+\/([a-z]\d{3})/i.exec(sources[0])?.[1].toUpperCase();
      reportQuality({ F000: '无损', M800: '320 kbps', M500: '128 kbps', C400: 'AAC' }[prefix] || '');
      return qqMusic.open(sources);
    }
    if (quality !== 'auto') return null;
    if (status === 'invalid') return { unavailable: true, message: '这首 QQ 音乐歌曲已无法找到' };
    if (reason === 'qqmusic-restricted') return { unavailable: true, message: '当前账号无法完整播放这首 QQ 音乐歌曲' };
    throw new Error('QQ 音乐暂未返回可用音源，请稍后重试');
  }
  try { return await netease.stream(track.url, quality, reportQuality, signal); }
  catch (error) {
    if (error?.code !== 'NETEASE_TRACK_UNAVAILABLE') throw error;
    return { unavailable: true, message: error.message };
  }
}

// A stale open must never reject a valid local file or replace a newer player's stream.
async function openMusicStream(options) {
  const { signal } = options;
  if (!signal) return loadMusicStream(options);
  if (signal.aborted) return false;
  // Some providers cannot cancel a pending lookup. Release the caller immediately
  // and still guard every side effect when that lookup eventually completes.
  let cancel;
  const cancelled = new Promise(resolve => { cancel = () => resolve(false); });
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await Promise.race([cancelled, loadMusicStream(options)]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function loadMusicStream({ track, localLibrary, ncmAudio, netease, qqMusic, isCurrent: ownsSource, prepare, load, quality, signal }) {
  const isCurrent = () => !signal?.aborted && ownsSource();
  const { neteaseQuality, qqMusicQuality } = await musicQualitySchema;
  const normalize = track.kind === 'qqmusic' ? qqMusicQuality : neteaseQuality;
  const fallback = normalize();
  let selected = normalize(quality);
  let prepared = false;
  try {
    while (isCurrent()) {
      const file = await localLibrary.find(track, { backgroundScan: true }).catch(() => null);
      if (!isCurrent()) return false;
      let stream, streamQuality;
      const reportQuality = value => { streamQuality = value; };
      if (file) {
        try {
          stream = path.extname(file).toLowerCase() === '.ncm'
            ? await ncmAudio.open(file, isCurrent) : pathToFileURL(file).href;
        } catch {
          if (!isCurrent()) return false;
          localLibrary.reject(file);
          continue;
        }
      } else {
        stream = await resolveOnline(track, netease, qqMusic, isCurrent, selected, reportQuality, signal);
        if (stream === null && isCurrent() && selected !== fallback) {
          selected = fallback;
          stream = await resolveOnline(track, netease, qqMusic, isCurrent, selected, reportQuality, signal);
        }
      }
      if (!isCurrent()) return false;
      if (typeof stream !== 'string') return stream || false;
      if (!prepared) {
        prepared = await prepare();
        if (!prepared || !isCurrent()) return false;
      }
      const valid = await load(stream, file ? 4000 : 12000);
      if (!isCurrent()) return false;
      if (valid) return { loaded: true, localFile: Boolean(file), ...(streamQuality ? { streamQuality } : {}) };
      if (!file && selected !== fallback) {
        selected = fallback;
        continue;
      }
      if (!file) {
        const provider = track.kind === 'qqmusic' ? 'QQ 音乐' : '网易云';
        throw new Error(`${provider}音频加载失败，请重试或选择下一首`);
      }
      localLibrary.reject(file);
    }
    return false;
  } catch (error) {
    if (!isCurrent()) return false;
    throw error;
  }
}

module.exports = { openMusicStream };
