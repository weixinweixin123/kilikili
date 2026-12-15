const { BrowserWindow, session, dialog } = require('electron');
const path = require('node:path');
const qqMusicLinks = require('../shared/qqmusic.mjs');
const { createQQMusicAccount } = require('./qqmusic-account.cjs');

async function setupQQMusic({
  handle, send, mainWindow, qqMusic, libraryTools, appDataPath, qqMusicPreferences, librarySync,
  neteaseLocal, isClosing, getBindings,
}) {
  let qqMusicRefresh;
  async function checkQQMusicTracks(urls, tracks) {
    const results = await qqMusic.checkTracks(urls);
    const tracksByUrl = new Map(tracks.map(track => [track.url, track]));
    return Promise.all(results.map(async result => {
      const track = tracksByUrl.get(result.url);
      if (!track || result.status === 'valid') return result;
      const local = await neteaseLocal.find(track).catch(() => null);
      return local ? { ...result, status: 'valid', reason: 'available' } : result;
    }));
  }
  const qqMusicAccount = createQQMusicAccount({ session: session.fromPartition('persist:qqmusic'), BrowserWindow, parent: mainWindow,
    cacheFilePath: path.join(appDataPath, 'qqmusic-playlists-cache.json'),
    lookupPlaylist: qqMusic.lookupPlaylist,
    lookupTrackReference: input => qqMusic.trackReference(input),
    checkTracks: checkQQMusicTracks,
    onDirectory: value => send('qqmusic:directory-changed', value),
    onPlaylist: value => send('qqmusic:playlist-changed', value),
    onBrowseClosed: () => {
      if (isClosing()) return;
      qqMusicRefresh?.requestRefresh();
      getBindings()?.requestProviderRefresh('qqmusic');
    },
    onChange: () => {
      send('qqmusic:account-changed');
      qqMusicRefresh?.requestRefresh();
      void qqMusicAccount.account().then(({ profile }) => {
        if (!profile) return;
        getBindings()?.requestProviderRefresh('qqmusic');
        return qqMusicAccount.collections(true);
      }).catch(() => {});
    } });
  handle('qqmusic:account', details => qqMusicAccount.account(details === true));
  handle('qqmusic:login', qqMusicAccount.login);
  handle('qqmusic:directory', force => qqMusicAccount.collections(force === true));
  handle('qqmusic:sync-account-playlists', () =>
    qqMusicRefresh.syncAll((collections, deferredIds) => getBindings().syncProvider('qqmusic', collections, deferredIds)));
  handle('qqmusic:preferences', async account => {
    if ((await qqMusicAccount.account()).profile?.id !== account || typeof account !== 'string') throw new Error('QQ 音乐账号已变化');
    const [selected, order] = await Promise.all([
      qqMusicPreferences.qqMusicVisibility.load(account), qqMusicPreferences.qqMusicOrder.load(account),
    ]);
    return { selected, order: order ?? [] };
  });
  handle('qqmusic:save-preference', async (field, account, values) => {
    if (!Object.hasOwn(qqMusicPreferences, field) || typeof account !== 'string' ||
        (await qqMusicAccount.account()).profile?.id !== account) throw new Error('QQ 音乐账号或设置已变化');
    return librarySync.saveQQMusicPreference(field, account, values);
  });
  function publishQQMusicBindingSource(id, result) {
    const { isCurrent = qqMusicAccount.guardSourceSnapshot(), ...playlist } = result;
    getBindings().requestProviderRefresh('qqmusic', [id], { ...playlist, id }, isCurrent);
  }
  handle('qqmusic:account-playlist', async (account, id, force) => {
    if (force !== true) return qqMusicAccount.playlist(account, id);
    return qqMusicRefresh.syncAccountPlaylist(id, shouldContinue => qqMusicAccount.refreshPlaylist(account, id, shouldContinue));
  });
  const syncQQMusicEdit = async (ids, edit) => {
    const remaining = new Set(ids.filter(Boolean));
    const bindings = await getBindings().snapshot().catch(() => []);
    const bound = new Set(bindings.filter(item => !item.removed && item.provider === 'qqmusic' && remaining.has(item.sourceId))
      .map(item => item.sourceId));
    const result = await qqMusicRefresh.syncAccount(
      (onPlaylist, followedIds) => edit(followedIds.length || bound.size ? playlist => {
        onPlaylist(playlist);
        const id = qqMusicLinks.qqMusicPlaylistId(playlist.id);
        if (!bound.has(id) || playlist.partial) return;
        publishQQMusicBindingSource(id, playlist);
        remaining.delete(id);
      } : undefined),
      { ids, verifiedEdit: true, onCopyError: () => console.error('QQ 音乐关注歌单的本地副本更新失败') });
    if (remaining.size) getBindings().requestProviderRefresh('qqmusic', [...remaining]);
    return result;
  };
  handle('qqmusic:manage-playlist', async input => {
    if (input?.operation === 'rename') {
      return syncQQMusicEdit([input.id], onPlaylist => qqMusicAccount.managePlaylist(input, onPlaylist));
    }
    const result = await qqMusicAccount.managePlaylist(input);
    const playlistId = input.operation === 'create' ? result.createdId : input.id;
    if (playlistId) {
      try { await librarySync.updateQQMusicVisibility(input.account, playlistId, input.operation === 'create'); }
      catch { return { ...result, visibilityWarning: true }; }
    }
    return result;
  });
  handle('qqmusic:change-tracks', input => syncQQMusicEdit([input?.id, input?.target],
    onPlaylist => qqMusicAccount.changeTracks(input, false, onPlaylist)));
  handle('qqmusic:reorder-tracks', input => syncQQMusicEdit([input?.id],
    onPlaylist => qqMusicAccount.reorderTracks(input, onPlaylist)));
  handle('qqmusic:cleanup-tracks', input => syncQQMusicEdit([input?.id],
    onPlaylist => qqMusicAccount.changeTracks({ ...input, operation: 'del' }, true, onPlaylist)));
  handle('qqmusic:check-tracks', tracks => {
    if (!Array.isArray(tracks) || !tracks.length || tracks.length > 50) throw new Error('请选择 1–50 首 QQ 音乐歌曲');
    const checked = tracks.map(libraryTools.normalizeTrack);
    if (checked.some(track => track?.kind !== 'qqmusic')) throw new Error('请选择有效的 QQ 音乐歌曲');
    return checkQQMusicTracks(checked.map(track => track.url), checked);
  });
  handle('qqmusic:logout', async () => {
    const answer = await dialog.showMessageBox(mainWindow, { type: 'question', title: '退出 QQ 音乐账号',
      message: '确定退出本应用中的 QQ 音乐账号？', buttons: ['取消', '退出登录'], defaultId: 0, cancelId: 0, noLink: true });
    return answer.response === 1 ? qqMusicAccount.logout() : null;
  });
  async function readQQMusicSourcePlaylist(id, shouldContinue, guardBinding = false) {
    const result = await qqMusicAccount.readSourcePlaylist(id, shouldContinue, { confirmDirectory: true, guardBinding });
    if (!result || result.id !== 'qqmusic-' + id) throw new Error('无法读取 QQ 音乐歌单');
    return result;
  }
  handle('qqmusic:resolve-link', async input => {
    const link = await qqMusic.resolveLink(input);
    if (link?.type === 'playlist') return qqMusicLinks.qqMusicPlaylistUrl('qqmusic-' + link.id);
    if (link?.type === 'song') return qqMusicLinks.qqMusicSongUrl(link.id);
    throw new Error('无法解析 QQ 音乐分享链接');
  });
  handle('qqmusic:follow-playlist', async (input, expectedAccount) => {
    const link = await qqMusic.resolveLink(input);
    if (link?.type !== 'playlist') throw new Error('请粘贴 QQ 音乐歌单链接');
    const snapshot = await qqMusicAccount.followPlaylist(link.id, expectedAccount, change => librarySync.updateLibrary(change));
    return { id: 'qqmusic-' + link.id, snapshot };
  });
  handle('qqmusic:lookup', (query, page, playlistAction) => qqMusic.lookup(query, page,
    playlistAction === 'refresh' ? async id => {
      const result = await readQQMusicSourcePlaylist(id, undefined, true);
      const { isCurrent, ...playlist } = result;
      if (!isCurrent()) throw new Error('QQ 音乐账号已变化，请重新刷新');
      if (!playlist.partial) publishQQMusicBindingSource(id, result);
      return playlist;
    } : playlistAction === true ? async id => {
      const [{ library }, directory] = await Promise.all([
        librarySync.loadLibrary(), qqMusicAccount.collections().catch(() => null),
      ]);
      const followed = library?.playlists.find(list => list.id === 'qqmusic-' + id);
      if (directory?.items.some(item => item.id === id)) {
        const selected = followed ? await qqMusicPreferences.qqMusicVisibility.load(directory.accountId) : null;
        if (!selected || selected.includes(id)) {
          const result = await qqMusicAccount.playlist(directory.accountId, id);
          return { ...result, accountPlaylist: { accountId: directory.accountId, playlistId: id } };
        }
      }
      if (followed) return { ...followed, followedPlaylist: true };
      const result = await qqMusicAccount.readSourcePlaylist(id, undefined, { identifyAccount: true });
      if (!result || result.id !== 'qqmusic-' + id) throw new Error('无法读取 QQ 音乐歌单');
      return result;
    } : undefined));
  const { createQQMusicPreviewRefresh, createQQMusicRefresh } = await import('../shared/qqmusic-refresh.mjs');
  const qqMusicPreview = createQQMusicPreviewRefresh(
    (id, shouldContinue) => readQQMusicSourcePlaylist(id, shouldContinue, true),
    (result, playlistId) => {
      const { isCurrent, ...playlist } = result;
      send('qqmusic:playlist-changed', { accountId: '', playlistId, result: playlist });
      publishQQMusicBindingSource(playlistId, result);
    },
    playlistId => send('qqmusic:playlist-changed', {
      accountId: '', playlistId, error: 'QQ 音乐歌单更新失败，请稍后重试',
    }));
  handle('qqmusic:visible-playlist', (account, id, previewFailed) => {
    qqMusicAccount.setVisiblePlaylist(account, id);
    qqMusicPreview.select(account === '' ? id : undefined);
    if (account === '' && previewFailed === true && typeof id === 'string' && qqMusicLinks.qqMusicPlaylistId('qqmusic-' + id)) {
      qqMusicRefresh.retryVisiblePreview();
    }
    if (typeof account === 'string' && typeof id === 'string' &&
        qqMusicLinks.qqMusicPlaylistId('qqmusic-' + account) && qqMusicLinks.qqMusicPlaylistId('qqmusic-' + id)) {
      void qqMusicRefresh.refreshVisibleAccountPlaylist(id, shouldContinue =>
        qqMusicAccount.playlist(account, id, true, shouldContinue))?.catch(() => {});
    }
  });
  qqMusicRefresh = createQQMusicRefresh({
    lookup: (url, shouldContinue) => {
      const link = qqMusicLinks.qqMusicLink(url);
      return readQQMusicSourcePlaylist(link?.type === 'playlist' ? link.id : '', shouldContinue, true);
    },
    loadLibrary: async () => (await librarySync.loadLibrary()).library,
    updateLibrary: change => librarySync.updateLibrary(change),
    refreshAccount: qqMusicAccount.refresh,
    isAccountPlaylist: qqMusicAccount.isAccountPlaylist,
    guardSourceSnapshot: qqMusicAccount.guardSourceSnapshot,
    refreshPreview: qqMusicPreview.refresh,
    onSourceRefreshed: publishQQMusicBindingSource,
    onFollowedRefresh: (id, failed) => send('qqmusic:followed-refresh', { id, failed }),
    loadBoundSourceIds: async () => (await getBindings().snapshot())
      .filter(binding => !binding.removed && binding.provider === 'qqmusic').map(binding => binding.sourceId),
  });
  handle('qqmusic:refresh-playlist', (id, visible) => visible === true ? qqMusicRefresh.refreshVisible(id) : qqMusicRefresh.refresh(id));
  handle('qqmusic:lyrics', (url, refresh) => qqMusic.lyrics(url, refresh));
  handle('qqmusic:comments', input => qqMusic.comments(input));

  return { qqMusicAccount, readQQMusicSourcePlaylist, qqMusicRefresh };
}

module.exports = { setupQQMusic };
