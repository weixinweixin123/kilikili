import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, AudioLines, Clock3, Download, Headphones, Heart, ListPlus, LoaderCircle, ListMusic, MoreHorizontal, Repeat, Shuffle,
  Copy, Maximize, Mic2, Minus, Music2, PanelTop, Pause, Play, Plus, Square,
  RectangleHorizontal, RefreshCcw, Repeat1, RotateCcw, Search, Video,
  SkipBack, SkipForward, Volume2, VolumeX, X, Moon, Sun,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { KaraokeAudio } from './audio';
import { createSourceAudioRecorder } from './audio-export.mjs';
import { SingingRecorder } from './recorder.mjs';
import { RecordingPanel } from './RecordingPanel';
import { PlaylistDialog, PlaylistSidebar, PlaylistView, type LibraryDialog } from './MusicLibrary';
import { useMusicLibrary } from './useMusicLibrary';
import { useListeningQueue, type PlayMode } from './useListeningQueue';
import { PlaybackQueue } from './PlaybackQueue';
import { ActionMenu } from './ActionMenu';
import { applyTheme } from './theme';
import { formatTime, isBilibiliUrl, songQuery } from '../shared/bilibili.mjs';
import { canonicalVideoUrl, normalizeTrack, trackIdentity } from '../shared/library.mjs';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import { normalizeWorkspace } from '../shared/listening.mjs';
import type { BrowserState, Presentation, RecentTrack, SourceState, Theme, TaskbarAction, WorkspaceState } from './types';

type AppMode = 'karaoke' | 'listen';
type ListenPage = 'playlist' | 'video';

const bridge = window.shengban;
const readRecent = (): RecentTrack[] => {
  try {
    const value = JSON.parse(localStorage.getItem('shengban:recent') || '[]');
    return Array.isArray(value) ? value.filter((r) => r && typeof r.title === 'string' && isBilibiliUrl(r.url) && new URL(r.url).pathname.startsWith('/video/')).slice(0, 12) : [];
  } catch { return []; }
};

function IconButton({ icon: Icon, label, active, className = '', ...props }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; active?: boolean }) {
  return <button type="button" className={`icon-button ${active ? 'active' : ''} ${className}`}
    title={label} aria-label={label} {...props}><Icon size={18} strokeWidth={1.7} /></button>;
}

export function App({ initialNotice = '' }: { initialNotice?: string }) {
  const [theme, setTheme] = useState<Theme>(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  const [themeSaving, setThemeSaving] = useState(false);
  const engine = useMemo(() => new KaraokeAudio(), []);
  const recorder = useMemo(() => new SingingRecorder(), []);
  const [recordingActive, setRecordingActive] = useState(false);
  const [recordingOverlay, setRecordingOverlay] = useState(false);
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<SourceState>({ available: false });
  const [sourceOpen, setSourceOpen] = useState(false);
  const [browser, setBrowser] = useState<BrowserState>({ active: false });
  const [recent, setRecent] = useState<RecentTrack[]>(() => bridge ? [] : readRecent());
  const [recentReady, setRecentReady] = useState(!bridge);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [time, setTime] = useState(0);
  const [pitch, setPitch] = useState(0);
  const [volume, setVolume] = useState(0.75);
  const [muted, setMuted] = useState(false);
  const [audioSettingsReady, setAudioSettingsReady] = useState(!bridge);
  const [repeat, setRepeat] = useState(false);
  const [presentation, setPresentation] = useState<Presentation>('page');
  const [displayBusy, setDisplayBusy] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [notice, setNotice] = useState(initialNotice);
  const [appMode, setAppMode] = useState<AppMode>('karaoke');
  const [listenPage, setListenPage] = useState<ListenPage>('playlist');
  const [libraryDialog, setLibraryDialog] = useState<LibraryDialog | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [audioExport, setAudioExport] = useState<{ title: string; elapsed: number } | null>(null);
  const exportAbort = useRef<AbortController | null>(null);
  const [footerMenu, setFooterMenu] = useState<{ x: number; y: number } | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const listenStageRef = useRef<HTMLDivElement>(null);
  const layoutState = useRef({ appMode, listenPage, sourceOpen, recordingOverlay, libraryDialog, footerMenu });
  layoutState.current = { appMode, listenPage, sourceOpen, recordingOverlay, libraryDialog, footerMenu };
  const preferVideo = useRef(true);
  const actionId = useRef(0);
  const duration = source.duration || 0;
  const title = source.title || '未选择视频';
  const displayTitle = source.title ? songQuery(title) || title : title;

  const inform = useCallback((message: string) => setNotice(message), []);
  const closeLibraryDialog = useCallback(() => setLibraryDialog(null), []);
  const closeFooterMenu = useCallback(() => setFooterMenu(null), []);
  const closeQueue = useCallback(() => setQueueOpen(false), []);
  const library = useMusicLibrary(source, inform);
  useEffect(() => { void bridge?.setMode(appMode).catch(error => inform(error instanceof Error ? error.message : '模式切换失败')); }, [appMode, inform]);
  const fail = (error: unknown) => inform(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作失败，请重试');

  async function toggleTheme() {
    if (themeSaving) return;
    const next = theme === 'dark' ? 'light' : 'dark';
    setThemeSaving(true);
    setTheme(next);
    applyTheme(next);
    try {
      if (bridge) await bridge.saveTheme(next);
      else localStorage.setItem('kilikili:theme', next);
    } catch (error) {
      setTheme(theme);
      applyTheme(theme);
      fail(error);
    } finally { setThemeSaving(false); }
  }

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 6500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    bridge.isWindowMaximized().then(maximized => {
      if (active) setWindowMaximized(maximized);
    }).catch(fail);
    const off = bridge.onWindowState(setWindowMaximized);
    return () => { active = false; off(); };
  }, []);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    bridge.loadAudioSettings().then((settings) => {
      if (!active) return;
      setVolume(settings.volume);
      setMuted(settings.muted);
      setAudioSettingsReady(true);
    }).catch((error) => {
      if (active) fail(error);
    });
    return () => { active = false; };
  }, [inform]);

  useEffect(() => {
    if (audioSettingsReady && bridge) {
      void bridge.saveAudioSettings({ volume, muted }).catch(fail);
    }
  }, [volume, muted, audioSettingsReady]);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    bridge.loadRecent().then((stored) => {
      if (!active) return;
      setRecent(stored ?? readRecent());
      setRecentReady(true);
    }).catch((error) => {
      if (!active) return;
      fail(error);
    });
    return () => { active = false; };
  }, [inform]);

  useEffect(() => {
    if (!recentReady) return;
    if (bridge) void bridge.saveRecent(recent).catch(fail);
    else {
      try { localStorage.setItem('shengban:recent', JSON.stringify(recent)); }
      catch { /* Browser preview history is optional. */ }
    }
  }, [recent, recentReady]);

  const listening = useListeningQueue({
    active: appMode === 'listen',
    source,
    open: async (track, requestId) => {
      if (!bridge) return false;
      actionId.current++;
      engine.stop();
      setProcessing(false); setPlaying(false); setTime(0);
      setSourceOpen(true); setSource({ available: false }); setOpening(true); setBusy(false);
      try {
        return track.kind === 'local'
          ? await bridge.openLocal(track.localPath!, track.title, track.url, requestId)
          : await bridge.open(track.url, false, requestId);
      }
      finally { setOpening(false); }
    },
    showVideo: () => setListenPage('video'),
    inform,
  });
  useEffect(() => {
    if (!library.ready && !library.loadError) return;
    let active = true;
    const load = bridge ? bridge.loadWorkspace() : Promise.resolve().then(() =>
      normalizeWorkspace(JSON.parse(localStorage.getItem('shengban:workspace') || 'null')) as WorkspaceState);
    void load.then(state => {
      if (!active) return;
      setAppMode(state.mode);
      setListenPage(state.listenPage);
      library.select(library.library.playlists.some(item => item.id === state.selectedPlaylistId) ? state.selectedPlaylistId : 'favorites');
      listening.restore(state.queue);
      listening.setPlayMode(state.playMode);
      setWorkspaceReady(true);
      setWorkspaceLoaded(true);
    }).catch(error => {
      if (active) { inform('工作状态读取失败，原文件已保留：' + (error instanceof Error ? error.message : '请稍后重试')); setWorkspaceLoaded(true); }
    });
    return () => { active = false; };
    // Wait for the library read, including a failed read, without opening media.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library.ready, library.loadError, inform]);
  useEffect(() => {
    if (!workspaceReady || !library.ready) return;
    const state: WorkspaceState = { version: 1, mode: appMode, listenPage, selectedPlaylistId: library.selected.id, playMode: listening.playMode, queue: listening.queue };
    if (bridge) void bridge.saveWorkspace(state).catch(() => inform('工作状态保存失败，请检查磁盘空间'));
    else try { localStorage.setItem('shengban:workspace', JSON.stringify(state)); } catch { inform('工作状态保存失败'); }
  }, [workspaceReady, library.ready, appMode, listenPage, library.selected.id, listening.playMode, listening.queue, inform]);
  const activePlaylist = library.library.playlists.find(playlist => playlist.id === listening.queue?.playlistId) || library.selected;
  const selectBrowsedVideo = useRef<(url: string) => void>(() => {});
  selectBrowsedVideo.current = url => {
    const track = normalizeTrack({ url });
    if (appMode !== 'listen' || !track || recordingActive || audioExport) return;
    setSourceOpen(true);
    setListenPage('video');
    listening.play({ id: 'browser', name: 'B站视频', tracks: [track] });
  };
  useEffect(() => {
    const offBrowser = bridge?.onBrowserState(state => {
      setBrowser(state);
      if (state.error) inform(state.error);
    });
    const offSelected = bridge?.onVideoSelected(url => selectBrowsedVideo.current(url));
    return () => { offBrowser?.(); offSelected?.(); };
  }, [inform]);
  const queueTrack = listening.queue?.tracks[listening.queue.index];
  const currentUrl = queueTrack?.url || canonicalVideoUrl(source.url || '');
  const matchedTrack = activePlaylist.tracks.find(track => track.url === currentUrl) ||
    library.library.playlists.flatMap(item => item.tracks).find(track => track.url === currentUrl);
  const liveTrack = trackIdentity(source.url) === currentUrl ? source : undefined;
  const listeningTrack = normalizeTrack({ ...queueTrack, ...matchedTrack, url: currentUrl,
    title: matchedTrack?.customTitle ? matchedTrack.title : liveTrack?.title || queueTrack?.title || matchedTrack?.title,
    artist: matchedTrack?.customArtist ? matchedTrack.artist : liveTrack?.artist || queueTrack?.artist || matchedTrack?.artist,
    duration: liveTrack?.duration || queueTrack?.duration || matchedTrack?.duration,
    cover: liveTrack?.cover || queueTrack?.cover || matchedTrack?.cover });
  const listeningTitle = listeningTrack?.title || '未选择视频';
  const favorite = Boolean(listeningTrack && library.library.playlists.find(item => item.id === 'favorites')?.tracks.some(track => track.url === listeningTrack.url));
  const taskbarTitle = source.available ? (appMode === 'listen' ? listeningTitle : displayTitle) : '';
  const taskbarLocked = busy || opening || recordingActive || Boolean(audioExport) || (appMode === 'listen' && listening.loading);
  const taskbarCanSkip = appMode === 'listen' && Boolean(listening.queue?.tracks.length);
  const taskbarAction = useRef<(action: TaskbarAction) => void>(() => {});

  useEffect(() => {
    taskbarAction.current = action => {
      if (taskbarLocked) return;
      if (action === 'toggle') {
        if (source.available) void togglePlayback();
      } else if (taskbarCanSkip) playQueueNext(action === 'previous' ? -1 : 1);
    };
  });
  useEffect(() => bridge?.onTaskbarAction(action => taskbarAction.current(action)), []);
  useEffect(() => {
    bridge?.updateTaskbar({
      title: taskbarTitle, playing, available: source.available,
      canPrevious: taskbarCanSkip, canNext: taskbarCanSkip, locked: taskbarLocked,
    });
  }, [taskbarTitle, playing, source.available, taskbarCanSkip, taskbarLocked]);
  useEffect(() => () => {
    bridge?.updateTaskbar({ title: '', playing: false, available: false, canPrevious: false, canNext: false, locked: true });
  }, []);

  useEffect(() => {
    engine.onError = (message) => { void recorder.stop(); setProcessing(false); setPlaying(false); inform(message); };
    const off = bridge?.onState((state) => {
      setSource(state);
      setTime(state.time || 0);
      setPlaying(Boolean(state.available && !state.paused));
      engine.setRate(state.rate || 1);
      if (state.error) inform(state.error);
    });
    const offReset = bridge?.onReset(() => {
      actionId.current++;
      exportAbort.current?.abort();
      void recorder.stop();
      engine.stop();
      setProcessing(false);
      setPlaying(false);
      setBusy(false);
      setSource({ available: false });
      setPresentation('page');
    });
    const offPresentation = bridge?.onPresentation(setPresentation);
    return () => { off?.(); offReset?.(); offPresentation?.(); engine.stop(); };
  }, [engine, recorder, inform]);

  useEffect(() => {
    engine.setPitch(pitch);
  }, [engine, pitch]);

  useEffect(() => {
    engine.setVolume(muted ? 0 : volume);
  }, [engine, volume, muted]);

  useEffect(() => {
    if (audioSettingsReady && source.available) {
      void bridge?.control('volume', processing ? 1 : muted ? 0 : volume).catch(fail);
    }
    // Reapply the saved output level after navigation or a processing reset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioSettingsReady, source.available, source.url, processing, volume, muted]);

  useEffect(() => {
    if (source.available && appMode === 'karaoke') void bridge?.control('loop', repeat).catch(fail);
    // Source replacement needs the current repeat setting, not each timeline update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.available, source.url, repeat, appMode]);

  useEffect(() => {
    if (source.available && appMode === 'listen') {
      void bridge?.control('loop', listening.playMode === 'single').catch(fail);
    }
  }, [source.available, source.url, appMode, listening.playMode]);

  useEffect(() => {
    if (!recentReady || !source.available || !source.title || !source.url || !isBilibiliUrl(source.url)) return;
    const item = { title: source.title, url: source.url };
    setRecent((previous) => {
      const items = [item, ...previous.filter((r) => r.url !== item.url)].slice(0, 12);
      return items;
    });
  }, [source.available, source.title, source.url, recentReady]);

  useEffect(() => {
    if (!bridge || !stageRef.current) return;
    const update = () => {
      const { appMode, listenPage, sourceOpen, recordingOverlay, libraryDialog, footerMenu } = layoutState.current;
      const stage = appMode === 'listen' ? listenPage === 'video' ? listenStageRef.current : null : stageRef.current;
      const rect = stage?.getBoundingClientRect() || new DOMRect();
      bridge.layout({ x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        sourceOpen && !recordingOverlay && !libraryDialog && !footerMenu && (appMode === 'karaoke' || listenPage === 'video'));
    };
    const observer = new ResizeObserver(update);
    observer.observe(stageRef.current);
    if (listenStageRef.current) observer.observe(listenStageRef.current);
    window.addEventListener('resize', update);
    update();
    const frame = requestAnimationFrame(update);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener('resize', update); };
  }, [sourceOpen, recordingOverlay, libraryDialog, footerMenu, queueOpen, source.loaded, opening, appMode, listenPage, browser.active]);

  useEffect(() => {
    if (!bridge || browser.active || !preferVideo.current || !sourceOpen || !source.available ||
        (appMode === 'listen' && listenPage !== 'video')) return;
    let active = true;
    void bridge.presentation('stage').then(mode => { if (active) setPresentation(mode); }).catch(fail);
    return () => { active = false; };
  }, [sourceOpen, source.available, source.url, appMode, listenPage, browser.active]);

  async function changePresentation(next: Presentation) {
    if (displayBusy) return;
    preferVideo.current = next !== 'page';
    setDisplayBusy(true);
    try {
      if (appMode === 'listen' && listenPage !== 'video') {
        setListenPage('video');
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      }
      if (bridge) setPresentation(await bridge.presentation(next, true));
    } catch (error) { fail(error); }
    finally { setDisplayBusy(false); }
  }

  async function openSource(text: string, accompaniment = true) {
    if (recordingActive) { inform('请先结束录音再切换歌曲'); return; }
    if (!bridge) { inform('B站播放和音频接入需要 Windows 桌面版'); return; }
    if (!text.trim()) { document.querySelector<HTMLInputElement>('#song-search')?.focus(); return; }
    if (appMode === 'listen') {
      setSourceOpen(true);
      try { await bridge.browse(text); } catch (error) { fail(error); }
      return;
    }
    actionId.current++;
    engine.stop();
    setProcessing(false); setPlaying(false); setTime(0);
    setSourceOpen(true);
    setSource({ available: false }); setOpening(true); setBusy(false);
    try { await bridge.open(text, accompaniment); }
    catch (error) { fail(error); }
    finally { setOpening(false); }
  }

  function switchMode(next: AppMode) {
    if (next === appMode) return;
    if (audioExport) { inform('请先完成或取消音频导出'); return; }
    if (recordingActive) { inform('请先结束录音再切换页面'); return; }
    if (presentation !== 'page') void bridge?.presentation('page').catch(fail);
    if (next === 'listen') {
      setProcessing(false);
      if (engine.processor) engine.stop();
      if (source.available) void bridge?.control('volume', muted ? 0 : volume).catch(fail);
    } else {
      listening.suspend();
      if (source.available) void bridge?.control('pause').catch(fail);
    }
    setFooterMenu(null);
    setQueueOpen(false);
    setPresentation('page');
    setAppMode(next);
  }

  function playPlaylist(playlist: Playlist, index = 0) {
    if (recordingActive || audioExport || !library.ready) return;
    if (engine.processor) engine.stop();
    setProcessing(false);
    listening.play(playlist, index);
  }

  function playQueueNext(direction: 1 | -1) {
    if (audioExport) return;
    if (direction < 0) listening.previous(); else listening.next();
  }

  async function togglePlayback() {
    if (busy || recordingActive) return;
    if (audioExport) { inform('音频导出期间不能暂停歌曲'); return; }
    if (appMode === 'listen' && listening.queue && !listening.ownsSource) { listening.resume(); return; }
    if (!source.available) { inform('请先在 B站画面里选择一个伴奏视频'); return; }
    try { if (!await bridge!.control('toggle')) inform('播放未成功，请在 B站画面中点击播放'); }
    catch (error) { fail(error); }
  }

  async function toggleProcessing() {
    if (busy || recordingActive || !source.available) return;
    setBusy(true);
    const id = ++actionId.current;
    try {
      if (processing) {
        await bridge!.control('volume', muted ? 0 : volume);
        engine.stop(); setProcessing(false);
      } else {
        await engine.capture();
        if (id !== actionId.current) { engine.stop(); return; }
        await bridge!.control('volume', 1);
        setProcessing(true);
      }
    } catch (error) { engine.stop(); setProcessing(false); fail(error); }
    finally { setBusy(false); }
  }

  async function ensureRecordingBacking() {
    if (engine.processor) return;
    const id = ++actionId.current;
    setBusy(true);
    try {
      await engine.capture();
      if (id !== actionId.current) {
        engine.stop();
        throw new Error('伴奏页面已切换，请重新开始录音');
      }
      await bridge!.control('volume', 1);
      setProcessing(true);
    } catch (error) {
      engine.stop();
      setProcessing(false);
      throw error;
    } finally { setBusy(false); }
  }

  function changePitch(value: number) {
    setPitch(value);
    if (value !== 0 && source.available && !processing && !busy) void toggleProcessing();
  }

  async function seek(value: number) {
    if (recordingActive || audioExport) return;
    try { await bridge?.control('seek', value); } catch (error) { fail(error); }
  }

  function changeVolume(next: number, nextMuted = false) {
    setVolume(next); setMuted(nextMuted);
  }
  function collectCurrent() {
    if (listeningTrack) setLibraryDialog({ type: 'collect', track: listeningTrack, selectedId: library.selected.id });
  }
  function playNext(track: VideoTrack) { if (!audioExport) listening.addNext(track); }
  async function importLocalSongs() {
    if (!bridge || !library.ready || audioExport) return;
    const playlistId = library.selected.id;
    try {
      const tracks = await bridge.importAudio();
      if (tracks.length) await library.addMany(playlistId, tracks);
    } catch (error) { fail(error); }
  }
  async function exportCurrentSong() {
    if (!bridge || !listeningTrack || listeningTrack.kind === 'local' || !source.available || audioExport) return;
    const token = source.requestId || '';
    const identity = trackIdentity(source.url);
    if (!token || !identity || identity !== listeningTrack.url) { inform('当前 B 站歌曲尚未就绪'); return; }
    const before = { time: source.time || 0, playing: !source.paused, loop: listening.playMode === 'single' };
    const controller = new AbortController();
    exportAbort.current = controller;
    const previousPresentation = presentation;
    let endedCompleted = false;
    let recorder: Awaited<ReturnType<typeof createSourceAudioRecorder>> | undefined;
    let endedOff = () => {};
    let cancelWait = () => {};
    listening.holdCompletion(true);
    setAudioExport({ title: listeningTrack.title, elapsed: 0 });
    try {
      if (previousPresentation !== 'page') await bridge.presentation('page').catch(() => {});
      await bridge.control('loop', false, token);
      if (!await bridge.control('volume', 1, token)) throw new Error('无法调整 B 站歌曲音量');
      await bridge.control('pause', undefined, token);
      recorder = await createSourceAudioRecorder({ signal: controller.signal, armCapture: () => bridge.armCapture(),
        disarmCapture: () => bridge.disarmCapture(), onProgress: (elapsed: number) => setAudioExport(current => current ? { ...current, elapsed } : current) });
      const ended = new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          window.clearTimeout(timeout);
          controller.signal.removeEventListener('abort', abort);
          endedOff();
          endedOff = () => {};
          cancelWait = () => {};
        };
        const timeout = window.setTimeout(() => {
          cleanup();
          reject(new Error('等待歌曲结束超时，导出已取消'));
        }, 601_000);
        const abort = () => {
          cleanup();
          reject(new DOMException('导出已取消', 'AbortError'));
        };
        cancelWait = cleanup;
        controller.signal.addEventListener('abort', abort, { once: true });
        endedOff = bridge.onEnded(state => {
          if (state.requestId !== token || trackIdentity(state.url) !== identity) return;
          cleanup();
          endedCompleted = true;
          recorder?.stop();
          resolve();
        });
      });
      await bridge.control('seek', 0, token);
      if (!await bridge.control('play', undefined, token)) throw new Error('B站未能开始播放，请在视频画面中启动歌曲');
      await Promise.race([ended, recorder.failed]);
      const wav = await recorder.finish();
      const saved = await bridge.saveAudioExport(new Uint8Array(await wav.arrayBuffer()), listeningTrack.title);
      if (saved) inform(`音频已导出：${saved}`);
      else inform('已取消保存音频');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') inform('音频导出已取消');
      else fail(error);
    } finally {
      cancelWait();
      endedOff();
      await recorder?.cancel();
      const sameTrack = listening.queue?.tracks[listening.queue.index]?.url === identity;
      if (sameTrack && !endedCompleted) await bridge.control('seek', before.time, token).catch(() => {});
      if (sameTrack) {
        await bridge.control('volume', muted ? 0 : volume, token).catch(() => {});
        await bridge.control('loop', before.loop, token).catch(() => {});
        await bridge.control(endedCompleted || !before.playing ? 'pause' : 'play', undefined, token).catch(() => {});
      }
      if (previousPresentation !== 'page' && source.available) {
        await bridge.presentation(previousPresentation, true).then(setPresentation).catch(() => {});
      }
      if (exportAbort.current === controller) {
        exportAbort.current = null;
      }
      listening.holdCompletion(false);
      setAudioExport(null);
    }
  }
  function cancelAudioExport() {
    exportAbort.current?.abort();
  }
  async function revealPlayback() {
    if (!source.available || listening.loading) return;
    setQueueOpen(false);
    await changePresentation(preferVideo.current ? 'stage' : 'page');
  }

  const pitchLabel = pitch === 0 ? '原调' : `${pitch > 0 ? '+' : ''}${pitch}`;
  return <div className={`app ${appMode === 'listen' ? 'listen-mode' : ''} ${queueOpen && appMode === 'listen' ? 'queue-open' : ''}`}>
    <aside className="sidebar" aria-label="操作区">
      <div className="sidebar-scroll">
        <section className="pitch-section" aria-label="升降调">
          <div className="section-heading"><h2>升降调</h2><IconButton icon={RotateCcw} label="恢复原调" disabled={pitch === 0} onClick={() => changePitch(0)} /></div>
          <div className="pitch-stepper">
            <IconButton icon={Minus} label="降低一个半音" disabled={pitch <= -12} onClick={() => changePitch(pitch - 1)} />
            <output className={`pitch-readout ${pitch === 0 ? 'original' : ''}`} aria-live="polite">{pitchLabel}</output>
            <IconButton icon={Plus} label="升高一个半音" disabled={pitch >= 12} onClick={() => changePitch(pitch + 1)} />
          </div>
          <input className="pitch-range" aria-label="伴奏半音" type="range" min="-12" max="12" step="1" value={pitch} onChange={(e) => changePitch(Number(e.target.value))} />
          <div className="range-labels"><span>-12</span><span>半音</span><span>+12</span></div>
          <div className="preset-row" role="group" aria-label="常用调号">{[-2, -1, 0, 1, 2].map((value) =>
            <button key={value} aria-pressed={pitch === value} onClick={() => changePitch(value)}>{value === 0 ? '原调' : `${value > 0 ? '+' : ''}${value}`}</button>)}</div>
          <div className="processing-row"><span>{busy ? '连接中' : '变调'}</span>
            <button className="toggle" role="switch" aria-label="变调处理" aria-checked={processing}
              disabled={busy || recordingActive || !source.available} onClick={() => void toggleProcessing()}><span /></button>
          </div>
        </section>

        <RecordingPanel engine={engine} recorder={recorder} source={source} title={displayTitle}
          busy={busy || opening || !audioSettingsReady} ensureBacking={ensureRecordingBacking}
          onActiveChange={setRecordingActive} onOverlayChange={setRecordingOverlay} inform={inform} />

        <section className="history-section" aria-label="最近播放">
          <div className="section-heading"><h2><Clock3 size={14} />最近</h2>
            {recent.length > 0 && <IconButton icon={X} label="清空播放记录" onClick={() => {
              setRecent([]);
              if (!bridge) try { localStorage.removeItem('shengban:recent'); } catch { /* Browser preview history is optional. */ }
            }} />}
          </div>
          <div className="recent-list">
            {recent.map((track) => <button className="recent-track" key={track.url} title={track.title} disabled={recordingActive} onClick={() => void openSource(track.url)}>
              <Music2 size={15} /><span>{songQuery(track.title) || track.title}</span><Play size={12} />
            </button>)}
            {!recent.length && <span className="history-empty">暂无记录</span>}
          </div>
        </section>
      </div>
    </aside>

    <aside className="listen-sidebar" aria-label="听歌导航">
      <div className="sidebar-scroll listen-sidebar-scroll">
        <div className="listen-view-switch" role="group" aria-label="听歌视图" data-view={listenPage}>
          <button className={listenPage === 'playlist' ? 'active' : ''} aria-pressed={listenPage === 'playlist'} onClick={() => setListenPage('playlist')}><ListMusic size={15} />歌单</button>
          <button className={listenPage === 'video' ? 'active' : ''} aria-pressed={listenPage === 'video'} onClick={() => setListenPage('video')}><Video size={15} />视频</button>
        </div>
        <PlaylistSidebar playlists={library.library.playlists} selectedId={library.selected.id} ready={library.ready}
          onSelect={id => { library.select(id); setListenPage('playlist'); }} onCreate={() => setLibraryDialog({ type: 'create' })} />
      </div>
    </aside>

    <header className="workspace-toolbar" aria-label="B站导航">
      <div className="toolbar-identity">
        <div className="toolbar-brand" title="kilikili">
          <img src={`${import.meta.env.BASE_URL}assets/kilikili-wordmark.svg`} alt="kilikili" />
        </div>
        <div className="mode-switch" role="group" aria-label="应用模式" data-mode={appMode}>
          <button className={appMode === 'karaoke' ? 'active' : ''} disabled={!workspaceLoaded || Boolean(audioExport)} aria-pressed={appMode === 'karaoke'} onClick={() => switchMode('karaoke')}><MicModeIcon />K歌</button>
          <button className={appMode === 'listen' ? 'active' : ''} disabled={!workspaceLoaded || Boolean(audioExport)} aria-pressed={appMode === 'listen'} onClick={() => switchMode('listen')}><Headphones size={15} />听歌</button>
        </div>
      </div>
      <div className="source-tools">
        <IconButton icon={ArrowLeft} label="B站返回上一页" disabled={!sourceOpen || recordingActive || Boolean(audioExport)} onClick={() => {
          if (appMode === 'listen') setListenPage('video');
          void bridge?.back().catch(fail);
        }} />
        <IconButton icon={RefreshCcw} label="刷新B站页面" disabled={!sourceOpen || recordingActive || Boolean(audioExport)} onClick={() => {
          if (appMode === 'listen') setListenPage('video');
          void bridge?.reload().catch(fail);
        }} />
      </div>
      <form className="search-bar" onSubmit={event => {
        event.preventDefault();
        if (appMode === 'listen') setListenPage('video');
        void openSource(query, appMode === 'karaoke');
      }}>
        <input id="song-search" aria-label={appMode === 'listen' ? '搜索B站视频' : '搜索B站伴奏'} placeholder={appMode === 'listen' ? '搜索视频 / B站链接' : '搜索伴奏 / B站链接'} value={query} onChange={event => setQuery(event.target.value)} maxLength={500} disabled={Boolean(audioExport)} />
        <button type="submit" className="search-submit" disabled={opening || recordingActive || Boolean(audioExport)} aria-label="搜索" title="搜索">
          {opening ? <LoaderCircle size={18} className="spin" /> : <Search size={18} />}
        </button>
      </form>
      <span className="connection-dot" data-active={playing} title={playing ? '正在播放' : '未播放'} />
      <div className="window-controls" role="group" aria-label="窗口控制">
        <IconButton className="theme-toggle" icon={theme === 'dark' ? Sun : Moon}
          label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'} disabled={themeSaving} onClick={() => void toggleTheme()} />
        <button type="button" aria-label="最小化" title="最小化" onClick={() => void bridge?.minimizeWindow().catch(fail)}><Minus size={15} strokeWidth={1.6} /></button>
        <button type="button" aria-label={windowMaximized ? '还原' : '最大化'} title={windowMaximized ? '还原' : '最大化'} onClick={() => void bridge?.toggleMaximizeWindow().catch(fail)}>
          {windowMaximized ? <Copy size={13} strokeWidth={1.6} /> : <Square size={14} strokeWidth={1.6} />}
        </button>
        <button type="button" className="window-close" aria-label="关闭窗口" title="关闭窗口" onClick={() => void bridge?.closeWindow().catch(fail)}><X size={17} strokeWidth={1.6} /></button>
      </div>
    </header>

    <main className="video-workspace" aria-label="视频区">
      <div className="stage" ref={stageRef}>
        <div className="empty-stage">
          {opening ? <LoaderCircle className="spin" size={32} /> : <AudioLines size={58} strokeWidth={1.2} />}
        </div>
      </div>
    </main>

    <main className="listen-workspace" aria-label="听歌区" inert={audioExport ? true : undefined}>
      {listenPage === 'playlist'
        ? <PlaylistView playlist={library.selected} ready={library.ready} loadError={library.loadError} activeUrl={listeningTrack?.url || ''}
          playing={playing} onPlay={index => playPlaylist(library.selected, index)}
          onImport={() => void importLocalSongs()}
          onDialog={setLibraryDialog} onRemove={url => library.removeTrack(library.selected.id, url)}
          onMove={(index, direction) => library.moveTrack(library.selected.id, index, direction)}
          onPlayNext={playNext}
          onReorder={(from, target, after) => library.reorder(library.selected.id, from, target, after)} />
        : <section className="listen-video-page"><div className="stage" ref={listenStageRef}>
            <div className="empty-stage">{opening ? <LoaderCircle className="spin" size={32} /> : <AudioLines size={58} strokeWidth={1.2} />}</div>
          </div>
        </section>}
    </main>
    {queueOpen && appMode === 'listen' && <PlaybackQueue queue={listening.queue} playing={playing} disabled={Boolean(audioExport)}
      onPlay={listening.playAt} onNext={index => { const track = listening.queue?.tracks[index]; if (track) playNext(track); }}
      onRemove={listening.remove} onReorder={listening.reorder} onClose={closeQueue} />}

    <footer className="transport">
      <div className="now-playing">
        {appMode === 'listen' ? <button className={`track-art ${playing ? 'is-playing' : ''}`} aria-label="返回正在播放的视频" title="返回正在播放的视频"
          disabled={!source.available || listening.loading} onClick={() => void revealPlayback()}>
          {listeningTrack?.cover ? <img src={listeningTrack.cover} alt="" referrerPolicy="no-referrer" /> : <Music2 size={20} />}
        </button> : <span className={`track-art ${playing ? 'is-playing' : ''}`}><Music2 size={20} /></span>}
        <div className="now-playing-text"><strong title={appMode === 'listen' ? listeningTitle : title}>{appMode === 'listen' ? listeningTitle : displayTitle}</strong>
          {appMode === 'listen' && listeningTrack?.artist && <small title={listeningTrack.artist}>{listeningTrack.artist}</small>}</div>
        {appMode === 'listen' && <>
          <IconButton icon={Heart} label={favorite ? '取消喜欢' : '收藏当前视频'} active={favorite} aria-pressed={favorite} className="collect-current"
            disabled={!listeningTrack || !library.ready} onClick={() => { if (listeningTrack) library.toggleFavorite(listeningTrack); }} />
          <IconButton icon={MoreHorizontal} label="当前歌曲更多操作" aria-haspopup="menu" aria-expanded={Boolean(footerMenu)} disabled={!listeningTrack || !library.ready} onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect(); setFooterMenu({ x: rect.left, y: rect.top - 92 });
          }} />
        </>}
      </div>
      {audioExport && <div className="audio-export-status" role="status">
        <span>正在录制：{audioExport.title} · {formatTime(audioExport.elapsed)} / 10:00</span>
        <progress max={600} value={Math.min(600, audioExport.elapsed)} />
        <button className="icon-button" title="取消音频导出" aria-label="取消音频导出" onClick={cancelAudioExport}><X size={16} /></button>
      </div>}
      <div className="playback-buttons">
        {appMode === 'listen' ? <>
          <button className={`icon-button ${listening.playMode !== 'order' ? 'active' : ''}`} aria-label={`播放模式：${({ order: '顺序播放', loop: '列表循环', single: '单曲循环', shuffle: '随机播放' } as const)[listening.playMode]}`} title={`播放模式：${({ order: '顺序播放', loop: '列表循环', single: '单曲循环', shuffle: '随机播放' } as const)[listening.playMode]}`} onClick={() => {
            const modes: PlayMode[] = ['order', 'loop', 'single', 'shuffle'];
            const next = modes[(modes.indexOf(listening.playMode) + 1) % modes.length];
            listening.setPlayMode(next);
            if (source.available) void bridge?.control('loop', next === 'single').catch(fail);
          }} disabled={Boolean(audioExport)}>{listening.playMode === 'shuffle' ? <Shuffle size={16} /> : listening.playMode === 'loop' ? <Repeat size={16} /> : listening.playMode === 'single' ? <Repeat1 size={16} /> : <ListMusic size={16} />}</button>
          <IconButton icon={SkipBack} label="上一首" disabled={!listening.queue || listening.loading || Boolean(audioExport)} onClick={() => playQueueNext(-1)} />
        </> : <>
          <IconButton icon={Repeat1} label={repeat ? '关闭单曲循环' : '单曲循环'} active={repeat} aria-pressed={repeat} disabled={recordingActive} onClick={() => setRepeat(!repeat)} />
          <IconButton icon={SkipBack} label="从头播放" disabled={!duration || recordingActive} onClick={() => void seek(0)} />
        </>}
        <button className="play-button" title={playing ? '暂停' : '播放'} aria-label={playing ? '暂停' : '播放'} disabled={busy || recordingActive || Boolean(audioExport) || (!source.available && !(appMode === 'listen' && listening.queue)) || (appMode === 'listen' && listening.loading)} onClick={() => void togglePlayback()}>
          {busy || (appMode === 'listen' && listening.loading) ? <LoaderCircle size={21} className="spin" /> : playing ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}
        </button>
        {appMode === 'listen'
          ? <IconButton icon={SkipForward} label="下一首" disabled={!listening.queue || listening.loading || Boolean(audioExport)} onClick={() => playQueueNext(1)} />
          : <IconButton icon={RotateCcw} label="后退10秒" disabled={!duration || recordingActive} onClick={() => void seek(Math.max(0, time - 10))} />}
      </div>
      <div className="progress-row"><time>{formatTime(time)}</time><input aria-label="播放进度" type="range" min="0" max={duration || 1} step="0.1" value={Math.min(time, duration || 1)} disabled={!duration || recordingActive || Boolean(audioExport)}
        style={{ '--progress': `${duration ? time / duration * 100 : 0}%` } as React.CSSProperties}
        onChange={(e) => void seek(Number(e.target.value))} /><time>{formatTime(duration || (appMode === 'listen' ? listeningTrack?.duration : 0) || 0)}</time></div>
      <div className="volume-controls"><IconButton icon={muted ? VolumeX : Volume2} label={muted ? '取消静音' : '静音'} disabled={!audioSettingsReady || Boolean(audioExport)} onClick={() => changeVolume(volume, !muted)} />
        <input aria-label="音量" type="range" min="0" max="1" step="0.01" value={muted ? 0 : volume} disabled={!audioSettingsReady || Boolean(audioExport)} onChange={(e) => changeVolume(Number(e.target.value))} />
      </div>
      <div className="display-modes" role="group" aria-label="显示模式">
        {appMode === 'listen' && <IconButton icon={ListMusic} label="播放队列" active={queueOpen} aria-pressed={queueOpen} aria-expanded={queueOpen} onClick={() => setQueueOpen(!queueOpen)} />}
        <IconButton icon={PanelTop} label="网页模式" active={presentation === 'page'} aria-pressed={presentation === 'page'} disabled={displayBusy || !sourceOpen || Boolean(audioExport)} onClick={() => void changePresentation('page')} />
        <IconButton icon={RectangleHorizontal} label="视频铺满（保留操作区）" active={presentation === 'stage'} aria-pressed={presentation === 'stage'} disabled={displayBusy || !source.available || Boolean(audioExport)} onClick={() => void changePresentation('stage')} />
        <IconButton icon={Maximize} label="屏幕全屏" active={presentation === 'screen'} aria-pressed={presentation === 'screen'} disabled={displayBusy || !source.available || Boolean(audioExport)} onClick={() => void changePresentation('screen')} />
      </div>
    </footer>

    {notice && <div className="toast" role="status"><span>{notice}</span><IconButton icon={X} label="关闭提示" onClick={() => setNotice('')} /></div>}
    {libraryDialog && <PlaylistDialog dialog={libraryDialog} playlists={library.library.playlists} onClose={closeLibraryDialog}
      onCreate={library.create} onRename={library.rename} onRenameTrack={library.renameTrack} onRenameArtist={library.renameArtist} onDelete={library.remove} onAdd={library.add} onAddMany={library.addMany} />}
    {footerMenu && listeningTrack && <ActionMenu position={footerMenu} onClose={closeFooterMenu} actions={[
      { label: '加入其他歌单', icon: ListPlus, run: collectCurrent },
      ...(listeningTrack.kind !== 'local' ? [
        { label: '导出歌曲音频', icon: Download, disabled: !source.available || Boolean(audioExport), run: () => void exportCurrentSong() },
        { label: '返回正在播放的视频', icon: Video, disabled: !source.available || Boolean(audioExport), run: () => void revealPlayback() },
      ] : []),
    ]} />}
  </div>;
}

function MicModeIcon() { return <Mic2 size={15} strokeWidth={1.8} />; }
