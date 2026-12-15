const { app, dialog, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createAudioTransfer } = require('./audio-download.cjs');
const { extractDouyinAudio } = require('./douyin-audio.cjs');
const { createSongDownloads } = require('./song-downloads.cjs');
const { createAudioCache } = require('./audio-cache.cjs');

function setupAudioStorage({
  handle, send, mainWindow, smoke, devUrl, libraryTools, appDataPath, uiSettingsStore, startupUi, ses,
  douyinPlayer, isListening, importedAudio, neteaseLocal,
}) {
  const audioDownloader = createSongDownloads({
    directory: startupUi?.downloadsDirectory ||
      path.join(smoke || devUrl ? appDataPath : app.getPath('music'), 'kilikili'),
    saveDirectory: value => uiSettingsStore.saveDownloadsDirectory(value),
    canonicalVideoUrl: libraryTools.canonicalWebVideoUrl,
    acceptsLegacyVideo: libraryTools.isDouyinTrack,
    transfer: createAudioTransfer({ fetch: (url, options) => ses.fetch(url, options), resolveDouyin: douyinPlayer.resolve, extractDouyinAudio }),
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
    transfer: createAudioTransfer({ fetch: (url, options) => ses.fetch(url, options), resolveDouyin: douyinPlayer.resolve, extractDouyinAudio }),
    shouldSkip: url => audioDownloader.find(url).then(Boolean).catch(() => false),
  });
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
  handle('audio-download:reveal', async input => {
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
    shell.showItemInFolder(file);
  });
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

  return { audioDownloader, audioCache, cacheEnabled };
}

module.exports = { setupAudioStorage };
