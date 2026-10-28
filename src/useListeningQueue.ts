import { useCallback, useEffect, useRef, useState } from 'react';
import { canonicalVideoUrl, nextTrackIndex, resolvedVideoUrl } from '../shared/library.mjs';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import type { SourceState } from './types';

export type PlayMode = 'order' | 'loop' | 'single' | 'shuffle';
interface Queue { playlistId: string; tracks: VideoTrack[]; index: number; past: number[]; }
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
  const callbacks = useRef(options);
  callbacks.current = options;
  const mode = useRef(playMode);
  mode.current = playMode;

  const clearPending = useCallback(() => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
    setLoading(false);
  }, []);
  const cancel = useCallback((stopPlayback = false) => {
    const hadQueue = current.current !== null;
    clearPending();
    armed.current = false;
    activeToken.current = '';
    current.current = null;
    setQueue(null);
    if (stopPlayback && hadQueue) void bridge?.control('pause').catch(() => {});
  }, [clearPending]);

  useEffect(() => {
    try { localStorage.setItem('shengban:play-mode', playMode); } catch { /* Optional playback preference. */ }
  }, [playMode]);
  useEffect(() => { if (!options.active) cancel(true); }, [options.active, cancel]);
  useEffect(() => () => { if (pending.current) clearTimeout(pending.current.timer); }, []);

  const start = useCallback((next: Queue) => {
    clearPending();
    current.current = next;
    setQueue(next);
    armed.current = false;
    if (!bridge) { callbacks.current.inform('视频播放需要 Windows 桌面版'); return; }
    const token = crypto.randomUUID();
    activeToken.current = token;
    const task: Pending = {
      token, expectedUrl: canonicalVideoUrl(next.tracks[next.index].url), attempts: 0, inFlight: false,
      timer: setTimeout(() => {
        if (pending.current !== task) return;
        clearPending();
        callbacks.current.showVideo();
        callbacks.current.inform('视频未能就绪，请检查 B站页面、登录状态或手动选择下一首');
      }, 30000),
    };
    pending.current = task;
    setLoading(true);
    void callbacks.current.open(next.tracks[next.index], token).then(opened => {
      if (!opened && pending.current === task) {
        clearPending();
        callbacks.current.showVideo();
        callbacks.current.inform('视频加载未完成，请重试或选择下一首');
      }
    }).catch(error => {
      if (pending.current !== task) return;
      clearPending();
      callbacks.current.showVideo();
      callbacks.current.inform(error instanceof Error ? error.message : '视频加载失败，请重试或选择下一首');
    });
  }, [clearPending]);

  const advance = useCallback((direction = 1, automatic = false) => {
    const previous = current.current;
    if (!previous) return;
    const past = [...previous.past];
    const index = direction < 0 && past.length ? past.pop()!
      : nextTrackIndex(previous.tracks, previous.index, mode.current, { direction, automatic });
    if (index < 0) { armed.current = false; return; }
    if (direction > 0 && index !== previous.index) past.push(previous.index);
    start({ ...previous, index, past: past.slice(-500) });
  }, [start]);

  useEffect(() => {
    if (!options.active || !current.current || !bridge) return;
    const source = options.source;
    const task = pending.current;
    if (task) {
      if (source.requestId !== task.token) return;
      if (source.error) {
        clearPending();
        callbacks.current.showVideo();
        return;
      }
      if (!source.available || !resolvedVideoUrl(source, task.expectedUrl) || task.inFlight) return;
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
              callbacks.current.showVideo();
              callbacks.current.inform('B站未能自动播放，请在视频画面中点击播放');
            }
            return;
          }
          const previous = current.current;
          if (previous) {
            const tracks = [...previous.tracks];
            tracks[previous.index] = { ...tracks[previous.index], url: canonicalVideoUrl(source.url) };
            current.current = { ...previous, tracks };
            setQueue(current.current);
          }
          armed.current = true;
          clearPending();
        } catch {
          if (pending.current === task && ++task.attempts >= 3) {
            clearPending();
            callbacks.current.showVideo();
            callbacks.current.inform('播放控制失败，请在 B站页面点击播放后重试');
          }
        } finally { task.inFlight = false; }
      })();
      return;
    }
    if (source.requestId !== activeToken.current) return;
    if (!source.available) return;
    const expected = current.current.tracks[current.current.index]?.url;
    if (canonicalVideoUrl(source.url) !== expected) { cancel(); return; }
    if (!source.ended && !source.paused) armed.current = true;
    if (source.ended && armed.current) {
      armed.current = false;
      advance(1, true);
    }
  }, [options.active, options.source, advance, cancel, clearPending]);

  function play(playlist: Playlist, index = 0) {
    if (!playlist.tracks[index]) return;
    start({ playlistId: playlist.id, tracks: [...playlist.tracks], index, past: [] });
  }
  return { queue, loading, playMode, setPlayMode, cancel, play, next: () => advance(1), previous: () => advance(-1) };
}
