import { useEffect, useRef, useState } from 'react';
import { Link2, LoaderCircle, RefreshCw, Unlink, X } from 'lucide-react';
import type { Playlist } from '../shared/library.mjs';
import type { BindingProvider, PlaylistBindingsState } from './types';

const bridge = window.shengban;
const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '歌单绑定操作失败，请重试';

export function PlaylistBindingsDialog({ playlist, onClose }: { playlist: Playlist; onClose(): void }) {
  const [state, setState] = useState<PlaylistBindingsState>({ busy: false, bindings: [] });
  const [provider, setProvider] = useState<BindingProvider>('netease');
  const [source, setSource] = useState('');
  const [sources, setSources] = useState<{ id: string; name: string; count: number }[]>([]);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [working, setWorking] = useState(false);
  const [ready, setReady] = useState(false);
  const mounted = useRef(false), listing = useRef(0);
  const panel = useRef<HTMLElement>(null);
  const locked = working || state.busy;
  useEffect(() => {
    mounted.current = true;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const off = bridge?.onPlaylistBindingsChanged(value => { if (mounted.current) setState(value); });
    if (bridge) void bridge.playlistBindingsStatus().then(value => { if (mounted.current) { setState(value); setReady(true); } })
      .catch(value => { if (mounted.current) setError(message(value)); });
    return () => { mounted.current = false; listing.current++; off?.(); previous?.focus(); };
  }, []);
  useEffect(() => {
    const request = ++listing.current;
    setSources([]); setSource(''); setError('');
    if (!bridge) return;
    setReading(true);
    void bridge.listBindingSources(provider).then(value => { if (mounted.current && request === listing.current) setSources(value); })
      .catch(value => { if (mounted.current && request === listing.current) setError(message(value)); })
      .finally(() => { if (mounted.current && request === listing.current) setReading(false); });
  }, [provider]);
  async function run(action: () => Promise<PlaylistBindingsState>) {
    if (locked || !ready) return;
    setWorking(true); setError('');
    try { const value = await action(); if (mounted.current) { setState(value); setSource(''); } }
    catch (value) { if (mounted.current) setError(message(value)); }
    finally { if (mounted.current) setWorking(false); }
  }
  const bindings = state.bindings.filter(item => item.playlistId === playlist.id);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={panel} tabIndex={-1} className="modal library-modal bindings-modal" role="dialog" aria-modal="true" aria-labelledby="bindings-title"
      onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
        if (event.key === 'Tab') {
          const controls = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)') || []);
          const first = controls[0], last = controls.at(-1);
          if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      }}>
      <header className="bindings-title"><h2 id="bindings-title"><Link2 size={20} />歌单绑定</h2><button className="icon-button" aria-label="关闭歌单绑定" onClick={onClose}><X size={18} /></button></header>
      <p>将网易云歌单或 B站收藏夹的内容自动加入「{playlist.name}」。应用运行时每 10 分钟检查新增，重复内容自动跳过。</p>
      <p className="bindings-hint">只追加，不修改远端。远端删除或解除绑定后，已导入的内容仍保留；你主动移除的歌曲也不会被同一绑定反复加回。绑定在本机保存。</p>
      <div className="bindings-existing" aria-label="已绑定来源">
        {bindings.map(item => <article className="binding-card" key={item.id}>
          <strong>{item.provider === 'netease' ? '网易云歌单' : 'B站收藏夹'} · {item.name || item.sourceId}</strong>
          <span>{item.lastCheckedAt ? `上次检查 ${new Date(item.lastCheckedAt).toLocaleString()} · 新增 ${item.added} 首` : '等待首次导入'}</span>
          {item.unavailable > 0 && <span>{item.unavailable} 项失效或当前类型不支持，已跳过</span>}
          {item.error && <span className="form-error" role="alert">{item.error}</span>}
          <button className="command" disabled={locked || !ready} onClick={() => void run(() => bridge!.removePlaylistBinding(item.id))}><Unlink size={14} />解除绑定</button>
        </article>)}
        {!bindings.length && <p>此歌单还没有绑定来源。</p>}
      </div>
      {bindings.length > 0 && <button className="command" disabled={locked || !ready} onClick={() => void run(() => bridge!.syncPlaylistBindings(playlist.id))}>
        {locked ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}立即检查新增</button>}
      <form className="bindings-form" onSubmit={event => { event.preventDefault(); void run(() => bridge!.bindPlaylistSource({ playlistId: playlist.id, provider, source })); }}>
        <label>来源平台<select aria-label="绑定来源平台" disabled={locked} value={provider} onChange={event => setProvider(event.target.value as BindingProvider)}>
          <option value="netease">网易云歌单</option><option value="bilibili">B站收藏夹</option></select></label>
        <label>选择当前账号的{provider === 'netease' ? '歌单' : '收藏夹'}{reading && '（读取中）'}
          <select aria-label="选择远端歌单或收藏夹" value={sources.some(item => item.id === source) ? source : ''} disabled={locked || reading || !sources.length} onChange={event => setSource(event.target.value)}>
            <option value="">请选择，或在下方粘贴链接</option>{sources.map(item => <option key={item.id} value={item.id}>{item.name}（{item.count} 项）</option>)}
          </select></label>
        <label>或粘贴{provider === 'netease' ? '网易云歌单' : 'B站收藏夹'}链接 / ID
          <input aria-label="远端歌单或收藏夹链接" disabled={locked} value={source} maxLength={2000} onChange={event => setSource(event.target.value)} placeholder={provider === 'netease' ? 'https://music.163.com/#/playlist?id=…' : 'https://space.bilibili.com/…/favlist?fid=…'} /></label>
        <p className="bindings-hint">私有收藏夹需要在「设置 → 账号控制」登录对应平台。每个歌单最多容纳 10000 首；容量不足或读取失败时保留原内容，并显示重试提示。</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="command primary" type="submit" disabled={!bridge || !ready || locked || !source.trim()}>{locked ? <LoaderCircle size={15} className="spin" /> : <Link2 size={15} />}绑定并导入</button>
      </form>
    </section>
  </div>;
}
