const { app, dialog, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createAudioTransfer } = require('./audio-download.cjs');
const { extractDouyinAudio } = require('./douyin-audio.cjs');
const { createSongDownloads } = require('./song-downloads.cjs');
const { createAudioCache } = require('./audio-cache.cjs');
const { createSongTrimAudio, localAudioAsset, saveStreamAudio, SCHEME: songTrimScheme } = require('./song-trim-audio.cjs');
const qqMusicSchema = import('../shared/qqmusic.mjs');

function setupAudioStorage({
  handle, send, mainWindow, smoke, devUrl, libraryTools, appDataPath, uiSettingsStore, startupUi, ses,
  douyinPlayer, isListening, importedAudio, neteaseLocal, netease, qqMusic,
}) {
  const transfer = createAudioTransfer({ fetch: (url, options) => ses.fetch(url, options), resolveDouyin: douyinPlayer.resolve, extractDouyinAudio });
  const audioDownloader = createSongDownloads({
    directory: startupUi?.downloadsDirectory ||
      path.join(smoke || devUrl ? appDataPath : app.getPath('music'), 'kilikili'),
    saveDirectory: value => uiSettingsStore.saveDownloadsDirectory(value),
    canonicalVideoUrl: libraryTools.canonicalWebVideoUrl,
    acceptsLegacyVideo: libraryTools.isDouyinTrack,
    transfer,
    onProgress: state => send('audio-download:progress', state),
    onChange: () => {
      send('audio-download:changed');
      void audioDownloader.list().then(urls => audioCache.exclude(urls)).catch(() => {});
    },
  });
  const audioCache = createAudioCache({
    directory: path.join(appDataPath, 'audio-cache'),
    canonicalVideoUrl: libraryTools.canonicalWebVideoUrl,
    acceptsLegacyVideo: libraryTools.isDouyinTrack,
    transfer,
    shouldSkip: url => audioDownloader.find(url).then(Boolean).catch(() => false),
  });
  const trimAudio = createSongTrimAudio({
    normalizeTrack: libraryTools.normalizeTrack,
    choosePath: (name, format) => dialog.showSaveDialog(mainWindow, { title: '导出裁剪音频',
      defaultPath: path.join(app.getPath('music'), name), filters: [{ name: format.toUpperCase(), extensions: [format] }] }),
    async resolveSource(track, temporaryFile, controller) {
      if (track.kind === 'local') return localAudioAsset(await importedAudio(track.url));
      if (libraryTools.isWebVideoTrack(track)) {
        const downloaded = localAudioAsset(await audioDownloader.find(track.url).catch(() => null));
        if (downloaded) return downloaded;
        const file = await temporaryFile();
        const cached = await audioCache.copy(track.url, file);
        controller.signal.throwIfAborted();
        if (!cached) {
          const task = { controller };
          await transfer.save(await transfer.resolve(track.url, task), file, task);
        }
        return { file, type: cached === '.mp4' ? 'video/mp4' : 'audio/mp4' };
      }
      const local = localAudioAsset(await neteaseLocal.find(track, { backgroundScan: true }).catch(() => null));
      if (local) return local;
      const file = await temporaryFile();
      const preferences = await uiSettingsStore.snapshot();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
      signal.throwIfAborted();
      let response;
      if (track.kind === 'qqmusic') {
        const { qqMusicSongId } = await qqMusicSchema;
        const id = qqMusicSongId(track.url);
        const current = () => !signal.aborted;
        let { sources } = await qqMusic.resolvePlayback(id, preferences.qqMusicQuality, current, signal);
        if (!sources.length && preferences.qqMusicQuality !== 'auto' && current()) {
          ({ sources } = await qqMusic.resolvePlayback(id, 'auto', current, signal));
        }
        signal.throwIfAborted();
        if (!sources.length) throw new Error('QQ 音乐未提供可用的完整音源');
        response = await qqMusic.fetchAudio(sources, signal);
      } else {
        const url = await netease.stream(track.url, preferences.neteaseQuality, undefined, signal)
          || await netease.stream(track.url, 'standard', undefined, signal);
        signal.throwIfAborted();
        if (!url) throw new Error('网易云未提供可用的完整音源');
        response = await ses.fetch(url, { signal, credentials: 'omit', redirect: 'error', headers: { 'Accept-Encoding': 'identity' } });
      }
      return saveStreamAudio(response, file, signal);
    },
  });
  ses.protocol.handle(songTrimScheme, trimAudio.serve);
  handle('song-trim-audio:prepare', trimAudio.prepare);
  handle('song-trim-audio:export', trimAudio.exportClip);
  handle('song-trim-audio:release', id => typeof id === 'string' && trimAudio.release(id));
  const clearTrimAudio = () => { void trimAudio.release(); };
  mainWindow.webContents.on('did-start-loading', clearTrimAudio);
  mainWindow.webContents.on('render-process-gone', clearTrimAudio);
  const cacheEnabled = !smoke || process.argv.includes('--test-audio-cache');
  handle('audio-download:start', input => audioDownloader.download(input));
  handle('audio-download:list', details => audioDownloader.list(details === true));
  handle('audio-download:directory', () => audioDownloader.directory);
  handle('audio-download:choose-directory', async () => {
    const choice = await dialog.showOpenDialog(mainWindow, {
      title: '选择歌曲下载文件夹', defaultPath: audioDownloader.directory,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (choice.canceled || !choice.filePaths[0]) return null;
    return audioDownloader.setDirectory(choice.filePaths[0]);
  });
  async function findAudioToReveal(input) {
    const track = libraryTools.normalizeTrack(input);
    if (!track) throw new Error('歌曲信息无效');
    let file;
    if (track.kind === 'local') file = await importedAudio(track.url);
    else if (libraryTools.hasTrackLyrics(track)) {
      file = await neteaseLocal.find(track, { forReveal: true });
      if (!file) throw new Error('未找到匹配的本地音频，请在设置中检查本地音乐目录');
    } else file = await audioDownloader.find(track.url);
    if (!file || !(await fs.stat(file).catch(() => null))?.isFile()) {
      throw new Error('本地文件不存在，可能已移动或删除，请重新下载或导入');
    }
    return file;
  }
  handle('audio-download:has-reveal', input => findAudioToReveal(input).then(() => true, () => false));
  handle('audio-download:reveal', async input => shell.showItemInFolder(await findAudioToReveal(input)));
  handle('audio-download:open-folder', async () => {
    await fs.mkdir(audioDownloader.directory, { recursive: true });
    const error = await shell.openPath(audioDownloader.directory);
    if (error) throw new Error('无法打开下载文件夹');
  });
  handle('audio-cache:plan', urls => {
    if (cacheEnabled && isListening()) audioCache.plan(urls);
  });
  handle('audio-cache:stats', () => audioCache.stats());
  handle('audio-cache:limit', value => audioCache.setLimitMb(value));
  handle('audio-cache:clear', () => audioCache.clear());
  handle('audio-download:cancel', id => {
    if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)) audioDownloader.cancel(id);
  });
  mainWindow.webContents.on('did-start-loading', () => audioDownloader.cancel());
  mainWindow.webContents.on('render-process-gone', () => audioDownloader.cancel());
  mainWindow.on('closed', () => audioDownloader.cancel());

  return { audioDownloader, audioCache, cacheEnabled, trimAudio };
}

module.exports = { setupAudioStorage };
