import { FieldSelect } from './FieldSelect';
import { TrackThumbnail } from './PlaylistPresentation';
import { useEffect, useRef, useState } from 'react';
import { Check, Cloud, Link2, ListMusic, ListPlus, LoaderCircle, MoveRight, Music2, Pencil, RefreshCcw, Trash2, X } from 'lucide-react';
import type { Playlist, TrashEntry, VideoTrack } from '../shared/library.mjs';
import { neteaseSongId } from '../shared/netease.mjs';
import { qqMusicPlaylistId, qqMusicSongId } from '../shared/qqmusic.mjs';
import { loadNeteaseDirectory } from '../shared/netease-directory.mjs';

export type LibraryDialog =
  | { type: 'create' }
  | { type: 'bindings'; playlist: Playlist }
  | { type: 'bind-online-playlist'; provider: 'qqmusic' | 'netease'; id: string; name: string; account?: string }
  | { type: 'rename'; playlist: Playlist }
  | { type: 'rename-track'; track: VideoTrack }
  | { type: 'rename-artist'; track: VideoTrack }
  | { type: 'accompaniment'; track: VideoTrack }
  | { type: 'delete'; playlist: Playlist }
  | { type: 'cleanup'; playlist: Playlist }
  | { type: 'cloud-cleanup'; provider?: 'qqmusic'; account: string; id: string; name: string }
  | { type: 'empty-trash'; entries: TrashEntry[] }
  | { type: 'link'; playlist: Playlist }
  | { type: 'collect'; track: VideoTrack; selectedId: string }
  | { type: 'collect-many'; tracks: VideoTrack[]; selectedId: string }
  | { type: 'local-move'; id: string; name: string; tracks: VideoTrack[] }
  | { type: 'cloud-remove'; account: string; id: string; name: string; tracks: VideoTrack[]; provider?: 'qqmusic' }
  | { type: 'cloud-move'; account: string; id: string; name: string; tracks: VideoTrack[]; targetId?: string; provider?: 'qqmusic' }
  | { type: 'cloud-create'; account: string; provider?: 'qqmusic' }
  | { type: 'cloud-rename' | 'cloud-delete'; account: string; id: string; name: string; provider?: 'qqmusic' }
  | { type: 'cloud-add'; account: string; id: string; name: string; provider?: 'qqmusic' };

interface DialogProps {
  dialog: Exclude<LibraryDialog, { type: 'cleanup' | 'cloud-cleanup' | 'bindings' | 'bind-online-playlist' | 'accompaniment' }>;
  playlists: Playlist[];
  onClose(): void;
  onCreate(name: string): void;
  onRename(id: string, name: string): void;
  onRenameTrack(track: VideoTrack, title: string): void | Promise<void>;
  onRenameArtist(track: VideoTrack, artist: string): void | Promise<void>;
  onDelete(id: string): void;
  onEmptyTrash(ids: string[]): Promise<void>;
  onAdd(id: string, track: Partial<VideoTrack>): void | Promise<void>;
  onAddMany(id: string, tracks: VideoTrack[]): void | Promise<void>;
  onMoveTracks(source: string, target: string, tracks: VideoTrack[]): Promise<void>;
  onNotice(message: string): void;
  onQQTrackRemoval?(account: string, id: string, urls: string[]): void;
}
export function PlaylistDialog({ dialog, playlists, onClose, onCreate, onRename, onRenameTrack, onRenameArtist, onDelete, onEmptyTrash, onAdd, onAddMany, onMoveTracks, onNotice, onQQTrackRemoval }: DialogProps) {
  const [name, setName] = useState(dialog.type === 'rename' ? dialog.playlist.name : dialog.type === 'rename-track' ? dialog.track.title : dialog.type === 'rename-artist' ? dialog.track.artist : dialog.type === 'cloud-rename' ? dialog.name : '');
  const [url, setUrl] = useState('');
  const localMove = dialog.type === 'local-move';
  const targets = localMove ? playlists.filter(list => list.id !== dialog.id) : playlists;
  const [playlistId, setPlaylistId] = useState(dialog.type === 'collect' || dialog.type === 'collect-many' ? (playlists.find(item => item.id !== dialog.selectedId)?.id || dialog.selectedId) : targets[0]?.id || '');
  const missingTarget = localMove && !targets.some(list => list.id === playlistId);
  const unfollowingQQ = dialog.type === 'delete' && Boolean(qqMusicPlaylistId(dialog.playlist.id));
  const [destination, setDestination] = useState<'local' | 'cloud'>(dialog.type === 'cloud-move' ? 'cloud' : 'local');
  const [cloudLists, setCloudLists] = useState<{ id: string; name: string }[]>([]);
  const [cloudAccount, setCloudAccount] = useState('account' in dialog ? dialog.account : '');
  const [cloudId, setCloudId] = useState('');
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState('');
  const [cloudAttempt, setCloudAttempt] = useState(0);
  const cloudRevision = useRef(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [partialMove, setPartialMove] = useState(false);
  const submitting = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const collecting = dialog.type === 'collect' || dialog.type === 'collect-many';
  const moving = dialog.type === 'cloud-move';
  const collectTracks = dialog.type === 'collect' ? [dialog.track] : dialog.type === 'collect-many' || dialog.type === 'cloud-move' ? dialog.tracks : [];
  const qqManagement = ('provider' in dialog && dialog.provider === 'qqmusic') ||
    (collecting && collectTracks.length > 0 && collectTracks.every(track => qqMusicSongId(track.url)));
  const platform = qqManagement ? 'QQ 音乐' : '网易云';
  const platformInText = qqManagement ? ' QQ 音乐' : '网易云';
  const title = { create: '新建歌单', rename: '重命名歌单', 'rename-track': '重命名歌曲', 'rename-artist': '编辑 UP主 / 歌手', delete: unfollowingQQ ? '取消关注 QQ 音乐歌单' : '删除歌单', 'empty-trash': '清空回收站', link: '添加链接', collect: '加入歌单', 'collect-many': '批量加入歌单', 'cloud-remove': `从${platformInText}歌单移除`,
    'cloud-create': `新建${platformInText}歌单`, 'cloud-rename': `重命名${platformInText}歌单`, 'cloud-delete': `删除${platformInText}歌单`, 'local-move': '移动到其他歌单', 'cloud-move': `移动到${platformInText}歌单`, 'cloud-add': `添加${platformInText}歌曲` }[dialog.type];
  const supportsCloud = (collecting || moving) && collectTracks.length > 0 && collectTracks.every(track =>
    qqManagement ? qqMusicSongId(track.url) : track.kind === 'netease' && neteaseSongId(track.url));
  const cloudWrite = dialog.type.startsWith('cloud-') || collecting && destination === 'cloud';
  const targetRequired = (collecting || moving) && destination === 'cloud';
  const destructive = dialog.type === 'delete' || dialog.type === 'empty-trash' || dialog.type === 'cloud-remove' || dialog.type === 'cloud-delete';
  function dialogIcon() {
    if (destructive) return Trash2;
    if (moving || localMove) return MoveRight;
    if (collecting) return ListMusic;
    if (dialog.type === 'link' || dialog.type === 'cloud-add') return Link2;
    if (dialog.type === 'create' || dialog.type === 'cloud-create') return ListPlus;
    return Pencil;
  }
  const DialogIcon = dialogIcon();
  const song = 'track' in dialog ? dialog.track : undefined;
  const songContext = dialog.type === 'rename-track' ? song?.artist : song?.title;
  const locked = saving;
  useEffect(() => {
    const revision = ++cloudRevision.current;
    if (destination !== 'cloud' || !supportsCloud) return;
    let current = true;
    setCloudLoading(true); setCloudError(''); setError(''); setCloudId(''); setCloudLists([]); setCloudAccount('');
    void (async () => {
      try {
        const bridge = window.shengban;
        if (!bridge) throw new Error(`${platform}歌单同步需要 Windows 桌面版`);
        const state = qqManagement ? await bridge.qqMusicAccount() : await bridge.neteaseAccount(true);
        if (!current || revision !== cloudRevision.current) return;
        if (!state.profile) throw new Error(`请先在账号控制中登录${platformInText}`);
        const account = state.profile.id;
        if ('account' in dialog && dialog.account !== account) throw new Error(`${platform}账号已变更，请关闭窗口后重新选择`);
        let items;
        if (qqManagement) {
          const directory = await bridge.qqMusicDirectory(true);
          if (directory.accountId !== account) throw new Error('QQ 音乐账号已变更，请重新选择');
          items = directory.items.filter(item => item.canManage || item.canEditTracks);
        } else {
          items = (await loadNeteaseDirectory(page => bridge.neteasePlaylists(page, true),
            () => current && revision === cloudRevision.current))?.filter(item => item.creatorId === account);
        }
        if (!items || !current || revision !== cloudRevision.current) return;
        const owned = items.filter(item => dialog.type !== 'cloud-move' || item.id !== dialog.id);
        const preferred = dialog.type === 'cloud-move' ? dialog.targetId : undefined;
        setCloudAccount(account); setCloudLists(owned);
        setCloudId(preferred ? owned.find(item => item.id === preferred)?.id || '' : owned[0]?.id || '');
        if (preferred && !owned.some(item => item.id === preferred)) {
          setCloudError('目标歌单已不可编辑，请重新选择');
        }
        if (!owned.length) setCloudError(`当前账号没有可编辑的${platformInText}歌单`);
      } catch (value) {
        if (current && revision === cloudRevision.current) setCloudError(dialogError(value));
      } finally {
        if (current && revision === cloudRevision.current) setCloudLoading(false);
      }
    })();
    return () => { current = false; };
  }, [destination, supportsCloud, cloudAttempt, qqManagement, platform, platformInText]);
  useEffect(() => {
    const bridge = window.shengban;
    const changed = () => {
      cloudRevision.current++;
      setCloudAccount(''); setCloudId(''); setCloudLists([]); setCloudLoading(false);
      setCloudError(`${platform}账号已变更，请重新读取目标歌单`);
    };
    return qqManagement ? bridge?.onQQMusicAccountChanged(changed) : bridge?.onNeteaseAccountChanged(changed);
  }, [qqManagement, platform]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement;
    (panel.current?.querySelector<HTMLElement>('input, select') || panel.current?.querySelector<HTMLElement>('button'))?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (panel.current?.querySelector('select:where(:open)')) return;
        event.preventDefault();
        if (!submitting.current) onClose();
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)') || []);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); before?.focus(); };
  }, [onClose]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true; setSaving(true);
    setError('');
    try {
      if (cloudWrite) {
        const bridge = window.shengban;
        if (!bridge || !cloudAccount || targetRequired && (!cloudId || cloudLoading)) throw new Error(`请先读取并选择可编辑的${platformInText}歌单`);
        if (dialog.type === 'cloud-create' || dialog.type === 'cloud-rename' || dialog.type === 'cloud-delete') {
          const operation = dialog.type === 'cloud-create' ? 'create' : dialog.type === 'cloud-rename' ? 'rename' : 'delete';
          const input = { account: cloudAccount, operation, id: 'id' in dialog ? dialog.id : undefined, name } as const;
          if (qqManagement) {
            const result = await bridge.qqMusicManagePlaylist(input);
            const notice = result.refreshed ? 'QQ 音乐歌单已同步' : 'QQ 音乐已接受修改，歌单目录将在下次刷新时更新';
            onNotice(result.visibilityWarning ? `${notice}，侧栏显示名单更新失败` : notice);
          } else {
            await bridge.neteaseManagePlaylist(input);
            onNotice(operation === 'create' ? '已在网易云新建歌单' : operation === 'rename' ? '已同步重命名网易云歌单' : '已删除网易云歌单');
          }
        } else if (qqManagement) {
          const operation = moving ? 'move' : dialog.type === 'cloud-remove' ? 'del' : 'add';
          const urls = dialog.type === 'cloud-add' ? [url.trim()]
            : (dialog.type === 'cloud-remove' ? dialog.tracks : collectTracks).map(track => track.url);
          const result = await bridge.qqMusicChangeTracks({ account: cloudAccount, operation,
            id: 'id' in dialog ? dialog.id : cloudId, target: moving ? cloudId : undefined, urls });
          if (result.warning) { setError(result.warning); setPartialMove(true); return; }
          if (moving || dialog.type === 'cloud-remove') onQQTrackRemoval?.(cloudAccount, dialog.id, urls);
          onNotice(operation === 'move' ? '已同步移动到目标 QQ 音乐歌单' : operation === 'del' ? '已从 QQ 音乐歌单移除' : '已加入 QQ 音乐歌单');
        } else if (dialog.type === 'cloud-move') {
          const result = await bridge.neteaseMoveTracks({ account: cloudAccount, source: dialog.id, target: cloudId, urls: dialog.tracks.map(track => track.url) });
          if (result.warning) {
            setError(result.warning); setPartialMove(true); return;
          }
          onNotice('已同步移动到目标网易云歌单');
        } else if (dialog.type === 'cloud-add') {
          await bridge.neteaseChangeTracks({ account: cloudAccount, id: dialog.id, operation: 'add', urls: [url.trim()] });
          onNotice('已同步加入网易云歌单');
        } else {
          const result = await bridge.neteaseChangeTracks({
            account: cloudAccount, id: dialog.type === 'cloud-remove' ? dialog.id : cloudId,
            operation: dialog.type === 'cloud-remove' ? 'del' : 'add',
            urls: (dialog.type === 'cloud-remove' ? dialog.tracks : collectTracks).map(track => track.url),
          });
          onNotice(result.operation === 'add' ? '已同步加入网易云歌单' : '已从网易云歌单移除');
        }
      }
      else if (dialog.type === 'create') onCreate(name);
      else if (dialog.type === 'rename') onRename(dialog.playlist.id, name);
      else if (dialog.type === 'rename-track') await onRenameTrack(dialog.track, name);
      else if (dialog.type === 'rename-artist') await onRenameArtist(dialog.track, name);
      else if (dialog.type === 'delete') onDelete(dialog.playlist.id);
      else if (dialog.type === 'empty-trash') await onEmptyTrash(dialog.entries.map(entry => entry.id));
      else if (dialog.type === 'link') await onAdd(dialog.playlist.id, { url, title: name, customTitle: Boolean(name.trim()) });
      else if (localMove) await onMoveTracks(dialog.id, playlistId, dialog.tracks);
      else if (dialog.type === 'collect-many') await onAddMany(playlistId, dialog.tracks);
      else if (dialog.type === 'collect') await onAdd(playlistId, dialog.track);
      onClose();
    } catch (value) { setError(dialogError(value)); }
    finally { submitting.current = false; setSaving(false); }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (!locked && event.target === event.currentTarget) onClose(); }}>
    <section className="modal library-modal" data-destructive={destructive || undefined} ref={panel} role="dialog" aria-modal="true" aria-labelledby="library-modal-title">
      <div className="modal-heading">
        {song && <TrackThumbnail cover={song.cover} />}
        <div className="library-modal-caption">
          <h2 id="library-modal-title">{!song && <DialogIcon size={18} aria-hidden="true" />}{title}</h2>
          {songContext && <p className="collect-track-title" title={songContext}>{songContext}</p>}
        </div>
        <button className="icon-button" aria-label="关闭歌单窗口" title="关闭" disabled={locked} onClick={onClose}><X size={18} /></button>
      </div>
      <form onSubmit={submit} className="library-form">
        {dialog.type === 'delete' ? <p>{unfollowingQQ ? '取消关注' : '删除'}「{dialog.playlist.name}」？歌单中的歌曲将移入回收站。</p>
          : dialog.type === 'empty-trash' ? <p>确定清空回收站中的 {dialog.entries.length} 首歌曲记录？清空后无法通过回收站恢复。本地音乐文件和已下载的歌曲文件会保留。</p>
          : dialog.type === 'cloud-delete' ? <p>确认从你的{platformInText}账号删除「{dialog.name}」？</p>
          : dialog.type === 'cloud-add' ? <>
            <p>加入{platformInText}歌单「{dialog.name}」</p>
            <label>歌曲链接<input aria-label={`${platform}歌曲链接`} value={url} disabled={locked} onChange={event => setUrl(event.target.value)}
              placeholder={qqManagement ? '粘贴 QQ 音乐单曲分享链接' : 'https://music.163.com/song?id=...'} required maxLength={1000} /></label>
          </>
          : dialog.type === 'cloud-remove' ? <>
            <p>确认从你账号的{platformInText}歌单「{dialog.name}」移除 {dialog.tracks.length} 首歌曲？</p>
            {cloudError && <p className="form-error" role="alert">{cloudError}</p>}
          </>
          : dialog.type === 'collect' || dialog.type === 'collect-many' || moving || localMove ? <>
            {dialog.type !== 'collect' && <p className="collect-track-title"><Music2 size={16} />已选择 {dialog.tracks.length} 首歌曲</p>}
            {(moving || localMove) && <p>确认目标歌单已包含所选歌曲后，才会从「{dialog.name}」移除。</p>}
            {supportsCloud && !moving && <div className="collect-destinations" role="group" aria-label="歌单位置">
              <button type="button" className="command" aria-pressed={destination === 'local'} disabled={locked}
                onClick={() => { setDestination('local'); setError(''); }}><ListMusic size={15} />本地歌单</button>
              <button type="button" className="command" aria-pressed={destination === 'cloud'} disabled={locked}
                onClick={() => setDestination('cloud')}><Cloud size={15} />{platform}歌单</button>
            </div>}
            {destination === 'local' ? <label>目标歌单<FieldSelect aria-label="目标歌单" value={playlistId} disabled={locked || !targets.length} onChange={event => setPlaylistId(event.target.value)}>
              {missingTarget && <option value="" disabled>{targets.length ? '请重新选择目标歌单' : '请先新建另一个歌单'}</option>}
              {targets.map(playlist => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}</FieldSelect></label>
              : <>
                <label>{platform}歌单<FieldSelect aria-label={`目标${platformInText}歌单`} value={cloudId} disabled={locked || cloudLoading || !cloudLists.length} onChange={event => setCloudId(event.target.value)}>
                  {!cloudLists.length && <option value="">{cloudLoading ? '正在读取歌单' : '暂无可编辑歌单'}</option>}
                  {cloudLists.length > 0 && !cloudId && <option value="" disabled>请选择可编辑的歌单</option>}
                  {cloudLists.map(playlist => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}
                </FieldSelect></label>
                <p className="collect-cloud-note">{cloudLoading ? <><LoaderCircle className="spin" size={14} />正在读取{platformInText}歌单</> : `仅显示可编辑的歌单，确定后会同步到${platformInText}。`}</p>
                {cloudError && <div className="collect-cloud-error"><p className="form-error" role="alert">{cloudError}</p>
                  <button type="button" className="icon-button" title="重新读取" aria-label={`重新读取${platformInText}目标歌单`} disabled={locked} onClick={() => setCloudAttempt(value => value + 1)}><RefreshCcw size={16} /></button></div>}
              </>}
          </> : dialog.type === 'rename-artist' ? <label><input aria-label="UP主 / 歌手" placeholder="输入 UP主或歌手名称" value={name} disabled={locked} onChange={event => setName(event.target.value)} maxLength={100} /></label> : <>
            {dialog.type === 'link' && <label>歌曲或视频链接<input value={url} onChange={event => setUrl(event.target.value)} placeholder="B站、抖音或 QQ 音乐分享链接" required maxLength={1000} /></label>}
            <label>{dialog.type === 'link' ? '名称（可选）' : dialog.type === 'rename-track' ? null : '歌单名称'}
              <input aria-label={dialog.type === 'rename-track' ? '歌曲名称' : undefined} placeholder={dialog.type === 'rename-track' ? '输入歌曲名称' : undefined}
                value={name} disabled={locked} onChange={event => setName(event.target.value)} required={dialog.type !== 'link'} maxLength={dialog.type === 'link' || dialog.type === 'rename-track' ? 300 : 80} />
            </label>
            {(dialog.type === 'cloud-create' || dialog.type === 'cloud-rename') && <p>修改会同步到你的{platformInText}账号。</p>}
          </>}
        {cloudWrite && !targetRequired && cloudError && dialog.type !== 'cloud-remove' && <p className="form-error" role="alert">{cloudError}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions"><button type="button" className="command" disabled={locked} onClick={onClose}>{partialMove ? '关闭' : '取消'}</button><button type="submit" disabled={saving || missingTarget || partialMove || dialog.type === 'empty-trash' && !dialog.entries.length || cloudWrite && (!cloudAccount || targetRequired && (!cloudId || cloudLoading))} className={`command ${destructive ? 'danger' : 'primary'}`}>{destructive ? <Trash2 size={15} /> : <Check size={15} />}{saving ? cloudWrite ? '正在同步' : '正在保存' : unfollowingQQ ? '取消关注' : dialog.type === 'delete' ? '删除' : dialog.type === 'cloud-delete' ? '确认删除' : dialog.type === 'empty-trash' ? '确认清空' : dialog.type === 'cloud-remove' ? '确认移除' : '确定'}</button></div>
      </form>
    </section>
  </div>;
}

function dialogError(value: unknown) {
  return value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作失败';
}
