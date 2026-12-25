const fs = require('node:fs/promises');
const { dialog } = require('electron');
const { isAudioFile } = require('./accompaniment-store.cjs');
const { localAudioExtensions } = require('./local-media.cjs');
const librarySchema = import('../shared/library.mjs');
const accompanimentSchema = import('../shared/accompaniment.mjs');

async function resolveLink(input, ses, resolveDouyin, qqMusic) {
  const invalid = () => new Error('请粘贴 B站、抖音、网易云或 QQ 音乐的单曲链接');
  if (typeof input !== 'string' || input.length > 2000) throw invalid();
  const { onlineAccompanimentUrl } = await accompanimentSchema;
  const { isBilibiliUrl } = await import('../shared/bilibili.mjs');
  const { douyinShareUrl } = await import('../shared/douyin.mjs');
  const { qqMusicLink, qqMusicSongUrl } = await import('../shared/qqmusic.mjs');
  const links = (input.match(/https:\/\/[^\s<>"，。！、；（）【】]+/g) ?? []).map(url => url.replace(/[),.;!]+$/, ''));
  for (const candidate of [input.trim(), ...links]) {
    const url = onlineAccompanimentUrl(candidate);
    if (url) return url;
  }
  if (douyinShareUrl(input)) return resolveDouyin(input);
  if (qqMusicLink(input)?.type === 'short') {
    const link = await qqMusic.resolveLink(input);
    if (link?.type === 'song') return qqMusicSongUrl(link.id);
  }
  let url = links.find(url => isBilibiliUrl(url) && new URL(url).hostname === 'b23.tv');
  const signal = AbortSignal.timeout(8000);
  for (let hop = 0; url && hop < 4; hop++) {
    const response = await ses.fetch(url, { redirect: 'manual', credentials: 'omit', signal });
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) break;
    const next = new URL(location, url).href;
    if (!isBilibiliUrl(next)) break;
    const video = onlineAccompanimentUrl(next);
    if (video) return video;
    url = new URL(next).hostname === 'b23.tv' ? next : '';
  }
  throw invalid();
}

function registerAccompanimentIpc({ handle, mainWindow, store, ses, resolveDouyin, qqMusic, onChange, isClosing, localAudioId }) {
  handle('accompaniments:load', () => store.load());
  handle('accompaniments:save', async input => {
    const { normalizeTrack } = await librarySchema;
    const track = normalizeTrack(input?.track);
    if (!track || isClosing()) throw new Error('请选择有效的歌曲');
    const selection = input.source;
    let source = null;
    if (selection?.kind === 'file') {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择伴奏文件', buttonLabel: '绑定伴奏', properties: ['openFile'],
        filters: [{ name: '音频文件', extensions: localAudioExtensions }],
      });
      if (result.canceled) return false;
      const [file] = result.filePaths;
      if (!isAudioFile(file) || !(await fs.stat(file).catch(() => null))?.isFile()) throw new Error('无法读取伴奏音频文件');
      if (track.url === `kilikili-local:${localAudioId(file)}`) throw new Error('请选择与原唱不同的伴奏');
      source = { kind: 'file', file };
    } else if (selection?.kind === 'link') {
      const url = await resolveLink(selection.link, ses, resolveDouyin, qqMusic);
      const { accompanimentTrackUrls } = await accompanimentSchema;
      if (accompanimentTrackUrls(track).includes(url)) throw new Error('请选择与原唱不同的伴奏');
      source = { kind: 'link', url };
    } else if (selection !== null) throw new Error('无效的伴奏来源');
    if (isClosing()) throw new Error('应用正在关闭');
    await store.set(track, source);
    onChange();
    return true;
  });
}

module.exports = { registerAccompanimentIpc };
