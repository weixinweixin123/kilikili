import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, AudioLines, Download, Library, ListMusic, LogOut, MoreHorizontal, Music2, Pause, Play, Plus, Scissors, Search, Settings, SkipBack, SkipForward, Trash2, Upload, Video } from 'lucide-react';
import { addPlaylistTracks, canonicalTrackUrl, emptyLibrary, importQQMusicCollection, insertUniqueTracks, normalizeTrack, restoreTrash, saveQQMusicPlaylist, trashTracks, type MusicLibrary, type Playlist, type VideoTrack } from '../shared/library.mjs';
import { importLibrary, libraryBackup } from '../shared/library-sync.mjs';
import { activeLyricIndex } from '../shared/lyrics.mjs';
import { createPlaybackClock, type PlaybackClock } from '../shared/playback-clock';
import { PlaybackRateControl } from '../src/PlaybackRateControl';
import { SongTrimDialog } from '../src/SongTrimDialog';
import { bindSongTrim, songTrimRange } from '../shared/song-trim.mjs';
import { useMobileSync, type BaiduBridge } from './cloud-sync';
import { BindQQPlaylistDialog, PlaylistSources } from './PlaylistSources';
import { readDouyinCollectionsAccount, type DouyinCollectionsBridge } from './douyin-collections';
import { listeningView, readListening, recordListening, type ListeningSnapshot } from './listening-store';
import { portablePlayback, samePlayback, type PortablePlayback } from '../shared/playback-sync.mjs';
import { advanceListeningQueue, normalizePlaylistOrigin, normalizeShufflePrevious, nextAfterUnavailable, queuePastAfterSelection, replaceQueueTracks, selectQueueTrack, type ListeningQueue, type PlaylistOrigin } from '../shared/listening.mjs';
import { syncCategories } from '../shared/sync-categories.mjs';
import { portableSettings } from '../shared/settings-sync.mjs';
import { fontStack } from '../shared/fonts.mjs';
import { readLibrary, updateLibrary } from './library-store';
import { canonicalDouyinUrl, douyinShareUrl, douyinSourceUrl, isDouyinUrl } from '../shared/douyin.mjs';
import { qqMusicLink, qqMusicPlaylistId, qqMusicPlaylistUrl, qqMusicSongUrl } from '../shared/qqmusic.mjs';
import { createQQMusicPreviewRefresh, createQQMusicRefresh, followedQQMusicRefreshError, updateFollowedQQMusicFailures } from '../shared/qqmusic-refresh.mjs';
import { moveNeteaseCollection, sortNeteaseCollections } from '../shared/netease-order.mjs';
import { useQQMusicAccount, type AccountPlaylist, type QQMusicAccountBridge } from './qqmusic-account';
import { onNetworkRecovery } from './network-events';
import { lyricsFor, mediaUrl, prepareDouyinMedia, readQQLink, searchTracks, sourceUrl, type Source } from './sources';
import './style.css';

declare const __ANDROID_VERSION__: string;

declare global {
  interface Window {
    KilikiliAndroid?: BaiduBridge & DouyinCollectionsBridge & QQMusicAccountBridge & {
      hasNetworkRecoveryEvents?(): boolean;
      exportBackup(json: string): void; openSource(url: string): void;
      resolveDouyinMedia?(request: string, id: string): void;
      readDouyinMetadata?(request: string, id: string): void;
      browseDouyin?(url: string): void;
      searchDouyin?(request: string, keyword: string): void;
    };
    kilikiliDouyinMedia(request: string, available: boolean, missing?: boolean): void;
    kilikiliDouyinMetadata(request: string, json: string): void;
    kilikiliDouyinSelected?: (id: string, title: string) => void;
    kilikiliDouyinSearch?: (id: string, json: string, error: string) => void;
  }
}

type View = 'library' | 'search' | 'settings';
type Lyrics = Awaited<ReturnType<typeof lyricsFor>>;
const maxBackupSize = 32 * 1024 * 1024;
const emptyLyrics: Lyrics = { lines: [], plain: '' };
const playbackKey = 'kilikili:playback:v1';
const preferencesKey = 'kilikili:preferences:v1';
const readPreference = (key: string) => {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); }
  catch { return null; }
};
const refreshInterval = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1440
  ? value : 30;
function mobilePreferences(value: Record<string, any> | null) {
  const qqMusicRefreshMinutes = refreshInterval(value?.qqMusicRefreshMinutes ?? value?.neteaseRefreshMinutes);
  return {
    theme: value?.theme ?? null,
    fontScale: value?.fontScale ?? 1,
    fontFamily: value?.fontFamily ?? '',
    skipUnavailable: value?.skipUnavailable === true,
    shufflePrevious: normalizeShufflePrevious(value?.shufflePrevious),
    neteaseRefreshMinutes: refreshInterval(value?.neteaseRefreshMinutes),
    qqMusicRefreshMinutes,
    qqMusicRefreshExplicit: value?.qqMusicRefreshExplicit === true,
    qqMusicLastRefreshMinutes: qqMusicRefreshMinutes || refreshInterval(value?.qqMusicLastRefreshMinutes) || 30,
  };
}

function formatTime(value: number) {
  const seconds = Math.floor(Math.max(0, value || 0));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function Cover({ track, cover = track?.cover, className = '' }: { track?: VideoTrack; cover?: string; className?: string }) {
  return <span className={'cover ' + className}>
    <Music2 aria-hidden="true" />
    {cover && <img key={cover} src={cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
  </span>;
}

function PlayerLyrics({ lyrics, clock, seek }: { lyrics: Lyrics; clock: PlaybackClock; seek(time: number): void }) {
  const lyricRow = useRef<HTMLButtonElement>(null);
  const lyricIndex = useSyncExternalStore(clock.subscribe, () => activeLyricIndex(lyrics.lines, clock.read()));
  useEffect(() => { lyricRow.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [lyricIndex]);
  return <div className="lyrics">
    {lyrics.lines.length ? lyrics.lines.map((line, index) => <button className={index === lyricIndex ? 'current' : ''} key={line.time}
      ref={index === lyricIndex ? lyricRow : undefined} onClick={() => seek(line.time)}>{line.text}{line.translation && <small>{line.translation}</small>}</button>)
      : <p>{lyrics.plain || '暂无歌词'}</p>}
  </div>;
}

function PlayerProgress({ clock, duration, offset, seek }: { clock: PlaybackClock; duration: number; offset: number; seek(time: number): void }) {
  const time = Math.max(0, useSyncExternalStore(clock.subscribe, clock.read) - offset);
  return <>
    <input aria-label="播放进度" type="range" min={0} max={duration || 1} step={0.1} value={Math.min(time, duration)} onChange={event => seek(offset + Number(event.target.value))} disabled={!duration} />
    <div className="timestamps"><span>{formatTime(time)}</span><span>{formatTime(duration)}</span></div>
  </>;
}

function App() {
  const [view, setView] = useState<View>('library');
  const [douyinAccount, setDouyinAccount] = useState(readDouyinCollectionsAccount);
  useEffect(() => {
    const read = () => setDouyinAccount(readDouyinCollectionsAccount());
    window.addEventListener('kilikilidouyinaccountchange', read);
    window.addEventListener('kilikiliappresume', read);
    return () => {
      window.removeEventListener('kilikilidouyinaccountchange', read);
      window.removeEventListener('kilikiliappresume', read);
    };
  }, []);
  const [library, setLibrary] = useState(emptyLibrary);
  const [libraryReady, setLibraryReady] = useState(false);
  const [playlistId, setPlaylistId] = useState('favorites');
  const [newName, setNewName] = useState('');
  const [addingList, setAddingList] = useState(false);
  const [provider, setProvider] = useState<Source>('netease');
  const [query, setQuery] = useState('');
  const [failedQQLink, setFailedQQLink] = useState<{ input: string; error: string }>();
  const [results, setResults] = useState<VideoTrack[]>([]);
  const [collection, setCollection] = useState<{ id: string; name: string; partial?: boolean; unavailable?: boolean; refreshFailed?: boolean }>();
  const [qqLibrary, setQQLibrary] = useState(false);
  const [qqBusy, setQQBusy] = useState(false);
  const [qqFollowedFailures, setQQFollowedFailures] = useState(() => new Set<string>());
  const [qqImporting, setQQImporting] = useState(false);
  const [qqBindingSource, setQQBindingSource] = useState<{ id: string; name: string; account?: string }>();
  const [qqAccountRefreshing, setQQAccountRefreshing] = useState('');
  const [moreResults, setMoreResults] = useState<{ query: string; page: number }>();
  const [searched, setSearched] = useState(false);
  const [externalSearch, setExternalSearch] = useState('');
  const [douyinPage, setDouyinPage] = useState<{ url: string; label: string }>();
  useEffect(() => {
    window.kilikiliDouyinSelected = (id, title) => {
      if (!/^[0-9]{10,25}$/.test(id)) return;
      const track = normalizeTrack({ url: `https://www.douyin.com/video/${id}`, title });
      if (!track) return;
      setProvider('douyin');
      setResults([track]);
      setCollection(undefined); setMoreResults(undefined);
      setSearched(true);
      setView('search');
    };
    return () => { delete window.kilikiliDouyinSelected; };
  }, []);
  const [showTrash, setShowTrash] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [savedPlayback, setSavedPlayback] = useState(() => portablePlayback(readPreference(playbackKey)));
  const savedPlaybackRef = useRef(savedPlayback);
  const playbackUpdatedAt = useRef<number>(readPreference(playbackKey)?.updatedAt || 0);
  const [track, setTrack] = useState(savedPlayback.playback?.track);
  const queue = savedPlayback.queue?.tracks ?? [];
  const [preferences, setPreferences] = useState(() => mobilePreferences(readPreference(preferencesKey)));
  const preferencesRef = useRef(preferences);
  const [localListening, setListening] = useState<ListeningSnapshot>();
  const [showStats, setShowStats] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [playing, setPlaying] = useState(false);
  const playbackRate = savedPlayback.rate;
  const [clock] = useState(createPlaybackClock);
  const [duration, setDuration] = useState(0);
  const playbackStarted = useRef(false);
  const playedUrl = useRef('');
  const unavailableTracks = useRef(new Set<string>());
  const lastPlaybackWrite = useRef(0);
  const listened = useRef({ at: 0, position: 0, ms: 0, played: false });
  const qqAccount = useQQMusicAccount(Boolean(window.KilikiliAndroid?.openQQMusicLogin));
  const qqRefresh = useRef<ReturnType<typeof createQQMusicRefresh> | null>(null);
  const [qqManagingAccount, setQQManagingAccount] = useState('');
  const sync = useMobileSync(window.KilikiliAndroid, {
    settings: () => ({
      values: portableSettings(preferencesRef.current),
      qqMusicRefreshExplicit: preferencesRef.current.qqMusicRefreshExplicit,
    }),
    applySettings: values => applyPreferences(mobilePreferences({ ...preferencesRef.current, ...values })),
    playback: () => savedPlaybackRef.current,
    playbackUpdatedAt: () => playbackUpdatedAt.current,
    applyPlayback(next, expected) {
      if (playbackStarted.current || !samePlayback(expected, savedPlaybackRef.current)) return false;
      savePlayback(next, false);
      setTrack(next.playback?.track);
      setDuration(next.playback?.track.duration || 0);
      clock.update(next.playback?.time || 0);
      return true;
    },
    applyLibrary: setLibrary,
    onSyncedLibrary(before, after) { void qqRefresh.current?.refreshReceived(before, after); },
    lookupQQMusic: qqAccount.readSourcePlaylist,
    guardQQMusicAccount: qqAccount.guardSourceSnapshot,
  });
  const qqPreferences = sync.qqMusicPreferences(qqAccount.account);
  const orderedQQPlaylists = sortNeteaseCollections(qqAccount.items, qqPreferences.order);
  const visibleQQIds = new Set(qqPreferences.selected ?? orderedQQPlaylists.map(list => list.id));
  const visibleQQPlaylists = orderedQQPlaylists.filter(list => visibleQQIds.has(list.id));
  const managingQQPlaylists = Boolean(qqAccount.account && qqManagingAccount === qqAccount.account);

  function saveQQPreference(field: 'qqMusicVisibility' | 'qqMusicOrder', ids: string[]) {
    try { sync.saveQQMusicPreference(field, qqAccount.account, ids); }
    catch (error) { setNotice(error instanceof Error ? error.message : '无法保存 QQ 音乐歌单设置'); }
  }

  function moveQQPlaylist(index: number, direction: -1 | 1) {
    const from = orderedQQPlaylists[index], target = orderedQQPlaylists[index + direction];
    if (!from || !target) return;
    const order = moveNeteaseCollection(qqPreferences.order, orderedQQPlaylists.map(list => list.id), from.id, target.id, direction === 1);
    saveQQPreference('qqMusicOrder', order);
  }
  async function refreshSelectedQQPlaylist(id: string, read: () => Promise<AccountPlaylist | null>) {
    let attempted = false;
    const syncSelection = qqRefresh.current?.refreshVisibleAccountPlaylist(id, () => {
      attempted = true;
      return read();
    });
    if (syncSelection) {
      await syncSelection.catch(() => null);
      if (attempted) return;
    }
    return read();
  }
  const syncSoon = useRef(sync.soon);
  syncSoon.current = sync.soon;
  const syncPlaylists = useRef(sync.categories.playlists);
  syncPlaylists.current = sync.categories.playlists;
  const refreshQQAccount = qqAccount.refresh;
  const readQQSource = qqAccount.readSourcePlaylist;
  const isQQAccountPlaylist = qqAccount.isAccountPlaylist;
  const guardQQSourceSnapshot = qqAccount.guardSourceSnapshot;
  const addRefreshedQQCollection = sync.sourceBindings.addRefreshedQQCollection;
  const loadBoundQQMusicSourceIds = sync.sourceBindings.loadBoundQQMusicSourceIds;
  const readQQMusicSourcePlaylist = useCallback(async (id: string, shouldContinue?: () => boolean, guardBinding = true) => {
    const result = await readQQSource(id, shouldContinue, guardBinding);
    if (!result || result.id !== 'qqmusic-' + id || result.isCurrent?.() === false) throw new Error('无法读取 QQ 音乐歌单');
    return result;
  }, [readQQSource]);
  const publishQQBindingSource = useCallback((id: string, result: Playlist & { isCurrent?: () => boolean }) => {
    const { isCurrent = guardQQSourceSnapshot(), ...playlist } = result;
    addRefreshedQQCollection({ ...playlist, id }, isCurrent);
  }, [addRefreshedQQCollection, guardQQSourceSnapshot]);
  const qqPreview = useMemo(() => createQQMusicPreviewRefresh(readQQMusicSourcePlaylist, (result, sourceId) => {
    setCollection({ id: result.id, name: result.name });
    setResults(result.tracks);
    publishQQBindingSource(sourceId, result);
  }, sourceId => {
    setCollection(previous => previous?.id === 'qqmusic-' + sourceId && !previous.refreshFailed
      ? { ...previous, refreshFailed: true } : previous);
  }), [readQQMusicSourcePlaylist, publishQQBindingSource]);
  useEffect(() => {
    const refresh = createQQMusicRefresh({
      loadLibrary: readLibrary,
      refreshAccount: (shouldContinue, onPlaylist, sourceIds, onDirectoryReady, scanUnopened) =>
        refreshQQAccount(shouldContinue, onPlaylist, undefined, sourceIds, onDirectoryReady, scanUnopened),
      isAccountPlaylist: isQQAccountPlaylist,
      refreshPreview: qqPreview.refresh,
      onSourceRefreshed: publishQQBindingSource,
      onFollowedRefresh(id, failed) {
        setQQFollowedFailures(previous => updateFollowedQQMusicFailures(previous, id, failed));
      },
      loadBoundSourceIds: loadBoundQQMusicSourceIds,
      guardSourceSnapshot: guardQQSourceSnapshot,
      async lookup(url, shouldContinue) {
        const link = qqMusicLink(url);
        const result = link?.type === 'playlist' && await readQQSource(link.id, shouldContinue, true);
        if (!result) throw new Error('无法读取 QQ 音乐歌单');
        return result;
      },
      async updateLibrary(change) {
        let changed = false;
        const after = await updateLibrary(current => {
          const after = change(current);
          changed = after !== current;
          return after;
        });
        if (changed) {
          setLibrary(after);
          if (syncPlaylists.current) syncSoon.current();
        }
      },
    });
    qqRefresh.current = refresh;
    const refreshQQPlaylists = () => refresh.requestRefresh();
    const refreshIfVisible = () => { if (!document.hidden) refresh.refreshIfDue(); };
    window.addEventListener('kilikiliqqaccountchange', refreshQQPlaylists);
    window.addEventListener('kilikiliqqbrowseclosed', refreshQQPlaylists);
    window.addEventListener('kilikiliappresume', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      window.removeEventListener('kilikiliqqaccountchange', refreshQQPlaylists);
      window.removeEventListener('kilikiliqqbrowseclosed', refreshQQPlaylists);
      window.removeEventListener('kilikiliappresume', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
      qqRefresh.current = null;
      void refresh.dispose();
    };
  }, [refreshQQAccount, readQQSource, isQQAccountPlaylist, qqPreview, publishQQBindingSource, guardQQSourceSnapshot, loadBoundQQMusicSourceIds]);
  useEffect(() => {
    qqRefresh.current?.setMinutes(window.KilikiliAndroid ? preferences.qqMusicRefreshMinutes : 0);
  }, [preferences.qqMusicRefreshMinutes]);
  const [listening, setListeningView] = useState(() => listeningView(undefined, []));
  const [clientId, setClientId] = useState(sync.status.clientId ?? '');
  const [appName, setAppName] = useState(sync.status.appName ?? '');
  const [more, setMore] = useState(false);
  const [trimOpen, setTrimOpen] = useState(false);
  const trimAlias = track?.aliases?.find(url => Boolean(sync.trims[url]));
  const trim = track ? sync.trims[track.url] ?? (trimAlias ? sync.trims[trimAlias] : undefined) : undefined;
  const trimRange = songTrimRange(trim, duration);
  const trimStart = trimRange?.start ?? 0;
  const trimEnd = trimRange?.end ?? duration;
  const trimBinding = useRef<ReturnType<typeof bindSongTrim> | null>(null);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [playError, setPlayError] = useState('');
  const [readingDouyin, setReadingDouyin] = useState(false);
  const [lyrics, setLyrics] = useState<Lyrics>(emptyLyrics);
  const audio = useRef<HTMLAudioElement>(null);
  const mediaRequest = useRef(0);
  const importInput = useRef<HTMLInputElement>(null);
  const onlineQQPlaylist = qqLibrary && Boolean(qqAccount.selectedId);
  const accountQQPlaylist = onlineQQPlaylist ? qqAccount.playlist : undefined;
  const onlineQQCover = onlineQQPlaylist ? qqAccount.items.find(item => item.id === qqAccount.selectedId)?.cover : undefined;
  const playlist = accountQQPlaylist ?? library.playlists.find(list => list.id === playlistId) ?? library.playlists[0];
  const visibleLocalPlaylist = view === 'library' && libraryReady && !qqLibrary && !showHistory && !showStats ? playlist.id : undefined;
  const { refreshOpenedPlaylist } = sync.sourceBindings;
  useEffect(() => {
    refreshOpenedPlaylist(visibleLocalPlaylist);
  }, [refreshOpenedPlaylist, visibleLocalPlaylist]);
  const localLists = library.playlists.filter(list => !qqMusicPlaylistId(list.id));
  const qqLists = library.playlists.filter(list => qqMusicPlaylistId(list.id));
  const hasQQBindings = sync.sourceBindings.items.some(binding => binding.provider === 'qqmusic');
  const followedAccountPlaylist = qqLists.find(list => list.id === accountQQPlaylist?.id);
  const followedSearchPlaylist = qqLists.find(list => list.id === collection?.id);
  const visibleFollowedQQPlaylist = view === 'search' && !loading ? followedSearchPlaylist?.id
    : view === 'library' && qqLibrary && !onlineQQPlaylist && !showHistory && !showStats && qqMusicPlaylistId(playlist.id) ? playlist.id : undefined;
  useEffect(() => {
    if (visibleFollowedQQPlaylist) void qqRefresh.current?.refreshVisible(visibleFollowedQQPlaylist).catch(() => {});
  }, [visibleFollowedQQPlaylist]);
  const qqPreviewId = view === 'search' && !loading && !followedSearchPlaylist ? qqMusicPlaylistId(collection?.id) : '';
  const failedQQPreview = Boolean(qqPreviewId && (collection?.partial || collection?.unavailable || collection?.refreshFailed));
  useLayoutEffect(() => {
    qqPreview.select(qqPreviewId);
    return () => qqPreview.select(undefined);
  }, [qqPreview, qqPreviewId]);
  useEffect(() => {
    if (failedQQPreview) qqRefresh.current?.retryVisiblePreview();
  }, [qqPreviewId, failedQQPreview]);
  const failedQQAccountRead = Boolean(qqAccount.directoryError ||
    (view === 'library' && onlineQQPlaylist && !qqAccount.playlistLoading && qqAccount.playlistError));
  const failedQQRead = failedQQAccountRead ? (failedQQPreview ? 'both' : 'account') : failedQQPreview ? 'preview' : undefined;
  useEffect(() => onNetworkRecovery(() => {
    qqRefresh.current?.retryAfterReconnect(failedQQRead);
  }), [failedQQRead]);
  const searchTracksToShow = followedSearchPlaylist?.tracks ?? results;
  const targetList = localLists.find(list => list.id === playlistId) ?? localLists[0];

  function savePlayback(value: PortablePlayback, local = true) {
    if (local && !samePlayback(value, savedPlaybackRef.current)) playbackUpdatedAt.current = Date.now();
    savedPlaybackRef.current = value;
    setSavedPlayback(value);
    try { localStorage.setItem(playbackKey, JSON.stringify({ ...value, updatedAt: playbackUpdatedAt.current })); }
    catch { setNotice('无法保存播放状态，请检查可用空间。'); }
  }

  function applyPreferences(value: typeof preferences) {
    if (value.qqMusicRefreshMinutes) value = { ...value, qqMusicLastRefreshMinutes: value.qqMusicRefreshMinutes };
    setPreferences(value);
    preferencesRef.current = value;
    localStorage.setItem(preferencesKey, JSON.stringify(value));
    qqRefresh.current?.setMinutes(window.KilikiliAndroid ? value.qqMusicRefreshMinutes : 0);
  }

  function setQQMusicRefreshMinutes(minutes: number) {
    applyPreferences({ ...preferencesRef.current, qqMusicRefreshMinutes: minutes, qqMusicRefreshExplicit: true });
    sync.soon();
  }

  function flushListening() {
    const sample = listened.current;
    if (!track || sample.ms < 250 && sample.played) return;
    if (sample.ms <= 0) return;
    const origin = savedPlaybackRef.current.queue;
    const from = origin?.origins?.[track.url] ?? origin?.playlistOrigin ?? null;
    const ms = Math.round(sample.ms);
    const play = !sample.played;
    sample.ms = 0;
    sample.played = true;
    void recordListening(track, from, ms, play, Date.now()).then(value => {
      if (value) setListening(previous => !previous || previous.revision < value.revision ? value : previous);
    }).catch(() => setNotice('无法保存听歌统计，请检查可用空间。'));
  }

  useEffect(() => {
    void readListening().then(value => setListening(previous => previous ?? value)).catch(() => {});
    clock.update(savedPlaybackRef.current.playback?.time || 0);
    setDuration(savedPlaybackRef.current.playback?.track.duration || 0);
  }, [clock]);

  useEffect(() => {
    setListeningView(listeningView(localListening, sync.peers));
  }, [localListening, sync.peers]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = preferences.theme || 'dark';
    root.style.fontSize = (100 * preferences.fontScale) + '%';
    root.style.fontFamily = fontStack(preferences.fontFamily);
    root.style.setProperty('--font-scale', String(preferences.fontScale));
  }, [preferences]);

  async function changeLibrary(change: (current: MusicLibrary) => MusicLibrary) {
    try {
      setLibrary(await updateLibrary(change));
      if (sync.categories.playlists) sync.soon();
      return true;
    } catch {
      setNotice('歌单无法保存，请检查备份格式或设备剩余空间。');
      return false;
    }
  }

  useEffect(() => {
    let active = true;
    void readLibrary().then(value => {
      if (!active) return;
      setLibrary(value);
      setLibraryReady(true);
    }).catch(() => { if (active) setNotice('无法读取本机歌单，请重新打开应用。'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    setLyrics(emptyLyrics);
    if (!track) return;
    let active = true;
    void lyricsFor(track).then(value => { if (active) setLyrics(value); }).catch(() => {});
    return () => { active = false; };
  }, [track]);

  useEffect(() => {
    const closePlayer = () => { setTrimOpen(false); setMore(false); setPlayerOpen(false); };
    window.addEventListener('popstate', closePlayer);
    return () => window.removeEventListener('popstate', closePlayer);
  }, []);

  function showPlayer() {
    if (!playerOpen) window.history.pushState({ player: true }, '');
    setPlayerOpen(true);
  }

  function startTrack(item: VideoTrack, items: VideoTrack[], origin?: PlaylistOrigin | null, resume = 0, preparedQueue?: ListeningQueue) {
    const element = audio.current;
    if (!element) return;
    const request = ++mediaRequest.current;
    if (origin !== undefined || resume > 0) unavailableTracks.current.clear();
    flushListening();
    listened.current = { at: 0, position: resume, ms: 0, played: false };
    playbackStarted.current = true;
    const previous = savedPlaybackRef.current;
    const index = items.findIndex(track => track.url === item.url);
    const shuffle = previous.playMode === 'shuffle';
    const samePlaylist = shuffle && origin && previous.queue?.playlistId === origin.id &&
      items.some(item => item.url === previous.queue?.tracks[previous.queue.index]?.url);
    const existing = previous.queue?.tracks === items ? previous.queue
      : samePlaylist && previous.queue ? replaceQueueTracks(previous.queue, items) : null;
    const nextQueue = preparedQueue ?? (existing
      ? { ...selectQueueTrack(existing, index, shuffle), past: queuePastAfterSelection(existing, index, playedUrl.current) }
      : { playlistId: origin?.id ?? 'queue', playlistOrigin: origin ?? null, tracks: items, index, past: [] });
    savePlayback(portablePlayback({ ...previous, queue: nextQueue, playback: { track: item, time: resume } }));
    if (sync.categories.playback) sync.soon();
    trimBinding.current?.dispose();
    trimBinding.current = null;
    setTrimOpen(false);
    setMore(false);
    setTrack(item);
    clock.update(resume);
    setDuration(0);
    setPlayError('');
    const douyin = Boolean(canonicalDouyinUrl(item.url));
    setReadingDouyin(douyin);
    const play = () => {
      element.src = mediaUrl(item);
      if (resume > 0) element.currentTime = resume;
      element.playbackRate = savedPlaybackRef.current.rate;
      void element.play().catch(error => {
        if (request === mediaRequest.current && error.name !== 'AbortError' && !element.error) handleUnavailable();
      });
    };
    if (douyin) {
      element.pause();
      element.removeAttribute('src');
      element.load();
      void prepareDouyinMedia(item).then(available => {
        if (request !== mediaRequest.current) return;
        setReadingDouyin(false);
        if (available === 'available') play();
        else handleUnavailable(available === 'missing');
      });
    } else play();
  }

  function skip(direction: 1 | -1, automatic = false) {
    const state = savedPlaybackRef.current;
    if (!state.queue) return;
    const next = advanceListeningQueue(state.queue, state.playMode, {
      direction, automatic, shufflePrevious: preferences.shufflePrevious, playedUrl: playedUrl.current,
      useHistoryOutsideShuffle: false,
    });
    if (next) {
      if (!automatic) unavailableTracks.current.clear();
      startTrack(next.tracks[next.index], next.tracks, undefined, 0, next);
    }
  }

  useLayoutEffect(() => {
    const element = audio.current;
    if (!element?.getAttribute('src') || !track || !trimRange) return;
    const binding = bindSongTrim(element, trimRange, () => { setPlaying(false); skip(1, true); });
    trimBinding.current = binding;
    clock.update(element.currentTime);
    return () => {
      binding.dispose();
      if (trimBinding.current === binding) trimBinding.current = null;
    };
  }, [track, trimStart, trimEnd, Boolean(trimRange), playing, clock]);

  function handleUnavailable(confirmedMissing = false) {
    setPlaying(false);
    const state = savedPlaybackRef.current;
    const isDouyin = Boolean(canonicalDouyinUrl(state.playback?.track.url));
    setPlayError(confirmedMissing ? '抖音显示该视频已不存在。'
      : state.playback?.track.kind === 'qqmusic' ? 'QQ 音乐暂未提供可播放音源，可打开来源查看。'
      : '音频暂不可播放，可打开来源查看。');
    if (isDouyin && !confirmedMissing) return;
    if (!preferences.skipUnavailable || !state.queue || !state.playback) return;
    const failed = unavailableTracks.current;
    failed.add(state.playback.track.url);
    const index = nextAfterUnavailable(state.queue, state.playMode, failed);
    const next = state.queue.tracks[index];
    if (next) {
      const scheduled = next.url === state.queue.nextUrl;
      const target = selectQueueTrack(state.queue, index, state.playMode === 'shuffle', !scheduled);
      startTrack(next, target.tracks, undefined, 0, { ...target,
        nextUrl: scheduled || failed.has(state.queue.nextUrl ?? '') ? undefined : state.queue.nextUrl });
    }
  }

  function togglePlayback() {
    if (!track || !audio.current || readingDouyin) return;
    if (playError || !audio.current.getAttribute('src')) {
      unavailableTracks.current.clear();
      startTrack(track, queue, undefined, savedPlaybackRef.current.playback?.time);
    }
    else if (audio.current.paused) void audio.current.play().catch(() => setPlayError('音频暂不可播放，可打开来源查看。'));
    else audio.current.pause();
  }

  function changePlaybackRate(rate: number) {
    if (!audio.current) return;
    audio.current.preservesPitch = true;
    audio.current.defaultPlaybackRate = rate;
    audio.current.playbackRate = rate;
    savePlayback({ ...savedPlaybackRef.current, rate });
    if (sync.categories.playback) sync.soon();
  }

  function openSourcePage(url: string) {
    const bridge = window.KilikiliAndroid;
    if (isDouyinUrl(url) && bridge?.browseDouyin) bridge.browseDouyin(url);
    else if (bridge) bridge.openSource(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  }

  function seek(seconds: number) {
    if (!audio.current || !duration) return;
    if (!audio.current.getAttribute('src') && track) {
      clock.update(seconds);
      savePlayback({ ...savedPlaybackRef.current, playback: { track, time: seconds } });
      return;
    }
    audio.current.currentTime = Math.max(trimStart, Math.min(seconds, trimEnd));
    clock.update(audio.current.currentTime);
  }

  async function search(input: string, keepQQPreview = false) {
    input = input.trim();
    if (!input || loading) return;
    setLoading(true);
    setFailedQQLink(undefined);
    setSearched(false);
    setExternalSearch('');
    setDouyinPage(undefined);
    if (!keepQQPreview) {
      setResults([]);
      setCollection(undefined);
    }
    setMoreResults(undefined);
    let linkedQQPlaylistId = '';
    try {
      const share = douyinShareUrl(input);
      const directVideo = canonicalTrackUrl(input);
      const resolveShortLink = share && new URL(share).hostname === 'v.douyin.com' && window.KilikiliAndroid;
      const qq = await readQQLink(input);
      let lookupInput = input;
      if (qq?.type === 'playlist') {
        const id = 'qqmusic-' + qq.id;
        const followed = qqLists.some(list => list.id === id);
        if ((!followed || !qqPreferences.selected || qqPreferences.selected.includes(qq.id)) &&
            await qqAccount.openLinkedPlaylist(qq.id, refreshSelectedQQPlaylist)) {
          setProvider('qqmusic');
          setQQLibrary(true); setAddingList(false); setShowHistory(false); setShowStats(false); setView('library');
          return;
        }
        if (followed) {
          openFollowedQQPlaylist(id);
          setProvider('qqmusic');
          return;
        }
        linkedQQPlaylistId = qq.id;
        setProvider('qqmusic');
      } else if (qq?.type === 'song') {
        lookupInput = qqMusicSongUrl(qq.id);
      }
      if (!qq && share) {
        const url = douyinSourceUrl(input);
        setProvider('douyin');
        setDouyinPage({ url, label: '打开抖音页面' });
        if (!directVideo && !resolveShortLink) {
          window.KilikiliAndroid?.browseDouyin?.(url);
          return;
        }
      }
      if (!qq && !share && !directVideo && provider === 'douyin') {
        setDouyinPage({ url: douyinSourceUrl(input), label: '打开抖音搜索' });
      }
      let result: Awaited<ReturnType<typeof searchTracks>>;
      if (linkedQQPlaylistId) {
        const linked = await readQQMusicSourcePlaylist(linkedQQPlaylistId, undefined, keepQQPreview);
        if (keepQQPreview && !linked.partial) publishQQBindingSource(linkedQQPlaylistId, linked);
        result = { tracks: linked.tracks, collection: { id: linked.id, name: linked.name }, partial: linked.partial };
      } else result = await searchTracks(lookupInput, provider);
      if (qq) setProvider('qqmusic');
      if (keepQQPreview && result.partial && collection && !collection.partial && !collection.unavailable) {
        setCollection({ ...collection, refreshFailed: true });
        setNotice('QQ 音乐未完整返回歌单，请稍后重试');
        return;
      }
      setResults(result.tracks);
      if (result.collection) setCollection({ ...result.collection, partial: result.partial });
      if (result.hasMore) setMoreResults({ query: input, page: 2 });
      setSearched(true);
    } catch (error) {
      const message = error instanceof Error ? error.message : '搜索失败，请稍后重试。';
      if (linkedQQPlaylistId && !keepQQPreview) {
        setCollection({ id: 'qqmusic-' + linkedQQPlaylistId, name: 'QQ 音乐歌单', unavailable: true });
      }
      if (linkedQQPlaylistId && keepQQPreview) {
        setCollection(previous => previous?.id === 'qqmusic-' + linkedQQPlaylistId ? { ...previous, refreshFailed: true } : previous);
      }
      if (provider === 'bilibili' && !douyinShareUrl(input) && !/^https:\/\//i.test(input)) setExternalSearch(input);
      if (qqMusicLink(input) && !keepQQPreview) setFailedQQLink({ input, error: message });
      else setNotice(message);
    }
    finally { setLoading(false); }
  }

  async function loadMoreSearchResults() {
    if (loading || !moreResults) return;
    setLoading(true);
    try {
      const result = await searchTracks(moreResults.query, 'qqmusic', moreResults.page);
      setResults(previous => insertUniqueTracks(previous, result.tracks, { atStart: false }).tracks);
      setMoreResults(result.hasMore ? { ...moreResults, page: moreResults.page + 1 } : undefined);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '加载歌曲失败，请重试。');
    } finally { setLoading(false); }
  }

  async function addList(event: FormEvent) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    const id = crypto.randomUUID();
    if (!await changeLibrary(current => ({ ...current, playlists: [...current.playlists, { id, name, tracks: [] }] }))) return;
    setPlaylistId(id);
    setNewName('');
    setAddingList(false);
  }

  async function saveTrack(item: VideoTrack) {
    if (targetList.tracks.some(entry => entry.url === item.url)) {
      setNotice('歌曲已在「' + targetList.name + '」中。');
      return;
    }
    if (await changeLibrary(current => addPlaylistTracks(current, targetList.id, [item]).library)) setNotice('已加入「' + targetList.name + '」。');
  }

  async function followQQPlaylist(id: string, expectedAccount?: string) {
    const sourceId = qqMusicPlaylistId(id);
    if (!libraryReady || qqBusy || !sourceId) return;
    setQQBusy(true);
    try {
      const accountIsCurrent = guardQQSourceSnapshot(expectedAccount);
      if (!accountIsCurrent()) throw new Error('QQ 音乐账号已变化，请重新打开歌单');
      const source = await readQQMusicSourcePlaylist(sourceId, accountIsCurrent);
      if (source.partial) throw new Error('QQ 音乐歌单未完整读取，请刷新后再关注');
      setLibrary(await updateLibrary(current => {
        if (!accountIsCurrent() || source.isCurrent?.() === false) {
          throw new Error('QQ 音乐账号或歌单已变化，请重新打开歌单');
        }
        if (current.playlists.some(playlist => playlist.id === id)) return current;
        return saveQQMusicPlaylist(current, source);
      }));
      if (sync.categories.playlists) sync.soon();
      openFollowedQQPlaylist(id);
    } catch (error) { setNotice(error instanceof Error ? error.message : '关注失败，请重试。'); }
    finally { setQQBusy(false); }
  }

  async function importQQPlaylist(id: string) {
    const sourceId = qqMusicPlaylistId(id);
    if (!libraryReady || qqImporting || !sourceId) return;
    setQQImporting(true);
    try {
      const source = await qqAccount.readSourcePlaylist(sourceId, undefined, true);
      if (!source) throw new Error('无法读取 QQ 音乐歌单');
      if (source.id !== id) throw new Error('QQ 音乐返回了其他歌单，请重新选择');
      setLibrary(await updateLibrary(current => {
        if (source.isCurrent?.() === false) throw new Error('QQ 音乐账号或歌单已变化，请重试导入');
        return importQQMusicCollection(current, source);
      }));
      if (sync.categories.playlists) sync.soon();
      setNotice('已导入到我的歌单');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '无法导入 QQ 音乐歌单，请重试。');
    } finally { setQQImporting(false); }
  }

  function bindQQPlaylist(playlist: Pick<Playlist, 'id' | 'name'>, account?: string) {
    const id = qqMusicPlaylistId(playlist.id);
    if (id && libraryReady) setQQBindingSource({ id, name: playlist.name, account });
  }

  function openFollowedQQPlaylist(id: string) {
    qqAccount.closePlaylist();
    setPlaylistId(id); setQQLibrary(true); setShowHistory(false); setShowStats(false); setView('library');
  }

  async function refreshQQPlaylist(id: string) {
    if (!qqRefresh.current || qqBusy) return;
    setQQBusy(true);
    try {
      const { partial, conflict, stale } = await qqRefresh.current.refresh(id);
      if (stale) setNotice('刷新期间 QQ 音乐账号已变化，请重试。');
      else if (conflict) setNotice('刷新期间歌单已更新，已保留最新内容。');
      else setNotice(partial ? '平台只返回了部分歌曲，原有歌曲已保留。' : '歌单已刷新。');
    } catch (error) { setNotice(error instanceof Error ? error.message : '刷新失败，请重试。'); }
    finally { setQQBusy(false); }
  }

  async function refreshQQAccountPlaylists(playlistId?: string) {
    if (qqAccountRefreshing) return;
    const refresh = qqRefresh.current;
    if (!refresh) return;
    setQQAccountRefreshing(playlistId ?? 'all');
    try {
      if (playlistId) {
        let snapshot: { playlist: Playlist; isCurrent: () => boolean } | undefined;
        let conflict = false;
        const refreshed = await refresh.syncAccount(onPlaylist => qqAccount.refresh(() => true, result => {
          if (qqMusicPlaylistId(result.id) !== playlistId) return;
          const isCurrent = result.isCurrent ?? guardQQSourceSnapshot();
          onPlaylist(result, isCurrent);
          snapshot = { playlist: result, isCurrent };
        }, playlistId), { ids: [playlistId], onConflict: () => { conflict = true; } });
        const complete = refreshed && !conflict && snapshot?.isCurrent();
        if (complete && snapshot) addRefreshedQQCollection({ ...snapshot.playlist, id: playlistId }, snapshot.isCurrent);
        setNotice(complete ? '歌单已刷新。' : '未能完整刷新这张歌单，请重试。');
      } else {
        const complete = await refresh.syncAll(sync.sourceBindings.syncQQMusicBindings);
        setNotice(complete ? 'QQ 音乐歌单已同步。' : '部分 QQ 音乐歌单未能完整同步，请重试。');
      }
    } catch (error) { setNotice(error instanceof Error ? error.message : 'QQ 音乐歌单刷新失败，请重试。'); }
    finally { setQQAccountRefreshing(''); }
  }

  async function readBackup(file?: File) {
    if (!file) return;
    try {
      if (file.size > maxBackupSize) throw new Error();
      const incoming = JSON.parse(await file.text());
      if (await changeLibrary(current => importLibrary(current, incoming))) setNotice('歌单已合并。');
    } catch { setNotice('无法读取歌单备份，请选择 kilikili 导出的 JSON 文件。'); }
  }

  function exportBackup() {
    const json = JSON.stringify(libraryBackup(library), null, 2);
    if (new Blob([json]).size > maxBackupSize) {
      setNotice('歌单备份超过 32 MB，请先整理歌单。');
      return;
    }
    if (window.KilikiliAndroid) {
      window.KilikiliAndroid.exportBackup(json);
      return;
    }
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'kilikili-playlists.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function renderTracks(items: VideoTrack[], fromSearch: boolean) {
    return <ul className="track-list">{items.map(item =>
      <li key={item.url} className={item.url === track?.url ? 'selected-track' : ''}>
        <button className="track-main" onClick={() => startTrack(item, items, fromSearch || showHistory ? null : normalizePlaylistOrigin(playlist))}>
          <Cover key={item.cover} track={item} />
          <span className="track-meta"><strong>{item.title}</strong><small>{item.artist || (item.kind === 'qqmusic' ? 'QQ 音乐' : item.kind === 'netease' ? '网易云' : canonicalDouyinUrl(item.url) ? '抖音' : 'B站')}</small></span>
        </button>
        {fromSearch || (!showHistory && qqMusicPlaylistId(playlist.id))
          ? <button className="icon-button" aria-label={'添加 ' + item.title} disabled={!libraryReady} onClick={() => void saveTrack(item)}><Plus /></button>
          : <button className="icon-button remove" aria-label={'移除 ' + item.title} onClick={async () => {
            if (await changeLibrary(current => trashTracks(current, playlist.id, [item.url]))) setNotice('已移至回收站。');
          }}><Trash2 /></button>}
      </li>)}</ul>;
  }

  return <div className="app">
    <header className="topbar"><span className="mark"><AudioLines size={20} /></span><strong>kilikili</strong></header>
    <main className="content">
      {view === 'library' && <section>
        <div className="section-head"><h1>{qqLibrary ? 'QQ 音乐歌单' : '我的歌单'}</h1>
          <button className="icon-button elevated" aria-label={qqLibrary ? '查找 QQ 音乐歌单' : '新建歌单'} disabled={!libraryReady} onClick={() => {
            if (!qqLibrary) setAddingList(!addingList);
            else { setProvider('qqmusic'); setCollection(undefined); setMoreResults(undefined); setResults([]); setSearched(false); setExternalSearch(''); setDouyinPage(undefined); setView('search'); }
          }}><Plus /></button></div>
        <div className="playlist-tabs" aria-label="歌单来源">
          <button className={!qqLibrary ? 'active' : ''} aria-pressed={!qqLibrary}
            onClick={() => { setQQLibrary(false); setPlaylistId(targetList.id); }}>我的歌单</button>
          <button className={qqLibrary ? 'active' : ''} aria-pressed={qqLibrary}
            onClick={() => { setQQLibrary(true); setAddingList(false); setShowHistory(false); setShowStats(false); setPlaylistId(qqLists[0]?.id ?? 'favorites'); }}>QQ 音乐</button>
        </div>
        {addingList && <form className="inline-form" onSubmit={addList}><input autoFocus aria-label="歌单名称" placeholder="歌单名称" maxLength={80} value={newName} onChange={event => setNewName(event.target.value)} /><button className="primary">创建</button></form>}
        {qqLibrary && qqAccount.available && <div className="qq-account-playlists">
          <div className="section-head"><h2>QQ 音乐账号歌单</h2><div className="qq-account-actions">
            <button className="text-button" onClick={() => window.KilikiliAndroid?.openQQMusicLogin?.()}>{qqAccount.account ? '管理账号' : '登录 QQ 音乐'}</button>
            {qqAccount.account && window.KilikiliAndroid?.logoutQQMusic && <button className="text-button"
              onClick={() => window.KilikiliAndroid?.logoutQQMusic?.()}>退出登录</button>}
            {(qqAccount.account || qqLists.length > 0 || hasQQBindings) && <button className="text-button" disabled={!libraryReady || qqAccount.directoryLoading || Boolean(qqAccountRefreshing)}
              aria-busy={qqAccountRefreshing === 'all'} onClick={() => void refreshQQAccountPlaylists()}>
              {qqAccountRefreshing === 'all' ? '正在同步' : '同步歌单'}
            </button>}
            {qqAccount.account && qqAccount.items.length > 0 && <button className="text-button" aria-expanded={managingQQPlaylists}
              aria-controls="qq-playlist-preferences" onClick={() => setQQManagingAccount(managingQQPlaylists ? '' : qqAccount.account)}>
              {managingQQPlaylists ? '完成' : '管理显示与排序'}
            </button>}
          </div></div>
          {qqAccount.directoryLoading && !qqAccount.items.length && <p className="empty" role="status">正在读取账号歌单…</p>}
          {qqAccount.directoryError && <p className="source-binding-error" role="alert">{qqAccount.directoryError}</p>}
          {managingQQPlaylists && <ul className="qq-playlist-preferences settings-box" id="qq-playlist-preferences" aria-label="QQ 音乐歌单显示与排序">
            {orderedQQPlaylists.map((list, index) => <li key={list.id}>
              <label><input type="checkbox" checked={visibleQQIds.has(list.id)} onChange={event => {
                if (event.target.checked) visibleQQIds.add(list.id); else visibleQQIds.delete(list.id);
                saveQQPreference('qqMusicVisibility', [...visibleQQIds]);
              }} /><span>{list.name}</span></label>
              <button type="button" className="icon-button" aria-label={`上移 ${list.name}`} disabled={index === 0}
                onClick={() => moveQQPlaylist(index, -1)}><ArrowUp size={17} /></button>
              <button type="button" className="icon-button" aria-label={`下移 ${list.name}`} disabled={index === orderedQQPlaylists.length - 1}
                onClick={() => moveQQPlaylist(index, 1)}><ArrowDown size={17} /></button>
            </li>)}
          </ul>}
          {qqAccount.items.length > 0 && !visibleQQPlaylists.length && <p className="empty">未选择显示的账号歌单</p>}
          {visibleQQPlaylists.length > 0 && <div className="playlist-tabs" aria-label="QQ 音乐账号歌单">
            {visibleQQPlaylists.map(list => <button key={list.id} className={qqAccount.selectedId === list.id ? 'active' : ''}
              aria-pressed={qqAccount.selectedId === list.id} onClick={() => qqAccount.select(list.id, refreshSelectedQQPlaylist)}>{list.name}</button>)}
          </div>}
        </div>}
        <div className="playlist-tabs" aria-label="歌单">
          {!qqLibrary && <>
            <button className={showHistory ? 'active' : ''} onClick={() => { setShowHistory(true); setShowStats(false); }}>历史播放</button>
            <button className={showStats ? 'active' : ''} onClick={() => { setShowStats(!showStats); setShowHistory(false); }}>听歌统计</button>
          </>}
          {(qqLibrary ? qqLists : localLists).map(list => <button key={list.id} className={!onlineQQPlaylist && list.id === playlist.id && !showHistory && !showStats ? 'active' : ''} onClick={() => { qqAccount.closePlaylist(); setPlaylistId(list.id); setShowHistory(false); setShowStats(false); }}>{list.name}</button>)}
        </div>
        {onlineQQPlaylist && <div className="playlist-tabs" aria-label="QQ 音乐歌单操作">
          <button disabled={qqAccount.directoryLoading || qqAccount.playlistLoading || Boolean(qqAccountRefreshing)}
            aria-busy={qqAccountRefreshing === qqAccount.selectedId}
            onClick={() => void refreshQQAccountPlaylists(qqAccount.selectedId)}>
            {qqAccountRefreshing === qqAccount.selectedId ? '正在刷新' : '刷新歌单'}
          </button>
          {followedAccountPlaylist
            ? <button onClick={() => openFollowedQQPlaylist(followedAccountPlaylist.id)}>打开已关注歌单</button>
            : accountQQPlaylist && <button disabled={!libraryReady || qqBusy || qqAccount.playlistLoading ||
              Boolean(qqAccount.playlistError || qqAccountRefreshing)}
              onClick={() => void followQQPlaylist(accountQQPlaylist.id, qqAccount.account)}>关注歌单</button>}
          {accountQQPlaylist && <button disabled={!libraryReady || qqImporting || qqAccount.playlistLoading ||
            Boolean(qqAccount.playlistError || qqAccountRefreshing)} onClick={() => void importQQPlaylist(accountQQPlaylist.id)}>
            {qqImporting ? '正在导入' : '导入到我的歌单'}
          </button>}
          {accountQQPlaylist && <button disabled={!libraryReady || qqAccount.playlistLoading}
            onClick={() => bindQQPlaylist(accountQQPlaylist, qqAccount.account)}>绑定到本地歌单</button>}
        </div>}
        {onlineQQPlaylist && qqAccount.playlistError && <p className="source-binding-error" role="alert">{qqAccount.playlistError}</p>}
        {visibleFollowedQQPlaylist && view === 'library' && qqFollowedFailures.has(visibleFollowedQQPlaylist) &&
          <p className="source-binding-error" role="status">{followedQQMusicRefreshError}</p>}
        {onlineQQPlaylist && !qqAccount.playlist ? (qqAccount.playlistLoading && <p className="empty" role="status">正在读取歌单…</p>)
          : qqLibrary && !onlineQQPlaylist && !qqLists.length ? <p className="empty">在搜索页粘贴公开歌单链接即可关注</p>
          : showHistory ? (listening.history.length ? renderTracks(listening.history, false) : <p className="empty">还没有播放记录</p>)
          : showStats ? <div className="listening-summary">{(['tracks', 'playlists'] as const).map(kind => <section key={kind}>
            <h2>{kind === 'tracks' ? '歌曲' : '歌单'}</h2>
            <ul>{Object.entries(listening[kind]).sort(([, a], [, b]) => b.ms - a.ms).map(([id, row]) =>
              <li key={id}><strong>{row.name}</strong><small>{row.plays} 次 · {formatTime(row.ms / 1000)}</small></li>)}</ul>
          </section>)}</div> : <><div className="playlist-head">
          {onlineQQCover ? <Cover className="playlist-icon" cover={onlineQQCover} /> : <span className="playlist-icon"><ListMusic /></span>}
          <div><h2>{playlist.name}</h2><span>{playlist.tracks.length} 首歌曲</span></div>
          {playlist.tracks.length > 0 && <button className="icon-button play-circle" aria-label="播放歌单" onClick={() => startTrack(playlist.tracks[0], playlist.tracks, normalizePlaylistOrigin(playlist))}><Play fill="currentColor" /></button>}
        </div>
        {qqLibrary && !onlineQQPlaylist && qqMusicPlaylistId(playlist.id) && <div className="playlist-tabs" aria-label="QQ 音乐歌单操作">
          <button disabled={qqBusy} onClick={() => void refreshQQPlaylist(playlist.id)}>{qqBusy ? '正在刷新' : '刷新歌单'}</button>
          <button disabled={!libraryReady || qqImporting} onClick={() => void importQQPlaylist(playlist.id)}>
            {qqImporting ? '正在导入' : '导入到我的歌单'}
          </button>
          <button disabled={!libraryReady} onClick={() => bindQQPlaylist(playlist)}>绑定到本地歌单</button>
          <button disabled={qqBusy} onClick={async () => {
            if (!window.confirm('取消关注「' + playlist.name + '」？')) return;
            if (await changeLibrary(current => ({ ...current, playlists: current.playlists.filter(list => list.id !== playlist.id) }))) {
              setPlaylistId(qqLists.find(list => list.id !== playlist.id)?.id ?? 'favorites');
            }
          }}>取消关注</button>
        </div>}
        {libraryReady && !qqLibrary && <PlaylistSources key={playlist.id} playlistId={playlist.id} bindings={sync.sourceBindings}
          qqAccount={qqAccount} followedQQMusic={qqLists} douyinAccount={douyinAccount} />}
        {playlist.tracks.length ? renderTracks(playlist.tracks, false)
          : <div className="empty"><Music2 /><p>歌单里还没有歌曲</p><button className="text-button" onClick={() => setView('search')}>去搜索</button></div>}</>}
      </section>}
      {view === 'search' && <section>
        <div className="section-head"><h1>搜索</h1></div>
        <div className="playlist-tabs">
          {([['netease', '网易云'], ['bilibili', 'B站'], ['douyin', '抖音'], ['qqmusic', 'QQ 音乐']] as const).map(([id, name]) =>
            <button key={id} className={provider === id ? 'active' : ''} aria-pressed={provider === id} onClick={() => {
              setProvider(id); setSearched(false); setExternalSearch(''); setDouyinPage(undefined); setResults([]);
              setCollection(undefined); setMoreResults(undefined); setFailedQQLink(undefined);
            }} disabled={loading}>{name}</button>)}
        </div>
        <form className="inline-form" onSubmit={event => { event.preventDefault(); void search(query); }}>
          <input type="search" aria-label="搜索歌曲" placeholder="搜索歌名或粘贴链接" maxLength={1000} value={query} onChange={event => setQuery(event.target.value)} />
          <button className="primary" aria-label="开始搜索" disabled={loading || !query.trim()}><Search size={19} /></button>
        </form>
        <label className="save-selector">添加到 <select value={targetList.id} onChange={event => { setPlaylistId(event.target.value); setQQLibrary(false); }}>{localLists.map(list => <option value={list.id} key={list.id}>{list.name}</option>)}</select></label>
        {loading && <p className="empty" role="status">正在搜索…</p>}
        {!loading && failedQQLink && <div className="source-binding-error">
          <p role="alert">{failedQQLink.error}</p>
          <button className="text-button" onClick={() => void search(failedQQLink.input)}>重试</button>
        </div>}
        {provider === 'bilibili' && externalSearch && <button className="text-button" onClick={() => openSourcePage('https://search.bilibili.com/all?keyword=' + encodeURIComponent(externalSearch))}>去 B 站搜索 <ArrowUpRight size={16} /></button>}
        {douyinPage && !loading && <button className="text-button" onClick={() => openSourcePage(douyinPage.url)}>
          {douyinPage.label} <ArrowUpRight size={16} /></button>}
        {searched && !searchTracksToShow.length && <p className="empty">没有找到歌曲</p>}
        {collection && <div className="section-head"><h2>{followedSearchPlaylist?.name ?? collection.name}</h2>
          {followedSearchPlaylist ? <button className="text-button" onClick={() => openFollowedQQPlaylist(followedSearchPlaylist.id)}>打开已关注歌单</button>
            : !collection.unavailable && <button className="text-button" disabled={!libraryReady || qqBusy || collection.partial}
              onClick={() => void followQQPlaylist(collection.id)}>关注歌单 <Plus size={16} /></button>}
          {!followedSearchPlaylist && <button className="text-button" disabled={loading}
            onClick={() => void search(qqMusicPlaylistUrl(collection.id), true)}>刷新歌单</button>}
          {!collection.unavailable && <button className="text-button" disabled={!libraryReady || qqImporting || collection.partial && !followedSearchPlaylist}
            onClick={() => void importQQPlaylist(collection.id)}>
            {qqImporting ? '正在导入' : '导入到我的歌单'}
          </button>}
          {!collection.unavailable && <button className="text-button" disabled={!libraryReady || loading}
            onClick={() => bindQQPlaylist(followedSearchPlaylist ?? collection)}>绑定到本地歌单</button>}
          {searchTracksToShow.length > 0 && <button className="text-button" disabled={!libraryReady} onClick={async () => {
            try {
              if (await changeLibrary(current => addPlaylistTracks(current, targetList.id, searchTracksToShow).library)) {
                setNotice('已加入「' + targetList.name + '」。');
              }
            } catch (error) { setNotice(error instanceof Error ? error.message : '无法添加歌曲'); }
          }}>加入歌单 <Plus size={16} /></button>}
        </div>}
        {collection?.partial && !followedSearchPlaylist && <p role="status">平台仅返回部分歌曲</p>}
        {collection?.refreshFailed && !collection.partial && !collection.unavailable && !followedSearchPlaylist &&
          <p role="status">更新失败，正在显示上次完整歌单</p>}
        {followedSearchPlaylist && qqFollowedFailures.has(followedSearchPlaylist.id) &&
          <p role="status">{followedQQMusicRefreshError}</p>}
        {renderTracks(searchTracksToShow, true)}
        {moreResults && <button className="text-button" disabled={loading} onClick={() => void loadMoreSearchResults()}>加载更多</button>}
      </section>}
      {view === 'settings' && <section>
        <div className="section-head"><h1>设置</h1></div>
        {(qqAccount.available || window.KilikiliAndroid?.openDouyinCollections) && <>
          <h2 className="settings-title">平台账号</h2>
          <div className="settings-box">
            {qqAccount.available && <button onClick={() => window.KilikiliAndroid?.openQQMusicLogin?.()}>
              <Music2 aria-hidden="true" /><span>{qqAccount.account ? '管理 QQ 音乐账号' : '登录 QQ 音乐'}</span><ArrowUpRight aria-hidden="true" />
            </button>}
            {qqAccount.account && window.KilikiliAndroid?.logoutQQMusic && <button onClick={() => window.KilikiliAndroid?.logoutQQMusic?.()}>
              <LogOut aria-hidden="true" /><span>退出 QQ 音乐登录</span>
            </button>}
            {window.KilikiliAndroid?.openDouyinCollections && <button onClick={() => window.KilikiliAndroid?.openDouyinCollections?.()}>
              <Video aria-hidden="true" /><span>{douyinAccount.signedIn ? '管理抖音账号' : '登录抖音'}</span><ArrowUpRight aria-hidden="true" />
            </button>}
            {douyinAccount.signedIn && window.KilikiliAndroid?.logoutDouyin && <button onClick={() => window.KilikiliAndroid?.logoutDouyin?.()}>
              <LogOut aria-hidden="true" /><span>退出抖音登录</span>
            </button>}
          </div>
        </>}
        {window.KilikiliAndroid && <>
          <h2 className="settings-title">百度网盘同步</h2>
          <div className="mobile-trim-sync settings-box">
            {sync.status.loggedIn ? <div>
              <p>已授权 · {sync.status.appName}</p>
              <button type="button" disabled={sync.busy} onClick={() => void sync.sync()}><span>{sync.busy ? '正在同步…' : '立即同步'}</span></button>
              <button type="button" disabled={sync.busy} onClick={sync.logout}><span>退出授权</span></button>
            </div> : <form onSubmit={event => {
              event.preventDefault();
              void sync.login(clientId.trim(), appName.trim());
            }}>
              <p>填写与 Windows 版相同的百度应用信息。</p>
              <label>AppKey<input value={clientId} onChange={event => setClientId(event.target.value)} required autoCapitalize="none" /></label>
              <label>应用名称<input value={appName} onChange={event => setAppName(event.target.value)} required /></label>
              <button type="submit" disabled={sync.busy}><span>{sync.busy ? '等待授权…' : '授权百度网盘'}</span></button>
            </form>}
            {sync.error ? <p role="status">{sync.error}</p> :
              sync.lastSync > 0 && <p role="status">上次同步 {new Date(sync.lastSync).toLocaleTimeString()}</p>}
          </div>
          <div className="settings-box sync-options">
            {syncCategories.map(({ id, label, description }) => <label key={id}>
              <span><strong>{label}</strong><small>{id === 'netease' ? 'QQ 音乐账号歌单的显示名单和排序' : description}</small></span>
              <input type="checkbox" role="switch" aria-label={`同步${label}`} checked={sync.categories[id]}
                disabled={sync.busy} onChange={event => sync.setCategory(id, event.target.checked)} />
            </label>)}
          </div>
        </>}
        <h2 className="settings-title">显示与播放</h2>
        <div className="settings-box sync-options">
          <label>主题<select value={preferences.theme ?? 'dark'} onChange={event => { applyPreferences({ ...preferences, theme: event.target.value }); sync.soon(); }}>
            <option value="dark">深色</option><option value="light">浅色</option>
          </select></label>
          <label>播放模式<select value={savedPlayback.playMode} onChange={event => {
            savePlayback({ ...savedPlaybackRef.current, playMode: event.target.value }); sync.soon();
          }}>
            <option value="order">顺序播放</option><option value="loop">列表循环</option><option value="single">单曲循环</option><option value="shuffle">随机播放</option>
          </select></label>
          <label>随机播放时的上一首<select value={preferences.shufflePrevious} onChange={event => {
            applyPreferences({ ...preferences, shufflePrevious: normalizeShufflePrevious(event.target.value) }); sync.soon();
          }}><option value="history">回到上一首已播歌曲</option><option value="random">再随机选一首</option></select></label>
          <label>自动刷新 QQ 音乐歌单<input type="checkbox" checked={preferences.qqMusicRefreshMinutes > 0}
            onChange={event => setQQMusicRefreshMinutes(event.target.checked ? preferences.qqMusicLastRefreshMinutes : 0)} /></label>
          {preferences.qqMusicRefreshMinutes > 0 && <label>QQ 音乐刷新间隔（分钟）<input type="number" min="1" max="1440" step="1"
            key={preferences.qqMusicRefreshMinutes} defaultValue={preferences.qqMusicRefreshMinutes}
            onBlur={event => {
              const minutes = refreshInterval(event.target.valueAsNumber);
              if (minutes < 1 || !event.target.validity.valid) {
                event.target.value = String(preferences.qqMusicRefreshMinutes);
              } else if (minutes !== preferences.qqMusicRefreshMinutes) {
                setQQMusicRefreshMinutes(minutes);
              }
            }} /></label>}
          <label>跳过失效歌曲<input type="checkbox" checked={preferences.skipUnavailable} onChange={event => {
            applyPreferences({ ...preferences, skipUnavailable: event.target.checked }); sync.soon();
          }} /></label>
        </div>
        <h2 className="settings-title">歌单备份</h2>
        <div className="settings-box">
          <button onClick={() => importInput.current?.click()} disabled={!libraryReady}><Upload /><span>导入并合并歌单</span><ArrowUpRight size={17} /></button>
          <button onClick={exportBackup} disabled={!libraryReady}><Download /><span>导出歌单</span><ArrowUpRight size={17} /></button>
          <button onClick={() => setShowTrash(!showTrash)} aria-expanded={showTrash}><Trash2 /><span>回收站</span><small>{library.trash.length}</small></button>
        </div>
        {showTrash && <ul className="track-list">{library.trash.map(entry => <li key={entry.id}>
          <span className="track-main"><Cover track={entry.track} /><span className="track-meta"><strong>{entry.track.title}</strong><small>{entry.playlistName}</small></span></span>
          <button className="text-button" onClick={async () => {
            let restored = false;
            const saved = await changeLibrary(current => {
              const updated = restoreTrash(current, [entry.id]);
              restored = !updated.trash.some(item => item.id === entry.id);
              return updated;
            });
            if (saved) setNotice(restored ? '歌曲已恢复。' : '暂时无法恢复这首歌曲。');
          }}>恢复</button>
        </li>)}</ul>}
        <p className="settings-hint">支持 Windows 版和安卓版导出的歌单备份。</p>
        <span className="settings-hint">kilikili 安卓版 {__ANDROID_VERSION__}</span>
      </section>}
    </main>
    <footer className="bottom">
      {track && <div className="mini">
        <button className="track-main" onClick={showPlayer}><Cover key={track.cover} track={track} /><span className="track-meta"><strong>{track.title}</strong><small>{readingDouyin ? '正在读取抖音音源…' : playError || track.artist || '正在播放'}</small></span></button>
        <button className="icon-button" aria-label={playing ? '暂停' : '播放'} disabled={readingDouyin} onClick={togglePlayback}>{playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button>
      </div>}
      <nav aria-label="主导航">
        <button className={view === 'library' ? 'nav-active' : ''} onClick={() => setView('library')}><Library /><span>歌单</span></button>
        <button className={view === 'search' ? 'nav-active' : ''} onClick={() => setView('search')}><Search /><span>搜索</span></button>
        <button className={view === 'settings' ? 'nav-active' : ''} onClick={() => setView('settings')}><Settings /><span>设置</span></button>
      </nav>
    </footer>
    {playerOpen && track && <section className="full-player" aria-label="播放与歌词">
      <div className="player-header">
        <button className="icon-button" aria-label="返回" onClick={() => window.history.back()}><ArrowLeft /></button>
        <div className="mobile-player-actions">
          <button className="text-button" onClick={() => openSourcePage(sourceUrl(track))}>打开来源 <ArrowUpRight size={16} /></button>
          <button className="icon-button" aria-label="当前歌曲更多操作" aria-expanded={more} onClick={() => setMore(!more)}><MoreHorizontal /></button>
          {more && <div className="mobile-song-menu">
            <button type="button" disabled={!duration} onClick={() => { setMore(false); setTrimOpen(true); }}><Scissors size={16} />裁剪歌曲</button>
          </div>}
        </div>
      </div>
      <div className="now"><Cover key={track.cover} track={track} /><h1>{track.title}</h1><p>{track.artist}</p></div>
      <PlayerLyrics lyrics={lyrics} clock={clock} seek={seek} />
      <div className="controls">
        {(readingDouyin || playError) && <p role="status">{readingDouyin ? '正在读取抖音音源…' : playError}</p>}
        <PlayerProgress clock={clock} duration={Math.max(0, trimEnd - trimStart)} offset={trimStart} seek={seek} />
        <div className="transport">
          <button className="icon-button" onClick={() => skip(-1)} aria-label="上一首"><SkipBack fill="currentColor" /></button>
          <button className="icon-button play-circle" onClick={togglePlayback} disabled={readingDouyin} aria-label={playing ? '暂停' : '播放'}>{playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button>
          <button className="icon-button" onClick={() => skip(1)} aria-label="下一首"><SkipForward fill="currentColor" /></button>
          <PlaybackRateControl rate={playbackRate} onChange={changePlaybackRate} />
        </div>
      </div>
    </section>}
    {playerOpen && track && trimOpen && duration > 0 && <SongTrimDialog title={track.title} duration={duration} initial={trim}
      onClose={() => setTrimOpen(false)} onSave={async value => { sync.save(track.url, value, trimAlias); }} />}
    {qqBindingSource && <BindQQPlaylistDialog source={qqBindingSource} playlists={localLists} initialTarget={targetList.id}
      account={qqAccount.account} bindings={sync.sourceBindings} onClose={() => setQQBindingSource(undefined)} />}
    {notice && <div className="toast" role="status">{notice}</div>}
    <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={event => {
      void readBackup(event.currentTarget.files?.[0]);
      event.currentTarget.value = '';
    }} />
    <audio ref={audio} preload="none" onPlay={() => { setPlaying(true); listened.current.at = 0; }}
      onPlaying={event => {
        const item = savedPlaybackRef.current.playback?.track;
        const element = event.currentTarget;
        if (item && !element.paused && element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA &&
            element.getAttribute('src') === mediaUrl(item)) playedUrl.current = item.url;
      }}
      onPause={event => {
        setPlaying(false);
        listened.current.at = 0;
        flushListening();
        const value = savedPlaybackRef.current;
        if (value.playback && track?.url === value.playback.track.url && event.currentTarget.getAttribute('src') === mediaUrl(track)) {
          savePlayback({ ...value, playback: { ...value.playback, time: event.currentTarget.currentTime } });
          if (sync.categories.playback) sync.soon();
        }
      }}
      onEnded={event => { if (event.currentTarget.ended && !trimBinding.current) { setPlaying(false); skip(1, true); } }}
      onTimeUpdate={event => {
        const element = event.currentTarget, position = element.currentTime;
        clock.update(position);
        const sample = listened.current;
        const now = performance.now(), elapsed = now - sample.at, advanced = position - sample.position;
        if (sample.at && !element.paused && !element.seeking && elapsed < 5000 &&
            advanced > 0 && Math.abs(advanced - elapsed * element.playbackRate / 1000) < 0.6) {
          sample.ms += elapsed;
          unavailableTracks.current.clear();
        }
        sample.at = element.paused ? 0 : now;
        sample.position = position;
        if (sample.ms >= 4000) flushListening();
        const value = savedPlaybackRef.current;
        if (value.playback && track?.url === value.playback.track.url && now - lastPlaybackWrite.current >= 3000) {
          lastPlaybackWrite.current = now;
          savePlayback({ ...value, playback: { ...value.playback, time: position } });
        }
      }}
      onSeeking={() => { listened.current.at = 0; }}
      onWaiting={() => { listened.current.at = 0; }}
      onDurationChange={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
      onError={() => handleUnavailable()} />
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
