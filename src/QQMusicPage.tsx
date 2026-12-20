import { useCallback, useState } from 'react';
import { ListPlus, MoreHorizontal, Plus, RefreshCcw, RotateCcw, StarOff } from 'lucide-react';
import { PlaylistView, type LibraryDialog, type TrackReveal } from './MusicLibrary';
import { OnlinePlaylistActions, PlaylistSummary } from './PlaylistPresentation';
import { ActionMenu } from './ActionMenu';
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
    qqPublicPlaylistId, qqAccountEntry, qqLocalOrder, resetQQTrackOrder, qqReordering,
  } = controller;
  const [more, setMore] = useState<{ id: string; x: number; y: number }>();
  const closeMore = useCallback(() => setMore(undefined), []);
  const remoteId = qqAccountEntry?.id || qqMusicPlaylistId(qqDisplayedPlaylist?.id) || qqPublicPlaylistId;
  const id = remoteId ? 'qqmusic-' + remoteId : 'qqmusic-search';
  const title = qqAccountEntry?.name || (qqKeywordSearch ? `搜索：${qqKeywordSearch.query}` : qqDisplayedPlaylist?.name)
    || (remoteId ? 'QQ 音乐歌单' : 'QQ 音乐');
  const followed = remoteId ? library.library.playlists.find(item => item.id === id) : undefined;
  const count = qqDisplayedPlaylist?.tracks.length ?? qqAccountEntry?.count;
  const expected = qqAccountEntry?.count;
  const partial = !qqSavedPlaylist && qqResults?.partial;
  const total = partial && expected !== undefined ? Math.max(expected, count ?? 0) : count;
  const readHint = partial && count !== undefined
    ? `已读取 ${count}${total && total > count ? ' / ' + total : ''} 首，点击刷新重试` : '';
  const countHint = [readHint, qqLocalOrder && '本机排序，可在「更多歌单操作」中恢复 QQ 音乐顺序'].filter(Boolean).join('。');
  const error = qqError || qqFollowedError;
  const busy = qqLoading || qqRefreshing === id || qqReordering;
  function refresh() {
    if (qqSavedPlaylist) return void refreshQQMusic(qqSavedPlaylist.id);
    if (!qqSearch) return;
    const { accountId, playlistId, query } = qqSearch;
    if (accountId && playlistId) void searchQQMusic(query, { accountPlaylist: { accountId, playlistId }, refresh: true });
    else if (qqKeywordSearch) void searchQQMusic(query, { page: qqSearchPage ?? 1 });
    else if (remoteId) void searchQQMusic(qqMusicPlaylistUrl(id), { refresh: true });
    else void searchQQMusic(query);
  }
  function manage(type: 'cloud-add' | 'cloud-cleanup' | 'cloud-rename' | 'cloud-delete') {
    if (qqOwnedPlaylist) setLibraryDialog({ type, provider: 'qqmusic', account: qqAccountId, id: qqOwnedPlaylist.id, name: qqOwnedPlaylist.name });
  }

  return qqPickerAccount && qqPickerAccount === qqAccountId && activeQQPreferences && qqDirectory
    ? <OnlinePlaylistPicker provider="qqmusic" key={qqPickerAccount} platform=" QQ 音乐" selected={activeQQPreferences.selected}
      directory={qqDirectory.items} onClose={() => setQQPickerAccount('')} onSave={async ids => {
        await saveQQPreference('qqMusicVisibility', ids);
        setQQPickerAccount(account => account === qqAccountId ? '' : account);
      }} />
    : <PlaylistView key={qqSearch?.revision ?? qqSavedPlaylist?.id} readOnly remoteTrackProvider="qqmusic"
    editKey={remoteId ? 'qqmusic:' + remoteId : undefined}
    playlist={qqDisplayedPlaylist ?? { id, name: title, tracks: [] }}
    playlistHeader={<>
      <PlaylistSummary title={title} editKey={remoteId ? 'qqmusic:' + remoteId : undefined} cover={qqAccountEntry?.cover || qqDisplayedPlaylist?.tracks.find(track => track.cover)?.cover}
        searchProvider={qqKeywordSearch ? 'qqmusic' : undefined}
        plays={remoteId && playlistPlayCounts ? playlistPlayCounts.get(id) ?? 0 : undefined}
        count={total} countHint={countHint || undefined}
        pending={qqLoading && count === undefined} />
      {error && Boolean(count && qqDisplayedPlaylist) && <div className="netease-error" role="alert"><span>{error}</span>
        <button className="icon-button" title="重试" aria-label="重试 QQ 音乐歌曲读取" disabled={busy} onClick={refresh}><RefreshCcw size={16} /></button></div>}
    </>}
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
    onRetryLoad={error && !busy ? refresh : undefined}
    ready={library.ready && !qqReordering && (!qqLoading || Boolean(qqResults))} loadError={error} reorderAnimation={reorderAnimation}
    activeUrl={activeUrl} playing={playing} indicators={trackIndicators} downloadedUrls={downloadedUrls}
    onReorder={canReorderQQTracks ? reorderQQTracks : undefined}
    onMove={canReorderQQTracks ? moveQQTrack : undefined}
    qqTrackActions={qqOwnedPlaylist && qqResults && !qqLoading ? {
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
    extraActions={(qqSearch || qqSavedPlaylist) && <OnlinePlaylistActions
      ready={Boolean(bridge && library.ready && qqDisplayedPlaylist && !partial)}
      busy={busy} importing={qqImporting} canClean={Boolean(count)}
      onBind={remoteId ? () => setLibraryDialog({
        type: 'bind-online-playlist', provider: 'qqmusic', id: remoteId, name: title, account: qqSearch?.accountId,
      }) : undefined}
      onImport={remoteId ? importQQPlaylist : undefined}
      onAdd={qqOwnedPlaylist ? () => manage('cloud-add') : undefined}
      onClean={qqOwnedPlaylist ? () => manage('cloud-cleanup') : undefined}
      onRename={qqOwnedPlaylist?.canManage ? () => manage('cloud-rename') : undefined}
      onDelete={qqOwnedPlaylist?.canManage ? () => manage('cloud-delete') : undefined}
      refreshLabel={qqKeywordSearch ? '刷新 QQ 音乐搜索结果' : '刷新 QQ 音乐歌曲列表'} onRefresh={refresh}>
      {remoteId && qqDisplayedPlaylist && <>
        <button type="button" className="icon-button" aria-label="更多歌单操作" title="更多歌单操作"
          disabled={!library.ready || busy || qqFollowing} aria-haspopup="menu" aria-expanded={more?.id === id}
          onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect();
            setMore({ id, x: rect.left, y: rect.bottom + 4 });
          }}><MoreHorizontal size={16} /></button>
        {more?.id === id && <ActionMenu label="更多歌单操作" position={more} onClose={closeMore}
          actions={[
            ...(readHint ? [{ label: '重新读取完整歌单', icon: RefreshCcw, run: refresh }] : []),
            ...(qqLocalOrder ? [{ label: '恢复 QQ 音乐顺序', icon: RotateCcw, run: resetQQTrackOrder }] : []),
            { label: '将歌曲加入歌单', icon: ListPlus, disabled: !qqDisplayedPlaylist.tracks.length,
              run: () => setLibraryDialog({ type: 'collect-many', tracks: qqDisplayedPlaylist.tracks, selectedId: library.selected.id }) },
            followed ? { label: '取消关注', icon: StarOff, run: () => setLibraryDialog({ type: 'delete', playlist: followed }) }
              : { label: '关注歌单', icon: Plus, disabled: !bridge || partial || qqFollowing,
                run: () => void followQQMusic(qqMusicPlaylistUrl(id), qqSearch?.accountId).catch(fail) },
          ]} />}
      </>}
    </OnlinePlaylistActions>} />;
}
