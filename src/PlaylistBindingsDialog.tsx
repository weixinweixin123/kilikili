import { FieldSelect } from './FieldSelect';
import { useEffect, useRef, useState } from 'react';
import { Link2, LoaderCircle, LogIn, RefreshCw, Unlink, X } from 'lucide-react';
import type { Playlist } from '../shared/library.mjs';
import { douyinFolderLabels } from '../shared/playlist-bindings.mjs';
import type { BindingProvider, PlaylistBindingsState } from './types';
import { useEventCallback } from './useEventCallback';

const bridge = window.shengban;
type SourceOption = { id: string; name: string; count?: number; accountId?: string };
const bindingSources = {
  netease: { name: '网易云歌单', accountButton: '', select: '选择当前账号的歌单', placeholder: 'https://music.163.com/#/playlist?id=…' },
  bilibili: { name: 'B站收藏夹', accountButton: '打开B站账号', select: '选择当前账号的收藏夹', placeholder: 'https://space.bilibili.com/…/favlist?fid=…' },
  qqmusic: { name: 'QQ 音乐歌单', accountButton: '打开 QQ 音乐账号', select: '选择 QQ 音乐歌单', placeholder: 'https://y.qq.com/n/ryqq/playlist/…' },
  douyin: { name: '抖音收藏夹', accountButton: '打开抖音账号', select: '选择抖音收藏夹', placeholder: '选择上方收藏夹，或输入收藏夹 ID' },
};
const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '歌单绑定操作失败，请重试';

export function PlaylistBindingsDialog({ playlist: initialPlaylist, onClose, online, qqAccount }: {
  playlist?: Playlist;
  onClose(): void;
  online?: { provider: 'qqmusic' | 'netease'; id: string; name: string; account?: string; playlists: Playlist[] };
  qqAccount?: string;
}) {
  const [state, setState] = useState<PlaylistBindingsState>({ busy: false, bindings: [] });
  const [provider, setProvider] = useState<BindingProvider>(online?.provider ?? 'netease');
  const [targetId, setTargetId] = useState(initialPlaylist?.id ?? '');
  const playlist = online ? online.playlists.find(item => item.id === targetId) ?? online.playlists[0] : initialPlaylist;
  const [sourceInput, setSourceInput] = useState('');
  const [selectedSource, setSelectedSource] = useState<SourceOption>();
  const [sources, setSources] = useState<SourceOption[]>([]);
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [directoryError, setDirectoryError] = useState('');
  const [reading, setReading] = useState(false);
  const [openingAccount, setOpeningAccount] = useState(false);
  const [working, setWorking] = useState(false);
  const [ready, setReady] = useState(false);
  const mounted = useRef(false), listing = useRef(0);
  const networkRevision = useRef(0);
  const failedListing = useRef<number | undefined>(undefined);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    mounted.current = true;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const off = bridge?.onPlaylistBindingsChanged(value => {
      if (mounted.current) { setState(value); setReady(true); setStatusError(''); }
    });
    if (bridge) void bridge.playlistBindingsStatus().then(value => { if (mounted.current) { setState(value); setReady(true); } })
      .catch(value => { if (mounted.current) setStatusError(message(value)); });
    return () => { mounted.current = false; listing.current++; off?.(); previous?.focus(); };
  }, []);
  function loadSources(target: BindingProvider, reset: boolean, force = false) {
    const request = ++listing.current;
    const startedAt = networkRevision.current;
    setDirectoryError('');
    if (reset) { setSources([]); setSelectedSource(undefined); }
    if (!bridge) return;
    setReading(true);
    void bridge.listBindingSources(target, force).then(({ items, error, accountId }) => {
      if (!mounted.current || request !== listing.current) return;
      const choices = accountId ? items.map(item => ({ ...item, accountId })) : items;
      if (error) failedListing.current = request;
      setDirectoryError(error ?? '');
      setSources(choices);
      setSelectedSource(previous => previous && choices.find(item => item.id === previous.id && item.accountId === previous.accountId));
    }).catch(value => {
      if (!mounted.current || request !== listing.current) return;
      failedListing.current = request;
      setDirectoryError(message(value));
    }).finally(() => {
      if (!mounted.current || request !== listing.current) return;
      if (failedListing.current === request && startedAt !== networkRevision.current) {
        loadSources(target, false, true);
        return;
      }
      setReading(false);
    });
  }
  useEffect(() => {
    if (online) return;
    const refresh = () => loadSources(provider, true);
    const off = provider === 'netease' ? bridge?.onNeteaseAccountChanged(refresh)
      : provider === 'bilibili' ? bridge?.onBilibiliAccountChanged(refresh)
      : provider === 'qqmusic' ? bridge?.onQQMusicAccountChanged(refresh) : bridge?.onDouyinAccountChanged(refresh);
    const offDirectory = provider === 'qqmusic' ? bridge?.onQQMusicDirectoryChanged(directory => {
      if (directory.accountId && !directory.loading && !directory.error) loadSources(provider, false);
    }) : undefined;
    refresh();
    return () => { listing.current++; off?.(); offDirectory?.(); };
  }, [provider, Boolean(online)]);
  const retryDirectory = useEventCallback(() => {
    if (online) return;
    networkRevision.current++;
    if (failedListing.current === listing.current) loadSources(provider, false, true);
  });
  useEffect(() => {
    window.addEventListener('online', retryDirectory);
    return () => window.removeEventListener('online', retryDirectory);
  }, [retryDirectory]);
  async function run(action: () => Promise<PlaylistBindingsState>) {
    if (working || !ready) return;
    setWorking(true); setError('');
    try {
      const value = await action();
      if (mounted.current) { setState(value); setSourceInput(''); setSelectedSource(undefined); }
    }
    catch (value) { if (mounted.current) setError(message(value)); }
    finally { if (mounted.current) setWorking(false); }
  }
  async function check(action: () => Promise<PlaylistBindingsState>) {
    setError('');
    try { const value = await action(); if (mounted.current) setState(value); }
    catch (value) { if (mounted.current) setError(message(value)); }
  }
  const bindings = state.bindings.filter(item => item.playlistId === playlist?.id);
  const allChecking = bindings.length > 0 && bindings.every(item => item.checking);
  const providerOption = bindingSources[provider];
  const folderLabels = provider === 'douyin' ? douyinFolderLabels(sources) : null;
  const source = online?.id ?? (selectedSource?.id || sourceInput.trim());
  const alreadyBound = online && bindings.some(item => item.provider === provider && item.sourceId === source);
  const expectedQQAccount = provider === 'qqmusic' ? online?.account ?? selectedSource?.accountId : undefined;
  const expectedDouyinAccount = provider === 'douyin' ? selectedSource?.accountId : undefined;
  const accountChanged = Boolean(online?.account && expectedQQAccount !== qqAccount);
  async function openAccount() {
    if (!bridge || provider === 'netease' || openingAccount) return;
    setOpeningAccount(true);
    setError('');
    try {
      if (provider === 'qqmusic') await bridge.qqMusicLogin();
      else if (provider === 'douyin') await bridge.douyinLogin();
      else await bridge.bilibiliLogin();
    }
    catch (value) { if (mounted.current) setError(message(value)); }
    finally { if (mounted.current) setOpeningAccount(false); }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={panel} tabIndex={-1} className="modal library-modal bindings-modal" role="dialog" aria-modal="true" aria-labelledby="bindings-title"
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          if (!panel.current?.querySelector('select:where(:open)')) onClose();
        }
        if (event.key === 'Tab') {
          const controls = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)') || []);
          const first = controls[0], last = controls.at(-1);
          if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      }}>
      <header className="bindings-title"><h2 id="bindings-title"><Link2 size={20} />歌单绑定</h2><button className="icon-button" aria-label="关闭歌单绑定" onClick={onClose}><X size={18} /></button></header>
      <p>{online ? `自动将「${online.name}」的歌曲加入所选歌单。`
        : `将在线歌单或收藏夹的内容自动加入「${playlist?.name}」。`}应用运行时每 10 分钟检查新增，返回主窗口时也会检查 B 站收藏夹。</p>
      <p className="bindings-hint">远端删除或解除绑定后，已导入的内容仍保留。你主动移除的歌曲也会继续跳过。开启「歌单与收藏」同步后，绑定会随歌单同步。</p>
      {online && <div className="bindings-form">
        <label>本地歌单<FieldSelect aria-label="本地歌单" value={playlist?.id ?? ''} disabled={working}
          onChange={event => { setTargetId(event.target.value); setError(''); }}>
          {online.playlists.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </FieldSelect></label>
      </div>}
      <div className="bindings-existing" aria-label="已绑定来源">
        {bindings.map(item => <article className="binding-card" key={item.id}>
          <strong>{bindingSources[item.provider].name} · {item.name || item.sourceId}</strong>
          <span>{item.checking ? '正在检查新增' : item.lastCheckedAt
            ? `上次检查 ${new Date(item.lastCheckedAt).toLocaleString()} · 新增 ${item.added} 首` : '等待首次导入'}</span>
          {item.unavailable > 0 && <span>{item.unavailable} 项失效或当前类型不支持，已跳过</span>}
          {item.error && <span className="form-error" role="alert">{item.error}</span>}
          <div className="binding-card-actions">
            <button className="command" disabled={!ready || item.checking} aria-label={`检查新增：${item.name || item.sourceId}`}
              onClick={() => void check(() => bridge!.syncPlaylistBinding(item.id))}>
              {item.checking ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}检查新增
            </button>
            <button className="command" disabled={working || !ready} onClick={() => void run(() => bridge!.removePlaylistBinding(item.id))}><Unlink size={14} />解除绑定</button>
          </div>
        </article>)}
        {!bindings.length && <p><Unlink size={14} aria-hidden="true" />尚未绑定来源</p>}
      </div>
      {playlist && bindings.length > 0 && <button className="command" disabled={allChecking || !ready} onClick={() => void check(() => bridge!.syncPlaylistBindings(playlist.id))}>
        <RefreshCw size={15} />立即检查新增</button>}
      <form className="bindings-form" onSubmit={event => {
        event.preventDefault();
        if (playlist && source && !alreadyBound && !accountChanged) {
          void run(() => bridge!.bindPlaylistSource({ playlistId: playlist.id, provider, source, expectedQQAccount, expectedDouyinAccount }));
        }
      }}>
        {!online && <>
        <label>来源平台<FieldSelect aria-label="绑定来源平台" disabled={working || openingAccount} value={provider} onChange={event => {
          setProvider(event.target.value as BindingProvider); setSourceInput(''); setSelectedSource(undefined); setError('');
        }}>
          {Object.entries(bindingSources).map(([id, item]) => <option value={id} key={id}>{item.name}</option>)}</FieldSelect></label>
        <label>{providerOption.select}{reading && '（读取中）'}
          <FieldSelect aria-label="选择远端歌单或收藏夹" value={selectedSource?.id ?? ''} disabled={working || reading || !sources.length} onChange={event => {
            setSelectedSource(sources.find(item => item.id === event.target.value)); setSourceInput('');
          }}>
            <option value="">请选择，或在下方粘贴链接</option>{sources.map(item => <option key={item.id} value={item.id}>
              {folderLabels?.get(item.id) ?? item.name}{item.count === undefined ? '' : `（${item.count} 项）`}</option>)}
          </FieldSelect></label>
        {directoryError && <p className="form-error" role="alert">{directoryError}</p>}
        {bridge && (providerOption.accountButton || directoryError) && <div className="binding-card-actions">
          {providerOption.accountButton && <button type="button" className="command" disabled={openingAccount || working} onClick={() => void openAccount()}>
            <LogIn size={14} />{providerOption.accountButton}</button>}
          <button type="button" className="command" disabled={reading || working}
            onClick={() => loadSources(provider, false, true)}><RefreshCw size={14} />重新读取</button>
        </div>}
        <label>或粘贴{providerOption.name}链接 / ID
          <input aria-label="远端歌单或收藏夹链接" disabled={working} value={sourceInput} maxLength={2000} onChange={event => {
            setSourceInput(event.target.value); setSelectedSource(undefined);
          }} placeholder={providerOption.placeholder} /></label>
        <p className="bindings-hint">私有歌单或收藏夹需要登录对应平台。网易云可在「设置 → 账号控制」登录。每个歌单最多容纳 10000 首。</p>
        </>}
        {(accountChanged || error || statusError) && <p className="form-error" role="alert">
          {accountChanged ? 'QQ 音乐账号已变化，请重新打开歌单' : error || statusError}
        </p>}
        <button className="command primary" type="submit" disabled={!bridge || !ready || working || !playlist || !source || alreadyBound || accountChanged}>
          {working ? <LoaderCircle size={15} className="spin" /> : <Link2 size={15} />}{alreadyBound ? '已绑定' : '绑定并导入'}</button>
      </form>
    </section>
  </div>;
}
