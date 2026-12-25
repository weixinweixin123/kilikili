import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, ArrowUpRight, MoreHorizontal, Music2, Pause, Play, Scissors, SkipBack, SkipForward } from 'lucide-react';
import { type VideoTrack } from '../shared/library.mjs';
import { activeLyricIndex } from '../shared/lyrics.mjs';
import { type PlaybackClock } from '../shared/playback-clock';
import { PlaybackRateControl } from '../src/PlaybackRateControl';
import { SongTrimDialog } from '../src/SongTrimDialog';
import { bindSongTrim, songTrimRange } from '../shared/song-trim.mjs';
import type { useMobileSync } from './cloud-sync';
import { listeningView, readListening, recordListening, type ListeningSnapshot } from './listening-store';
import { portablePlayback } from '../shared/playback-sync.mjs';
import { advanceListeningQueue, nextAfterUnavailable, queuePastAfterSelection, replaceQueueTracks, selectQueueTrack, type ListeningQueue, type PlaylistOrigin } from '../shared/listening.mjs';
import { canonicalDouyinUrl, isDouyinUrl } from '../shared/douyin.mjs';
import { lyricsFor, mediaUrl, prepareDouyinMedia, sourceUrl } from './sources';

import type { usePlaybackSession } from './usePlaybackSession';
import type { mobilePreferences } from './preferences';

type Lyrics = Awaited<ReturnType<typeof lyricsFor>>;
const emptyLyrics: Lyrics = { lines: [], plain: '' };
export function formatTime(value: number) {
  const seconds = Math.floor(Math.max(0, value || 0));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function Cover({ track, cover = track?.cover, className = '' }: { track?: VideoTrack; cover?: string; className?: string }) {
  return <span className={'cover ' + className}>
    <Music2 aria-hidden="true" />
    {cover && <img key={cover} src={cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
  </span>;
}

function PlayerLyrics({ lyrics, clock, seek }: { lyrics: Lyrics; clock: PlaybackClock; seek(time: number): void }) {
  const lyricRow = useRef<HTMLButtonElement>(null);
  const lyricIndex = useSyncExternalStore(clock.subscribe, () => activeLyricIndex(lyrics.lines, clock.read()));
  useEffect(() => { lyricRow.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [lyricIndex]);
  return <div className="lyrics">
    {lyrics.lines.length ? lyrics.lines.map((line, index) => <button className={index === lyricIndex ? 'current' : ''} key={line.time}
      ref={index === lyricIndex ? lyricRow : undefined} onClick={() => seek(line.time)}>{line.text}{line.translation && <small>{line.translation}</small>}</button>)
      : <p>{lyrics.plain || '暂无歌词'}</p>}
  </div>;
}

function PlayerProgress({ clock, duration, offset, seek }: { clock: PlaybackClock; duration: number; offset: number; seek(time: number): void }) {
  const time = Math.max(0, useSyncExternalStore(clock.subscribe, clock.read) - offset);
  return <>
    <input aria-label="播放进度" type="range" min={0} max={duration || 1} step={0.1} value={Math.min(time, duration)} onChange={event => seek(offset + Number(event.target.value))} disabled={!duration} />
    <div className="timestamps"><span>{formatTime(time)}</span><span>{formatTime(duration)}</span></div>
  </>;
}
export function openSourcePage(url: string) {
  const bridge = window.KilikiliAndroid;
  if (isDouyinUrl(url) && bridge?.browseDouyin) bridge.browseDouyin(url);
  else if (bridge) bridge.openSource(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

export function useMobilePlayer(
  session: ReturnType<typeof usePlaybackSession>,
  sync: ReturnType<typeof useMobileSync>,
  preferences: ReturnType<typeof mobilePreferences>,
  setNotice: (notice: string) => void,
) {
  const { savedPlayback, savedPlaybackRef, savePlayback, playbackStarted, track, setTrack, duration, setDuration, clock } = session;
  const queue = savedPlayback.queue?.tracks ?? [];
  const [localListening, setListening] = useState<ListeningSnapshot>();
  const [playing, setPlaying] = useState(false);
  const playbackRate = savedPlayback.rate;
  const playedUrl = useRef('');
  const unavailableTracks = useRef(new Set<string>());
  const lastPlaybackWrite = useRef(0);
  const listened = useRef({ at: 0, position: 0, ms: 0, played: false });
  const [more, setMore] = useState(false);
  const [trimOpen, setTrimOpen] = useState(false);
  const trimAlias = track?.aliases?.find(url => Boolean(sync.trims[url]));
  const trim = track ? sync.trims[track.url] ?? (trimAlias ? sync.trims[trimAlias] : undefined) : undefined;
  const trimRange = songTrimRange(trim, duration);
  const trimStart = trimRange?.start ?? 0;
  const trimEnd = trimRange?.end ?? duration;
  const trimBinding = useRef<ReturnType<typeof bindSongTrim> | null>(null);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [playError, setPlayError] = useState('');
  const [readingDouyin, setReadingDouyin] = useState(false);
  const [lyrics, setLyrics] = useState<Lyrics>(emptyLyrics);
  const audio = useRef<HTMLAudioElement>(null);
  const mediaRequest = useRef(0);
  function flushListening() {
    const sample = listened.current;
    if (!track || sample.ms < 250 && sample.played) return;
    if (sample.ms <= 0) return;
    const origin = savedPlaybackRef.current.queue;
    const from = origin?.origins?.[track.url] ?? origin?.playlistOrigin ?? null;
    const ms = Math.round(sample.ms);
    const play = !sample.played;
    sample.ms = 0;
    sample.played = true;
    void recordListening(track, from, ms, play, Date.now()).then(value => {
      if (value) setListening(previous => !previous || previous.revision < value.revision ? value : previous);
    }).catch(() => setNotice('无法保存听歌统计，请检查可用空间。'));
  }

  useEffect(() => {
    void readListening().then(value => setListening(previous => previous ?? value)).catch(() => {});
    clock.update(savedPlaybackRef.current.playback?.time || 0);
    setDuration(savedPlaybackRef.current.playback?.track.duration || 0);
  }, [clock]);

  const listening = useMemo(() => listeningView(localListening, sync.peers), [localListening, sync.peers]);

  useEffect(() => {
    setLyrics(emptyLyrics);
    if (!track) return;
    let active = true;
    void lyricsFor(track).then(value => { if (active) setLyrics(value); }).catch(() => {});
    return () => { active = false; };
  }, [track]);

  useEffect(() => {
    const closePlayer = () => { setTrimOpen(false); setMore(false); setPlayerOpen(false); };
    window.addEventListener('popstate', closePlayer);
    return () => window.removeEventListener('popstate', closePlayer);
  }, []);

  function showPlayer() {
    if (!playerOpen) window.history.pushState({ player: true }, '');
    setPlayerOpen(true);
  }

  function startTrack(item: VideoTrack, items: VideoTrack[], origin?: PlaylistOrigin | null, resume = 0, preparedQueue?: ListeningQueue) {
    const element = audio.current;
    if (!element) return;
    const request = ++mediaRequest.current;
    if (origin !== undefined || resume > 0) unavailableTracks.current.clear();
    flushListening();
    listened.current = { at: 0, position: resume, ms: 0, played: false };
    playbackStarted.current = true;
    const previous = savedPlaybackRef.current;
    const index = items.findIndex(track => track.url === item.url);
    const shuffle = previous.playMode === 'shuffle';
    const samePlaylist = shuffle && origin && previous.queue?.playlistId === origin.id &&
      items.some(item => item.url === previous.queue?.tracks[previous.queue.index]?.url);
    const existing = previous.queue?.tracks === items ? previous.queue
      : samePlaylist && previous.queue ? replaceQueueTracks(previous.queue, items) : null;
    const nextQueue = preparedQueue ?? (existing
      ? { ...selectQueueTrack(existing, index, shuffle), past: queuePastAfterSelection(existing, index, playedUrl.current) }
      : { playlistId: origin?.id ?? 'queue', playlistOrigin: origin ?? null, tracks: items, index, past: [] });
    savePlayback(portablePlayback({ ...previous, queue: nextQueue, playback: { track: item, time: resume } }));
    if (sync.categories.playback) sync.soon();
    trimBinding.current?.dispose();
    trimBinding.current = null;
    setTrimOpen(false);
    setMore(false);
    setTrack(item);
    clock.update(resume);
    setDuration(0);
    setPlayError('');
    const douyin = Boolean(canonicalDouyinUrl(item.url));
    setReadingDouyin(douyin);
    const play = () => {
      element.src = mediaUrl(item);
      if (resume > 0) element.currentTime = resume;
      element.playbackRate = savedPlaybackRef.current.rate;
      void element.play().catch(error => {
        if (request === mediaRequest.current && error.name !== 'AbortError' && !element.error) handleUnavailable();
      });
    };
    if (douyin) {
      element.pause();
      element.removeAttribute('src');
      element.load();
      void prepareDouyinMedia(item).then(available => {
        if (request !== mediaRequest.current) return;
        setReadingDouyin(false);
        if (available === 'available') play();
        else handleUnavailable(available === 'missing');
      });
    } else play();
  }

  function skip(direction: 1 | -1, automatic = false) {
    const state = savedPlaybackRef.current;
    if (!state.queue) return;
    const next = advanceListeningQueue(state.queue, state.playMode, {
      direction, automatic, shufflePrevious: preferences.shufflePrevious, playedUrl: playedUrl.current,
      useHistoryOutsideShuffle: false,
    });
    if (next) {
      if (!automatic) unavailableTracks.current.clear();
      startTrack(next.tracks[next.index], next.tracks, undefined, 0, next);
    }
  }

  useLayoutEffect(() => {
    const element = audio.current;
    if (!element?.getAttribute('src') || !track || !trimRange) return;
    const binding = bindSongTrim(element, trimRange, () => { setPlaying(false); skip(1, true); });
    trimBinding.current = binding;
    clock.update(element.currentTime);
    return () => {
      binding.dispose();
      if (trimBinding.current === binding) trimBinding.current = null;
    };
  }, [track, trimStart, trimEnd, Boolean(trimRange), playing, clock]);

  function handleUnavailable(confirmedMissing = false) {
    setPlaying(false);
    const state = savedPlaybackRef.current;
    const isDouyin = Boolean(canonicalDouyinUrl(state.playback?.track.url));
    setPlayError(confirmedMissing ? '抖音显示该视频已不存在。'
      : state.playback?.track.kind === 'qqmusic' ? 'QQ 音乐暂未提供可播放音源，可打开来源查看。'
      : '音频暂不可播放，可打开来源查看。');
    if (isDouyin && !confirmedMissing) return;
    if (!preferences.skipUnavailable || !state.queue || !state.playback) return;
    const failed = unavailableTracks.current;
    failed.add(state.playback.track.url);
    const index = nextAfterUnavailable(state.queue, state.playMode, failed);
    const next = state.queue.tracks[index];
    if (next) {
      const scheduled = next.url === state.queue.nextUrl;
      const target = selectQueueTrack(state.queue, index, state.playMode === 'shuffle', !scheduled);
      startTrack(next, target.tracks, undefined, 0, { ...target,
        nextUrl: scheduled || failed.has(state.queue.nextUrl ?? '') ? undefined : state.queue.nextUrl });
    }
  }

  function togglePlayback() {
    if (!track || !audio.current || readingDouyin) return;
    if (playError || !audio.current.getAttribute('src')) {
      unavailableTracks.current.clear();
      startTrack(track, queue, undefined, savedPlaybackRef.current.playback?.time);
    }
    else if (audio.current.paused) void audio.current.play().catch(() => setPlayError('音频暂不可播放，可打开来源查看。'));
    else audio.current.pause();
  }

  function changePlaybackRate(rate: number) {
    if (!audio.current) return;
    audio.current.preservesPitch = true;
    audio.current.defaultPlaybackRate = rate;
    audio.current.playbackRate = rate;
    savePlayback({ ...savedPlaybackRef.current, rate });
    if (sync.categories.playback) sync.soon();
  }

  function seek(seconds: number) {
    if (!audio.current || !duration) return;
    if (!audio.current.getAttribute('src') && track) {
      clock.update(seconds);
      savePlayback({ ...savedPlaybackRef.current, playback: { track, time: seconds } });
      return;
    }
    audio.current.currentTime = Math.max(trimStart, Math.min(seconds, trimEnd));
    clock.update(audio.current.currentTime);
  }

  const player = <>
    {playerOpen && track && <section className="full-player" aria-label="播放与歌词">
      <div className="player-header">
        <button className="icon-button" aria-label="返回" onClick={() => window.history.back()}><ArrowLeft /></button>
        <div className="mobile-player-actions">
          <button className="text-button" onClick={() => openSourcePage(sourceUrl(track))}>打开来源 <ArrowUpRight size={16} /></button>
          <button className="icon-button" aria-label="当前歌曲更多操作" aria-expanded={more} onClick={() => setMore(!more)}><MoreHorizontal /></button>
          {more && <div className="mobile-song-menu">
            <button type="button" disabled={!duration} onClick={() => { setMore(false); setTrimOpen(true); }}><Scissors size={16} />裁剪歌曲</button>
          </div>}
        </div>
      </div>
      <div className="now"><Cover key={track.cover} track={track} /><h1>{track.title}</h1><p>{track.artist}</p></div>
      <PlayerLyrics lyrics={lyrics} clock={clock} seek={seek} />
      <div className="controls">
        {(readingDouyin || playError) && <p role="status">{readingDouyin ? '正在读取抖音音源…' : playError}</p>}
        <PlayerProgress clock={clock} duration={Math.max(0, trimEnd - trimStart)} offset={trimStart} seek={seek} />
        <div className="transport">
          <button className="icon-button" onClick={() => skip(-1)} aria-label="上一首"><SkipBack fill="currentColor" /></button>
          <button className="icon-button play-circle" onClick={togglePlayback} disabled={readingDouyin} aria-label={playing ? '暂停' : '播放'}>{playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button>
          <button className="icon-button" onClick={() => skip(1)} aria-label="下一首"><SkipForward fill="currentColor" /></button>
          <PlaybackRateControl rate={playbackRate} onChange={changePlaybackRate} />
        </div>
      </div>
    </section>}
    {playerOpen && track && trimOpen && duration > 0 && <SongTrimDialog track={track} originalDuration={duration} initial={trim}
      onClose={() => setTrimOpen(false)} onSave={async value => { sync.save(track.url, value, trimAlias); }} />}
    <audio ref={audio} preload="none" onPlay={() => { setPlaying(true); listened.current.at = 0; }}
      onPlaying={event => {
        const item = savedPlaybackRef.current.playback?.track;
        const element = event.currentTarget;
        if (item && !element.paused && element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA &&
            element.getAttribute('src') === mediaUrl(item)) playedUrl.current = item.url;
      }}
      onPause={event => {
        setPlaying(false);
        listened.current.at = 0;
        flushListening();
        const value = savedPlaybackRef.current;
        if (value.playback && track?.url === value.playback.track.url && event.currentTarget.getAttribute('src') === mediaUrl(track)) {
          savePlayback({ ...value, playback: { ...value.playback, time: event.currentTarget.currentTime } });
          if (sync.categories.playback) sync.soon();
        }
      }}
      onEnded={event => { if (event.currentTarget.ended && !trimBinding.current) { setPlaying(false); skip(1, true); } }}
      onTimeUpdate={event => {
        const element = event.currentTarget, position = element.currentTime;
        clock.update(position);
        const sample = listened.current;
        const now = performance.now(), elapsed = now - sample.at, advanced = position - sample.position;
        if (sample.at && !element.paused && !element.seeking && elapsed < 5000 &&
            advanced > 0 && Math.abs(advanced - elapsed * element.playbackRate / 1000) < 0.6) {
          sample.ms += elapsed;
          unavailableTracks.current.clear();
        }
        sample.at = element.paused ? 0 : now;
        sample.position = position;
        if (sample.ms >= 4000) flushListening();
        const value = savedPlaybackRef.current;
        if (value.playback && track?.url === value.playback.track.url && now - lastPlaybackWrite.current >= 3000) {
          lastPlaybackWrite.current = now;
          savePlayback({ ...value, playback: { ...value.playback, time: position } });
        }
      }}
      onSeeking={() => { listened.current.at = 0; }}
      onWaiting={() => { listened.current.at = 0; }}
      onDurationChange={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
      onError={() => handleUnavailable()} />
  </>;

  return { player, listening, startTrack, playing, showPlayer, togglePlayback, readingDouyin, playError };
}
