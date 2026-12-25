import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isWebVideoTrack, resolvedVideoUrl, refreshTrackMetadata, trackIdentity } from '../shared/library.mjs';
import type { MusicLibrary, Playlist, VideoTrack } from '../shared/library.mjs';
import { advanceListeningQueue, enqueueNext, expandNeteaseQueue, expandQQMusicQueue, MULTI_PLAYLIST_QUEUE_ID, nextAfterUnavailable, normalizePlaylistOrigin, normalizeQueue, playTrackInMixedQueue, queuePastAfterSelection, queuePlaylistOrigin, reorderQueue, replaceQueueTracks, selectQueueTrack, syncQueueTrackEdits, upcomingTrackIndex } from '../shared/listening.mjs';
import type { ListeningQueue, PlaylistOrigin, PlaylistOrigins, QQMusicPageSource, ShufflePrevious } from '../shared/listening.mjs';
import type { PlayMode, StudyRange, TrackOpenResult } from './types';
import type { PlaybackSource } from './playback-source';

type Queue = ListeningQueue;
export interface PlaylistPlaybackOptions {
  neteasePartial?: boolean;
  qqMusicPageSource?: QQMusicPageSource;
  preserveMixedQueue?: boolean;
}
interface StreamSwitch { previousRequest: string; playing: boolean; accompaniment?: boolean; }
interface Pending {
  token: string;
  streamSwitch?: StreamSwitch;
  expectedUrl: string;
  position?: number;
  line?: StudyRange;
  attempts: number;
  inFlight: boolean;
  fail(message: string, revealVideo?: boolean): void;
  timer: ReturnType<typeof setTimeout>;
}
interface Options {
  active: boolean;
  source: PlaybackSource;
  skipUnavailable: boolean;
  shufflePrevious: ShufflePrevious;
  open(track: VideoTrack, token: string, resume: boolean, origin: PlaylistOrigin | null, streamSwitch?: StreamSwitch): Promise<TrackOpenResult>;
  loadQQMusicPlaylist(id: string, source: QQMusicPageSource): Promise<Playlist & { partial?: boolean }>;
  onPlaylistPlayed(id: string): void;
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
  const playedUrl = useRef('');
  const activeToken = useRef('');
  const stoppedToken = useRef('');
  const studyRequest = useRef('');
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
    playedUrl.current = '';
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

  const start = useCallback(function start(next: Queue, failed = new Set<string>(), position?: number, line?: StudyRange, streamSwitch?: StreamSwitch) {
    if (completionHeld.current || !next.tracks[next.index]) return;
    clearPending();
    current.current = next;
    setQueue(next);
    armed.current = false;
    if (!bridge) { callbacks.current.inform('视频播放需要 Windows 桌面版'); return; }
    const token = crypto.randomUUID();
    studyRequest.current = line ? token : '';
    const video = isWebVideoTrack(next.tracks[next.index]);
    stoppedToken.current = '';
    activeToken.current = token;
    const task: Pending = {
      token, position, line, streamSwitch, expectedUrl: trackIdentity(next.tracks[next.index]), attempts: 0, inFlight: false,
      fail(message, revealVideo = video && streamSwitch?.accompaniment === undefined) {
        if (pending.current !== task) return;
        const latest = current.current;
        if (streamSwitch?.accompaniment === true && latest && callbacks.current.active && !completionHeld.current) {
          callbacks.current.inform('伴奏未能播放，正在切回原唱');
          start(latest, failed, position, undefined, { previousRequest: token, playing: streamSwitch.playing, accompaniment: false });
          return;
        }
        clearPending();
        if (revealVideo) callbacks.current.showVideo();
        callbacks.current.inform(message);
      },
      timer: setTimeout(() => task.fail(video ? '视频未能就绪，请检查视频页面、登录状态或手动选择下一首' :
        '歌曲未能就绪，请检查网络或播放权限后重试'), 30000),
    };
    pending.current = task;
    setLoading(true);
    void callbacks.current.open(next.tracks[next.index], token, position !== undefined, queuePlaylistOrigin(next), streamSwitch).then(opened => {
      if (pending.current !== task || opened === true) return;
      if (opened) {
        const latest = current.current;
        if (!line && !streamSwitch && opened.unavailable && latest && callbacks.current.active && callbacks.current.skipUnavailable && !completionHeld.current) {
          clearPending();
          failed.add(task.expectedUrl);
          const index = nextAfterUnavailable(latest, mode.current, failed);
          if (index >= 0) {
            const scheduled = latest.tracks[index].url === latest.nextUrl;
            const target = selectQueueTrack(latest, index, mode.current === 'shuffle', !scheduled);
            callbacks.current.inform(`已跳过无法播放的歌曲「${next.tracks[next.index].title}」`);
            start({ ...target, nextUrl: scheduled || failed.has(latest.nextUrl ?? '') ? undefined : latest.nextUrl }, failed);
          } else callbacks.current.inform('已跳过失效歌曲，当前没有下一首可播放的歌曲');
        } else task.fail(opened.message, video && !opened.unavailable && streamSwitch?.accompaniment === undefined);
        return;
      }
      task.fail('歌曲加载未完成，请重试或选择下一首');
    }).catch(error => {
      task.fail(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '歌曲加载失败，请重试或选择下一首');
    });
  }, [clearPending]);

  const advance = useCallback((direction = 1, automatic = false) => {
    if (completionHeld.current) return;
    const previous = current.current;
    if (!previous) return;
    const next = advanceListeningQueue(previous, mode.current, {
      direction, automatic, shufflePrevious: callbacks.current.shufflePrevious, playedUrl: playedUrl.current,
      useHistoryOutsideShuffle: !pending.current, next: upcoming,
    });
    if (next) start(next);
  }, [start, upcoming]);

  const pageUrls = queue?.neteasePageUrls;
  const playlistId = queue?.playlistId;
  useEffect(() => {
    const desktop = bridge;
    if (!desktop || !options.active || playMode !== 'shuffle' || !pageUrls || !playlistId) return;
    let active = true;
    void desktop.neteasePlaylist(playlistId.slice('netease:'.length), 1, true).then(result => {
      const latest = current.current;
      if (active && latest?.neteasePageUrls === pageUrls && mode.current === 'shuffle' &&
          playlistId === `netease:${result.id}`) update(expandNeteaseQueue(latest, result.tracks));
    }).catch(() => {
      if (active && current.current?.neteasePageUrls === pageUrls) {
        callbacks.current.inform('网易云歌单暂未读完，当前页仍可随机播放');
      }
    });
    return () => { active = false; };
  }, [options.active, playMode, pageUrls, playlistId, update]);

  const qqMusicPage = queue?.qqMusicPage;
  useEffect(() => {
    if (!options.active || playMode !== 'shuffle' || !qqMusicPage || !playlistId) return;
    let active = true;
    const stillCurrent = (latest: Queue | null): latest is Queue => active && mode.current === 'shuffle' &&
      latest?.playlistId === playlistId && latest.qqMusicPage === qqMusicPage;
    void callbacks.current.loadQQMusicPlaylist(playlistId, qqMusicPage).then(result => {
      const latest = current.current;
      if (!stillCurrent(latest)) return;
      if (result.id !== playlistId || !result.tracks.length) throw new Error('QQ 音乐歌单未完整读取');
      update(expandQQMusicQueue(latest, result.tracks));
      if (result.partial) callbacks.current.inform('QQ 音乐歌单暂未读完，已加入可用歌曲');
    }).catch(() => {
      if (stillCurrent(current.current)) callbacks.current.inform('QQ 音乐歌单暂未读完，当前页仍可随机播放');
    });
    return () => { active = false; };
  }, [options.active, playMode, qqMusicPage, playlistId, update]);

  const prefetchCurrent = queue?.tracks[queue.index]?.url || '';
  const upcomingIndex = useMemo(() => queue ? upcoming(queue, true) : -1, [queue, playMode, upcoming]);
  const prefetchNext = queue?.tracks[upcomingIndex]?.url || '';
  const hasBuffer = options.source.bufferReady || queue?.tracks[queue.index]?.kind === 'local';
  useEffect(() => {
    if (!bridge?.planAudioCache) return;
    if (!options.active || loading || !options.source.available || !queue || !hasBuffer ||
        options.source.requestId !== activeToken.current) {
      void bridge.planAudioCache([]).catch(() => {});
      return;
    }
    // Let the current player buffer before competing for network bandwidth.
    const timer = setTimeout(() => {
      void bridge.planAudioCache([prefetchNext, prefetchCurrent].filter(isWebVideoTrack)).catch(() => {});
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
    const video = isWebVideoTrack(current.current.tracks[current.current.index]);
    if (task) {
      if (source.requestId !== task.token) return;
      if (source.error) {
        if (task.streamSwitch?.accompaniment !== undefined) task.fail(source.error);
        else {
          clearPending();
          if (video) callbacks.current.showVideo();
        }
        return;
      }
      if (!source.available || (trackIdentity(source.url) !== task.expectedUrl &&
          !resolvedVideoUrl(source, task.expectedUrl)) || task.inFlight ||
          task.streamSwitch?.accompaniment !== undefined && Boolean(source.accompaniment) !== task.streamSwitch.accompaniment) return;
      task.inFlight = true;
      void (async () => {
        try {
          await bridge.control('loop', mode.current === 'single', task.token);
          if (pending.current !== task || !callbacks.current.active) return;
          let played;
          if (task.line) {
            // While the stream loads the user can already pick a different line.
            let requested;
            do {
              requested = task.line;
              played = await bridge.control('playLine', requested, task.token);
            } while (pending.current === task && requested !== task.line);
          } else if (task.position === undefined) played = await bridge.control('restart', undefined, task.token);
          else {
            const position = Math.min(task.position, Math.max(0, (source.trimEnd ?? source.duration ?? 0) - 0.1));
            const sought = await bridge.control('seek', position, task.token);
            if (pending.current !== task || !callbacks.current.active) return;
            played = sought && await bridge.control(task.streamSwitch?.playing === false ? 'pause' : 'play', undefined, task.token);
          }
          if (pending.current !== task) return;
          if (!played) {
            if (task.line || ++task.attempts >= 3) {
              task.fail(task.line ? '无法试听这一句，请检查裁剪范围或重试' :
                video ? '未能自动播放，请在视频画面中点击播放' : '歌曲未能自动播放，请重试或选择下一首');
            }
            return;
          }
          if (task.streamSwitch) {
            // A stream change belongs to the current play, including its queue history.
            armed.current = true;
            clearPending();
            return;
          }
          const previous = current.current;
          if (previous) {
            const tracks = [...previous.tracks];
            const track = tracks[previous.index];
            const metadata = { ...track, ...source, url: trackIdentity(source.url) } as VideoTrack;
            tracks[previous.index] = refreshTrackMetadata(track, metadata);
            const shuffleSeen = track.url !== metadata.url && previous.shuffleSeen?.includes(track.url)
              ? [...new Set(previous.shuffleSeen.map(url => url === track.url ? metadata.url : url))] : previous.shuffleSeen;
            let origins = previous.origins;
            const updatedUrl = tracks[previous.index].url;
            if (track.url !== updatedUrl && origins && Object.hasOwn(origins, track.url)) {
              origins = { ...origins, [updatedUrl]: origins[track.url] };
              delete origins[track.url];
            }
            current.current = { ...previous, tracks, shuffleSeen, origins };
            playedUrl.current = updatedUrl;
            setQueue(current.current);
            callbacks.current.onPlaylistPlayed(previous.playlistId);
          }
          armed.current = true;
          clearPending();
        } catch {
          if (pending.current === task && (task.line || ++task.attempts >= 3)) {
            task.fail('播放控制失败，请重试或选择下一首');
          }
        } finally { task.inFlight = false; }
      })();
      return;
    }
    if (source.requestId !== activeToken.current) return;
    if (!source.available) return;
    const expected = current.current.tracks[current.current.index]?.url;
    if (trackIdentity(source.url) !== expected && !resolvedVideoUrl(source, expected)) { cancel(); return; }
    if (!source.ended && !source.paused && !armed.current) {
      armed.current = true;
      playedUrl.current = expected;
      if (source.paused === false) callbacks.current.onPlaylistPlayed(current.current.playlistId);
    }
    if (source.ended && armed.current && !completionHeld.current) {
      armed.current = false;
      advance(1, true);
    }
  }, [options.active, options.source, advance, cancel, clearPending]);

  function play(playlist: Playlist & { origins?: PlaylistOrigins }, index?: number,
    { neteasePartial, qqMusicPageSource, preserveMixedQueue }: PlaylistPlaybackOptions = {}) {
    const initialIndex = index ?? (mode.current === 'shuffle' ? Math.floor(Math.random() * playlist.tracks.length) : 0);
    const track = playlist.tracks[initialIndex];
    if (!track) return;
    const previous = current.current;
    if (index !== undefined && preserveMixedQueue && previous?.playlistId === MULTI_PLAYLIST_QUEUE_ID) {
      try {
        const next = playTrackInMixedQueue(previous, track, mode.current === 'shuffle', playedUrl.current);
        start({ ...next, origins: { ...next.origins, [next.tracks[next.index].url]: normalizePlaylistOrigin(playlist) } });
      }
      catch (error) { callbacks.current.inform(error instanceof Error ? error.message : '无法加入当前队列'); }
      return;
    }
    const tracks = [...playlist.tracks];
    const playlistOrigin = normalizePlaylistOrigin(playlist);
    const samePlaylist = mode.current === 'shuffle' && previous?.playlistId === playlist.id &&
      tracks.some(item => item.url === previous.tracks[previous.index]?.url);
    const existing = samePlaylist ? replaceQueueTracks(previous, tracks) : null;
    const base = existing
      ? { ...selectQueueTrack(existing, initialIndex, mode.current === 'shuffle'),
        past: queuePastAfterSelection(existing, initialIndex, playedUrl.current) }
      : { playlistId: playlist.id, tracks, index: initialIndex, past: [] };
    start({ ...base, playlistOrigin, origins: playlist.origins, nextUrl: undefined,
      neteasePageUrls: neteasePartial ? tracks.map(track => track.url) : undefined,
      qqMusicPage: qqMusicPageSource ? { ...qqMusicPageSource, urls: tracks.map(track => track.url) } : undefined });
  }
  async function playStudyLine(track: VideoTrack, line: StudyRange) {
    if (!bridge || completionHeld.current) return false;
    const task = pending.current;
    if (task?.line && task.expectedUrl === track.url) {
      task.line = line;
      return true;
    }
    const source = callbacks.current.source;
    if (!task && source.available && source.url === track.url && source.requestId) {
      studyRequest.current = source.requestId;
      return bridge.control('playLine', line, source.requestId);
    }
    const previous = current.current;
    const next = !previous ? enqueueNext(null, track) : previous.tracks[previous.index]?.url === track.url
      ? previous : playTrackInMixedQueue(previous, track, mode.current === 'shuffle', playedUrl.current);
    start(next, undefined, undefined, line);
    return true;
  }
  const stopStudyLine = useCallback(() => {
    const token = studyRequest.current;
    if (!token) return;
    studyRequest.current = '';
    if (pending.current?.token === token) clearPending();
    void bridge?.control('stopLine', undefined, token).catch(() => {});
  }, [clearPending]);
  function playAt(index: number) {
    if (completionHeld.current) return;
    const previous = current.current;
    if (previous?.tracks[index]) start({ ...selectQueueTrack(previous, index, mode.current === 'shuffle'),
      past: queuePastAfterSelection(previous, index, playedUrl.current), nextUrl: undefined });
  }
  function addNext(track: VideoTrack, origin?: PlaylistOrigin | null) {
    try {
      const next = enqueueNext(current.current, track) as Queue;
      update(origin === undefined || next === current.current ? next
        : { ...next, origins: { ...next.origins, [track.url]: origin } });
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
  return { queue, loading, playMode, setPlayMode, cancel, suspend, play, playAt, playStudyLine, stopStudyLine, addNext, remove, ownsSource, syncEdits,
    holdCompletion: (held: boolean) => { completionHeld.current = held; },
    restore: (value: Queue | null) => { suspend(); playedUrl.current = ''; update(normalizeQueue(value)); },
    switchQuality(previousRequest: string, position: number, playing: boolean) {
      const next = current.current;
      if (!next || pending.current || !callbacks.current.active || activeToken.current !== previousRequest ||
          callbacks.current.source.accompaniment || callbacks.current.source.url !== next.tracks[next.index]?.url) return;
      start(next, undefined, position, undefined, { previousRequest, playing });
    },
    switchAccompaniment(position: number) {
      const next = current.current;
      const source = callbacks.current.source;
      if (!next || pending.current || !callbacks.current.active || !source.available || source.studyLine !== undefined ||
          !source.requestId || activeToken.current !== source.requestId || source.url !== next.tracks[next.index]?.url) return;
      start(next, undefined, position, undefined, { previousRequest: source.requestId, playing: source.playing, accompaniment: !source.accompaniment });
    },
    resume: (position?: number) => { if (current.current) start(current.current, undefined, position); },
    reorder: (from: string, target: string, after: boolean) => { if (current.current && !completionHeld.current) update(reorderQueue(current.current, from, target, after)); },
    next: () => advance(1), previous: () => advance(-1) };
}
