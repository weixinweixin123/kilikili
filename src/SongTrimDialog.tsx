import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Download, LoaderCircle, Pause, Play, Scissors, X } from 'lucide-react';
import { formatTime } from '../shared/bilibili.mjs';
import { downloadFormats, type DownloadFormat } from '../shared/download-format.mjs';
import type { VideoTrack } from '../shared/library.mjs';
import { bindSongTrim, normalizeSongTrim, songTrimRange, type SongTrim } from '../shared/song-trim.mjs';
import type { DesktopBridge } from './types';
import { WheelInput } from './WheelInput';
import './song-trim.css';

type Draft = { head: string; tail: string };
type Operation = 'preview' | 'export' | 'save';

function selectionFor(draft: Draft, duration: number) {
  if (!draft.head || !draft.tail || duration < 1) return null;
  const head = Number(draft.head), tail = Number(draft.tail);
  if (head === 0 && tail === 0) return { trim: null, start: 0, end: duration };
  const trim = normalizeSongTrim({ head, tail });
  const range = songTrimRange(trim, duration);
  return range && { trim, ...range };
}

function offsetLimit(duration: number, opposite = 0) {
  return Math.max(0, Math.min(86400, Math.floor((duration - opposite - 1) * 10 + 1e-7) / 10));
}

function timestamp(value: number) {
  const tenths = Math.round(value * 10);
  return `${formatTime(Math.floor(tenths / 10))}.${tenths % 10}`;
}

async function loadPreview(audio: HTMLAudioElement, url: string, signal: AbortSignal) {
  const events = new AbortController();
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  try {
    await new Promise<void>((resolve, reject) => {
      timeout.throwIfAborted();
      const listen = { once: true, signal: events.signal };
      audio.addEventListener('loadedmetadata', () => resolve(), listen);
      audio.addEventListener('error', () => reject(new Error('无法读取此音源')), listen);
      timeout.addEventListener('abort', () => reject(timeout.reason), listen);
      audio.src = url;
      audio.load();
    });
  } finally { events.abort(); }
}

export function SongTrimDialog({ track, originalDuration, initial, desktop, onClose, onSave }: {
  track: VideoTrack;
  originalDuration: number;
  initial?: SongTrim;
  desktop?: {
    bridge: DesktopBridge;
    defaultFormat: DownloadFormat;
    volume: number;
    mainPlaying: boolean;
    onStartPreview(): Promise<void>;
  };
  onClose(): void;
  onSave(trim: SongTrim | null, duration: number): Promise<void>;
}) {
  const { bridge, volume, mainPlaying } = desktop ?? {};
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLAudioElement>(null);
  const lifetime = useRef<AbortController>(null);
  const [id] = useState(() => crypto.randomUUID());
  const [duration, setDuration] = useState(originalDuration);
  const [draft, setDraft] = useState<Draft>({ head: String(initial?.head ?? 0), tail: String(initial?.tail ?? 0) });
  const currentDraft = useRef(draft);
  currentDraft.current = draft;
  const [format, setFormat] = useState<DownloadFormat>(desktop?.defaultFormat ?? 'm4a');
  const [operation, setOperation] = useState<Operation | null>(null);
  const pending = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [exported, setExported] = useState('');
  const selection = selectionFor(draft, duration);
  const start = selection?.start ?? 0;
  const end = selection?.end ?? duration;
  const cursor = Math.max(start, Math.min(end, time ?? start));
  const locked = operation === 'save' || operation === 'export';
  const boundedOffset = (input: string) => Math.max(0, Math.min(offsetLimit(duration), Number(input) || 0));

  useLayoutEffect(() => {
    const panel = dialog.current!;
    const audio = preview.current;
    const controller = new AbortController();
    lifetime.current = controller;
    panel.showModal();
    return () => {
      controller.abort();
      panel.close();
      if (!bridge || !audio) return;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      void bridge.releaseSongTrimAudio(id).catch(() => {});
    };
  }, [bridge, id]);

  useLayoutEffect(() => {
    if (preview.current && volume !== undefined) preview.current.volume = volume;
  }, [volume]);

  useLayoutEffect(() => {
    if (mainPlaying) preview.current?.pause();
  }, [mainPlaying]);

  useLayoutEffect(() => {
    const audio = preview.current;
    if (!audio) return;
    let binding: ReturnType<typeof bindSongTrim> | undefined;
    const update = () => {
      binding?.dispose();
      if (audio.readyState < 1) return;
      const selected = selectionFor(draft, audio.duration);
      if (selected) binding = bindSongTrim(audio, selected);
      else audio.pause();
    };
    audio.addEventListener('loadedmetadata', update);
    update();
    return () => { audio.removeEventListener('loadedmetadata', update); binding?.dispose(); };
  }, [draft]);

  function slide(edge: keyof Draft, value: number) {
    const opposite = edge === 'head' ? 'tail' : 'head';
    const fixed = Math.round(boundedOffset(draft[opposite]) * 10) / 10;
    const next = Math.min(Math.max(0, value), offsetLimit(duration, fixed));
    setDraft({ ...draft, [edge]: String(next), [opposite]: String(fixed) });
  }

  function seek(value: number) {
    const next = Math.max(start, Math.min(end, value));
    setTime(next);
    const audio = preview.current!;
    if (audio.readyState >= 1) audio.currentTime = next;
  }

  async function prepare(bridge: DesktopBridge, signal: AbortSignal) {
    const audio = preview.current!;
    if (audio.readyState >= 1 && !audio.error) return audio;
    try {
      const url = await bridge.prepareSongTrimAudio(id, track);
      await loadPreview(audio, url, signal);
      if (!Number.isFinite(audio.duration) || audio.duration < 1 || audio.duration > 86400) throw new Error('此音源的时长无法用于裁剪');
      setDuration(audio.duration);
      return audio;
    } catch (failure) {
      if (!signal.aborted) {
        audio.removeAttribute('src');
        audio.load();
        await bridge.releaseSongTrimAudio(id).catch(() => {});
      }
      throw failure;
    }
  }

  async function run(kind: Operation, action: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const signal = lifetime.current!.signal;
    pending.current = true;
    setOperation(kind);
    setError('');
    setExported('');
    try { await action(signal); }
    catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error && failure.name !== 'TimeoutError'
        ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作超时，请重试');
    } finally {
      pending.current = false;
      if (!signal.aborted) setOperation(null);
    }
  }

  function togglePreview() {
    if (!desktop) return;
    const audio = preview.current!;
    if (!audio.paused) { audio.pause(); return; }
    const firstPlay = audio.readyState < 1;
    void run('preview', async signal => {
      await prepare(desktop.bridge, signal);
      signal.throwIfAborted();
      const selected = selectionFor(currentDraft.current, audio.duration);
      if (!selected) throw new Error('请调整范围，至少保留 1 秒');
      if (firstPlay) audio.currentTime = Math.max(selected.start, Math.min(time ?? selected.start, selected.end));
      await desktop.onStartPreview();
      signal.throwIfAborted();
      await audio.play();
    });
  }

  function save(value: SongTrim | null) {
    preview.current?.pause();
    void run('save', async signal => { await onSave(value, duration); if (!signal.aborted) onClose(); });
  }

  function exportAudio() {
    if (!desktop) return;
    preview.current!.pause();
    void run('export', async signal => {
      const audio = await prepare(desktop.bridge, signal);
      signal.throwIfAborted();
      const selected = selectionFor(currentDraft.current, audio.duration);
      if (!selected) throw new Error('请调整导出范围，至少保留 1 秒');
      const name = await desktop.bridge.exportSongTrimAudio({ id, format, start: selected.start, end: selected.end });
      if (name && !signal.aborted) setExported(name);
    });
  }

  const timeline = { '--cut-start': `${100 * start / duration}%`, '--cut-end': `${100 * end / duration}%`,
    '--cut-cursor': `${100 * cursor / duration}%` } as CSSProperties;
  return <dialog ref={dialog} className="modal song-trim-modal" aria-labelledby="song-trim-title" aria-describedby="song-trim-track"
    onCancel={event => { event.preventDefault(); if (!locked) onClose(); }}>
    <div className="modal-heading">
      <h2 id="song-trim-title"><Scissors size={17} />裁剪歌曲</h2>
      <button type="button" className="icon-button" aria-label="关闭裁剪设置" disabled={locked} onClick={onClose}><X size={17} /></button>
    </div>
    <form className="library-form song-trim-form" onSubmit={event => {
      event.preventDefault();
      if (selection && !operation) save(selection.trim);
    }}>
      {desktop && <audio ref={preview} preload="metadata" onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)} onTimeUpdate={event => setTime(event.currentTarget.currentTime)} />}
      <p id="song-trim-track" title={track.title}><strong>{track.title}</strong><time>{formatTime(duration)}</time></p>
      <div className="song-trim-editor">
        <div className="song-trim-rail" style={timeline} data-valid={Boolean(selection)}>
          <div className="song-trim-rail-track" aria-hidden="true"><i />{desktop && <b />}</div>
          {desktop && <WheelInput type="range" className="song-trim-scrub" aria-label="试听进度" aria-valuetext={timestamp(cursor)}
            min="0" max={duration} step="any" value={cursor} wheelStep={1} disabled={!selection || Boolean(operation)} onValueChange={seek} />}
          <WheelInput type="range" className="song-trim-edge" aria-label="保留起点" aria-valuetext={timestamp(start)}
            min="0" max={duration} step="0.1" value={boundedOffset(draft.head)} disabled={locked} onValueChange={value => slide('head', value)} />
          <WheelInput type="range" className="song-trim-edge end" aria-label="保留终点" aria-valuetext={timestamp(end)} dir="rtl"
            min="0" max={duration} step="0.1" value={boundedOffset(draft.tail)} disabled={locked} onValueChange={value => slide('tail', value)} />
        </div>
        <div className="song-trim-preview">
          {desktop && <>
            <button type="button" className="icon-button" disabled={!selection || Boolean(operation)}
              aria-label={playing ? '暂停试听' : '试听裁剪'} title={playing ? '暂停试听' : '试听裁剪'} onClick={togglePreview}>
              {operation === 'preview' ? <LoaderCircle className="spin" size={16} /> : playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
            </button>
            <time>{timestamp(cursor)}</time>
          </>}
          <span className="song-trim-kept">{selection ? <>保留 <time>{timestamp(start)}–{timestamp(end)}</time> · <time>{timestamp(end - start)}</time></> : '至少保留 1 秒'}</span>
        </div>
      </div>
      <div className="song-trim-fields">
        {(['head', 'tail'] as const).map(edge => <label key={edge}>{edge === 'head' ? '跳过开头' : '跳过结尾'}<span>
          <WheelInput type="number" inputMode="decimal" min="0" step="0.1" required disabled={locked} value={draft[edge]}
            max={offsetLimit(duration, boundedOffset(draft[edge === 'head' ? 'tail' : 'head']))}
            onValueChange={value => slide(edge, value)} onChange={event => setDraft({ ...draft, [edge]: event.target.value })} />
          <span aria-hidden="true">秒</span>
        </span></label>)}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {exported && <p className="song-trim-exported" role="status" title={exported}>已导出 {exported}</p>}
      <div className="form-actions">
        <button type="button" className="command" disabled={Boolean(operation) || !initial} onClick={() => save(null)}>恢复完整播放</button>
        <div className="song-trim-output">
          {desktop && <>
            <select aria-label="导出格式" value={format} disabled={locked} onChange={event => setFormat(event.target.value as DownloadFormat)}>
              {downloadFormats.map(item => <option key={item} value={item}>{item.toUpperCase()}</option>)}
            </select>
            <button type="button" className="command" disabled={!selection || Boolean(operation)} onClick={exportAudio}>
              {operation === 'export' ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />}{operation === 'export' ? '导出中…' : '导出'}</button>
          </>}
          <button type="submit" className="command primary" disabled={!selection || Boolean(operation)}>{operation === 'save' ? '保存中…' : '保存'}</button>
        </div>
      </div>
    </form>
  </dialog>;
}
