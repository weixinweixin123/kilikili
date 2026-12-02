import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowUpRight, AudioLines, Download, Library, ListMusic, MoreHorizontal, Music2, Pause, Play, Plus, Scissors, Search, Settings, SkipBack, SkipForward, Trash2, Upload } from 'lucide-react';
import { appendUniqueTracks, emptyLibrary, nextTrackIndex, restoreTrash, trashTracks, type MusicLibrary, type VideoTrack } from '../shared/library.mjs';
import { importLibrary, libraryBackup } from '../shared/library-sync.mjs';
import { activeLyricIndex } from '../shared/lyrics.mjs';
import { createPlaybackClock, type PlaybackClock } from '../shared/playback-clock';
import { PlaybackRateControl } from '../src/PlaybackRateControl';
import { SongTrimDialog } from '../src/SongTrimDialog';
import { bindSongTrim, songTrimRange } from '../shared/song-trim.mjs';
import { useSongTrimSync, type BaiduBridge } from './song-trim-sync';
import { readLibrary, updateLibrary } from './library-store';
import { lyricsFor, mediaUrl, searchTracks, sourceUrl, type Source } from './sources';
import './style.css';

declare global {
  interface Window {
    KilikiliAndroid?: BaiduBridge & { exportBackup(json: string): void; openSource(url: string): void };
  }
}

type View = 'library' | 'search' | 'settings';
type Lyrics = Awaited<ReturnType<typeof lyricsFor>>;
const maxBackupSize = 32 * 1024 * 1024;
const emptyLyrics: Lyrics = { lines: [], plain: '' };

function formatTime(value: number) {
  const seconds = Math.floor(Math.max(0, value || 0));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function Cover({ track, className = '' }: { track?: VideoTrack; className?: string }) {
  return <span className={'cover ' + className}>
    <Music2 aria-hidden="true" />
    {track?.cover && <img src={track.cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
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
  const [library, setLibrary] = useState(emptyLibrary);
  const [libraryReady, setLibraryReady] = useState(false);
  const [playlistId, setPlaylistId] = useState('favorites');
  const [newName, setNewName] = useState('');
  const [addingList, setAddingList] = useState(false);
  const [provider, setProvider] = useState<Source>('netease');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<VideoTrack[]>([]);
  const [searched, setSearched] = useState(false);
  const [externalSearch, setExternalSearch] = useState('');
  const [showTrash, setShowTrash] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [track, setTrack] = useState<VideoTrack>();
  const [queue, setQueue] = useState<VideoTrack[]>([]);
  const [playing, setPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [clock] = useState(createPlaybackClock);
  const [duration, setDuration] = useState(0);
  const trimSync = useSongTrimSync(window.KilikiliAndroid);
  const [clientId, setClientId] = useState(trimSync.status.clientId ?? '');
  const [appName, setAppName] = useState(trimSync.status.appName ?? '');
  const [more, setMore] = useState(false);
  const [trimOpen, setTrimOpen] = useState(false);
  const trimAlias = track?.aliases?.find(url => Boolean(trimSync.trims[url]));
  const trim = track ? trimSync.trims[track.url] ?? (trimAlias ? trimSync.trims[trimAlias] : undefined) : undefined;
  const trimRange = songTrimRange(trim, duration);
  const trimStart = trimRange?.start ?? 0;
  const trimEnd = trimRange?.end ?? duration;
  const trimBinding = useRef<ReturnType<typeof bindSongTrim> | null>(null);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [playError, setPlayError] = useState('');
  const [lyrics, setLyrics] = useState<Lyrics>(emptyLyrics);
  const audio = useRef<HTMLAudioElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const playlist = library.playlists.find(list => list.id === playlistId) ?? library.playlists[0];

  async function changeLibrary(change: (current: MusicLibrary) => MusicLibrary) {
    try {
      setLibrary(await updateLibrary(change));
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

  function startTrack(item: VideoTrack, items: VideoTrack[]) {
    const element = audio.current;
    if (!element) return;
    trimBinding.current?.dispose();
    trimBinding.current = null;
    setTrimOpen(false);
    setMore(false);
    setTrack(item);
    setQueue(items);
    clock.update(0);
    setDuration(0);
    setPlayError('');
    element.src = mediaUrl(item);
    element.playbackRate = playbackRate;
    void element.play().catch(error => {
      if (error.name !== 'AbortError' && element.getAttribute('src') === mediaUrl(item))
        setPlayError('音频暂不可播放，可打开来源查看。');
    });
  }

  function skip(direction: 1 | -1, automatic = false) {
    const index = nextTrackIndex(queue, queue.findIndex(item => item.url === track?.url), 'order', { direction, automatic });
    const item = queue[index];
    if (item) startTrack(item, queue);
  }

  useLayoutEffect(() => {
    const element = audio.current;
    if (!element || !track || !trimRange) return;
    const binding = bindSongTrim(element, trimRange, () => { setPlaying(false); skip(1, true); });
    trimBinding.current = binding;
    clock.update(element.currentTime);
    return () => {
      binding.dispose();
      if (trimBinding.current === binding) trimBinding.current = null;
    };
  }, [track, queue, trimStart, trimEnd, Boolean(trimRange), clock]);

  function togglePlayback() {
    if (!track || !audio.current) return;
    if (playError) startTrack(track, queue);
    else if (audio.current.paused) void audio.current.play().catch(() => setPlayError('音频暂不可播放，可打开来源查看。'));
    else audio.current.pause();
  }

  function changePlaybackRate(rate: number) {
    if (!audio.current) return;
    audio.current.preservesPitch = true;
    audio.current.defaultPlaybackRate = rate;
    audio.current.playbackRate = rate;
    setPlaybackRate(rate);
  }

  function openExternal(url: string) {
    if (window.KilikiliAndroid) window.KilikiliAndroid.openSource(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  }

  function seek(seconds: number) {
    if (!audio.current || !duration) return;
    audio.current.currentTime = Math.max(trimStart, Math.min(seconds, trimEnd));
    clock.update(audio.current.currentTime);
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    const input = query.trim();
    if (!input || loading) return;
    setLoading(true);
    setSearched(false);
    setExternalSearch('');
    setResults([]);
    try {
      setResults(await searchTracks(input, provider));
      setSearched(true);
    } catch (error) {
      if (provider === 'bilibili' && !/^https:\/\//i.test(input)) setExternalSearch(input);
      setNotice(error instanceof Error ? error.message : '搜索失败，请稍后重试。');
    }
    finally { setLoading(false); }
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
    if (playlist.tracks.some(entry => entry.url === item.url)) {
      setNotice('歌曲已在「' + playlist.name + '」中。');
      return;
    }
    if (await changeLibrary(current => ({ ...current, playlists: current.playlists.map(list => list.id === playlist.id
      ? { ...list, tracks: appendUniqueTracks(list.tracks, [item]).tracks } : list) }))) setNotice('已加入「' + playlist.name + '」。');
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
        <button className="track-main" onClick={() => startTrack(item, items)}>
          <Cover key={item.cover} track={item} />
          <span className="track-meta"><strong>{item.title}</strong><small>{item.artist || (item.kind === 'netease' ? '网易云' : 'B站')}</small></span>
        </button>
        {fromSearch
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
        <div className="section-head"><h1>我的歌单</h1><button className="icon-button elevated" aria-label="新建歌单" disabled={!libraryReady} onClick={() => setAddingList(!addingList)}><Plus /></button></div>
        {addingList && <form className="inline-form" onSubmit={addList}><input autoFocus aria-label="歌单名称" placeholder="歌单名称" maxLength={80} value={newName} onChange={event => setNewName(event.target.value)} /><button className="primary">创建</button></form>}
        <div className="playlist-tabs" aria-label="歌单">
          {library.playlists.map(list => <button key={list.id} className={list.id === playlist.id ? 'active' : ''} onClick={() => setPlaylistId(list.id)}>{list.name}</button>)}
        </div>
        <div className="playlist-head">
          <span className="playlist-icon"><ListMusic /></span>
          <div><h2>{playlist.name}</h2><span>{playlist.tracks.length} 首歌曲</span></div>
          {playlist.tracks.length > 0 && <button className="icon-button play-circle" aria-label="播放歌单" onClick={() => startTrack(playlist.tracks[0], playlist.tracks)}><Play fill="currentColor" /></button>}
        </div>
        {playlist.tracks.length ? renderTracks(playlist.tracks, false)
          : <div className="empty"><Music2 /><p>歌单里还没有歌曲</p><button className="text-button" onClick={() => setView('search')}>去搜索</button></div>}
      </section>}
      {view === 'search' && <section>
        <div className="section-head"><h1>搜索</h1></div>
        <div className="playlist-tabs">
          <button className={provider === 'netease' ? 'active' : ''} onClick={() => { setProvider('netease'); setSearched(false); setExternalSearch(''); setResults([]); }} disabled={loading}>网易云</button>
          <button className={provider === 'bilibili' ? 'active' : ''} onClick={() => { setProvider('bilibili'); setSearched(false); setResults([]); }} disabled={loading}>B站</button>
        </div>
        <form className="inline-form" onSubmit={search}>
          <input type="search" aria-label="搜索歌曲" placeholder="搜索歌名或粘贴链接" maxLength={250} value={query} onChange={event => setQuery(event.target.value)} />
          <button className="primary" aria-label="开始搜索" disabled={loading || !query.trim()}><Search size={19} /></button>
        </form>
        <label className="save-selector">添加到 <select value={playlistId} onChange={event => setPlaylistId(event.target.value)}>{library.playlists.map(list => <option value={list.id} key={list.id}>{list.name}</option>)}</select></label>
        {loading && <p className="empty" role="status">正在搜索…</p>}
        {provider === 'bilibili' && externalSearch && <button className="text-button" onClick={() => openExternal('https://search.bilibili.com/all?keyword=' + encodeURIComponent(externalSearch))}>去 B 站搜索 <ArrowUpRight size={16} /></button>}
        {searched && !results.length && <p className="empty">没有找到歌曲</p>}
        {renderTracks(results, true)}
      </section>}
      {view === 'settings' && <section>
        <div className="section-head"><h1>设置</h1></div>
        {window.KilikiliAndroid && <>
          <h2 className="settings-title">百度网盘裁剪同步</h2>
          <div className="mobile-trim-sync settings-box">
            {trimSync.status.loggedIn ? <div>
              <p>已授权 · {trimSync.status.appName}</p>
              <button type="button" disabled={trimSync.busy} onClick={() => void trimSync.sync()}><span>{trimSync.busy ? '正在同步…' : '立即同步'}</span></button>
              <button type="button" disabled={trimSync.busy} onClick={trimSync.logout}><span>退出授权</span></button>
            </div> : <form onSubmit={event => {
              event.preventDefault();
              void trimSync.login(clientId.trim(), appName.trim());
            }}>
              <p>填写与 Windows 版相同的百度应用信息。</p>
              <label>AppKey<input value={clientId} onChange={event => setClientId(event.target.value)} required autoCapitalize="none" /></label>
              <label>应用名称<input value={appName} onChange={event => setAppName(event.target.value)} required /></label>
              <button type="submit" disabled={trimSync.busy}><span>{trimSync.busy ? '等待授权…' : '授权百度网盘'}</span></button>
            </form>}
            {trimSync.error ? <p role="status">{trimSync.error}</p> :
              trimSync.lastSync > 0 && <p role="status">上次同步 {new Date(trimSync.lastSync).toLocaleTimeString()}</p>}
          </div>
        </>}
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
        <span className="settings-hint">kilikili 安卓版 0.1.1</span>
      </section>}
    </main>
    <footer className="bottom">
      {track && <div className="mini">
        <button className="track-main" onClick={showPlayer}><Cover key={track.cover} track={track} /><span className="track-meta"><strong>{track.title}</strong><small>{playError || track.artist || '正在播放'}</small></span></button>
        <button className="icon-button" aria-label={playing ? '暂停' : '播放'} onClick={togglePlayback}>{playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button>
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
          <button className="text-button" onClick={() => openExternal(sourceUrl(track))}>打开来源 <ArrowUpRight size={16} /></button>
          <button className="icon-button" aria-label="当前歌曲更多操作" aria-expanded={more} onClick={() => setMore(!more)}><MoreHorizontal /></button>
          {more && <div className="mobile-song-menu">
            <button type="button" disabled={!duration} onClick={() => { setMore(false); setTrimOpen(true); }}><Scissors size={16} />裁剪歌曲</button>
          </div>}
        </div>
      </div>
      <div className="now"><Cover key={track.cover} track={track} /><h1>{track.title}</h1><p>{track.artist}</p></div>
      <PlayerLyrics lyrics={lyrics} clock={clock} seek={seek} />
      <div className="controls">
        {playError && <p role="status">{playError}</p>}
        <PlayerProgress clock={clock} duration={Math.max(0, trimEnd - trimStart)} offset={trimStart} seek={seek} />
        <div className="transport">
          <button className="icon-button" onClick={() => skip(-1)} aria-label="上一首"><SkipBack fill="currentColor" /></button>
          <button className="icon-button play-circle" onClick={togglePlayback} aria-label={playing ? '暂停' : '播放'}>{playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button>
          <button className="icon-button" onClick={() => skip(1)} aria-label="下一首"><SkipForward fill="currentColor" /></button>
          <PlaybackRateControl rate={playbackRate} onChange={changePlaybackRate} />
        </div>
      </div>
    </section>}
    {playerOpen && track && trimOpen && duration > 0 && <SongTrimDialog title={track.title} duration={duration} initial={trim}
      onClose={() => setTrimOpen(false)} onSave={async value => { trimSync.save(track.url, value, trimAlias); }} />}
    {notice && <div className="toast" role="status">{notice}</div>}
    <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={event => {
      void readBackup(event.currentTarget.files?.[0]);
      event.currentTarget.value = '';
    }} />
    <audio ref={audio} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onEnded={event => { if (event.currentTarget.ended && !trimBinding.current) { setPlaying(false); skip(1, true); } }}
      onTimeUpdate={event => clock.update(event.currentTarget.currentTime)}
      onDurationChange={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
      onError={() => { setPlaying(false); setPlayError('音频暂不可播放，可打开来源查看。'); }} />
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
