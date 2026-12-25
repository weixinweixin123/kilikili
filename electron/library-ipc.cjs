const { BrowserWindow, session, dialog, shell } = require('electron');
const path = require('node:path');
const { readJson: readLibraryJson, writeJson: writeLibraryJson } = require('./library-sync.cjs');
const { checkedConfig: checkedBaiduConfig } = require('./baidu-drive.cjs');
const { authorizeBaidu } = require('./baidu-oauth.cjs');
const { localAudioExtensions } = require('./local-media.cjs');

function registerLibraryIpc({
  handle, mainWindow, localAudioFiles, localAudioId, baiduDrive, librarySync, indexLocalAudio,
}) {
  handle('library:load', async () => {
    const { library } = await librarySync.loadLibrary();
    indexLocalAudio(library);
    return library;
  });
  handle('library:state:load', async () => {
    const snapshot = await librarySync.loadLibrary();
    indexLocalAudio(snapshot.library);
    return snapshot;
  });
  handle('library:state:save', (library, base) => librarySync.saveLibrary(library, base));
  handle('library:append-tracks', (id, tracks) => librarySync.appendTracks(id, tracks));
  handle('library:move-tracks', (source, target, urls) => librarySync.moveTracks(source, target, urls));
  handle('library:open-song-page', async url => {
    const { officialSongPage } = await import('../shared/library.mjs');
    const page = officialSongPage(url);
    if (!page) throw new Error('无法识别歌曲链接');
    await shell.openExternal(page);
  });
  handle('library-sync:status', () => librarySync.status());
  handle('baidu-drive:status', () => baiduDrive.status());
  handle('baidu-drive:configure', async input => {
    const config = checkedBaiduConfig(input), current = await baiduDrive.status();
    if ((config.clientId !== current.clientId || config.appName !== current.appName) &&
        (await librarySync.status()).backend === 'baidu') await librarySync.setEnabled(false);
    return baiduDrive.configure(config);
  });
  handle('baidu-drive:login', async () => {
    await baiduDrive.login(clientId => authorizeBaidu({ BrowserWindow, session, parent: mainWindow, clientId }));
    await librarySync.configureCloud();
    return baiduDrive.status();
  });
  handle('baidu-drive:enable', () => librarySync.configureCloud());
  handle('baidu-drive:logout', async () => {
    if ((await librarySync.status()).backend === 'baidu') await librarySync.setEnabled(false);
    const result = await baiduDrive.logout();
    await session.fromPartition('persist:kilikili-baidu-oauth').clearStorageData();
    return result;
  });
  handle('library-sync:choose', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: '选择网盘自动同步的本机文件夹',
      buttonLabel: '启用并合并歌单', defaultPath: (await librarySync.status()).directory || undefined,
      properties: ['openDirectory', 'createDirectory'] });
    return result.canceled ? null : librarySync.configure(result.filePaths[0]);
  });
  handle('library-sync:enabled', enabled => librarySync.setEnabled(enabled));
  handle('library-sync:settings-enabled', enabled => librarySync.setSettingsEnabled(enabled));
  handle('library-sync:category', (category, enabled) => librarySync.setCategory(category, enabled));
  handle('library-sync:run', () => librarySync.sync());
  handle('library-sync:open', async () => {
    const directory = (await librarySync.status()).directory;
    if (!directory) throw new Error('请先选择同步文件夹');
    const error = await shell.openPath(directory);
    if (error) throw new Error('无法打开同步文件夹');
  });
  handle('library:export', async () => {
    const data = await librarySync.exportLibrary();
    const result = await dialog.showSaveDialog(mainWindow, { title: '导出歌单到百度网盘或本机',
      defaultPath: 'kilikili歌单.json', filters: [{ name: 'kilikili 歌单', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return false;
    if (path.extname(result.filePath).toLowerCase() !== '.json') throw new Error('请使用 .json 扩展名保存歌单');
    await writeLibraryJson(result.filePath, data);
    return true;
  });
  handle('library:import', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: '导入从百度网盘下载的歌单文件',
      properties: ['openFile'], filters: [{ name: 'kilikili 歌单', extensions: ['json'] }] });
    if (result.canceled) return false;
    await librarySync.importLibrary(await readLibraryJson(result.filePaths[0]));
    return true;
  });
  handle('library:import-audio', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入本地歌曲',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '音频文件', extensions: localAudioExtensions }],
    });
    if (result.canceled) return [];
    return result.filePaths.map(filePath => {
      const id = localAudioId(filePath);
      const track = { url: `kilikili-local:${id}`, kind: 'local', localPath: filePath,
        title: path.basename(filePath, path.extname(filePath)).slice(0, 300), artist: '', duration: 0, cover: '' };
      localAudioFiles.set(track.url, filePath);
      return track;
    });
  });
  handle('library:save', async (library) => {
    const saved = (await librarySync.saveLibrary(library)).library;
    indexLocalAudio(saved);
    return saved;
  });
}

module.exports = { registerLibraryIpc };
