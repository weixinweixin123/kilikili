import { useWheelTarget } from './useRangeWheel';
import { WheelInput } from './WheelInput';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeft, Download, Headphones, LoaderCircle, LocateFixed, Mic, Music2, Pause, Play, Redo2, Repeat, RotateCcw, ScanLine, Scissors, SlidersHorizontal, Undo2, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import { formatTime } from '../shared/bilibili.mjs';
import { createMixPreview, decodeTracks, DEFAULT_MIX, MIX_SAMPLE_RATE, normalizeMix, prepareVocalGate, recordingTimeline, renderMix, soloMix } from './mixing.mjs';
import vocalGateUrl from './recording-noise-gate.mjs?worker&url';
import './recording-editor.css';

export type MixSettings = typeof DEFAULT_MIX;
export interface MixHistory {
  undo: MixSettings[];
  redo: MixSettings[];
}
export interface RecordedTake {
  tracks: { microphone: Blob; backing?: Blob };
  seconds: number;
  title: string;
  settings: MixSettings;
  savedName?: string;
}
export interface RecordingEditorView {
  position: number;
  zoom: number;
  viewOffset: number;
  loop: boolean;
  follow: boolean;
}
interface Props {
  take: RecordedTake;
  history: MixHistory;
  initialView?: RecordingEditorView;
  monitor: { level: number; muted: boolean };
  saving: boolean;
  onMonitorChange(monitor: Props['monitor']): void;
  onSettingsChange(settings: MixSettings): void;
  onSave(blob: Blob): Promise<void>;
  onBack(view: RecordingEditorView): void;
  inform(message: string): void;
  windowControls?: ReactNode;
}

const precisionTime = (seconds: number) => `${formatTime(seconds)}.${Math.floor(seconds * 10) % 10}`;
const percent = (value: number) => `${Math.round(value * 100)}%`;
const decibels = (value: number) => `${value > 0 ? '+' : ''}${value} dB`;
const formatPan = (value: number) => value === 0 ? '居中' : `${value < 0 ? '左' : '右'} ${percent(Math.abs(value))}`;
const defaultVocalEffects = {
  lowCut: DEFAULT_MIX.lowCut, low: 0, mid: 0, high: 0, compression: 0, room: 0, echo: 0,
  gateThreshold: DEFAULT_MIX.gateThreshold, gateReduction: DEFAULT_MIX.gateReduction,
  echoDelayMs: DEFAULT_MIX.echoDelayMs, echoFeedback: DEFAULT_MIX.echoFeedback,
};
const vocalPresets = {
  '原声': defaultVocalEffects,
  '清晰': { ...defaultVocalEffects, lowCut: 85, low: -1.5, mid: 2, high: 2.5, compression: 0.3, room: 0.05 },
  '温暖': { ...defaultVocalEffects, lowCut: 65, low: 1.5, mid: -1, high: -1.5, compression: 0.4, room: 0.12 },
  '现场': { ...defaultVocalEffects, lowCut: 100, low: -1, mid: 1, high: 1.5, compression: 0.45, room: 0.45,
    echo: 0.2, echoDelayMs: 220, echoFeedback: 0.2 },
};
type SoloTrack = 'voice' | 'backing' | null;
type TimelineView = { start: number; duration: number };
type TrimEnvelope = Pick<ReturnType<typeof recordingTimeline>, 'start' | 'end' | 'fadeIn' | 'fadeOut'>;
const zoomLevels = [1, 2, 4, 8];

function timelinePercent(position: number, view: TimelineView) {
  return (position - view.start) / view.duration * 100;
}

function visiblePercent(position: number, view: TimelineView) {
  return Math.max(0, Math.min(100, timelinePercent(position, view)));
}

function auditionMix(settings: MixSettings, bypass: boolean, solo: SoloTrack): MixSettings {
  const mix = bypass ? { ...settings, ...defaultVocalEffects } : settings;
  return soloMix(mix, solo);
}

function Waveform({ buffer, view, shift, position, envelope, name, voice, muted, silent, peak, disabled, onMute, onSolo, soloed, onSeek }: {
  buffer: AudioBuffer; view: TimelineView; shift: number; position: number; envelope: TrimEnvelope;
  name: string; voice?: boolean; muted: boolean; silent: boolean; peak: number; disabled: boolean; soloed: boolean;
  onMute(): void; onSolo?: () => void; onSeek(position: number): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const peaks = useMemo(() => {
    const samples = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel));
    const bins = Math.min(buffer.length, 7200);
    return Float32Array.from({ length: bins }, (_, index) => {
      let peak = 0;
      const start = Math.floor(index * buffer.length / bins);
      const end = Math.ceil((index + 1) * buffer.length / bins);
      for (const channel of samples) {
        for (let offset = start; offset < end; offset += 4) peak = Math.max(peak, Math.abs(channel[offset]));
      }
      return peak;
    });
  }, [buffer]);

  const { start: viewStart, duration: viewDuration } = view;
  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const { width, height } = element;
    context.clearRect(0, 0, width, height);
    context.fillStyle = getComputedStyle(element).color;
    const binsPerBar = viewDuration / buffer.duration * peaks.length * 3 / width;
    const firstBin = (viewStart + shift) / buffer.duration * peaks.length;
    for (let x = 0; x < width; x += 3) {
      const first = Math.max(0, Math.floor(firstBin + x / 3 * binsPerBar));
      const last = Math.min(peaks.length, Math.ceil(firstBin + (x / 3 + 1) * binsPerBar));
      if (first >= last) continue;
      let peak = 0;
      for (let bin = first; bin < last; bin++) peak = Math.max(peak, peaks[bin]);
      const amplitude = Math.max(2, peak ** 0.65 * (height - 10));
      context.fillRect(x, (height - amplitude) / 2, 1.75, amplitude);
    }
  }, [buffer, peaks, shift, viewStart, viewDuration]);

  const { start, end, fadeIn, fadeOut } = envelope;
  const retainedStart = visiblePercent(start, view);
  const retainedEnd = visiblePercent(end, view);
  const fadeInEnd = visiblePercent(start + fadeIn, view);
  const fadeOutStart = visiblePercent(end - fadeOut, view);
  const playhead = timelinePercent(position, view);
  return <div className={`mix-track ${voice ? 'mix-track-voice' : ''} ${silent ? 'mix-track-muted' : ''}`}>
    <div className="mix-track-name">
      {voice ? <Mic size={16} /> : <Music2 size={16} />}<strong>{name}</strong>
      <div className="mix-track-actions">
        {onSolo && <button type="button" className="mix-track-solo" aria-pressed={soloed} aria-label={`单独试听${name}`}
          title={soloed ? '恢复混合试听' : `单独试听${name}`} disabled={disabled} onClick={onSolo}><Headphones size={14} /></button>}
        <button type="button" aria-pressed={muted} aria-label={`${name}静音`} title={muted ? `恢复${name}` : `静音${name}`}
          disabled={disabled} onClick={onMute}>{muted ? <VolumeX size={15} /> : <Volume2 size={15} />}</button>
      </div>
      <meter className="mix-track-meter" min={0} max={1} value={silent ? 0 : peak} aria-label={`${name}试听电平`} />
    </div>
    <div className="mix-wave" onClick={event => {
      if (disabled) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      onSeek(viewStart + (event.clientX - bounds.left) / bounds.width * viewDuration);
    }}>
      <canvas ref={canvas} width={900} height={92} aria-hidden="true" />
      <span className="mix-wave-outside" style={{ left: 0, width: `${retainedStart}%` }} />
      <span className="mix-wave-outside" style={{ left: `${retainedEnd}%`, right: 0 }} />
      {fadeInEnd > retainedStart && <span className="mix-wave-fade fade-in" aria-hidden="true"
        style={{ left: `${timelinePercent(start, view)}%`, width: `${fadeIn / viewDuration * 100}%` }} />}
      {retainedEnd > fadeOutStart && <span className="mix-wave-fade fade-out" aria-hidden="true"
        style={{ left: `${timelinePercent(end - fadeOut, view)}%`, width: `${fadeOut / viewDuration * 100}%` }} />}
      {playhead >= 0 && playhead <= 100 && <span className="mix-playhead" style={{ left: `${playhead}%` }} />}
    </div>
  </div>;
}

function TrimHandle({ onStep, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { onStep(direction: number): void }) {
  const ref = useWheelTarget<HTMLButtonElement>(onStep);
  return <button {...props} ref={ref} />;
}

function TrimStrip({ duration, view, start, end, minimum, disabled, onChange, onDragChange }: {
  duration: number; view: TimelineView; start: number; end: number; minimum: number; disabled: boolean;
  onChange(key: 'trimStart' | 'trimEnd', value: number): void;
  onDragChange(dragging: boolean): void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; value: number; width: number; duration: number }>(undefined);
  return <div className="mix-trim-ruler">
    <div className="mix-ruler-label">保留区间</div>
    <div className="mix-trim-strip" ref={strip}>
      <div className="mix-trim-region" style={{ left: `${visiblePercent(start, view)}%`, right: `${100 - visiblePercent(end, view)}%` }} />
      {(['trimStart', 'trimEnd'] as const).map(key => {
        const isStart = key === 'trimStart';
        const value = isStart ? start : end;
        const percent = timelinePercent(value, view);
        if (percent < -0.0001 || percent > 100.0001) return null;
        const min = Math.min(value, Math.max(view.start, isStart ? 0 : start + minimum));
        const max = Math.max(value, Math.min(view.start + view.duration, isStart ? end - minimum : duration));
        const label = isStart ? '拖动裁剪起点' : '拖动裁剪终点';
        const adjust = (next: number) => onChange(key, Math.min(max, Math.max(min, next)));
        return <TrimHandle type="button" role="slider" key={key} onStep={direction => adjust(value + direction * 0.05)} className={`mix-trim-handle ${isStart ? 'start' : 'end'}`}
          style={{ left: `${visiblePercent(value, view)}%` }} disabled={disabled} title={label} aria-label={label}
          aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={precisionTime(value)}
          onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary || !strip.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: event.pointerId, x: event.clientX, value, width: strip.current.clientWidth, duration: view.duration };
            onDragChange(true);
          }}
          onPointerMove={event => {
            const gesture = drag.current;
            if (gesture?.id !== event.pointerId || !gesture.width) return;
            adjust(gesture.value + (event.clientX - gesture.x) / gesture.width * gesture.duration);
          }}
          onLostPointerCapture={event => {
            if (drag.current?.id !== event.pointerId) return;
            drag.current = undefined;
            onDragChange(false);
          }}
          onKeyDown={event => {
            const step = event.shiftKey ? 0.5 : 0.05;
            const next = { ArrowLeft: value - step, ArrowDown: value - step, ArrowRight: value + step,
              ArrowUp: value + step, Home: min, End: max }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            adjust(next);
          }} />;
      })}
    </div>
  </div>;
}

function MixRange({ label, value, min = 0, max, step, display, disabled, onChange }: {
  label: string; value: number; min?: number; max: number; step: number | 'any'; display: string; disabled: boolean; onChange(value: number): void;
}) {
  return <label className="mix-range">
    <span>{label}</span><output aria-hidden="true">{display}</output>
    <WheelInput aria-label={label} aria-valuetext={display} type="range" min={min} max={max} step={step} value={value}
      disabled={disabled} wheelStep={step === 'any' ? 0.05 : step} onValueChange={onChange} />
  </label>;
}

function TrimTime({ label, value, min, max, disabled, onChange }: {
  label: string; value: number; min: number; max: number; disabled: boolean; onChange(value: number): void;
}) {
  const [draft, setDraft] = useState<string>();
  // Let the user finish entering a decimal and apply every complete, valid value immediately.
  return <div className="mix-sync">
    <MixRange label={label} value={value} min={min} max={max} step="any" display={precisionTime(value)}
      disabled={disabled} onChange={onChange} />
    <WheelInput className="mix-number" type="number" aria-label={`${label}（秒）`} title={`${label}（秒）`}
      min={min.toFixed(3)} max={max.toFixed(3)} step="any" value={draft ?? Number(value.toFixed(3))} disabled={disabled}
      wheelStep={0.05} onValueChange={next => { setDraft(undefined); onChange(Math.max(min, Math.min(max, next))); }}
      onBlur={() => setDraft(undefined)} onChange={event => {
        const input = event.currentTarget;
        setDraft(input.value);
        if (input.validity.valid && Number.isFinite(input.valueAsNumber)) {
          onChange(Math.min(max, Math.max(min, input.valueAsNumber)));
        }
      }} />
  </div>;
}

export function RecordingEditor({ take, history, initialView, monitor, saving, onMonitorChange, onSettingsChange,
  onSave, onBack, inform, windowControls }: Props) {
  const [tracks, setTracks] = useState<Awaited<ReturnType<typeof decodeTracks>>>();
  const [decodeError, setDecodeError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [peaks, setPeaks] = useState({ voice: 0, backing: 0, output: 0 });
  const [loop, setLoop] = useState(initialView?.loop ?? false);
  const [bypassVocalEffects, setBypassVocalEffects] = useState(false);
  const [solo, setSolo] = useState<SoloTrack>(null);
  const [alignmentInput, setAlignmentInput] = useState<string>();
  const [position, setPosition] = useState(initialView?.position ?? 0);
  const [zoom, setZoom] = useState(initialView?.zoom ?? 0);
  const [viewOffset, setViewOffset] = useState(initialView?.viewOffset ?? 0);
  const [follow, setFollow] = useState(initialView?.follow ?? true);
  const [trimming, setTrimming] = useState(false);
  const pendingPosition = useRef(position);
  const heading = useRef<HTMLHeadingElement>(null);
  const context = useRef<AudioContext | undefined>(undefined);
  const preview = useRef<ReturnType<typeof createMixPreview> | undefined>(undefined);
  const starting = useRef(false);
  const alive = useRef(false);
  const lastAdjustment = useRef<{ key: keyof MixSettings; time: number }>(undefined);
  const settings = take.settings;
  const latest = useRef(settings);
  latest.current = settings;
  const auditionControls = useRef({ bypassVocalEffects, solo, monitor });
  auditionControls.current = { bypassVocalEffects, solo, monitor };
  const timeline = tracks ? recordingTimeline(tracks, settings) : undefined;
  const locked = exporting || saving;
  const disabled = !timeline || locked;

  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    return () => {
      alive.current = false;
      preview.current?.pause();
      preview.current = undefined;
      if (context.current) void context.current.close().catch(() => {});
      context.current = undefined;
    };
  }, []);

  useEffect(() => {
    let canceled = false;
    setDecodeError(false);
    decodeTracks(take.tracks).then(result => {
      if (canceled) return;
      const { start, end } = recordingTimeline(result, latest.current);
      pendingPosition.current = Math.max(start, Math.min(end, pendingPosition.current));
      setPosition(pendingPosition.current);
      setTracks(result);
    }).catch(() => {
      if (!canceled) setDecodeError(true);
    });
    return () => { canceled = true; };
  }, [take.tracks, attempt]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0, lastUpdate = 0;
    const tick = (stamp: number) => {
      const transport = preview.current;
      if (!transport) return;
      const next = transport.time;
      if (transport.playing && next >= transport.end && loop) {
        transport.pause();
        transport.play();
        setPosition(transport.time);
      } else if (next >= transport.end || !transport.playing) {
        transport.pause();
        setPosition(next);
        setPlaying(false);
        return;
      } else if (stamp - lastUpdate >= 32) {
        setPosition(next);
        setPeaks(transport.trackPeaks());
        lastUpdate = stamp;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, loop]);

  function apply(next: MixSettings) {
    const previous = latest.current;
    const effectsChanged = (Object.keys(defaultVocalEffects) as (keyof typeof defaultVocalEffects)[])
      .some(key => next[key] !== previous[key]);
    const bypass = bypassVocalEffects && !effectsChanged;
    if (bypass !== bypassVocalEffects) setBypassVocalEffects(bypass);
    latest.current = next;
    const transport = preview.current;
    if (transport) {
      transport.apply(auditionMix(next, bypass, solo));
      setPosition(transport.time);
      setPlaying(transport.playing);
    } else if (tracks) {
      const range = recordingTimeline(tracks, next);
      pendingPosition.current = Math.max(range.start, Math.min(range.end, pendingPosition.current));
      setPosition(pendingPosition.current);
    }
    onSettingsChange(next);
  }

  function toggleSolo(track: NonNullable<SoloTrack>) {
    const next = solo === track ? null : track;
    setSolo(next);
    preview.current?.apply(auditionMix(latest.current, bypassVocalEffects, next));
  }

  function changeMonitor(next: Props['monitor']) {
    preview.current?.setMonitorLevel(next.muted ? 0 : next.level);
    onMonitorChange(next);
  }

  function change(patch: Partial<MixSettings>, continuousKey?: keyof MixSettings) {
    const previous = latest.current;
    const next = normalizeMix({ ...previous, ...patch });
    if (Object.keys(patch).every(key => next[key as keyof MixSettings] === previous[key as keyof MixSettings])) return;
    const time = performance.now();
    const last = lastAdjustment.current;
    if (!continuousKey || last?.key !== continuousKey || time - last.time > 400) {
      if (history.undo.length === 100) history.undo.shift();
      history.undo.push(previous);
    }
    history.redo.length = 0;
    lastAdjustment.current = continuousKey ? { key: continuousKey, time } : undefined;
    apply(next);
  }

  function restore(direction: keyof MixHistory) {
    const next = history[direction].pop();
    if (!next) return;
    history[direction === 'undo' ? 'redo' : 'undo'].push(latest.current);
    lastAdjustment.current = undefined;
    setAlignmentInput(undefined);
    apply(next);
  }

  function seek(value: number) {
    if (!timeline) return;
    const next = Math.max(timeline.start, Math.min(timeline.end, value));
    pendingPosition.current = next;
    const transport = preview.current;
    transport?.seek(next);
    setPosition(next);
    if (transport) setPlaying(transport.playing);
  }

  async function toggle() {
    if (!tracks || starting.current) return;
    const transport = preview.current;
    if (transport?.playing) {
      transport.pause();
      setPosition(transport.time);
      setPlaying(false);
      return;
    }
    starting.current = true;
    try {
      const audio = context.current ?? (context.current = new AudioContext({ sampleRate: MIX_SAMPLE_RATE }));
      const [gate] = await Promise.all([
        preview.current ? undefined : prepareVocalGate(audio, vocalGateUrl),
        audio.resume(),
      ]);
      if (!alive.current || context.current !== audio) return;
      let current = preview.current;
      if (!current) {
        const { bypassVocalEffects, solo, monitor } = auditionControls.current;
        const initial = auditionMix(latest.current, bypassVocalEffects, solo);
        current = createMixPreview(audio, tracks, initial, monitor.muted ? 0 : monitor.level, gate);
        current.seek(pendingPosition.current);
        preview.current = current;
      }
      current.play();
      setPosition(current.time);
      setPlaying(true);
    } catch { if (alive.current) inform('无法播放录音，请重试'); }
    finally { starting.current = false; }
  }

  async function save() {
    if (!tracks || locked) return;
    const snapshot = latest.current;
    setExporting(true);
    try { await onSave(await renderMix(tracks, snapshot, vocalGateUrl)); }
    catch (error) { inform(error instanceof Error ? error.message : '混音失败，请重试'); }
    finally { setExporting(false); }
  }

  function goBack() {
    const transport = preview.current;
    transport?.pause();
    onBack({ position: transport?.time ?? pendingPosition.current, zoom, viewOffset, loop, follow });
  }

  const end = timeline?.end ?? take.seconds;
  const capacity = timeline?.duration ?? take.seconds;
  const start = timeline?.start ?? 0;
  const minimum = Math.min(0.05, capacity);
  const maximumFade = Math.min(10, (end - start) / 2);
  const viewDuration = capacity / zoomLevels[zoom];
  const view: TimelineView = { start: Math.min(viewOffset, capacity - viewDuration), duration: viewDuration };
  useEffect(() => {
    if (!playing || !follow || trimming || zoom === 0) return;
    const visibleEnd = view.start + viewDuration;
    if (position >= view.start && (position < visibleEnd || visibleEnd >= capacity)) return;
    setViewOffset(Math.min(Math.floor(position / viewDuration) * viewDuration, capacity - viewDuration));
  }, [playing, follow, trimming, zoom, position, view.start, viewDuration, capacity]);
  function recenterView(level: number) {
    const current = preview.current?.time ?? pendingPosition.current;
    const duration = capacity / zoomLevels[level];
    setViewOffset(Math.max(0, Math.min(capacity - duration, current - duration / 2)));
    setZoom(level);
  }
  const zoomWheel = useWheelTarget<HTMLElement>(direction => {
    const next = zoom + direction;
    if (next >= 0 && next < zoomLevels.length) recenterView(next);
  });
  function trimAtPlayhead(key: 'trimStart' | 'trimEnd') {
    const current = preview.current?.time ?? pendingPosition.current;
    const value = key === 'trimStart' ? Math.min(current, end - minimum) : Math.max(current, start + minimum);
    change({ [key]: value });
  }
  type NumericSetting = { [Key in keyof MixSettings]: MixSettings[Key] extends number ? Key : never }[keyof MixSettings];
  const slider = (label: string, key: NumericSetting, max: number, step: number, display: string, min = 0) =>
    <MixRange key={key} label={label} min={min} max={max} step={step} value={settings[key] ?? 0} disabled={disabled}
      display={display} onChange={value => change({ [key]: value }, key)} />;
  const alignment = settings.voiceAdvanceMs === 0 ? '0 ms' : `${settings.voiceAdvanceMs > 0 ? '提前' : '延后'} ${Math.abs(settings.voiceAdvanceMs)} ms`;
  const selectedPreset = Object.entries(vocalPresets).find(([, preset]) =>
    Object.entries(preset).every(([key, value]) => settings[key as keyof typeof preset] === value))?.[0];
  const audition = auditionMix(settings, bypassVocalEffects, solo);

  return <div className="mix-page" onPointerDownCapture={() => { lastAdjustment.current = undefined; }}
    onBlurCapture={() => { lastAdjustment.current = undefined; }} onKeyDown={event => {
    const target = event.target as HTMLElement;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!locked) goBack();
    }
    if (!disabled && (event.ctrlKey || event.metaKey) && !event.altKey && !target.closest('input[type="text"], input[type="number"]')) {
      const key = event.key.toLowerCase();
      if (key === 'z' || key === 'y') {
        event.preventDefault();
        event.stopPropagation();
        restore(key === 'y' || event.shiftKey ? 'redo' : 'undo');
      }
    }
    if (event.code === 'Space' && !target.closest('button, input:not([type="range"]), select, summary')) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) void toggle();
    }
  }}>
    <div className="mix-sticky">
      <header className={`mix-page-bar ${windowControls ? 'mix-page-native-bar' : ''}`}>
        <button className="mix-back" onClick={goBack} disabled={locked}><ArrowLeft size={18} />返回 K 歌</button>
        <div className="mix-page-actions">
          <div className="mix-history-actions" role="group" aria-label="编辑历史">
            <button aria-label="撤销" title="撤销（Ctrl+Z）" disabled={disabled || !history.undo.length}
              onClick={() => restore('undo')}><Undo2 size={17} /></button>
            <button aria-label="重做" title="重做（Ctrl+Y）" disabled={disabled || !history.redo.length}
              onClick={() => restore('redo')}><Redo2 size={17} /></button>
          </div>
          <button className="mix-export" onClick={() => void save()} disabled={disabled}>
            {locked ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />}{locked ? '正在导出' : '导出 WAV'}
          </button>
        </div>
        {windowControls}
      </header>
      {timeline && <div className="mix-transport" role="group" aria-label="试听控制">
        <button className="mix-play" aria-label={playing ? '暂停试听' : '播放试听'} onClick={() => void toggle()}>
          {playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
        </button>
        <span className="mix-time">{precisionTime(position)}</span>
        <WheelInput aria-label="试听进度" aria-valuetext={precisionTime(position)} type="range" min={start} max={end} step="any"
          value={position} wheelStep={1} onValueChange={seek} />
        <span className="mix-time">{precisionTime(end)}</span>
        <button className="mix-loop" aria-label="循环试听" aria-pressed={loop}
          title="循环试听保留区间" onClick={() => setLoop(previous => !previous)}><Repeat size={18} /></button>
        <div className="mix-monitor" role="group" aria-label="试听音量">
          <button type="button" className="mix-loop" aria-label="静音试听" aria-pressed={monitor.muted}
            title={monitor.muted ? '恢复试听声音' : '静音试听'} onClick={() => changeMonitor({ ...monitor, muted: !monitor.muted })}>
            {monitor.muted || monitor.level === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
          </button>
          <WheelInput type="range" aria-label="试听音量" aria-valuetext={percent(monitor.muted ? 0 : monitor.level)}
            min={0} max={1} step={0.01} value={monitor.muted ? 0 : monitor.level}
            wheelStep={0.05} onValueChange={level => changeMonitor({ level, muted: false })} />
        </div>
      </div>}
    </div>
    <div className="mix-page-content">
      <div className="mix-title"><div><span>录音编辑</span><h1 ref={heading} tabIndex={-1}>{take.title || '本次录音'}</h1></div>
        <span className="mix-save-state" title={take.savedName}>{take.savedName ? '已导出' : '未导出'}</span>
      </div>
      {tracks && timeline ? <>
        {tracks.backingUnavailable && <p className="mix-track-notice" role="status">伴奏音轨读取失败，可继续编辑和导出人声。</p>}
        <section className="mix-timeline" aria-label="录音时间线">
          <div className="mix-timeline-tools">
            <h2>时间线</h2>
            <div role="group" aria-label="时间线缩放">
              <button ref={zoomWheel} type="button" aria-label="缩小时间线" title="缩小时间线" disabled={zoom === 0}
                onClick={() => recenterView(zoom - 1)}><ZoomOut size={16} /></button>
              <output ref={zoomWheel}>{zoomLevels[zoom]}×</output>
              <button ref={zoomWheel} type="button" aria-label="放大时间线" title="放大时间线" disabled={zoom === zoomLevels.length - 1}
                onClick={() => recenterView(zoom + 1)}><ZoomIn size={16} /></button>
              {zoom > 0 && <button type="button" aria-label="定位播放头" title="定位播放头"
                onClick={() => recenterView(zoom)}><ScanLine size={16} /></button>}
              {zoom > 0 && <button type="button" aria-label="跟随播放头" aria-pressed={follow} title="跟随播放头"
                onClick={() => setFollow(previous => !previous)}><LocateFixed size={16} /></button>}
            </div>
          </div>
          <div className="mix-time-ruler">
            <div>{[0, 0.25, 0.5, 0.75, 1].map(fraction =>
              <time key={fraction}>{precisionTime(view.start + view.duration * fraction)}</time>)}</div>
          </div>
          <TrimStrip duration={capacity} view={view} start={start} end={end} minimum={minimum} disabled={disabled}
            onChange={(key, value) => change({ [key]: value }, key)} onDragChange={setTrimming} />
          <Waveform buffer={tracks.microphone} view={view} shift={timeline.voiceOffset - timeline.voiceStart}
            position={position} envelope={timeline} name="人声" voice onSeek={seek} disabled={disabled}
            muted={settings.microphoneMuted} silent={audition.microphoneMuted} peak={playing ? peaks.voice : 0}
            soloed={solo === 'voice'} onSolo={tracks.backing ? () => toggleSolo('voice') : undefined}
            onMute={() => change({ microphoneMuted: !latest.current.microphoneMuted })} />
          {tracks.backing && <Waveform buffer={tracks.backing} view={view} shift={0}
            position={position} envelope={timeline} name="伴奏" onSeek={seek} disabled={disabled}
            muted={settings.backingMuted} silent={audition.backingMuted} peak={playing ? peaks.backing : 0}
            soloed={solo === 'backing'} onSolo={() => toggleSolo('backing')}
            onMute={() => change({ backingMuted: !latest.current.backingMuted })} />}
          {zoom > 0 && <label className="mix-timeline-pan mix-time-ruler">
            <span>浏览时间线</span>
            <WheelInput type="range" min={0} max={capacity - view.duration} step="any" value={view.start}
              aria-valuetext={`${precisionTime(view.start)} 至 ${precisionTime(view.start + view.duration)}`}
              wheelStep={view.duration / 10} onValueChange={offset => {
                setFollow(false);
                setViewOffset(offset);
              }} />
          </label>}
        </section>
        <div className="mix-controls">
          <section className="mix-card" aria-label="混音">
            <div className="mix-card-heading">
              <h2><SlidersHorizontal size={17} />混音</h2>
              <label className="mix-output-level">输出电平<meter min={0} max={1} value={playing ? peaks.output : 0} /></label>
            </div>
            {slider('人声音量', 'microphoneLevel', 2, 0.01, percent(settings.microphoneLevel))}
            {tracks.backing && slider('伴奏音量', 'backingLevel', 1.5, 0.01, percent(settings.backingLevel))}
            {slider('总音量', 'masterLevel', 1.5, 0.01, percent(settings.masterLevel))}
            {slider('人声声像', 'voicePan', 1, 0.01, formatPan(settings.voicePan), -1)}
            {tracks.backing && slider('伴奏声像', 'backingPan', 1, 0.01, formatPan(settings.backingPan), -1)}
            {tracks.backing && <div className="mix-sync">
              {slider('人声对齐', 'voiceAdvanceMs', 5000, 1, alignment, -5000)}
              <input className="mix-number" type="text" aria-label="人声提前毫秒" title="正数提前，负数延后" maxLength={5}
                value={alignmentInput ?? settings.voiceAdvanceMs} disabled={disabled} onBlur={() => setAlignmentInput(undefined)}
                onChange={event => {
                  const text = event.target.value;
                  if (!/^-?\d*$/.test(text)) return;
                  setAlignmentInput(text);
                  if (/^-?\d+$/.test(text)) change({ voiceAdvanceMs: Number(text) }, 'voiceAdvanceMs');
                }} />
            </div>}
            {tracks.backing && <details className="mix-detail">
              <summary>伴奏均衡</summary>
              <div role="group" aria-label="伴奏均衡">
                {(['backingLow', 'backingMid', 'backingHigh'] as const).map((key, index) =>
                  slider(['伴奏低频', '伴奏中频', '伴奏高频'][index], key, 12, 0.5, decibels(settings[key]), -12))}
              </div>
            </details>}
          </section>
          <section className="mix-card" aria-label="人声效果">
            <div className="mix-card-heading">
              <h2><Mic size={17} />人声效果</h2>
              <button type="button" className="mix-compare" aria-pressed={bypassVocalEffects} disabled={disabled}
                title="暂时关闭人声效果，调整效果时恢复" onClick={() => {
                  const bypass = !bypassVocalEffects;
                  setBypassVocalEffects(bypass);
                  preview.current?.apply(auditionMix(latest.current, bypass, solo));
                }}>对比原声</button>
            </div>
            <div className="mix-presets" role="group" aria-label="人声预设">
              {Object.entries(vocalPresets).map(([name, preset]) => <button key={name} disabled={disabled}
                aria-pressed={name === selectedPreset} onClick={() => change(preset)}>{name}</button>)}
            </div>
            {slider('低切', 'lowCut', 200, 1, `${settings.lowCut} Hz`, 20)}
            {(['low', 'mid', 'high'] as const).map((key, index) => slider(['低频', '中频', '高频'][index], key, 12, 0.5,
              decibels(settings[key]), -12))}
            {slider('动态压缩', 'compression', 1, 0.01, percent(settings.compression))}
            {slider('混响', 'room', 1, 0.01, percent(settings.room))}
            <details className="mix-detail">
              <summary>噪声门</summary>
              <div role="group" aria-label="噪声门">
                {slider('底噪衰减', 'gateReduction', 1, 0.01, settings.gateReduction ? decibels(-Math.round(settings.gateReduction * 48)) : '关闭')}
                {slider('人声开启阈值', 'gateThreshold', -20, 1, `${settings.gateThreshold} dBFS`, -75)}
              </div>
            </details>
            <details className="mix-detail">
              <summary>回声</summary>
              <div role="group" aria-label="回声">
                {slider('回声音量', 'echo', 1, 0.01, percent(settings.echo))}
                {slider('回声间隔', 'echoDelayMs', 650, 1, `${settings.echoDelayMs} ms`, 60)}
                {slider('回声反馈', 'echoFeedback', 0.65, 0.01, percent(settings.echoFeedback))}
              </div>
            </details>
          </section>
          <section className="mix-card" aria-label="裁剪与淡入淡出">
            <div className="mix-card-heading">
              <h2><Scissors size={17} />裁剪与淡入淡出</h2>
              <span className="mix-time" title="保留时长">{precisionTime(end - start)}</span>
            </div>
            <TrimTime label="裁剪起点" value={start} min={0} max={Math.max(0, end - minimum)}
              disabled={disabled} onChange={value => change({ trimStart: value }, 'trimStart')} />
            <TrimTime label="裁剪终点" value={end} min={Math.min(capacity, start + minimum)} max={capacity}
              disabled={disabled} onChange={value => change({ trimEnd: value }, 'trimEnd')} />
            {(['fadeIn', 'fadeOut'] as const).map((key, index) => <MixRange key={key} label={index === 0 ? '淡入' : '淡出'}
              value={timeline[key]} max={maximumFade} step="any" display={`${timeline[key].toFixed(2)} 秒`}
              disabled={disabled} onChange={value => change({ [key]: value }, key)} />)}
            <div className="mix-trim-actions" role="group" aria-label="以播放位置裁剪">
              <button className="mix-reset-range" type="button" disabled={disabled || position <= start}
                onClick={() => trimAtPlayhead('trimStart')}><ScanLine size={14} />标记起点</button>
              <button className="mix-reset-range" type="button" disabled={disabled || position >= end}
                onClick={() => trimAtPlayhead('trimEnd')}><ScanLine size={14} />标记终点</button>
            </div>
            <button className="mix-reset-range" disabled={disabled || start === 0 && end === capacity}
              onClick={() => change({ trimStart: 0, trimEnd: null })}><RotateCcw size={14} />恢复完整区间</button>
          </section>
        </div>
        <button className="mix-reset" onClick={() => change(DEFAULT_MIX)} disabled={disabled}><RotateCcw size={15} />恢复默认</button>
      </> : <div className="mix-loading" role="status">
        {decodeError ? <><span>无法读取录音音轨</span><button onClick={() => setAttempt(value => value + 1)}>重新读取</button></>
          : <><LoaderCircle className="spin" size={18} />正在读取音轨</>}
      </div>}
    </div>
  </div>;
}
