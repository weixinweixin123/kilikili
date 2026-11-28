import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Play, RefreshCcw, Search, X } from 'lucide-react';
import type { Playlist } from '../shared/library.mjs';
import type { NeteaseMixDirectory } from './NeteasePage';

export type PlaylistChoice = { source: 'local'; id: string } | { source: 'netease'; id: string; account: string };
type Option = PlaylistChoice & { name: string; count: number };
const keyOf = (item: PlaylistChoice) => item.source === 'local' ? `local:${item.id}` : `netease:${item.account}:${item.id}`;

export function MultiPlaylistDialog({ playlists, cloud, onRetry, onPlay, onClose }: {
  playlists: Playlist[];
  cloud: NeteaseMixDirectory;
  onRetry(): void;
  onPlay(choices: PlaylistChoice[], signal: AbortSignal, onProgress: (current: number) => void): Promise<void>;
  onClose(): void;
}) {
  const panel = useRef<HTMLElement>(null);
  const request = useRef<AbortController | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const options: Option[] = [
    ...playlists.map(item => ({ source: 'local' as const, id: item.id, name: item.name, count: item.tracks.length })),
    ...cloud.items.map(item => ({ source: 'netease' as const, id: item.id, name: item.name, count: item.count, account: cloud.account })),
  ];
  const available = new Map(options.filter(item => item.count > 0).map(item => [keyOf(item), item]));
  const selected = selection.flatMap(key => { const item = available.get(key); return item ? [item] : []; });
  const selectedOrder = new Map(selected.map((item, index) => [keyOf(item), index + 1]));
  const filtered = options.filter(item => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  function close() {
    request.current?.abort();
    onClose();
  }

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };
    document.addEventListener('keydown', escape, true);
    return () => {
      request.current?.abort();
      document.removeEventListener('keydown', escape, true);
      if (previous?.isConnected) previous.focus();
    };
  }, [onClose]);

  async function start() {
    if (request.current || selected.length < 2) return;
    const controller = new AbortController();
    request.current = controller;
    setProgress(1);
    setError('');
    try {
      await onPlay(selected, controller.signal, setProgress);
      if (!controller.signal.aborted) onClose();
    } catch (value) {
      if (!controller.signal.aborted) setError(value instanceof Error ? value.message : '读取歌单失败，请重试');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setProgress(0);
    }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal library-modal multi-playlist-modal" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="multi-playlist-title">
      <header className="modal-heading">
        <h2 id="multi-playlist-title">多歌单播放</h2>
        <button className="icon-button" title="关闭" aria-label="关闭多歌单播放" onClick={close}><X size={18} /></button>
      </header>
      <div className="multi-playlist-body">
        <label className="netease-picker-search"><Search size={16} />
          <input type="search" aria-label="搜索歌单" placeholder="搜索歌单" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        {(cloud.loading || cloud.error) && <div className="multi-playlist-status" role={cloud.error ? 'alert' : 'status'}>
          {cloud.error ? <>
            <span>网易云歌单读取失败。{cloud.error}</span>
            <button className="icon-button" aria-label="重试读取网易云歌单" title="重试" disabled={Boolean(progress)} onClick={onRetry}><RefreshCcw size={15} /></button>
          </> : <><LoaderCircle size={15} className="spin" />正在读取网易云歌单</>}
        </div>}
        <div className="netease-picker-list multi-playlist-options">
          {filtered.map(item => {
            const key = keyOf(item);
            const order = selectedOrder.get(key);
            return <label className={`netease-picker-row${order ? ' checked' : ''}`} key={key}>
              <input type="checkbox" checked={Boolean(order)} disabled={!item.count || Boolean(progress)}
                onChange={event => {
                  const checked = event.target.checked;
                  setSelection(previous => checked ? [...previous.filter(value => value !== key), key] : previous.filter(value => value !== key));
                  setError('');
                }} />
              <span className="netease-picker-name"><strong title={item.name}>{item.name}</strong>
                <small>{item.source === 'local' ? '本地' : '网易云'} · {item.count} 首</small>
              </span>
              {order && <span className="multi-playlist-order" aria-label={`勾选顺序第 ${order} 个`}>{order}</span>}
            </label>;
          })}
          {!filtered.length && <p className="multi-playlist-status">{query ? '没有匹配的歌单' : '暂无歌单'}</p>}
        </div>
        {error && <div className="netease-error multi-playlist-error" role="alert">{error}</div>}
        <footer className="netease-picker-footer multi-playlist-footer">
          <span className="multi-playlist-status" role="status">{progress ? `正在读取歌单 ${progress} / ${selected.length}`
            : selected.length < 2 ? '请至少勾选 2 个歌单' : `已选 ${selected.length} 个 · 按勾选顺序加入队列`}</span>
          <button className="command" onClick={close}>取消</button>
          <button className="command primary" disabled={selected.length < 2 || Boolean(progress)} onClick={() => void start()}>
            {progress ? <LoaderCircle size={15} className="spin" /> : <Play size={15} />}播放
          </button>
        </footer>
      </div>
    </section>
  </div>;
}
