import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ListChecks, LoaderCircle, Music2, RefreshCcw, Search, Square, X } from 'lucide-react';
import { loadNeteaseDirectory } from '../shared/netease-directory.mjs';
import type { NeteaseCollection, NeteaseProfile } from './types';

const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '读取失败，请重试';

interface PlaylistPickerItem {
  id: string;
  name: string;
  count?: number;
  cover?: string;
  owner?: string;
}

interface Props<T extends PlaylistPickerItem> {
  platform: string;
  profileName?: string;
  selected: string[] | null;
  directory?: T[];
  loadDirectory?(isCurrent: () => boolean): Promise<T[] | null>;
  onSave(ids: string[], directory: T[]): Promise<void>;
  onClose(): void;
}

export function NeteasePlaylistPicker({ profile, ...props }: Omit<Props<NeteaseCollection>, 'platform' | 'profileName' | 'loadDirectory'> & { profile: NeteaseProfile }) {
  return <OnlinePlaylistPicker {...props} platform="网易云" profileName={profile.name}
    loadDirectory={isCurrent => loadNeteaseDirectory(page => window.shengban!.neteasePlaylists(page), isCurrent)} />;
}

export function OnlinePlaylistPicker<T extends PlaylistPickerItem>({ platform, profileName, selected, directory, loadDirectory, onSave, onClose }: Props<T>) {
  const [items, setItems] = useState<T[]>(directory || []);
  const [draft, setDraft] = useState(() => new Set(selected || directory?.map(item => item.id) || []));
  const [loaded, setLoaded] = useState(Boolean(directory));
  const [loading, setLoading] = useState(!directory);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const mounted = useRef(true);
  const callbacks = useRef({ onClose, saving });
  callbacks.current = { onClose, saving };
  useEffect(() => {
    mounted.current = true;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (!callbacks.current.saving) callbacks.current.onClose();
    };
    document.addEventListener('keydown', key, true);
    return () => {
      mounted.current = false;
      document.removeEventListener('keydown', key, true);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => {
    if (!loadDirectory || directory && !attempt) return;
    let current = true;
    setLoading(true); setError(''); setLoaded(false);
    void loadDirectory(() => current).then(result => {
      if (!current || !result) return;
      setItems(result);
      if (selected === null) setDraft(new Set(result.map(item => item.id)));
      setLoaded(true);
    }).catch(value => { if (current) setError(message(value)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [attempt]);
  const filtered = useMemo(() => {
    const text = query.trim().toLocaleLowerCase();
    return text ? items.filter(item => `${item.name} ${item.owner ?? ''}`.toLocaleLowerCase().includes(text)) : items;
  }, [items, query]);
  const count = items.filter(item => draft.has(item.id)).length;
  async function save() {
    if (!loaded || saving) return;
    setSaving(true); setError('');
    try { await onSave([...draft], items); }
    catch (value) { if (mounted.current) setError(message(value)); }
    finally { if (mounted.current) setSaving(false); }
  }
  return <section ref={panel} className="playlist-page netease-page netease-picker" aria-label={`管理${platform}歌单`}>
    <header className="netease-picker-heading">
      <button className="icon-button" title="返回歌单" aria-label={`返回${platform}歌单`} disabled={saving} onClick={onClose}><ArrowLeft size={20} /></button>
      <div><h1>显示的{platform}歌单</h1>{profileName && <p>{profileName}</p>}</div>
    </header>
    <div className="netease-picker-tools">
      <label className="netease-picker-search"><Search size={16} />
        <input type="search" placeholder="搜索歌单" aria-label={`搜索${platform}歌单`} value={query} onChange={event => setQuery(event.target.value)} />
        {query && <button className="icon-button" title="清除搜索" aria-label="清除歌单搜索" onClick={() => setQuery('')}><X size={14} /></button>}
      </label>
      <div className="netease-picker-selection">
        <span role="status">已选 {count} / {items.length}</span>
        <button className="command" disabled={!loaded || saving} onClick={() => setDraft(previous => new Set([...previous, ...items.map(item => item.id)]))}><ListChecks size={15} />全选</button>
        <button className="command" disabled={!loaded || saving} onClick={() => setDraft(new Set())}><Square size={14} />全不选</button>
      </div>
    </div>
    {error && <div className="netease-error" role="alert"><span>{error}</span>
      {!loaded && <button className="icon-button" title="重试" aria-label="重试读取全部歌单" disabled={loading} onClick={() => setAttempt(value => value + 1)}><RefreshCcw size={16} /></button>}
    </div>}
    <div className="netease-picker-list">
      {loading ? <div className="playlist-empty" role="status"><LoaderCircle className="spin" size={24} /><p>正在读取全部歌单</p></div>
        : loaded && filtered.map(item => <label className={`netease-picker-row${draft.has(item.id) ? ' checked' : ''}`} key={item.id}>
          <input type="checkbox" aria-label={item.name} data-picker-id={item.id} checked={draft.has(item.id)} disabled={saving}
            onChange={event => setDraft(previous => {
              const next = new Set(previous);
              if (event.target.checked) next.add(item.id); else next.delete(item.id);
              return next;
            })} />
          <PickerCover cover={item.cover ?? ''} />
          <span className="netease-picker-name"><strong title={item.name}>{item.name}</strong>
            <small>{item.count === undefined ? '曲目数待确认' : `${item.count} 首`}{item.owner && ` · ${item.owner}`}</small>
          </span>
        </label>)}
      {loaded && !filtered.length && <div className="playlist-empty"><Music2 size={28} /><p>{query ? '没有匹配的歌单' : '暂无歌单'}</p></div>}
    </div>
    <footer className="netease-picker-footer">
      <button className="command" disabled={saving} onClick={onClose}><X size={15} />取消</button>
      <button className="command primary" disabled={!loaded || saving} onClick={() => void save()}>
        {saving ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}保存
      </button>
    </footer>
  </section>;
}

function PickerCover({ cover }: { cover: string }) {
  const [failed, setFailed] = useState(false);
  return <span className="netease-picker-cover">{cover && !failed
    ? <img src={cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    : <Music2 size={20} />}</span>;
}
