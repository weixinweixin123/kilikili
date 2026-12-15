const { dialog, shell } = require('electron');

function registerNeteaseIpc({
  handle, send, mainWindow, libraryTools, neteaseVisibilityStore, neteaseOrderStore, librarySync, netease,
  neteaseRefresh, neteaseLocal, playlistBindings,
}) {
  let neteaseAccountId;
  const publishNeteaseAccount = state => {
    neteaseAccountId = state.profile?.id || null;
    send('netease:account-changed', state);
  };
  handle('netease:account', async force => {
    void neteaseLocal.warm();
    const state = await neteaseRefresh.account(force === true);
    const nextId = state.profile?.id || null;
    if (neteaseAccountId !== undefined && neteaseAccountId !== nextId) publishNeteaseAccount(state);
    else neteaseAccountId = nextId;
    return state;
  });
  handle('netease:login-start', () => netease.startLogin());
  handle('netease:login-check', async () => {
    const state = await netease.checkLogin();
    if (state.status === 'authorized') {
      await neteaseRefresh.acceptAccount({ profile: state.profile });
      publishNeteaseAccount({ profile: state.profile });
    }
    return state;
  });
  handle('netease:login-cancel', () => netease.cancelLogin());
  handle('netease:logout', async () => {
    await neteaseRefresh.invalidateAccount();
    const state = await netease.logout();
    publishNeteaseAccount(state);
    return state;
  });
  handle('netease:logout-confirm', async () => {
    const answer = await dialog.showMessageBox(mainWindow, { type: 'question', title: '退出网易云音乐账号',
      message: '确定退出本应用中的网易云音乐账号？', buttons: ['取消', '退出登录'], defaultId: 0, cancelId: 0, noLink: true });
    if (answer.response !== 1) return null;
    await neteaseRefresh.invalidateAccount();
    const state = await netease.logout();
    publishNeteaseAccount(state);
    return state;
  });
  handle('netease:playlists', (page, force) => neteaseRefresh.playlists(page, force === true));
  handle('netease:order:load', accountId => neteaseOrderStore.load(accountId));
  handle('netease:order:save', (accountId, order) => librarySync.saveNeteaseOrder(accountId, order));
  handle('netease:visibility:load', accountId => neteaseVisibilityStore.load(accountId));
  handle('netease:visibility:save', (accountId, selected) => librarySync.saveNeteaseVisibility(accountId, selected));
  handle('netease:search', (query, page) => netease.search(query, page));
  handle('netease:playlist', (input, page, all, force, pinnedUrl) => neteaseRefresh.playlist(input, page, all === true, force === true, pinnedUrl));
  handle('netease:cleanup-playlist', input => netease.cleanupPlaylist(input));
  handle('netease:check-tracks', async tracks => {
    if (!Array.isArray(tracks) || !tracks.length || tracks.length > 200) throw new Error('请选择 1–200 首网易云歌曲');
    const results = await netease.checkTracks(tracks.map(track => track?.url));
    return Promise.all(results.map(async (result, index) => {
      if (result.status !== 'invalid') return result;
      const track = result.track ?? libraryTools.normalizeTrack(tracks[index]);
      const local = track && await neteaseLocal.find(track).catch(() => null);
      return local ? { ...result, status: 'valid', reason: 'available' } : result;
    }));
  });
  const syncNeteaseEdit = async edit => {
    const result = await edit;
    if (!result.deleted && !result.created) playlistBindings.requestProviderRefresh('netease', result.ids ?? [result.id]);
    return result;
  };
  handle('netease:playlist-tracks', input => syncNeteaseEdit(neteaseRefresh.changeTracks(input)));
  handle('netease:playlist-manage', input => syncNeteaseEdit(neteaseRefresh.managePlaylist(input)));
  handle('netease:playlist-move-tracks', input => syncNeteaseEdit(neteaseRefresh.moveTracks(input)));
  handle('netease:playlist-reorder-tracks', input => syncNeteaseEdit(neteaseRefresh.reorderTracks(input)));
  handle('netease:lyrics', (url, refresh) => netease.lyrics(url, refresh));
  handle('netease:comments', input => netease.comments(input));
  handle('netease:local:status', () => neteaseLocal.warm());
  handle('netease:local:enabled', enabled => neteaseLocal.setEnabled(enabled));
  handle('netease:local:scan', () => neteaseLocal.scan());
  handle('netease:local:add-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: '选择本地音乐文件夹', properties: ['openDirectory'] });
    return result.canceled ? neteaseLocal.status() : neteaseLocal.addDirectory(result.filePaths[0]);
  });
  handle('netease:local:remove-directory', directory => neteaseLocal.removeDirectory(directory));
  handle('netease:local:open-directory', async directory => {
    const status = await neteaseLocal.status();
    if (typeof directory !== 'string' || !status.directories.includes(directory)) throw new Error('音乐文件夹不在索引中');
    const error = await shell.openPath(directory);
    if (error) throw new Error('无法打开音乐文件夹');
  });
}

module.exports = { registerNeteaseIpc };
