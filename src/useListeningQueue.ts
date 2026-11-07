import { useCallback, useEffect, useRef, useState } from 'react';
import { canonicalVideoUrl, isBilibiliTrack, nextTrackIndex, resolvedVideoUrl, refreshTrackMetadata, trackIdentity } from '../shared/library.mjs';
import type { MusicLibrary, Playlist, VideoTrack } from '../shared/library.mjs';
import { enqueueNext, normalizeQueue, reorderQueue, replaceQueueTracks, syncQueueTrackEdits, upcomingTrackIndex } from '../shared/listening.mjs';
import type { ListeningQueue } from '../shared/listening.mjs';
import type { SourceState } from './types';

export type PlayMode = 'order' | 'loop' | 'single' | 'shuffle';
type Queue = ListeningQueue;
interface Pending { token: string; expectedUrl: string; attempts: number; inFlight: boolean; timer: ReturnType<typeof setTimeout>; }
interface Options {
  active: boolean;
  source: SourceState;
  open(track: VideoTrack, token: string): Promise<boolean>;
  showVideo(): void;
  inform(message: string): void;
}
const bridge = window.shengban;
const modes: PlayMode[] = ['order', 'loop', 'single', 'shuffle'];
function readMode(): PlayMode {
  try { const mode = localStorage.getItem('shengban:play-mode') as PlayMode; return modes.includes(mode) ? mode : 'order'; }
  catch { return 'order'; }
}

export function useListeningQueue(options: Options) {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [loading, setLoading] = useState(false);
  const [playMode, setPlayMode] = useState<PlayMode>(readMode);
  const current = useRef<Queue | null>(null);
  const pending = useRef<Pending | null>(null);
  const armed = useRef(false);
  const activeToken = useRef('');
  const stoppedToken = useRef('');
  const completionHeld = useRef(false);
  const reservedNext = useRef<{ tracks: Queue['tracks']; order: string; index: number; nextUrl?: string; token: string; mode: PlayMode; random: number } | null>(null);
  const callbacks = useRef(options);
  callbacks.current = options;
  const mode = useRef(playMode);
  mode.current = playMode;
  const upcoming = useCallback((value: Queue, automatic = false) => {
    const reserved = reservedNext.current;
    const order = reserved?.tracks === value.tracks ? reserved.order : JSON.stringify(value.tracks.map(track => track.url));
    if (!reserved || reserved.order !== order || reserved.index !== value.index ||
        reserved.nextUrl !== value.nextUrl || reserved.token !== activeToken.current || reserved.mode !== mode.current) {
      reservedNext.current = { tracks: value.tracks, order, index: value.index, nextUrl: value.nextUrl,
        token: activeToken.current, mode: mode.current, random: Math.random() };
    } else reserved.tracks = value.tracks;
    return upcomingTrackIndex(value, mode.current, { automatic, random: () => reservedNext.current!.random });
  }, []);

  const clearPending = useCallback(() => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
    setLoading(false);
  }, []);
  const cancel = useCallback((stopPlayback = false) => {
    const hadQueue = current.current !== null;
    if (stopPlayback) stoppedToken.current = activeToken.current;
    clearPending();
    armed.current = false;
    activeToken.current = '';
    current.current = null;
    setQueue(null);
    if (stopPlayback && hadQueue) void bridge?.control('pause').catch(() => {});
  }, [clearPending]);
  const suspend = useCallback(() => {
    clearPending();
    armed.current = false;
    activeToken.current = '';
  }, [clearPending]);
  const update = useCallback((next: Queue | null) => {
    current.current = next;
    setQueue(next);
  }, []);

  useEffect(() => {
    try { localStorage.setItem('shengban:play-mode', playMode); } catch { /* Optional playback preference. */ }
  }, [playMode]);
  useEffect(() => { if (!options.active) suspend(); }, [options.active, suspend]);
  useEffect(() => () => { if (pending.current) clearTimeout(pending.current.timer); }, []);

  const start = useCallback((next: Queue) => {
    if (completionHeld.current || !next.tracks[next.index]) return;
    clearPending();
    current.current = next;
    setQueue(next);
    armed.current = false;
    if (!bridge) { callbacks.current.inform('视频播放需要 Windows 桌面版'); return; }
    const token = crypto.randomUUID();
    const video = isBilibiliTrack(next.tracks[next.index]);
    stoppedToken.current = '';
    activeToken.current = token;
    const task: Pending = {
      token, expectedUrl: trackIdentity(next.tracks[next.index]), attempts: 0, inFlight: false,
      timer: setTimeout(() => {
        if (pending.current !== task) return;
        clearPending();
        if (video) callbacks.current.showVideo();
        callbacks.current.inform(video ? '视频未能就绪，请检查 B站页面、登录状态或手动选择下一首' : '歌曲未能就绪，请检查网络或播放权限后重试');
      }, 30000),
    };
    pending.current = task;
    setLoading(true);
    void callbacks.current.open(next.tracks[next.index], token).then(opened => {
      if (!opened && pending.current === task) {
        clearPending();
        if (video) callbacks.current.showVideo();
        callbacks.current.inform('歌曲加载未完成，请重试或选择下一首');
      }
    }).catch(error => {
      if (pending.current !== task) return;
      clearPending();
      if (video) callbacks.current.showVideo();
      callbacks.current.inform(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '歌曲加载失败，请重试或选择下一首');
    });
  }, [clearPending]);

  const advance = useCallback((direction = 1, automatic = false) => {
    if (completionHeld.current) return;
    const previous = current.current;
    if (!previous) return;
    const past = [...previous.past];
    const scheduled = previous.tracks.findIndex(track => track.url === previous.nextUrl);
    const index = direction < 0 && past.length ? past.pop()!
      : direction > 0 && scheduled >= 0 && !(automatic && mode.current === 'single') ? scheduled
      : direction > 0 ? upcoming(previous, automatic)
      : nextTrackIndex(previous.tracks, previous.index, mode.current, { direction, automatic });
    if (index < 0) { armed.current = false; return; }
    if (direction > 0 && index !== previous.index) past.push(previous.index);
    start({ ...previous, index, past: past.slice(-500), nextUrl: index === scheduled ? undefined : previous.nextUrl });
  }, [start, upcoming]);

  const prefetchCurrent = queue?.tracks[queue.index]?.url || '';
  const upcomingIndex = queue ? upcoming(queue, true) : -1;
  const prefetchNext = queue?.tracks[upcomingIndex]?.url || '';
  const hasBuffer = Boolean(options.source.cached || options.source.downloaded || queue?.tracks[queue.index]?.kind === 'local' ||
    (options.source.buffered || 0) >= Math.min(10, Math.max(0, (options.source.duration || 10) - (options.source.time || 0))));
  useEffect(() => {
    if (!bridge?.planAudioCache) return;
    if (!options.active || loading || !options.source.available || !queue || !hasBuffer ||
        options.source.requestId !== activeToken.current) {
      void bridge.planAudioCache([]).catch(() => {});
      return;
    }
    // Let the current player buffer before competing for network bandwidth.
    const timer = setTimeout(() => {
      void bridge.planAudioCache([prefetchNext, prefetchCurrent].filter(url => canonicalVideoUrl(url))).catch(() => {});
    }, 2500);
    return () => clearTimeout(timer);
  }, [options.active, options.source.available, options.source.requestId, loading, prefetchCurrent, prefetchNext, hasBuffer]);

  useEffect(() => bridge?.onEnded(state => {
    const previous = current.current;
    if (!callbacks.current.active || completionHeld.current || !previous || pending.current || !armed.current
        || state.requestId !== activeToken.current
        || trackIdentity(state.url) !== previous.tracks[previous.index]?.url) return;
    armed.current = false;
    advance(1, true);
  }), [advance]);

  useEffect(() => {
    if (stoppedToken.current && options.source.requestId === stoppedToken.current && options.source.available && !options.source.paused) {
      void bridge?.control('pause', undefined, stoppedToken.current).catch(() => {});
      return;
    }
    if (!options.active || !current.current || !bridge) return;
    const source = options.source;
    const task = pending.current;
    const video = isBilibiliTrack(current.current.tracks[current.current.index]);
    if (task) {
      if (source.requestId !== task.token) return;
      if (source.error) {
        clearPending();
        if (video) callbacks.current.showVideo();
        return;
      }
      if (!source.available || (trackIdentity(source.url) !== task.expectedUrl &&
          !resolvedVideoUrl(source, task.expectedUrl)) || task.inFlight) return;
      task.inFlight = true;
      void (async () => {
        try {
          await bridge.control('loop', mode.current === 'single', task.token);
          if (pending.current !== task || !callbacks.current.active) return;
          const played = await bridge.control('restart', undefined, task.token);
          if (pending.current !== task) return;
          if (!played) {
            if (++task.attempts >= 3) {
              clearPending();
              if (video) callbacks.current.showVideo();
              callbacks.current.inform(video ? 'B站未能自动播放，请在视频画面中点击播放' : '歌曲未能自动播放，请重试或选择下一首');
            }
            return;
          }
          const previous = current.current;
          if (previous) {
            const tracks = [...previous.tracks];
            const metadata = { ...tracks[previous.index], ...source, url: trackIdentity(source.url) } as VideoTrack;
            tracks[previous.index] = refreshTrackMetadata(tracks[previous.index], metadata);
            current.current = { ...previous, tracks };
            setQueue(current.current);
          }
          armed.current = true;
          clearPending();
        } catch {
          if (pending.current === task && ++task.attempts >= 3) {
            clearPending();
            if (video) callbacks.current.showVideo();
            callbacks.current.inform('播放控制失败，请重试或选择下一首');
          }
        } finally { task.inFlight = false; }
      })();
      return;
    }
    if (source.requestId !== activeToken.current) return;
    if (!source.available) return;
    const expected = current.current.tracks[current.current.index]?.url;
    if (trackIdentity(source.url) !== expected) { cancel(); return; }
    if (!source.ended && !source.paused) armed.current = true;
    if (source.ended && armed.current && !completionHeld.current) {
      armed.current = false;
      advance(1, true);
    }
  }, [options.active, options.source, advance, cancel, clearPending]);

  function play(playlist: Playlist, index = 0) {
    if (!playlist.tracks[index]) return;
    start({ playlistId: playlist.id, tracks: [...playlist.tracks], index, past: [] });
  }
  function playAt(index: number) {
    if (completionHeld.current) return;
    const previous = current.current;
    if (previous?.tracks[index]) start({ ...previous, index, past: [...previous.past, previous.index].slice(-500), nextUrl: undefined });
  }
  function addNext(track: VideoTrack) {
    try {
      update(enqueueNext(current.current, track) as Queue);
      callbacks.current.inform('已设为下一首播放');
    } catch (error) { callbacks.current.inform(error instanceof Error ? error.message : '添加失败'); }
  }
  function remove(url: string) {
    if (completionHeld.current) return;
    const previous = current.current;
    if (!previous) return;
    const selected = previous.tracks[previous.index]?.url === url;
    const wasRunning = Boolean(activeToken.current);
    const next = replaceQueueTracks(previous, previous.tracks.filter(track => track.url !== url));
    if (!selected) { update(next); return; }
    if (!next && wasRunning) stoppedToken.current = activeToken.current;
    suspend();
    if (next && wasRunning) start(next);
    else {
      update(next);
      if (wasRunning) void bridge?.control('pause').catch(() => {});
    }
  }
  const ownsSource = Boolean(queue && activeToken.current && options.source.available
    && options.source.requestId === activeToken.current
    && trackIdentity(options.source.url) === queue.tracks[queue.index]?.url);
  const syncEdits = useCallback((library: MusicLibrary) => {
    const next = syncQueueTrackEdits(current.current, library);
    if (next !== current.current) update(next);
  }, [update]);
  return { queue, loading, playMode, setPlayMode, cancel, suspend, play, playAt, addNext, remove, ownsSource, syncEdits,
    holdCompletion: (held: boolean) => { completionHeld.current = held; },
    restore: (value: Queue | null) => { suspend(); update(normalizeQueue(value)); },
    resume: () => { if (current.current) start(current.current); },
    reorder: (from: string, target: string, after: boolean) => { if (current.current && !completionHeld.current) update(reorderQueue(current.current, from, target, after)); },
    next: () => advance(1), previous: () => advance(-1) };
}
