import { useCallback, useEffect, useRef, useState } from 'react';
import { appendUniqueTracks, canonicalVideoUrl, editLibraryTrack, editTrackFields, emptyLibrary, importNeteaseCollection, inheritTrackEdits, isBilibiliTrack, libraryTrackEdits, MAX_PLAYLISTS, MAX_PLAYLIST_TRACKS, normalizeLibrary, normalizeTrack, refreshTrackMetadata, reorderPlaylists, reorderTracks, resolvedVideoUrl, restoreTrash, trashTracks, TRASH_PLAYLIST_ID } from '../shared/library.mjs';
import type { MusicLibrary, VideoTrack } from '../shared/library.mjs';
import type { SourceState } from './types';
import type { LibrarySnapshot } from './types';
import { mergeLibraryEdits } from '../shared/library-sync.mjs';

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
  const metadataTail = useRef(Promise.resolve());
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
      if (!isBilibiliTrack(track) || track.artist || track.customArtist || metadataAttempted.current.has(track.url)) continue;
      metadataAttempted.current.add(track.url);
      metadataTail.current = metadataTail.current.then(async () => {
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
  }, [ready, library]);

  useEffect(() => {
    const url = canonicalVideoUrl(source.url);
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
  async function renameTrack(id: string, url: string, title: string) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const value = title.trim().slice(0, 300);
    if (!value) throw new Error('请输入歌曲名称');
    if (!library.playlists.some(playlist => playlist.id === id && playlist.tracks.some(track => track.url === url))) throw new Error('歌曲不存在，请重新选择');
    const metadata = canonicalVideoUrl(url) ? await bridge?.videoMetadata(url).catch(() => null) : null;
    setLibrary(previous => editLibraryTrack(previous, url, { title: value }, metadata?.aliases));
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
  async function renameArtist(id: string, url: string, artist: string) {
    if (!ready) throw new Error('歌单尚未读取完成');
    if (!library.playlists.some(playlist => playlist.id === id && playlist.tracks.some(track => track.url === url))) throw new Error('歌曲不存在，请重新选择');
    const metadata = canonicalVideoUrl(url) ? await bridge?.videoMetadata(url).catch(() => null) : null;
    setLibrary(previous => editLibraryTrack(previous, url, { artist }, metadata?.aliases));
  }
  async function addMany(id: string, values: VideoTrack[]) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const playlist = library.playlists.find(item => item.id === id);
    if (!playlist) throw new Error('歌单不存在，请重新选择');
    const edits = libraryTrackEdits(library);
    const result = appendUniqueTracks(playlist.tracks, values.map(track =>
      edits.has(track.url) ? editTrackFields(track, edits.get(track.url)!) : track));
    const next: MusicLibrary = { ...library, playlists: library.playlists.map(item =>
      item.id === id ? { ...item, tracks: result.tracks } : item) };
    if (bridge) {
      // Publish first so later edits cannot be replaced by this save's older response.
      setLibrary(next);
      await persist(next);
    } else {
      try { localStorage.setItem('shengban:library', JSON.stringify(next)); }
      catch { throw new Error('歌单保存失败，浏览器存储空间不足'); }
      setLibrary(next);
    }
    inform(`已加入 ${result.added} 首${result.skipped ? `，跳过 ${result.skipped} 首重复歌曲` : ''}`);
  }
  function add(id: string, value: Partial<VideoTrack>) {
    if (!ready) throw new Error('歌单尚未读取完成');
    const normalized = normalizeTrack(value);
    const track = normalized ? inheritTrackEdits(library, normalized) : null;
    if (!track) throw new Error('请输入 B站视频链接或 BV 号；短链接请先在 B站页面打开');
    const playlist = library.playlists.find(item => item.id === id);
    if (!playlist) throw new Error('歌单不存在，请重新选择');
    if (playlist.tracks.some(item => item.url === track.url)) throw new Error('这个视频已经在歌单中了');
    if (playlist.tracks.length >= MAX_PLAYLIST_TRACKS) throw new Error('这个歌单已满，请新建歌单');
    setLibrary(previous => ({ ...previous, playlists: previous.playlists.map(item =>
      item.id === id ? { ...item, tracks: [...item.tracks, track] } : item) }));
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
        ? item.tracks.filter(current => current.url !== track.url) : [...item.tracks, track] } : item) }));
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
  return { library, ready, loadError, selected, selectedId, select: setSelectedId, create, rename, renameTrack, renameArtist, remove, add, addMany, importCollection, removeTracks, restore, emptyTrash, moveTrack, reorder, reorderLists, toggleFavorite };
}
