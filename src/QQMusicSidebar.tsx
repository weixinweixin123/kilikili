import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ChevronDown, Link2, ListChecks, LoaderCircle, LogIn, Plus, RefreshCcw, Search } from 'lucide-react';
import type { AccountState, PlaylistDisplayMode, QQMusicDirectory } from './types';
import { ActionMenu } from './ActionMenu';
import type { LibraryDialog } from './MusicLibrary';
import { OnlinePlaylistList, SidebarAccount, type OnlinePlaylistEntry } from './OnlinePlaylistList';
import { PlaylistPagination } from './PlaylistPagination';

const collectionPageSize = 30;

export function QQMusicSidebar({ displayMode, reorderAnimation, playCounts, ready, directory, directoryError, syncing, managing,
  visibleItems, pinnedIds, preferencesError, preferencesReady, orderReady, onlineSelectedId, hasPublicPreview, onBrowse, onSelect, onFollow,
  onOnlineSelect, onLogin, onLogout, onSync, onDirectoryRetry, onManage, onCreate, onPreferencesRetry, onReorder, moveSource, onDialog }: {
  displayMode: PlaylistDisplayMode;
  reorderAnimation: boolean;
  playCounts?: ReadonlyMap<string, number>;
  ready: boolean;
  directory?: QQMusicDirectory;
  directoryError: string;
  syncing: boolean;
  managing: boolean;
  visibleItems: OnlinePlaylistEntry[];
  pinnedIds: ReadonlySet<string>;
  preferencesError: string;
  preferencesReady: boolean;
  orderReady: boolean;
  onlineSelectedId?: string;
  hasPublicPreview: boolean;
  onBrowse(): void;
  onSelect(id: string): void;
  onFollow(value: string): Promise<void>;
  onOnlineSelect(id: string): void;
  onLogin(): void;
  onLogout(): Promise<void>;
  onSync(): void;
  onDirectoryRetry(): void;
  onManage(): void;
  onCreate(): void;
  onPreferencesRetry(): void;
  onReorder(from: string, target: string, after: boolean): void;
  moveSource?: { id: string; playlistId: string; name: string };
  onDialog(dialog: LibraryDialog): void;
}) {
  const [adding, setAdding] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);
  const [hasBindings, setHasBindings] = useState(false);
  const [pageChoice, setPageChoice] = useState<{ account: string; selected?: string; page: number }>();
  const account = directory?.accountId || '';
  const [profile, setProfile] = useState<AccountState['profile']>(null);
  const currentProfile = profile?.id === account ? profile : null;
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const closeMenu = useCallback(() => setMenu(undefined), []);
  useEffect(() => {
    if (!account || !window.shengban) { setProfile(null); return; }
    let active = true;
    void window.shengban.qqMusicAccount(true).then(({ profile }) => {
      if (active && profile?.id === account) setProfile(profile);
    }).catch(() => { /* Playlist access is independent of profile availability. */ });
    return () => { active = false; };
  }, [account, directory]);
  const totalPages = Math.max(1, Math.ceil(visibleItems.length / collectionPageSize));
  const selectedIndex = visibleItems.findIndex(item => item.id === onlineSelectedId);
  const selectedPage = selectedIndex < 0 ? 1 : Math.floor(selectedIndex / collectionPageSize) + 1;
  const page = pageChoice && pageChoice.account === account && pageChoice.selected === onlineSelectedId
    ? Math.min(pageChoice.page, totalPages) : selectedPage;
  const pageItems = visibleItems.slice((page - 1) * collectionPageSize, page * collectionPageSize);
  const hasFollowed = visibleItems.some(item => item.followed);
  useEffect(() => {
    const bridge = window.shengban;
    if (!bridge) return;
    let active = true, subscriptionUpdated = false;
    const apply = (state: Awaited<ReturnType<typeof bridge.playlistBindingsStatus>>) => {
      setHasBindings(state.bindings.some(binding => binding.provider === 'qqmusic'));
    };
    const unsubscribe = bridge.onPlaylistBindingsChanged(state => {
      subscriptionUpdated = true;
      if (active) apply(state);
    });
    void bridge.playlistBindingsStatus().then(state => {
      if (active && !subscriptionUpdated) apply(state);
    }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !input.trim()) return;
    setBusy(true);
    setError('');
    try {
      await onFollow(input);
      setInput('');
      setAdding(false);
    } catch (value) {
      setError(value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '关注失败，请重试');
    } finally { setBusy(false); }
  }

  async function logout() {
    setLoggingOut(true);
    try { await onLogout(); }
    finally { setLoggingOut(false); }
  }

  return <section className="playlist-navigation netease-sidebar" aria-label="QQ 音乐歌单">
    <div className="section-heading">
      <h2><button type="button" className="qqmusic-heading-menu" title="浏览 QQ 音乐或通过链接关注歌单"
        aria-haspopup="menu" aria-expanded={Boolean(menu)} onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.left, y: rect.bottom + 4 });
        }}>QQ 音乐歌单<ChevronDown size={13} aria-hidden="true" /></button></h2>
      {menu && <ActionMenu label="QQ 音乐歌单" position={menu} onClose={closeMenu} actions={[
        { label: '浏览 QQ 音乐', icon: Search, run: onBrowse },
        { label: adding ? '收起歌单链接' : '通过链接关注歌单', icon: Link2, disabled: !ready || busy,
          run: () => { setAdding(!adding); setError(''); } },
      ]} />}
      <div className="netease-heading-tools">
        <button className="icon-button" aria-label="新建 QQ 音乐歌单" title="新建 QQ 音乐歌单"
          disabled={!account || !preferencesReady} onClick={onCreate}><Plus size={16} /></button>
        <button className="icon-button" aria-label="管理显示的 QQ 音乐歌单" title="管理显示的歌单"
          disabled={!account || !preferencesReady} aria-pressed={managing} onClick={onManage}><ListChecks size={16} /></button>
        <button className="icon-button" aria-label="同步 QQ 音乐歌单" title="同步 QQ 音乐歌单"
          disabled={!window.shengban || !ready || syncing || !(account || hasFollowed || hasBindings || hasPublicPreview)}
          aria-busy={syncing} onClick={onSync}>
          <RefreshCcw size={16} className={syncing ? 'spin' : ''} />
        </button>
      </div>
    </div>
    <div className="netease-account">
      {account ? <SidebarAccount key={account} name={currentProfile?.name || 'QQ 音乐用户'} avatar={currentProfile?.avatar}
        logoutLabel="退出 QQ 音乐登录" loggingOut={loggingOut} onLogout={() => void logout()} />
        : window.shengban && <button className="command" type="button" onClick={onLogin} aria-label="登录 QQ 音乐">
          <LogIn size={16} />登录 QQ 音乐
        </button>}
    </div>
    {adding && <form className="qqmusic-follow-form" onSubmit={submit}
      onKeyDown={event => { if (!busy && event.key === 'Escape') { event.stopPropagation(); setAdding(false); } }}>
      <input aria-label="QQ 音乐歌单链接" placeholder="粘贴歌单链接" maxLength={1000} value={input} onChange={event => setInput(event.target.value)} autoFocus />
      <button className="command" disabled={busy || !input.trim()}>{busy ? '正在读取' : '关注'}</button>
      {error && <p className="netease-error" role="alert">{error}</p>}
    </form>}
    {directory?.loading && !directoryError && <p className="history-empty" role="status">
      <LoaderCircle size={14} className="spin" />正在读取 QQ 音乐歌单
    </p>}
    {directoryError && <div className="netease-error" role="alert">
      <span>{directoryError}</span><button className="icon-button" aria-label="重试 QQ 音乐歌单更新" title="重试"
        disabled={syncing} onClick={onDirectoryRetry}><RefreshCcw size={15} /></button>
    </div>}
    {preferencesError && <div className="netease-error" role="alert">
      <span>{preferencesError}</span><button className="icon-button" aria-label="重试 QQ 音乐歌单设置" title="重试"
        onClick={onPreferencesRetry}><RefreshCcw size={15} /></button>
    </div>}
    {preferencesReady && Boolean(directory?.items.length) && !visibleItems.length && <p className="history-empty">未选择显示的账号歌单</p>}
    {visibleItems.length > 0 && <OnlinePlaylistList provider="qqmusic" account={account} page={page}
      items={pageItems} selectedId={managing ? undefined : onlineSelectedId} displayMode={displayMode} playCounts={playCounts}
      pinnedIds={pinnedIds} orderReady={orderReady} reorderAnimation={reorderAnimation}
      moveSource={moveSource} onReorder={onReorder} onDialog={onDialog} onManage={preferencesReady ? onManage : undefined}
      onSelect={item => {
        setPageChoice({ account, selected: item.id, page });
        if (item.followed) onSelect('qqmusic-' + item.id);
        else onOnlineSelect(item.id);
      }} />}
    {totalPages > 1 && <PlaylistPagination label="QQ 音乐账号歌单" page={page} totalPages={totalPages}
      hasMore={page < totalPages} disabled={false} onChange={next => {
        setPageChoice({ account, selected: onlineSelectedId, page: next });
      }} />}
  </section>;
}
