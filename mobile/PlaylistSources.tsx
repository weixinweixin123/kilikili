import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link2, RefreshCw, Unlink2, X } from 'lucide-react';
import type { Playlist } from '../shared/library.mjs';
import { qqMusicPlaylistId } from '../shared/qqmusic.mjs';
import type { useSourceBindings } from './source-bindings';
import type { useQQMusicAccount } from './qqmusic-account';
import { douyinBindingUnavailable, guardDouyinSession, listDouyinCollections, type readDouyinCollectionsAccount } from './douyin-collections';
import { bindingSourceId, douyinFolderLabels } from '../shared/playlist-bindings.mjs';
import { onNetworkRecovery } from './network-events';

const providers = { qqmusic: 'QQ 音乐', netease: '网易云音乐', bilibili: 'B站收藏夹', douyin: '抖音收藏夹' };
type Source = keyof typeof providers;

export function BindQQPlaylistDialog({ source, playlists, initialTarget, account, bindings, onClose }: {
  source: { id: string; name: string; account?: string };
  playlists: Playlist[];
  initialTarget: string;
  account: string | undefined;
  bindings: ReturnType<typeof useSourceBindings>;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState(initialTarget);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const playlist = playlists.find(item => item.id === target) ?? playlists[0];
  const binding = bindings.items.find(item => item.provider === 'qqmusic' && item.sourceId === source.id && item.playlistId === playlist?.id);
  const check = binding && bindings.checks[binding.id];
  const accountChanged = Boolean(source.account && source.account !== account);

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!playlist || working || binding || accountChanged) return;
    setWorking(true);
    setError('');
    try { await bindings.bind(playlist.id, 'qqmusic', source.id, { qqAccount: source.account }); }
    catch (value) { setError(value instanceof Error ? value.message : '绑定失败，请重试'); }
    finally { setWorking(false); }
  }

  return <dialog className="mobile-binding-dialog" ref={dialog} aria-labelledby="mobile-binding-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="mobile-binding-heading">
      <h2 id="mobile-binding-title">绑定到本地歌单</h2>
      <button type="button" className="icon-button" aria-label="关闭绑定" onClick={onClose}><X size={18} /></button>
    </div>
    <form onSubmit={event => void submit(event)}>
      <p>应用运行时，每 10 分钟检查「{source.name}」并导入新增歌曲。</p>
      <label>本地歌单<select value={playlist?.id ?? ''} disabled={working} onChange={event => {
        setTarget(event.target.value);
        setError('');
      }}>
        {playlists.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      {(error || check?.error || accountChanged) && <p className="source-binding-error" role="alert">
        {error || (accountChanged ? 'QQ 音乐账号已变化，请重新打开歌单' : check?.error)}
      </p>}
      {binding && !working && !check?.error && <p role="status">{check?.added ? `已导入 ${check.added} 首歌曲` : '此歌单已绑定'}</p>}
      <button className="primary" type="submit" disabled={!playlist || working || Boolean(binding) || accountChanged}>
        {working ? '正在绑定' : binding ? '已绑定' : '绑定并导入'}
      </button>
    </form>
  </dialog>;
}

export function PlaylistSources({ playlistId, bindings, qqAccount, followedQQMusic, douyinAccount }: {
  playlistId: string;
  bindings: ReturnType<typeof useSourceBindings>;
  qqAccount: Pick<ReturnType<typeof useQQMusicAccount>, 'available' | 'account' | 'items' | 'directoryLoading' | 'directoryError' | 'refreshDirectory'>;
  followedQQMusic: Playlist[];
  douyinAccount: ReturnType<typeof readDouyinCollectionsAccount>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [provider, setProvider] = useState<Source>('qqmusic');
  const [input, setInput] = useState('');
  const [qqChoice, setQQChoice] = useState<{ account?: string; id: string }>();
  const [douyinChoice, setDouyinChoice] = useState<{ id: string; isCurrent: () => boolean }>();
  const [douyinDirectory, setDouyinDirectory] = useState<Awaited<ReturnType<typeof listDouyinCollections>>>();
  const [working, setWorking] = useState(false);
  const [checkingAll, setCheckingAll] = useState(false);
  const [error, setError] = useState('');
  const [douyinListing, setDouyinListing] = useState(false);
  const [douyinListRevision, setDouyinListRevision] = useState(0);
  const [douyinListError, setDouyinListError] = useState('');
  const rows = bindings.items.filter(binding => binding.playlistId === playlistId);
  const douyin = window.KilikiliAndroid;
  const canReadDouyin = Boolean(douyin?.readDouyinCollections);
  const douyinSignedIn = douyinAccount.signedIn;
  const canCheckAny = rows.some(binding => !bindings.busy.includes(binding.id) &&
    (binding.provider !== 'douyin' || !douyinBindingUnavailable(binding.sourceId, douyinAccount)));
  const readDouyinOnOpen = douyinSignedIn ?? douyinListRevision > 0;
  const allFavorites = douyinAccount.favorites;
  const douyinFolders = douyinDirectory && douyinDirectory.account.favorites === allFavorites &&
    douyinDirectory.account.signedIn === douyinSignedIn ? douyinDirectory.folders : [];
  const visibleDouyinFolders = allFavorites
    ? [{ id: allFavorites, name: '全部收藏', count: undefined }, ...douyinFolders.filter(folder => !folder.id.startsWith('favorites-'))]
    : douyinSignedIn === false ? [] : douyinFolders;
  const selectedDouyinFolder = douyinChoice && visibleDouyinFolders.some(folder => folder.id === douyinChoice.id) ? douyinChoice.id : '';
  const folderLabels = douyinFolderLabels(visibleDouyinFolders);
  const accountLists = new Set(qqAccount.items.map(item => item.id));
  const followedLists = followedQQMusic.map(list => ({ id: qqMusicPlaylistId(list.id), name: list.name }))
    .filter(list => !accountLists.has(list.id));
  const qqPlaylistId = qqChoice && (qqChoice.account
    ? qqChoice.account === qqAccount.account && accountLists.has(qqChoice.id)
    : followedQQMusic.some(list => qqMusicPlaylistId(list.id) === qqChoice.id)) ? qqChoice.id : '';
  const source = (provider === 'douyin' ? selectedDouyinFolder : provider === 'qqmusic' ? qqPlaylistId : '') || input.trim();
  const douyinSourceId = provider === 'douyin' ? bindingSourceId('douyin', source) : '';
  const waitingForDouyinLogin = provider === 'douyin' && douyinSignedIn === false;
  const canBind = provider === 'douyin'
    ? Boolean(douyinSourceId) && (!waitingForDouyinLogin || douyinSourceId !== 'favorites')
    : Boolean(source);

  useEffect(() => {
    function reloadDouyinFolders() {
      setDouyinListRevision(revision => revision + 1);
    }
    function resetDouyinChoices() {
      setDouyinChoice(undefined);
      setDouyinDirectory(undefined);
      reloadDouyinFolders();
    }
    window.addEventListener('kilikilidouyinaccountchange', resetDouyinChoices);
    window.addEventListener('kilikilidouyinbrowseclosed', reloadDouyinFolders);
    return () => {
      window.removeEventListener('kilikilidouyinaccountchange', resetDouyinChoices);
      window.removeEventListener('kilikilidouyinbrowseclosed', reloadDouyinFolders);
    };
  }, []);

  useEffect(() => {
    setDouyinListError('');
    if (!expanded || provider !== 'douyin' || !readDouyinOnOpen) {
      setDouyinListing(false);
      return;
    }
    let active = true;
    let networkRestored = false;
    let failed = false;
    const stopListening = onNetworkRecovery(() => {
      networkRestored = true;
      if (failed) {
        failed = false;
        setDouyinListRevision(revision => revision + 1);
      }
    });
    setDouyinListing(true);
    void listDouyinCollections().then(directory => {
      if (active) {
        setDouyinDirectory(directory);
        setDouyinChoice(choice => choice?.isCurrent() && directory.folders.some(folder => folder.id === choice.id) ? choice : undefined);
      }
    }).catch(value => {
      if (!active) return;
      if (networkRestored) {
        setDouyinListRevision(revision => revision + 1);
        return;
      }
      failed = true;
      setDouyinListError(value instanceof Error ? value.message : '无法读取抖音收藏夹，请重试');
    }).finally(() => {
      if (active) setDouyinListing(false);
    });
    return () => { active = false; stopListening(); };
  }, [expanded, provider, readDouyinOnOpen, allFavorites, douyinSignedIn, douyinListRevision]);

  async function run(action: () => Promise<void>) {
    setWorking(true);
    setError('');
    try { await action(); }
    catch (value) { setError(value instanceof Error ? value.message : '操作失败，请重试'); }
    finally { setWorking(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!canBind || working) return;
    void run(async () => {
      await bindings.bind(playlistId, provider, source, {
        qqAccount: provider === 'qqmusic' && qqPlaylistId ? qqChoice?.account : undefined,
        isDouyinCurrent: provider === 'douyin' && selectedDouyinFolder ? douyinChoice?.isCurrent : undefined,
      });
      setInput(''); setDouyinChoice(undefined); setQQChoice(undefined);
    });
  }

  return <details className="settings-box source-bindings" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>来源绑定{rows.length ? `（${rows.length}）` : ''}</summary>
    {rows.map(binding => {
      const check = bindings.checks[binding.id];
      const checking = bindings.busy.includes(binding.id);
      const unavailable = binding.provider === 'douyin' ? douyinBindingUnavailable(binding.sourceId, douyinAccount) : '';
      const count = check?.added === undefined ? '' : check.added ? `新增 ${check.added} 首` : '没有新增';
      const skipped = check?.unavailable ? `跳过 ${check.unavailable} 项失效或不支持的内容` : '';
      const status = unavailable || (checking ? '正在检查新增' : check?.error || (check?.checkedAt
        ? [`上次检查 ${new Date(check.checkedAt).toLocaleTimeString()}`, count, skipped].filter(Boolean).join(' · ') : '等待检查新增'));
      return <div className="source-binding" key={binding.id}>
        <span><strong>{binding.name || binding.sourceId}</strong><small>{providers[binding.provider]} · {status}</small></span>
        <div className="source-binding-actions">
          {!unavailable && <button type="button" className="icon-button" title="检查新增"
            aria-label={`检查新增：${binding.name || binding.sourceId}`} disabled={checking} onClick={() => void bindings.refresh(binding)}><RefreshCw /></button>}
          <button type="button" className="icon-button" title="解除绑定" aria-label={`解除绑定：${binding.name || binding.sourceId}`}
            disabled={working} onClick={() => void run(() => bindings.remove(binding))}><Unlink2 /></button>
        </div>
      </div>;
    })}
    {rows.length > 0 && <button type="button" disabled={checkingAll || !canCheckAny} onClick={async () => {
      setCheckingAll(true);
      try { await bindings.refreshPlaylist(playlistId); }
      finally { setCheckingAll(false); }
    }}><RefreshCw size={16} />{checkingAll ? '正在检查新增' : '立即检查新增'}</button>}
    <form className="source-binding-form" onSubmit={submit}>
      <select aria-label="来源平台" value={provider} disabled={working} onChange={event => {
        setProvider(event.target.value as Source);
        setInput(''); setDouyinChoice(undefined); setQQChoice(undefined);
        setError('');
      }}>
        <option value="qqmusic">{providers.qqmusic}</option><option value="netease">{providers.netease}</option>
        <option value="bilibili">{providers.bilibili}</option>
        {canReadDouyin && <option value="douyin">{providers.douyin}</option>}
      </select>
      {provider === 'douyin' ? <>
        <div className="source-binding-signin">
          <button type="button" disabled={working} onClick={() => douyin?.openDouyinCollections?.()}>
            {douyinSignedIn ? '管理抖音账号' : '登录抖音'}
          </button>
          {douyinSignedIn !== false && <button type="button" disabled={working || douyinListing}
            onClick={() => setDouyinListRevision(revision => revision + 1)}>
            {douyinListing ? '正在读取收藏夹…' : '刷新收藏夹'}
          </button>}
        </div>
        <select aria-label="抖音收藏夹" value={selectedDouyinFolder} disabled={working || !visibleDouyinFolders.length}
          onChange={event => {
            const id = event.target.value;
            const isCurrent = id === allFavorites ? guardDouyinSession(douyinAccount) : douyinDirectory?.isCurrent;
            setDouyinChoice(id && isCurrent ? { id, isCurrent } : undefined);
            if (id) setInput('');
          }}>
          <option value="">选择收藏夹</option>
          {visibleDouyinFolders.map(folder => <option key={folder.id} value={folder.id}>
            {folderLabels.get(folder.id)}{folder.count === undefined ? '' : `（${folder.count} 项）`}</option>)}
        </select>
        {waitingForDouyinLogin && <small className="source-binding-hint">可先用收藏夹 ID 保存绑定。登录对应抖音账号后会自动检查新增。</small>}
      </> : <>
        {provider === 'qqmusic' && <>
          {(qqAccount.account || followedLists.length > 0) && <select aria-label="QQ 音乐歌单" value={qqPlaylistId}
            disabled={working || !qqAccount.items.length && !followedLists.length} onChange={event => {
              const id = event.target.value;
              setQQChoice(id ? { account: accountLists.has(id) ? qqAccount.account : undefined, id } : undefined);
              if (id) setInput('');
            }}>
            <option value="">{qqAccount.directoryLoading && !followedLists.length ? '正在读取 QQ 音乐歌单…' : '选择 QQ 音乐歌单'}</option>
            {qqAccount.items.length > 0 && <optgroup label="账号歌单">
              {qqAccount.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </optgroup>}
            {followedLists.length > 0 && <optgroup label="已关注">
              {followedLists.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </optgroup>}
          </select>}
          {qqAccount.account && qqAccount.directoryError && <button type="button" className="text-button source-binding-account"
            disabled={working || qqAccount.directoryLoading} onClick={() => void qqAccount.refreshDirectory()}>重试读取账号歌单</button>}
          {qqAccount.available && !qqAccount.account && <button type="button" className="text-button source-binding-account" disabled={working || qqAccount.directoryLoading}
            onClick={() => window.KilikiliAndroid?.openQQMusicLogin?.()}>登录 QQ 音乐</button>}
        </>}
      </>}
      <input aria-label={provider === 'douyin' ? '抖音收藏夹链接或 ID' : '公开歌单或收藏夹链接'}
        placeholder={provider === 'douyin' ? '抖音收藏夹链接 / ID' : '公开歌单或收藏夹链接 / ID'} maxLength={2048}
        value={input} disabled={working} onChange={event => { setInput(event.target.value); setQQChoice(undefined); setDouyinChoice(undefined); }} />
      <button className="primary" disabled={working || !canBind}>
        <Link2 size={16} />{working ? '处理中' : waitingForDouyinLogin ? '保存绑定' : '绑定'}
      </button>
    </form>
    {(error || douyinListError || bindings.error) && <p className="source-binding-error" role="alert">{error || douyinListError || bindings.error}</p>}
  </details>;
}
