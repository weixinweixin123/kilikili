const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { qqMusicSongId } = require('../shared/qqmusic.mjs');

async function resolveOnline(track, netease, qqMusic, isCurrent) {
  if (track.kind === 'qqmusic') {
    const { sources, status, reason } = await qqMusic.resolvePlayback(qqMusicSongId(track.url));
    if (!isCurrent()) return false;
    if (sources.length) return qqMusic.open(sources);
    if (status === 'invalid') return { unavailable: true, message: '这首 QQ 音乐歌曲已无法找到' };
    if (reason === 'qqmusic-restricted') return { unavailable: true, message: '当前账号无法完整播放这首 QQ 音乐歌曲' };
    throw new Error('QQ 音乐暂未返回可用音源，请稍后重试');
  }
  try { return await netease.stream(track.url); }
  catch (error) {
    if (error?.code !== 'NETEASE_TRACK_UNAVAILABLE') throw error;
    return { unavailable: true, message: error.message };
  }
}

// A stale open must never reject a valid local file or replace a newer player's stream.
async function openMusicStream({ track, localLibrary, ncmAudio, netease, qqMusic, isCurrent, prepare, load }) {
  let prepared = false;
  try {
    while (isCurrent()) {
      const file = await localLibrary.find(track).catch(() => null);
      if (!isCurrent()) return false;
      let stream;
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
        stream = await resolveOnline(track, netease, qqMusic, isCurrent);
      }
      if (!isCurrent()) return false;
      if (typeof stream !== 'string') return stream || false;
      if (!prepared) {
        prepared = await prepare();
        if (!prepared || !isCurrent()) return false;
      }
      const valid = await load(stream, file ? 4000 : 12000);
      if (!isCurrent()) return false;
      if (valid) return { loaded: true, localFile: Boolean(file) };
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
