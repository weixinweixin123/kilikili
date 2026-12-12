import { ListPlus, LoaderCircle, ListX, Trash2, Import, Link2, Pencil, Plus, RefreshCcw } from 'lucide-react';
import { PlaylistAction, PlaylistView, type LibraryDialog, type TrackReveal } from './MusicLibrary';
import type { useMusicLibrary } from './useMusicLibrary';
import { PlaylistPagination } from './PlaylistPagination';
import { NETEASE_PLAYLIST_PAGE_SIZE } from '../shared/netease.mjs';
import { OnlinePlaylistPicker } from './NeteasePlaylistPicker';
import { QQ_MUSIC_SEARCH_PAGE_SIZE, qqMusicPlaylistId, qqMusicPlaylistUrl } from '../shared/qqmusic.mjs';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import { normalizePlaylistOrigin } from '../shared/listening.mjs';
import type { PlaylistOrigin } from '../shared/listening.mjs';
import type { TrackIndicators } from './types';

import type { QQMusicController } from './useQQMusic';

const bridge = window.shengban;

interface Props {
  controller: QQMusicController;
  library: ReturnType<typeof useMusicLibrary>;
  shufflePlaylistTracks: boolean;
  trackIndicators: TrackIndicators;
  reorderAnimation: boolean;
  playing: boolean;
  shuffle: boolean;
  trackReveal: TrackReveal | null;
  downloadedUrls: Set<string>;
  playlistPlayCounts?: ReadonlyMap<string, number>;
  activeUrl: string;
  fail(error: unknown): void;
  setLibraryDialog(dialog: LibraryDialog): void;
  finishTrackReveal(): void;
  playPlaylist(playlist: Playlist, index?: number): void;
  playQQPlaylist(playlist: Playlist, currentPage: boolean, index?: number): void;
  playNext(track: VideoTrack, origin?: PlaylistOrigin | null): void;
  openLyrics(track: VideoTrack): void;
  openComments(track: VideoTrack): void;
}

export function QQMusicPage({
  controller, library, shufflePlaylistTracks, trackIndicators, reorderAnimation, playing, shuffle, trackReveal,
  downloadedUrls, playlistPlayCounts, activeUrl, fail, setLibraryDialog, finishTrackReveal,
  playPlaylist, playQQPlaylist, playNext, openLyrics, openComments,
}: Props) {
  const {
    searchQQMusic, qqDisplayedPlaylist, qqDirectory, setQQPickerAccount, qqAccountId, qqResults,
    qqSavedPlaylist, qqSearch, refreshQQMusic, activeQQPreferences, qqPickerAccount, qqLoading,
    qqOwnedPlaylist, followQQMusic, qqPaginated, saveQQPreference, qqPlaylistView, qqDisplayTracks,
    setQQPagePlaylist, qqKeywordSearch, qqSearchPage, qqError, qqFollowedError, canReorderQQTracks,
    reorderQQTracks, moveQQTrack, qqImporting, importQQPlaylist, qqRefreshing, qqFollowing,
    qqPublicPlaylistId,
  } = controller;

  return qqPickerAccount && qqPickerAccount === qqAccountId && activeQQPreferences && qqDirectory
    ? <OnlinePlaylistPicker key={qqPickerAccount} platform=" QQ 音乐" selected={activeQQPreferences.selected}
      directory={qqDirectory.items} onClose={() => setQQPickerAccount('')} onSave={async ids => {
        await saveQQPreference('qqMusicVisibility', ids);
        setQQPickerAccount(account => account === qqAccountId ? '' : account);
      }} />
    : <PlaylistView key={qqSearch?.revision ?? qqSavedPlaylist?.id} readOnly remoteTrackProvider="qqmusic"
    playlist={qqDisplayedPlaylist ?? { id: 'qqmusic-search', name: 'QQ 音乐', tracks: [] }}
    playlistCover={qqSearch?.accountId ? qqDirectory?.items.find(item => item.id === qqSearch.playlistId)?.cover : undefined}
    displayTracks={qqPlaylistView && shufflePlaylistTracks ? qqDisplayTracks : undefined}
    pageSize={qqPaginated ? NETEASE_PLAYLIST_PAGE_SIZE : undefined}
    onPagePlaylistChange={setQQPagePlaylist}
    onlinePlaylistPlayback={qqPlaylistView && qqDisplayedPlaylist ? {
      shuffle: shuffle,
      onPlay: playQQPlaylist,
    } : undefined}
    searchPage={qqKeywordSearch && qqSearchPage !== undefined ? {
      number: qqSearchPage,
      rowOffset: (qqSearchPage - 1) * QQ_MUSIC_SEARCH_PAGE_SIZE,
      footer: <PlaylistPagination label="QQ 音乐搜索" page={qqSearchPage} hasMore={Boolean(qqResults?.hasMore)}
        disabled={qqLoading} onChange={page => void searchQQMusic(qqKeywordSearch.query, { page })} />,
    } : undefined}
    emptyMessage={!qqSearch && !qqSavedPlaylist ? '搜索歌曲，或在侧栏打开 QQ 音乐歌单' : undefined}
    onRetryLoad={qqError && qqSearch && !qqLoading ? () => {
      if (qqSearch.accountId && qqSearch.playlistId) {
        void searchQQMusic(qqSearch.query, { accountPlaylist: { accountId: qqSearch.accountId, playlistId: qqSearch.playlistId }, refresh: true });
      } else {
        void searchQQMusic(qqSearch.query);
      }
    } : undefined}
    ready={library.ready && (!qqLoading || Boolean(qqResults))} loadError={qqError || qqFollowedError} reorderAnimation={reorderAnimation}
    activeUrl={activeUrl} playing={playing} indicators={trackIndicators} downloadedUrls={downloadedUrls}
    playCount={qqPlaylistView && qqDisplayedPlaylist && playlistPlayCounts ? playlistPlayCounts.get(qqDisplayedPlaylist.id) ?? 0 : undefined}
    onReorder={canReorderQQTracks ? reorderQQTracks : undefined}
    onMove={canReorderQQTracks ? moveQQTrack : undefined}
    qqTrackActions={qqOwnedPlaylist && qqResults && !qqResults.partial ? {
      onRemove: tracks => setLibraryDialog({
        type: 'cloud-remove', provider: 'qqmusic', account: qqAccountId, id: qqOwnedPlaylist.id, name: qqOwnedPlaylist.name, tracks,
      }),
      onMoveTracks: tracks => setLibraryDialog({
        type: 'cloud-move', provider: 'qqmusic', account: qqAccountId, id: qqOwnedPlaylist.id, name: qqOwnedPlaylist.name, tracks,
      }),
    } : undefined}
    reveal={trackReveal} onRevealComplete={finishTrackReveal}
    onPlay={index => { if (qqDisplayedPlaylist) playPlaylist(qqDisplayedPlaylist, index); }}
    onPlayNext={track => playNext(track, normalizePlaylistOrigin(qqDisplayedPlaylist))} onDialog={setLibraryDialog}
    onLyrics={openLyrics} onComments={openComments}
    extraActions={<>
      {qqSearch?.accountId && qqSearch.playlistId && <PlaylistAction label="刷新歌单" disabled={qqLoading} onClick={() => {
        const { query, accountId, playlistId } = qqSearch;
        if (accountId && playlistId) void searchQQMusic(query, { accountPlaylist: { accountId, playlistId }, refresh: true });
      }}><RefreshCcw size={16} /></PlaylistAction>}
      {qqOwnedPlaylist && <>
        <PlaylistAction label="添加 QQ 音乐歌曲" onClick={() => setLibraryDialog({
          type: 'cloud-add', provider: 'qqmusic', account: qqAccountId, id: qqOwnedPlaylist.id, name: qqOwnedPlaylist.name,
        })}><ListPlus size={16} /></PlaylistAction>
        <PlaylistAction label="清除失效歌曲" disabled={qqLoading || !qqResults?.tracks.length || qqResults.partial}
          onClick={() => setLibraryDialog({
            type: 'cloud-cleanup', provider: 'qqmusic', account: qqAccountId, id: qqOwnedPlaylist.id, name: qqOwnedPlaylist.name,
          })}><ListX size={16} /></PlaylistAction>
      </>}
      {qqOwnedPlaylist?.canManage && <>
        <PlaylistAction label="重命名歌单" onClick={() => setLibraryDialog({
          type: 'cloud-rename', provider: 'qqmusic', account: qqAccountId, id: qqOwnedPlaylist.id, name: qqOwnedPlaylist.name,
        })}><Pencil size={16} /></PlaylistAction>
        <PlaylistAction label="删除歌单" onClick={() => setLibraryDialog({
          type: 'cloud-delete', provider: 'qqmusic', account: qqAccountId, id: qqOwnedPlaylist.id, name: qqOwnedPlaylist.name,
        })}><Trash2 size={16} /></PlaylistAction>
      </>}
      {qqDisplayedPlaylist && qqMusicPlaylistId(qqDisplayedPlaylist.id) && <>
        <PlaylistAction label="绑定到本地歌单" disabled={!bridge || !library.ready || qqLoading}
          onClick={() => setLibraryDialog({
            type: 'bind-online-playlist', provider: 'qqmusic',
            id: qqMusicPlaylistId(qqDisplayedPlaylist.id), name: qqDisplayedPlaylist.name, account: qqSearch?.accountId,
          })}><Link2 size={16} /></PlaylistAction>
        <PlaylistAction label="导入到我的歌单" disabled={!bridge || !library.ready || qqLoading || qqImporting}
          onClick={() => void importQQPlaylist()}>{qqImporting ? <LoaderCircle size={16} className="spin" /> : <Import size={16} />}</PlaylistAction>
        {qqSavedPlaylist ? <>
          <PlaylistAction label="刷新歌单" disabled={qqRefreshing === qqSavedPlaylist.id} onClick={() => void refreshQQMusic(qqSavedPlaylist.id)}><RefreshCcw size={16} /></PlaylistAction>
          <PlaylistAction label="取消关注" onClick={() => setLibraryDialog({ type: 'delete', playlist: qqSavedPlaylist })}><Trash2 size={16} /></PlaylistAction>
        </> : <PlaylistAction label={qqFollowing ? '正在关注' : '关注歌单'}
          disabled={!bridge || !library.ready || qqLoading || qqFollowing || qqResults?.partial}
          onClick={() => void followQQMusic(qqMusicPlaylistUrl(qqDisplayedPlaylist.id), qqSearch?.accountId).catch(fail)}>
          {qqFollowing ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />}
        </PlaylistAction>}
      </>}
      {qqDisplayedPlaylist && qqMusicPlaylistId(qqDisplayedPlaylist.id) && Boolean(qqDisplayedPlaylist.tracks.length) &&
        <PlaylistAction label="将歌曲加入歌单" disabled={!library.ready} onClick={() =>
          setLibraryDialog({ type: 'collect-many', tracks: qqDisplayedPlaylist.tracks, selectedId: library.selected.id })}><ListPlus size={16} /></PlaylistAction>}
      {qqKeywordSearch && <button type="button" className="icon-button" title="刷新搜索结果" aria-label="刷新 QQ 音乐搜索结果"
        disabled={qqLoading} onClick={() => void searchQQMusic(qqKeywordSearch.query, { page: qqSearchPage ?? 1 })}>
        <RefreshCcw size={16} className={qqLoading ? 'spin' : ''} />
      </button>}
      {qqPublicPlaylistId && <PlaylistAction label="刷新歌单" disabled={qqLoading}
        onClick={() => void searchQQMusic(qqMusicPlaylistUrl('qqmusic-' + qqPublicPlaylistId), { refresh: true })}><RefreshCcw size={16} /></PlaylistAction>}
      {qqResults?.partial && !qqSavedPlaylist && <span role="status">歌单曲目暂未完整更新</span>}
      {qqFollowedError && Boolean(qqSavedPlaylist?.tracks.length) && <span role="status">{qqFollowedError}</span>}
      {Boolean(qqResults?.tracks.length) && qqError && <span role="alert">{qqError}</span>}
    </>} />;
}
