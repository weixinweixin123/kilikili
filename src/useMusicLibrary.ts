import { canonicalDouyinUrl, douyinShareUrl } from '../shared/douyin.mjs';
import { qqMusicLink } from '../shared/qqmusic.mjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { addPlaylistTracks, canonicalVideoUrl, canonicalWebVideoUrl, editLibraryTrack, emptyLibrary, importNeteaseCollection, inheritTrackEdits, isBilibiliTrack, MAX_PLAYLISTS, MAX_PLAYLIST_TRACKS, normalizeLibrary, normalizeTrack, refreshTrackMetadata, reorderPlaylists, reorderTracks, resolvedVideoUrl, restoreTrash, trashTracks, TRASH_PLAYLIST_ID } from '../shared/library.mjs';
import { importQQMusicCollection, type MusicLibrary, type Playlist, type TrackEdits, type VideoTrack } from '../shared/library.mjs';
import type { SourceState } from './types';
import type { LibrarySnapshot } from './types';
import { mergeLibraryEdits } from '../shared/library-sync.mjs';
import { editPlaylist, type PlaylistEdits, movePlaylistTracks } from '../shared/library.mjs';

const bridge = window.shengban;
function readBrowserLibrary() {
  try { return normalizeLibrary(JSON.parse(localStorage.getItem('shengban:library') || 'null')); }
  catch { return emptyLibrary(); }
}

export function useMusicLibrary(source: SourceState, inform: (message: string) => void) {
  const [library, setLibrary] = useState<MusicLibrary>(() => bridge ? emptyLibrary() : readBrowserLibrary());
  const [ready, setReady] = useState(!bridge);
  const [loadError, setLoadError] = useState('');
  const [selectedId, setSelectedId] = useState('favorites');
  const currentLibrary = useRef(library);
  currentLibrary.current = library;
  const storedLibrary = useRef<MusicLibrary | null>(null);
  const confirmed = useRef<LibrarySnapshot>({ library: null, revision: -1 });
  const acceptSnapshot = useCallback((snapshot: LibrarySnapshot) => {
    if (snapshot.revision <= confirmed.current.revision) return;
    const remote = snapshot.library ?? emptyLibrary();
    const firstSnapshot = confirmed.current.revision < 0;
    const base = confirmed.current.library ?? emptyLibrary();
    confirmed.current = snapshot;
    storedLibrary.current = remote;
    setLibrary(previous => {
      try {
        const next = firstSnapshot || previous === base ? remote : mergeLibraryEdits(base, previous, remote);
        currentLibrary.current = next;
        return next;
      } catch {
        queueMicrotask(() => inform('同步后的歌单容量不足，当前编辑已保留，请整理后重试'));
        return previous;
      }
    });
  }, [inform]);
  const writes = useRef(new WeakMap<MusicLibrary, Promise<MusicLibrary>>());
  const persist = useCallback((value: MusicLibrary) => {
    let task = writes.current.get(value);
    if (!task) {
      task = bridge!.saveLibraryState(value, confirmed.current.library).then(snapshot => {
          acceptSnapshot(snapshot);
          return snapshot.library!;
        })
        .finally(() => { writes.current.delete(value); });
      writes.current.set(value, task);
    }
    return task;
  }, [acceptSnapshot]);
  const metadataAttempted = useRef(new Set<string>());
  const metadataTail = useRef({ bilibili: Promise.resolve(), douyin: Promise.resolve() });
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    const off = bridge.onLibraryChanged(snapshot => {
      if (active) {
        try { acceptSnapshot(snapshot); }
        catch { inform('同步歌单合并失败，当前编辑已保留，请重新打开应用后重试'); }
      }
    });
    const load = bridge.loadLibraryState();
    load.then(snapshot => {
      if (!active) return;
      if (snapshot.library) acceptSnapshot(snapshot);
      else if (snapshot.revision > confirmed.current.revision) {
        confirmed.current = snapshot;
        const library = readBrowserLibrary();
        currentLibrary.current = library;
        setLibrary(library);
      }
      setReady(true);
    }).catch((error) => {
      if (!active) return;
      const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '歌单读取失败，原数据已保留';
      setLoadError(message);
      inform(message);
    });
    return () => { active = false; off?.(); };
  }, [inform, acceptSnapshot]);

  useEffect(() => {
    if (!ready || storedLibrary.current === library) return;
    if (bridge) void persist(library).catch(() => inform('歌单保存失败，请检查磁盘空间后重试'));
    else {
      try { localStorage.setItem('shengban:library', JSON.stringify(library)); }
      catch { inform('歌单保存失败，浏览器存储空间不足'); }
    }
  }, [library, ready, inform, persist]);

  useEffect(() => {
    if (!ready || !bridge?.videoMetadata) return;
    for (const playlist of library.playlists) for (const track of playlist.tracks) {
      const douyin = Boolean(canonicalDouyinUrl(track.url));
      if (douyin) {
        if (playlist.id !== selectedId || track.duration > 0 && (track.artist || track.customArtist)) continue;
      } else if (!isBilibiliTrack(track) || track.artist || track.customArtist) continue;
      if (metadataAttempted.current.has(track.url)) continue;
      metadataAttempted.current.add(track.url);
      const provider = douyin ? 'douyin' : 'bilibili';
      metadataTail.current[provider] = metadataTail.current[provider].then(async () => {
        if (!mounted.current) return;
        const metadata = await bridge.videoMetadata(track.url).catch(() => null);
        if (!metadata || !mounted.current) return;
        setLibrary(previous => {
          let changed = false;
          const playlists = previous.playlists.map(item => {
            let itemChanged = false;
            const tracks = item.tracks.map(current => {
              if (current.url !== track.url) return current;
              const next = refreshTrackMetadata(current, metadata);
              if (JSON.stringify(next) === JSON.stringify(current)) return current;
              changed = itemChanged = true;
              return next;
            });
            return itemChanged ? { ...item, tracks } : item;
          });
          return changed ? { ...previous, playlists } : previous;
        });
      });
    }
  }, [ready, library, selectedId]);

  useEffect(() => {
    const url = canonicalWebVideoUrl(source.url);
    if (!ready || !source.available || !url || !source.title) return;
    const current = normalizeTrack({ ...source, url });
    if (!current) return;
    const alias = resolvedVideoUrl(source, source.requestedUrl) ? canonicalVideoUrl(source.requestedUrl) : '';
    setLibrary(previous => {
      let changed = false;
      const playlists = previous.playlists.map(playlist => {
        let itemChanged = false;
        const urls = new Set<string>();
        const tracks: VideoTrack[] = [];
        for (const track of playlist.tracks) {
          let next = track;
          if (track.url === url || track.url === alias) {
            next = refreshTrackMetadata(track, current);
            if (JSON.stringify(next) !== JSON.stringify(track)) changed = itemChanged = true;
            else next = track;
          }
          if (urls.has(next.url)) { changed = itemChanged = true; continue; }
          urls.add(next.url);
          tracks.push(next);
        }
        return itemChanged ? { ...playlist, tracks } : playlist;
      });
      return changed ? { ...previous, playlists } : previous;
    });
  }, [ready, source.available, source.url, source.title, source.artist, source.duration, source.cover, source.requestedUrl, source.resolvedUrl]);

  const selected = selectedId === TRASH_PLAYLIST_ID ? { id: TRASH_PLAYLIST_ID, name: '回收站', tracks: [] }
    : library.playlists.find(playlist => playlist.id === selectedId) || library.playlists[0];

  const create = useCallback((name: string) => {
    if (!ready) throw new Error('歌单尚未读取完成');
    if (library.playlists.length >= MAX_PLAYLISTS) throw new Error('歌单数量已达上限');
    const value = name.trim().slice(0, 80);
    if (!value) throw new Error('请输入歌单名称');
    const id = crypto.randomUUID();
    setLibrary(previous => ({ ...previous, playlists: [...previous.playlists, { id, name: value, tracks: [] }] }));
    setSelectedId(id);
  }, [ready, library.playlists.length]);

  function rename(id: string, name: string) {
    if (!name.trim()) throw new Error('请输入歌单名称');
    setLibrary(previous => ({ ...previous, playlists: previous.playlists.map(playlist =>
      playlist.id === id && id !== 'favorites' ? { ...playlist, name: name.trim().slice(0, 80) } : playlist) }));
  }
  const savePlaylistEdit = useCallback(async (id: string, patch: PlaylistEdits) => {
    if (!ready) { inform('歌单尚未读取完成'); return false; }
    try {
      const next = editPlaylist(currentLibrary.current, id, patch);
      if (bridge) await persist(next);
      else {
        localStorage.setItem('shengban:library', JSON.stringify(next));
        currentLibrary.current = next;
        setLibrary(next);
      }
      return true;
    } catch {
      inform('歌单修改保存失败，请检查存储空间后重试');
      return false;
    }
  }, [ready, persist, inform]);
  async function saveTrackEdits(track: VideoTrack, edits: TrackEdits) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const next = editLibraryTrack(currentLibrary.current, track.url, edits, track.aliases);
    if (bridge) {
      await persist(next);
    } else {
      localStorage.setItem('shengban:library', JSON.stringify(next));
      currentLibrary.current = next;
      setLibrary(next);
    }
  }
  async function renameTrack(track: VideoTrack, title: string) {
    const value = title.trim().slice(0, 300);
    if (!value) throw new Error('请输入歌曲名称');
    await saveTrackEdits(track, { title: value });
  }
  function remove(id: string) {
    if (id === 'favorites') return;
    if (!ready) throw new Error('歌单尚未读取完成');
    const playlist = library.playlists.find(item => item.id === id);
    if (!playlist) return;
    const next = trashTracks(library, id, playlist.tracks.map(track => track.url));
    setLibrary({ ...next, playlists: next.playlists.filter(playlist => playlist.id !== id) });
    if (selectedId === id) setSelectedId('favorites');
  }
  async function renameArtist(track: VideoTrack, artist: string) {
    await saveTrackEdits(track, { artist: artist.trim().slice(0, 100) });
  }
  async function appendTracks(id: string, values: VideoTrack[]) {
    if (bridge) {
      const { snapshot, added, skipped } = await bridge.appendLibraryTracks(id, values);
      acceptSnapshot(snapshot);
      return { added, skipped };
    }
    const result = addPlaylistTracks(currentLibrary.current, id, values);
    try { localStorage.setItem('shengban:library', JSON.stringify(result.library)); }
    catch { throw new Error('歌单保存失败，浏览器存储空间不足'); }
    currentLibrary.current = result.library;
    setLibrary(result.library);
    return result;
  }
  async function moveTracks(source: string, target: string, tracks: VideoTrack[]) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const urls = tracks.map(track => track.url);
    if (bridge) acceptSnapshot(await bridge.moveLibraryTracks(source, target, urls));
    else {
      const next = movePlaylistTracks(currentLibrary.current, source, target, urls);
      try { localStorage.setItem('shengban:library', JSON.stringify(next)); }
      catch { throw new Error('歌单保存失败，浏览器存储空间不足'); }
      currentLibrary.current = next;
      setLibrary(next);
    }
    inform(`已移动 ${urls.length} 首歌曲`);
  }
  async function addMany(id: string, values: VideoTrack[]) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const result = await appendTracks(id, values);
    inform(`已加入 ${result.added} 首${result.skipped ? `，跳过 ${result.skipped} 首重复歌曲` : ''}`);
  }
  async function add(id: string, value: Partial<VideoTrack>) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const qqLink = qqMusicLink(value.url);
    if (qqLink && bridge && (!value.kind || qqLink.type !== 'song')) {
      const result = await bridge.qqMusicLookup(value.url!);
      if (!result.tracks.length) throw new Error('QQ 音乐歌单没有可添加的歌曲');
      const tracks = result.id === 'qqmusic-search' && value.customTitle
        ? result.tracks.map(track => ({ ...track, title: value.title!, customTitle: true })) : result.tracks;
      await addMany(id, tracks);
      if (result.partial) inform('已添加平台返回的歌曲，原歌单还有部分歌曲未返回');
      return;
    }
    const share = douyinShareUrl(value.url);
    const url = share && !canonicalDouyinUrl(share) && bridge ? await bridge.resolveDouyinLink(share) : value.url;
    const track = normalizeTrack({ ...value, url });
    if (!track) throw new Error('请输入 B 站、抖音或 QQ 音乐链接');
    const { added } = await appendTracks(id, [track]);
    if (!added) throw new Error('这个视频已经在歌单中了');
    inform('已加入歌单');
  }
  function removeTracks(id: string, urls: string[]) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const latest = currentLibrary.current;
    const next = trashTracks(latest, id, urls);
    currentLibrary.current = next;
    setLibrary(next);
    inform(`已将 ${next.trash.length - latest.trash.length} 首歌曲移入回收站`);
  }
  function restore(ids: string[]) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const next = restoreTrash(library, ids);
    setLibrary(next);
    inform(`已将 ${library.trash.length - next.trash.length} 首歌曲恢复到原歌单`);
  }
  async function emptyTrash(ids: string[]) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const selected = new Set(ids);
    const original = currentLibrary.current;
    const trash = original.trash.filter(entry => !selected.has(entry.id));
    if (trash.length === original.trash.length) return;
    const next: MusicLibrary = { ...original, trash };
    if (bridge) await persist(next);
    else {
      try { localStorage.setItem('shengban:library', JSON.stringify(next)); }
      catch { throw new Error('回收站清空失败，浏览器存储空间不足'); }
      storedLibrary.current = next;
    }
    // Keep edits that arrived while saving; discard only the confirmed records.
    const latest = currentLibrary.current;
    const committed = latest === original ? next : { ...latest, trash: latest.trash.filter(entry => !selected.has(entry.id)) };
    currentLibrary.current = committed;
    setLibrary(committed);
    inform(`已清空回收站，移除 ${original.trash.length - trash.length} 首歌曲记录`);
  }
  function toggleFavorite(value: VideoTrack) {
    if (!ready) return;
    const normalized = normalizeTrack(value);
    const track = normalized ? inheritTrackEdits(library, normalized) : null;
    if (!track) return;
    const favorites = library.playlists.find(item => item.id === 'favorites')!;
    const exists = favorites.tracks.some(item => item.url === track.url);
    if (!exists && favorites.tracks.length >= MAX_PLAYLIST_TRACKS) { inform('我喜欢的已满，请加入其他歌单'); return; }
    if (exists) {
      try { removeTracks('favorites', [track.url]); } catch (error) { inform(error instanceof Error ? error.message : '移入回收站失败'); }
      return;
    }
    setLibrary(previous => ({ ...previous, playlists: previous.playlists.map(item => item.id === 'favorites'
      ? { ...item, tracks: item.tracks.some(current => current.url === track.url)
        ? item.tracks.filter(current => current.url !== track.url) : [track, ...item.tracks] } : item) }));
    inform('已加入我喜欢的');
  }
  function moveTrack(id: string, index: number, direction: number) {
    setLibrary(previous => ({ ...previous, playlists: previous.playlists.map(item => {
      const next = index + direction;
      if (item.id !== id || next < 0 || next >= item.tracks.length) return item;
      const tracks = [...item.tracks];
      [tracks[index], tracks[next]] = [tracks[next], tracks[index]];
      return { ...item, tracks };
    }) }));
  }
  function reorder(id: string, from: string, target: string, after: boolean) {
    setLibrary(previous => ({ ...previous, playlists: previous.playlists.map(item =>
      item.id === id ? { ...item, tracks: reorderTracks(item.tracks, from, target, after) } : item) }));
  }
  function reorderLists(from: string, target: string, after: boolean) {
    if (!ready) return;
    setLibrary(previous => ({ ...previous, playlists: reorderPlaylists(previous.playlists, from, target, after) }));
  }
  async function importCollection(id: string, name: string, tracks: VideoTrack[]) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const next = importNeteaseCollection(currentLibrary.current, id, name, tracks);
    currentLibrary.current = next;
    setLibrary(next);
    if (bridge) await persist(next);
    else localStorage.setItem('shengban:library', JSON.stringify(next));
    storedLibrary.current = next;
    inform(`已导入 ${tracks.length} 首网易云歌曲${tracks.length > MAX_PLAYLIST_TRACKS ? '，已拆分为多个歌单' : ''}`);
  }
  async function followQQCollection(input: string, account?: string) {
    if (!ready) throw new Error('歌单尚未读取完成');
    if (!bridge) throw new Error('请在桌面版中关注 QQ 音乐歌单');
    const { id, snapshot } = await bridge.followQQMusicPlaylist(input, account);
    acceptSnapshot(snapshot);
    return id;
  }
  async function importQQCollection(result: Playlist & { partial?: boolean }) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const next = importQQMusicCollection(currentLibrary.current, result);
    if (bridge) await persist(next);
    else {
      localStorage.setItem('shengban:library', JSON.stringify(next));
      currentLibrary.current = next;
      setLibrary(next);
    }
    inform('已导入到我的歌单');
  }
  return { library, savePlaylistEdit, ready, loadError, selected, selectedId, select: setSelectedId, create, rename, renameTrack, renameArtist, remove, add, addMany, importCollection, importQQCollection, followQQCollection, removeTracks, moveTracks, restore, emptyTrash, moveTrack, reorder, reorderLists, toggleFavorite };
}
