const { BrowserWindow, session, dialog } = require('electron');
const path = require('node:path');
const qqMusicLinks = require('../shared/qqmusic.mjs');
const { createBilibiliCollections } = require('./bilibili-collections.cjs');
const { createPlaylistBindings } = require('./playlist-bindings.cjs');
const { createBilibiliAccount } = require('./bilibili-account.cjs');

function setupPlaylistBindings({
  handle, send, mainWindow, qqMusic, appDataPath, librarySync, netease, neteaseRefresh, ses,
  douyinCollections, qqMusicAccount, readQQMusicSourcePlaylist,
}) {
  const bilibiliAccount = createBilibiliAccount({ session: ses, BrowserWindow, parent: mainWindow,
    onChange: () => send('bilibili-account:changed') });
  const playlistBindings = createPlaylistBindings({ filePath: path.join(appDataPath, 'playlist-bindings.json'), librarySync,
    onChange: state => send('playlist-bindings:changed', state),
    providers: {
      netease: {
        list: async force => {
          const { loadNeteaseDirectory } = await import('../shared/netease-directory.mjs');
          return loadNeteaseDirectory(page => neteaseRefresh.playlists(page, force));
        },
        read: id => netease.playlist(id, 1, true),
      },
      qqmusic: {
        list: async force => {
          const directory = await qqMusicAccount.collections(force).catch(() => qqMusicAccount.cachedDirectory());
          const lists = new Map(directory.items.map(item => [item.id, { ...item, accountId: directory.accountId || undefined }]));
          for (const list of (await librarySync.loadLibrary()).library?.playlists ?? []) {
            const id = qqMusicLinks.qqMusicPlaylistId(list.id);
            if (id && !lists.has(id)) lists.set(id, { id, name: list.name, count: list.tracks.length });
          }
          return { items: [...lists.values()], error: directory.error };
        },
        read: async id => {
          const result = await readQQMusicSourcePlaylist(id, undefined, true);
          return { ...result, id };
        },
      },
      bilibili: createBilibiliCollections({ fetch: (url, options) => ses.fetch(url, options), account: () => bilibiliAccount.account() }),
      douyin: douyinCollections,
    } });
  librarySync.attachPlaylistBindingStore(playlistBindings);
  handle('playlist-bindings:status', () => playlistBindings.status());
  handle('playlist-bindings:list', (provider, force) => playlistBindings.list(provider, force));
  handle('playlist-bindings:bind', async input => {
    if (input?.provider === 'qqmusic' && qqMusicLinks.qqMusicLink(input.source)?.type === 'short') {
      const link = await qqMusic.resolveLink(input.source);
      input = { ...input, source: link?.type === 'playlist' ? link.id : '' };
    }
    if (input?.provider === 'douyin') {
      const { bindingSourceId } = await import('../shared/playlist-bindings.mjs');
      const assertSourceCurrent = input.expectedDouyinAccount === undefined
        ? undefined : await douyinCollections.guardDirectoryAccount(input.expectedDouyinAccount);
      const source = await douyinCollections.resolve(bindingSourceId('douyin', input.source));
      return playlistBindings.bind({ ...input, source }, assertSourceCurrent);
    }
    if (input?.provider === 'qqmusic' && input.expectedQQAccount !== undefined) {
      const expected = input.expectedQQAccount;
      const { profile } = await qqMusicAccount.account();
      if (!profile || profile.id !== expected) throw new Error('QQ 音乐账号已变化，请重新打开歌单');
      const isCurrent = qqMusicAccount.guardSourceSnapshot();
      return playlistBindings.bind(input, () => {
        if (!isCurrent()) throw new Error('QQ 音乐账号已变化，请重新打开歌单');
      });
    }
    return playlistBindings.bind(input);
  });
  handle('playlist-bindings:remove', id => playlistBindings.remove(id));
  handle('playlist-bindings:sync', id => playlistBindings.sync(id));
  handle('playlist-bindings:playlist-opened', id => playlistBindings.refreshOpenedPlaylist(id));
  handle('playlist-bindings:sync-source', id => playlistBindings.syncBinding(id));
  handle('bilibili-account:status', () => bilibiliAccount.account());
  handle('bilibili-account:login', () => bilibiliAccount.login());
  handle('bilibili-account:logout', async () => {
    const answer = await dialog.showMessageBox(mainWindow, { type: 'question', title: '退出 B站账号',
      message: '确定退出本应用中的 B站账号？', buttons: ['取消', '退出登录'], defaultId: 0, cancelId: 0, noLink: true });
    return answer.response === 1 ? bilibiliAccount.logout() : null;
  });

  return { playlistBindings, bilibiliAccount };
}

module.exports = { setupPlaylistBindings };
