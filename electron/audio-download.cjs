const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_AUDIO_BYTES = 2 * 1024 * 1024 * 1024;
const referer = 'https://www.bilibili.com/';

function audioFilename(value) {
  let name = String(value || '歌曲').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').replace(/[. ]+$/g, '').slice(0, 100);
  if (!name) name = '歌曲';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = `_${name}`;
  return `${name}.m4a`;
}

function audioUrl(value) {
  if (typeof value !== 'string' || value.length > 16000) return '';
  try {
    const url = new URL(value);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname.endsWith('.bilivideo.com') || url.hostname.endsWith('.bilivideo.cn')) ? url.href : '';
  } catch { return ''; }
}

function createAudioTransfer({ fetch: request, files = fs, idleMs = 30000, metadataMs = 15000, resolveDouyin, extractDouyinAudio }) {
  const emit = (task, phase, received = 0, total = 0) => task.onProgress?.(phase, received, total);
  async function json(endpoint, task) {
    const response = await request(endpoint, { redirect: 'error', credentials: 'include',
      headers: { Referer: referer }, signal: AbortSignal.any([task.controller.signal, AbortSignal.timeout(metadataMs)]) });
    if (!response.ok) throw new Error('B站信息获取失败，请稍后重试');
    const body = await response.json();
    if (body?.code !== 0 || !body.data) throw new Error('B站未提供音频，请检查登录状态、视频权限或稍后重试');
    return body.data;
  }
  async function resolve(url, task) {
    if (resolveDouyin) {
      const { canonicalDouyinUrl, douyinMediaUrl } = await import('../shared/douyin.mjs');
      if (canonicalDouyinUrl(url)) {
        const media = await resolveDouyin(url, task.controller.signal);
        const source = douyinMediaUrl(media?.source);
        if (!source) throw new Error('这个抖音视频暂时未提供可保存的 MP4');
        return { urls: [source], title: media.title, referer: 'https://open.douyin.com/', extractAudio: Boolean(extractDouyinAudio) };
      }
    }
    const video = new URL(url), id = video.pathname.split('/')[2];
    const endpoint = new URL('https://api.bilibili.com/x/web-interface/view');
    endpoint.searchParams.set(id.startsWith('BV') ? 'bvid' : 'aid', id.startsWith('BV') ? id : id.slice(2));
    const data = await json(endpoint.href, task);
    if ((id.startsWith('BV') ? data.bvid !== id : String(data.aid) !== id.slice(2))) throw new Error('视频信息不匹配');
    const page = Number(video.searchParams.get('p')) || 1;
    const part = data.pages?.find(item => item.page === page);
    if (!part || !Number.isSafeInteger(part.cid) || part.cid <= 0) throw new Error('视频分P不存在');
    const play = new URL('https://api.bilibili.com/x/player/playurl');
    play.search = new URLSearchParams({ avid: String(data.aid), cid: String(part.cid), fnval: '16', fnver: '0', fourk: '1' }).toString();
    const media = await json(play.href, task);
    if (media.is_preview || media.is_drm || media.drm_tech_type > 0) throw new Error('该视频仅提供试看或受保护音频，无法下载');
    const audio = (Array.isArray(media.dash?.audio) ? media.dash.audio : [])
      .filter(item => /^audio\/mp4$/i.test(item.mimeType || item.mime_type || '') && /^mp4a\./i.test(item.codecs || ''))
      .sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
    for (const item of audio) {
      const urls = [...new Set([item.baseUrl || item.base_url, ...(item.backupUrl || item.backup_url || [])].map(audioUrl).filter(Boolean))];
      if (urls.length) return { urls, title: page > 1 ? part.part || data.title : data.title,
        aliases: [data.bvid, Number.isSafeInteger(data.aid) && data.aid > 0 ? `av${data.aid}` : '']
          .filter(Boolean).map(identity => `https://www.bilibili.com/video/${identity}/${page > 1 ? `?p=${page}` : ''}`) };
    }
    throw new Error('该视频暂未提供可下载的独立音轨');
  }
  async function transfer(url, temporary, task, sourceReferer) {
    const controller = new AbortController();
    let timer;
    const resetTimeout = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), idleMs); };
    let handle, reader;
    try {
      resetTimeout();
      const response = await request(url, { redirect: 'error', credentials: 'omit',
        headers: { Referer: sourceReferer }, signal: AbortSignal.any([task.controller.signal, controller.signal]) });
      if (!response.ok || !response.body) throw new Error('音轨下载失败');
      const contentType = response.headers.get('content-type') || '';
      if (!/^(audio\/|video\/mp4|application\/(octet-stream|mp4))/i.test(contentType)) throw new Error('音轨格式无效');
      const total = Number(response.headers.get('content-length')) || 0;
      const limit = task.limitBytes || MAX_AUDIO_BYTES;
      if (total < 0 || total > limit) throw new Error('音频文件超过大小限制');
      handle = await files.open(temporary, 'w');
      reader = response.body.getReader();
      let received = 0, prefix = Buffer.alloc(0), verified = false, lastProgress = 0;
      emit(task, 'downloading', 0, total);
      while (true) {
        const { done, value } = await reader.read();
        task.controller.signal.throwIfAborted();
        resetTimeout();
        if (done) break;
        received += value.byteLength;
        if (received > limit) throw new Error('音频文件超过大小限制');
        if (!verified) {
          prefix = Buffer.concat([prefix, Buffer.from(value.subarray(0, Math.max(0, 12 - prefix.length)))]);
          if (prefix.length >= 12) {
            if (prefix.toString('ascii', 4, 8) !== 'ftyp') throw new Error('服务器未返回有效的 MP4 媒体');
            verified = true;
          }
        }
        await handle.writeFile(value);
        if (Date.now() - lastProgress >= 150) { emit(task, 'downloading', received, total); lastProgress = Date.now(); }
      }
      if (!verified || (total && total !== received)) throw new Error('音频下载不完整，请重试');
      await handle.sync();
      emit(task, 'downloading', received, total || received);
    } finally {
      clearTimeout(timer);
      controller.abort();
      await reader?.cancel().catch(() => {});
      await handle?.close();
    }
  }
  return {
    resolve,
    async save(audio, destination, task) {
      const temporary = `${destination}.${randomUUID()}.part`;
      const extracted = `${temporary}.m4a`;
      try {
        if (!audio.localVideo) {
          let complete = false;
          for (const candidate of audio.urls) {
            task.controller.signal.throwIfAborted();
            try { await transfer(candidate, temporary, task, audio.referer || referer); complete = true; break; }
            catch (error) {
              if (task.controller.signal.aborted || ['ENOSPC', 'EACCES', 'EPERM'].includes(error.code)) throw error;
            }
          }
          if (!complete) throw new Error('音轨下载失败，请检查网络或稍后重试');
        }
        task.controller.signal.throwIfAborted();
        emit(task, 'saving');
        if (audio.extractAudio || audio.localVideo) {
          await extractDouyinAudio(audio.localVideo || temporary, extracted, task.controller.signal);
          task.controller.signal.throwIfAborted();
          await files.rename(extracted, destination);
        } else await files.rename(temporary, destination);
      } finally {
        await files.unlink(temporary).catch(() => {});
        if (audio.extractAudio || audio.localVideo) await files.unlink(extracted).catch(() => {});
      }
    },
  };
}

function createAudioDownloader({ canonicalVideoUrl, fetch: request, choosePath, onProgress = () => {}, files = fs,
  idleMs = 30000, metadataMs = 15000 }) {
  const transfer = createAudioTransfer({ fetch: request, files, idleMs, metadataMs });
  let active;
  const emit = (task, phase, received = 0, total = 0) => onProgress({ id: task.id, phase, received, total });
  return {
    async download(input) {
      if (active) throw new Error('已有音频正在下载，请等待完成或取消');
      const url = canonicalVideoUrl(input?.url);
      if (!url || typeof input?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(input.id)) throw new Error('请选择有效的 B站歌曲');
      const task = { id: input.id, controller: new AbortController() };
      task.onProgress = (phase, received, total) => emit(task, phase, received, total);
      task.finished = new Promise(resolve => { task.finish = resolve; });
      active = task;
      try {
        emit(task, 'resolving');
        const audio = await transfer.resolve(url, task);
        task.controller.signal.throwIfAborted();
        emit(task, 'choosing');
        const chosen = await choosePath(audioFilename(input.title || audio.title));
        task.controller.signal.throwIfAborted();
        if (chosen.canceled || !chosen.filePath) return { canceled: true };
        if (path.extname(chosen.filePath).toLowerCase() !== '.m4a') throw new Error('请使用 .m4a 扩展名保存音频');
        // Only the main process resolves CDN addresses. Failed attempts never touch the final file.
        await transfer.save(audio, chosen.filePath, task);
        return { canceled: false, filePath: chosen.filePath };
      } catch (error) {
        if (task.controller.signal.aborted) return { canceled: true };
        if (['ENOSPC', 'EACCES', 'EPERM'].includes(error.code)) throw new Error('无法保存音频，请检查磁盘空间和目录权限');
        if (error.name === 'TimeoutError') throw new Error('B站响应超时，请稍后重试');
        throw error;
      } finally {
        if (active === task) active = undefined;
        task.finish();
      }
    },
    cancel(id) {
      if (active && (!id || active.id === id)) active.controller.abort();
    },
    async dispose() {
      const task = active;
      task?.controller.abort();
      await task?.finished;
    },
  };
}

module.exports = { createAudioDownloader, createAudioTransfer, audioFilename, audioUrl, MAX_AUDIO_BYTES };
