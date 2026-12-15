import { libraryPlaylistKey, usePlaylistCustomization } from './PlaylistCustomization';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ListMusic, LoaderCircle, Play, RefreshCcw, Search, X } from 'lucide-react';
import type { Playlist } from '../shared/library.mjs';
import { qqMusicPlaylistId } from '../shared/qqmusic.mjs';
import type { NeteaseMixDirectory } from './NeteasePage';
import type { QQMusicDirectory } from './types';
import { TrackThumbnail } from './PlaylistPresentation';

export type PlaylistChoice = { source: 'local'; id: string } | { source: 'qqmusic'; id: string } |
  { source: 'netease'; id: string; account: string } | { source: 'qqmusic-account'; id: string; account: string };
type Option = PlaylistChoice & { name: string; count?: number; cover?: string };
const keyOf = (item: PlaylistChoice) => 'account' in item ? `${item.source}:${item.account}:${item.id}` : `${item.source}:${item.id}`;

export function MultiPlaylistDialog({ playlists, cloud, qqAccount, qqItems, qqLoading, qqError, onRetry, onRetryQQ, onPlay, onClose }: {
  playlists: Playlist[];
  cloud: NeteaseMixDirectory;
  qqAccount: string;
  qqItems: QQMusicDirectory['items'];
  qqLoading: boolean;
  qqError: string;
  onRetry(): void;
  onRetryQQ(): void;
  onPlay(choices: PlaylistChoice[], signal: AbortSignal, onProgress: (current: number) => void): Promise<void>;
  onClose(): void;
}) {
  const custom = usePlaylistCustomization();
  const panel = useRef<HTMLElement>(null);
  const request = useRef<AbortController | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const options = useMemo<Option[]>(() => {
    const accountPlaylistIds = new Set(qqItems.map(item => `qqmusic-${item.id}`));
    return [
      ...playlists.filter(item => !accountPlaylistIds.has(item.id)).map(item => ({
        source: qqMusicPlaylistId(item.id) ? 'qqmusic' as const : 'local' as const, id: item.id, name: item.name,
        count: item.tracks.length, cover: item.tracks.find(track => track.cover)?.cover,
      })),
      ...cloud.items.map(item => ({
        source: 'netease' as const, id: item.id, name: item.name, count: item.count, cover: item.cover, account: cloud.account,
      })),
      ...qqItems.map(item => ({
        source: 'qqmusic-account' as const, id: item.id, name: item.name, count: item.count, cover: item.cover, account: qqAccount,
      })),
    ];
  }, [playlists, cloud.items, cloud.account, qqItems, qqAccount]);
  const available = new Map(options.filter(item => item.count !== 0).map(item => [keyOf(item), item]));
  const selected = selection.flatMap(key => { const item = available.get(key); return item ? [item] : []; });
  const selectedOrder = new Map(selected.map((item, index) => [keyOf(item), index + 1]));
  const filtered = options.filter(item => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  function close() {
    request.current?.abort();
    onClose();
  }

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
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
        <h2 id="multi-playlist-title"><ListMusic size={18} aria-hidden="true" />多歌单播放</h2>
        <button className="icon-button" title="关闭" aria-label="关闭多歌单播放" onClick={close}><X size={18} /></button>
      </header>
      <div className="multi-playlist-body">
        <label className="netease-picker-search"><Search size={16} />
          <input type="search" aria-label="搜索歌单" placeholder="搜索歌单" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        {[
          { label: '网易云歌单', loading: cloud.loading, error: cloud.error && `网易云歌单读取失败。${cloud.error}`, retry: onRetry },
          { label: ' QQ 音乐歌单', loading: qqLoading, error: qqError, retry: onRetryQQ },
        ].map(({ label, loading, error, retry }) => (loading || error) && <div key={label}
          className="multi-playlist-status" role={error ? 'alert' : 'status'}>
          {error ? <>
            <span>{error}</span>
            <button className="icon-button" aria-label={`重试读取${label}`} title="重试" disabled={Boolean(progress)}
              onClick={retry}><RefreshCcw size={15} /></button>
          </> : <><LoaderCircle size={15} className="spin" />{`正在读取${label}`}</>}
        </div>)}
        <div className="netease-picker-list multi-playlist-options" style={{ flexBasis: `${Math.max(1, options.length) * 56}px` }}>
          {filtered.map(item => {
            const key = keyOf(item);
            const order = selectedOrder.get(key);
            const editKey = item.source === 'netease' ? 'netease:' + item.id
              : item.source === 'qqmusic-account' ? 'qqmusic:' + item.id : libraryPlaylistKey(item.id);
            return <label className={`netease-picker-row${order ? ' checked' : ''}`} key={key}>
              <TrackThumbnail cover={custom?.edits?.[editKey]?.cover || item.cover} />
              <span className="netease-picker-name"><strong title={item.name}>{item.name}</strong>
                <small>{{ local: '本地', netease: '网易云', qqmusic: 'QQ 音乐', 'qqmusic-account': 'QQ 音乐' }[item.source]}
                  {item.count === undefined ? ' · 曲目数待确认' : ` · ${item.count} 首`}</small>
              </span>
              <span className="multi-playlist-choice">
                <input type="checkbox" checked={Boolean(order)} disabled={item.count === 0 || Boolean(progress)}
                  onChange={event => {
                    const checked = event.target.checked;
                    setSelection(previous => checked ? [...previous.filter(value => value !== key), key] : previous.filter(value => value !== key));
                    setError('');
                  }} />
                {order && <span className="multi-playlist-order" aria-label={`勾选顺序第 ${order} 个`}>{order}</span>}
              </span>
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
