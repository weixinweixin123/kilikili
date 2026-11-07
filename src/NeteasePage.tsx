import { memo, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Cloud, Heart, Import, Link, LoaderCircle, LogOut, Music2, Play, QrCode, RefreshCcw, SkipForward, X } from 'lucide-react';
import { formatTime } from '../shared/bilibili.mjs';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import type { NeteaseCollection, NeteasePlaylist, NeteaseProfile, NeteaseSongs } from './types';

const bridge = window.shengban;
const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '网易云请求失败，请重试';

interface Props {
  active: boolean;
  search: { query: string; revision: number } | null;
  activeUrl: string;
  ready: boolean;
  onPlay(playlist: Playlist, index: number): void;
  onNext(track: VideoTrack): void;
  onCollect(track: VideoTrack): void;
  onImport(id: string, name: string, tracks: VideoTrack[]): Promise<void>;
}

export const NeteasePage = memo(function NeteasePage({ search, active, activeUrl, ready, onPlay, onNext, onCollect, onImport }: Props) {
  const [profile, setProfile] = useState<NeteaseProfile | null>(null);
  const [accountReady, setAccountReady] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [collections, setCollections] = useState<NeteaseCollection[]>([]);
  const [collectionPage, setCollectionPage] = useState(1);
  const [collectionsMore, setCollectionsMore] = useState(false);
  const [collectionBusy, setCollectionBusy] = useState(false);
  const [songs, setSongs] = useState<NeteaseSongs | NeteasePlaylist | null>(null);
  const [view, setView] = useState<{ kind: 'search' | 'playlist'; input: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [importing, setImporting] = useState(false);
  const [login, setLogin] = useState(false);
  const request = useRef(0);
  const accountRequest = useRef(0);
  const mounted = useRef(true);
  const props = useRef({ onImport });
  const appliedSearch = useRef<Props['search'] | undefined>(undefined);
  props.current = { onImport };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; appliedSearch.current = undefined; request.current++; accountRequest.current++; };
  }, []);
  useEffect(() => {
    if (active && !accountReady) void refreshAccount();
    if (!active) setLogin(false);
  }, [active]);
  useEffect(() => {
    if (!active || appliedSearch.current === search) return;
    appliedSearch.current = search;
    if (search?.query) void loadSongs('search', search.query, 1);
    else { request.current++; setView(null); setSongs(null); setError(''); setBusy(false); }
  }, [search, active]);

  async function loadCollections(page = 1) {
    if (!bridge) return;
    const revision = ++accountRequest.current;
    setCollectionBusy(true); setAccountError('');
    try {
      const result = await bridge.neteasePlaylists(page);
      if (!mounted.current || revision !== accountRequest.current) return;
      setCollections(result.items); setCollectionPage(result.page); setCollectionsMore(result.hasMore);
    } catch (value) {
      if (mounted.current && revision === accountRequest.current) setAccountError(message(value));
    } finally {
      if (mounted.current && revision === accountRequest.current) setCollectionBusy(false);
    }
  }
  async function refreshAccount() {
    if (!bridge) { setAccountReady(true); return; }
    const revision = ++accountRequest.current;
    setAccountError('');
    try {
      const result = await bridge.neteaseAccount();
      if (!mounted.current || revision !== accountRequest.current) return;
      setProfile(result.profile); setAccountReady(true);
      if (result.profile) await loadCollections();
      else setCollections([]);
    } catch (value) {
      if (mounted.current && revision === accountRequest.current) {
        setAccountError(message(value)); setAccountReady(true);
      }
    }
  }
  async function logout() {
    if (!bridge) return;
    accountRequest.current++;
    try {
      await bridge.neteaseLogout();
      if (mounted.current) { setProfile(null); setCollections([]); setAccountError(''); setCollectionBusy(false); }
    } catch (value) { if (mounted.current) setAccountError(message(value)); }
  }
  async function loadSongs(kind: 'search' | 'playlist', input: string, page = 1) {
    const revision = ++request.current;
    setView({ kind, input }); setBusy(true); setError(''); setSongs(null);
    try {
      if (!bridge) throw new Error('网易云音乐需要 Windows 桌面版');
      const result = kind === 'search' ? await bridge.neteaseSearch(input, page) : await bridge.neteasePlaylist(input, page);
      if (mounted.current && revision === request.current) setSongs(result);
    } catch (value) {
      if (mounted.current && revision === request.current) setError(message(value));
    } finally { if (mounted.current && revision === request.current) setBusy(false); }
  }
  async function importPlaylist() {
    if (!bridge || !view || view.kind !== 'playlist' || importing || !ready) return;
    setImporting(true); setError('');
    try {
      const all = await bridge.neteasePlaylist(view.input, 1, true);
      await props.current.onImport(all.id, all.name, all.tracks);
    } catch (value) { if (mounted.current) setError(message(value)); }
    finally { if (mounted.current) setImporting(false); }
  }
  const playlist = songs && 'id' in songs ? songs : null;
  const title = view?.kind === 'search' ? `搜索：${view.input}` : playlist?.name || '网易云歌单';
  const playable: Playlist = {
    id: playlist ? `netease-playlist-${playlist.id}` : 'netease-search',
    name: title, tracks: songs?.tracks || [],
  };
  return <section className="playlist-page netease-page" aria-label="网易云音乐">
    <header className="netease-heading">
      <h1><Cloud size={23} />网易云音乐</h1>
      <div className="netease-account">
        {!accountReady && <LoaderCircle size={16} className="spin" />}
        {profile ? <>
          {profile.avatar && <img src={profile.avatar} alt="" referrerPolicy="no-referrer" />}
          <span title={profile.name}>{profile.name}</span>
          <button className="icon-button" title="退出网易云登录" aria-label="退出网易云登录" onClick={() => void logout()}><LogOut size={16} /></button>
        </> : <button className="command" onClick={() => setLogin(true)}><QrCode size={16} />扫码登录</button>}
        <button className="icon-button" title="刷新网易云账号" aria-label="刷新网易云账号" disabled={collectionBusy} onClick={() => void refreshAccount()}><RefreshCcw size={16} /></button>
      </div>
    </header>
    {accountError && <p className="netease-error" role="alert">{accountError}</p>}
    <form className="netease-link" onSubmit={event => {
      event.preventDefault();
      if (link.trim()) void loadSongs('playlist', link.trim());
    }}>
      <Link size={16} />
      <input aria-label="网易云歌单链接或ID" placeholder="网易云歌单链接或 ID" value={link} onChange={event => setLink(event.target.value)} maxLength={2000} required />
      <button className="command" type="submit" disabled={busy}><Import size={15} />打开歌单</button>
    </form>
    {view ? <>
      <div className="netease-results-heading">
        <button className="icon-button" title="返回我的网易云歌单" aria-label="返回我的网易云歌单" disabled={importing} onClick={() => {
          request.current++; setView(null); setSongs(null); setError(''); setBusy(false);
        }}><ArrowLeft size={17} /></button>
        <div><h2 title={title}>{title}</h2><span>{songs ? `${songs.total} 首歌曲` : busy ? '正在读取' : ''}</span></div>
        {view.kind === 'playlist' && <button className="command" disabled={!songs || importing || !ready} onClick={() => void importPlaylist()}>
          {importing ? <LoaderCircle size={15} className="spin" /> : <Import size={15} />}导入到我的歌单</button>}
      </div>
      {error && <div className="netease-error" role="alert"><span>{error}</span>
        <button className="icon-button" aria-label="重试网易云歌曲读取" title="重试" onClick={() => void loadSongs(view.kind, view.input)}><RefreshCcw size={16} /></button></div>}
      {busy ? <div className="playlist-empty" role="status"><LoaderCircle className="spin" size={24} /><p>正在读取歌曲</p></div>
        : songs && <>
          <table className="track-table netease-tracks" aria-label="网易云歌曲列表"><thead><tr>
            <th className="track-number">#</th><th>标题</th><th className="track-artist">歌手</th>
            <th className="track-duration">时长</th><th className="netease-actions"><span className="visually-hidden">操作</span></th>
          </tr></thead><tbody>{songs.tracks.map((track, index) => <tr key={track.url} className={activeUrl === track.url ? 'current' : ''}
            data-track-url={track.url} onDoubleClick={event => { if (!(event.target as HTMLElement).closest('button')) onPlay(playable, index); }}>
            <td className="track-number">{(songs.page - 1) * (view.kind === 'search' ? 30 : 50) + index + 1}</td>
            <td><div className="track-title" title={track.title}><span className="track-cover">
              {track.cover ? <img src={track.cover} alt="" referrerPolicy="no-referrer" loading="lazy" /> : <Music2 size={17} />}</span>
              <span className="track-title-name"><span>{track.title}</span></span></div></td>
            <td className="track-artist" title={track.artist}>{track.artist || '-'}</td>
            <td className="track-duration">{formatTime(track.duration)}</td>
            <td><div className="netease-row-actions">
              <button className="icon-button" title="播放" aria-label={`播放网易云歌曲：${track.title}`} onClick={() => onPlay(playable, index)}><Play size={15} /></button>
              <button className="icon-button" title="下一首播放" aria-label={`下一首播放：${track.title}`} onClick={() => onNext(track)}><SkipForward size={15} /></button>
              <button className="icon-button" title="加入歌单" aria-label={`收藏网易云歌曲：${track.title}`} disabled={!ready} onClick={() => onCollect(track)}><Heart size={15} /></button>
            </div></td>
          </tr>)}</tbody></table>
          {!songs.tracks.length && <div className="playlist-empty"><Music2 size={30} /><p>没有歌曲</p></div>}
          <Pagination page={songs.page} hasMore={songs.hasMore} disabled={busy || importing}
            onChange={page => void loadSongs(view.kind, view.input, page)} />
        </>}
    </> : <>
      <div className="netease-results-heading"><h2>我的歌单</h2></div>
      {collectionBusy ? <div className="playlist-empty" role="status"><LoaderCircle className="spin" size={24} /><p>正在读取歌单</p></div>
        : <div className="netease-collections">{collections.map(item =>
          <button className="netease-collection" key={item.id} onClick={() => void loadSongs('playlist', item.id)}>
            <span className="netease-collection-cover">{item.cover ? <img src={item.cover} alt="" referrerPolicy="no-referrer" loading="lazy" /> : <Music2 size={25} />}</span>
            <strong title={item.name}>{item.name}</strong><span>{item.count} 首 · {item.owner}</span>
          </button>)}</div>}
      {!collectionBusy && !collections.length && <div className="playlist-empty"><Music2 size={32} />
        <p>{profile ? '暂无歌单' : '尚未登录网易云'}</p></div>}
      {profile && <Pagination page={collectionPage} hasMore={collectionsMore} disabled={collectionBusy} onChange={page => void loadCollections(page)} />}
    </>}
    {login && active && <NeteaseLogin onClose={() => setLogin(false)} onAuthorized={value => {
      setProfile(value); setLogin(false); setAccountReady(true); void loadCollections();
    }} />}
  </section>;
});

function Pagination({ page, hasMore, disabled, onChange }: { page: number; hasMore: boolean; disabled: boolean; onChange(page: number): void }) {
  return <nav className="netease-pagination" aria-label="网易云分页">
    <button className="icon-button" aria-label="网易云上一页" title="上一页" disabled={disabled || page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft size={18} /></button>
    <span>第 {page} 页</span>
    <button className="icon-button" aria-label="网易云下一页" title="下一页" disabled={disabled || !hasMore} onClick={() => onChange(page + 1)}><ChevronRight size={18} /></button>
  </nav>;
}

function NeteaseLogin({ onClose, onAuthorized }: { onClose(): void; onAuthorized(value: NeteaseProfile): void }) {
  const [image, setImage] = useState('');
  const [status, setStatus] = useState('正在生成二维码');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const callbacks = useRef({ onClose, onAuthorized });
  callbacks.current = { onClose, onAuthorized };
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); callbacks.current.onClose(); }
      if (event.key !== 'Tab') return;
      const controls = [...panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || []];
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus(); }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); if (previous?.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setImage(''); setError(''); setStatus('正在生成二维码');
    async function poll() {
      if (!active || !bridge) return;
      try {
        const result = await bridge.neteaseLoginCheck();
        if (!active) return;
        if (result.status === 'authorized' && result.profile) { callbacks.current.onAuthorized(result.profile); return; }
        if (result.status === 'expired') { setError('二维码已过期，请刷新'); setImage(''); return; }
        setStatus(result.status === 'scanned' ? '已扫码，请在网易云音乐确认' : '请使用网易云音乐扫码');
        timer = setTimeout(() => void poll(), 3000);
      } catch (value) { if (active) setError(message(value)); }
    }
    void (async () => {
      try {
        if (!bridge) throw new Error('扫码登录需要 Windows 桌面版');
        const result = await bridge.neteaseLoginStart();
        if (!active || !result) return;
        setImage(result.image); setStatus('请使用网易云音乐扫码');
        timer = setTimeout(() => void poll(), 3000);
      } catch (value) { if (active) setError(message(value)); }
    })();
    return () => { active = false; clearTimeout(timer); void bridge?.neteaseLoginCancel().catch(() => {}); };
  }, [attempt]);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal netease-login" ref={panel} role="dialog" aria-modal="true" aria-labelledby="netease-login-title">
      <div className="modal-heading"><h2 id="netease-login-title">登录网易云音乐</h2>
        <button className="icon-button" aria-label="关闭网易云登录" title="关闭" onClick={onClose}><X size={18} /></button></div>
      <div className="netease-qr">{image ? <img src={image} alt="网易云登录二维码" /> : error ? <QrCode size={48} /> : <LoaderCircle className="spin" size={30} />}</div>
      <p role={error ? 'alert' : 'status'}>{error || status}</p>
      <button className="command" onClick={() => setAttempt(value => value + 1)}><RefreshCcw size={16} />刷新二维码</button>
    </section>
  </div>;
}
