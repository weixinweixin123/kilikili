import { useEffect, useRef, useState } from 'react';
import { Download, Headphones, LoaderCircle, Mic, Music2, RotateCcw } from 'lucide-react';
import { decodeTracks, normalizeMix, renderMix } from './mixing.mjs';

export interface MixSettings { microphoneLevel: number; backingLevel: number; voiceAdvanceMs: number; }
export interface RecordedTake {
  tracks: { microphone: Blob; backing?: Blob };
  seconds: number;
  title: string;
  settings: MixSettings;
  savedName?: string;
}
interface Props {
  take: RecordedTake;
  saving: boolean;
  onSettingsChange(settings: MixSettings): void;
  onSave(blob: Blob): Promise<void>;
  onBusyChange(busy: boolean): void;
  inform(message: string): void;
}

export function RecordingEditor({ take, saving, onSettingsChange, onSave, onBusyChange, inform }: Props) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const audio = useRef<HTMLAudioElement>(null);
  const buffers = useRef<Awaited<ReturnType<typeof decodeTracks>> | null>(null);
  const cache = useRef<Blob | null>(null);
  const autoPlay = useRef(false);
  const active = useRef(true);
  const settings = take.settings;
  const disabled = busy || saving;

  useEffect(() => {
    active.current = true;
    let canceled = false;
    buffers.current = null;
    setLoading(true);
    decodeTracks(take.tracks).then(result => {
      if (!canceled) buffers.current = result;
    }).catch(() => {
      if (!canceled) inform('录音解码失败，请保留本次录音并重试');
    }).finally(() => { if (!canceled) setLoading(false); });
    return () => { canceled = true; active.current = false; buffers.current = null; };
  }, [take.tracks, inform]);

  useEffect(() => {
    cache.current = null;
    setUrl('');
    audio.current?.pause();
  }, [settings]);

  useEffect(() => {
    if (url && autoPlay.current) {
      autoPlay.current = false;
      void audio.current?.play().catch(() => {});
    }
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [url]);

  useEffect(() => {
    onBusyChange(disabled);
    return () => onBusyChange(false);
  }, [disabled, onBusyChange]);

  function change(part: Partial<MixSettings>) {
    onSettingsChange(normalizeMix({ ...settings, ...part }));
  }

  async function prepare(play: boolean) {
    if (disabled || !buffers.current) return;
    setBusy(true);
    try {
      let blob = cache.current;
      if (!blob) {
        blob = await renderMix(buffers.current, settings);
        if (!active.current) return;
        cache.current = blob;
        autoPlay.current = play;
        setUrl(URL.createObjectURL(blob));
      } else if (play) {
        if (audio.current) { audio.current.currentTime = 0; await audio.current.play(); }
      }
      if (!play) await onSave(blob);
    } catch (error) {
      inform(error instanceof Error ? error.message : '混音失败，请重试');
    } finally { if (active.current) setBusy(false); }
  }

  const alignment = settings.voiceAdvanceMs > 0 ? `提前 ${settings.voiceAdvanceMs} ms`
    : settings.voiceAdvanceMs < 0 ? `延后 ${-settings.voiceAdvanceMs} ms` : '原始对齐';
  return <div className="recording-preview">
    <strong title={take.title}>{take.title}</strong>
    <div className="mix-levels">
      <label><span><Mic size={14} />人声</span><input aria-label="混音人声音量" type="range" min="0" max="2" step="0.05" value={settings.microphoneLevel} disabled={disabled} onChange={event => change({ microphoneLevel: Number(event.target.value) })} /><output>{Math.round(settings.microphoneLevel * 100)}%</output></label>
      {take.tracks.backing && <label><span><Music2 size={14} />伴奏</span><input aria-label="混音伴奏音量" type="range" min="0" max="1.5" step="0.05" value={settings.backingLevel} disabled={disabled} onChange={event => change({ backingLevel: Number(event.target.value) })} /><output>{Math.round(settings.backingLevel * 100)}%</output></label>}
    </div>
    {take.tracks.backing && <div className="mix-alignment">
      <div className="mix-alignment-heading"><label htmlFor="voice-advance">人声对齐</label><output>{alignment}</output><button className="icon-button" title="恢复原始对齐" aria-label="恢复原始对齐" disabled={disabled || settings.voiceAdvanceMs === 0} onClick={() => change({ voiceAdvanceMs: 0 })}><RotateCcw size={14} /></button></div>
      <input aria-label="人声对齐" type="range" min="-5000" max="5000" step="10" value={settings.voiceAdvanceMs} disabled={disabled} onChange={event => change({ voiceAdvanceMs: Number(event.target.value) })} />
      <div className="mix-alignment-input"><span>延后</span><div><input id="voice-advance" aria-label="人声提前毫秒" type="number" min="-5000" max="5000" step="10" value={settings.voiceAdvanceMs} disabled={disabled} onChange={event => change({ voiceAdvanceMs: Number(event.target.value) })} /><span>ms</span></div><span>提前</span></div>
    </div>}
    {url && <audio ref={audio} aria-label="混音回听" controls src={url} />}
    <div className="recording-meta"><span>{loading ? '读取音轨中' : take.savedName ? '已保存' : '未保存'}</span><span>WAV · 44.1 kHz</span></div>
    <div className="recording-actions">
      <button disabled={disabled || loading || !buffers.current} onClick={() => void prepare(true)}>{busy ? <LoaderCircle size={15} className="spin" /> : <Headphones size={15} />}回听混音</button>
      <button className="primary" disabled={disabled || loading || !buffers.current} onClick={() => void prepare(false)}>{disabled ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />}保存混音</button>
    </div>
  </div>;
}
