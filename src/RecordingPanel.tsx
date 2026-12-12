import { FieldSelect } from './FieldSelect';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Circle, Headphones, LoaderCircle, Mic, Pause, Pencil, Play, RefreshCcw, Square, Trash2, X } from 'lucide-react';
import type { KaraokeAudio } from './audio';
import { SingingRecorder } from './recorder.mjs';
import { DEFAULT_MIX } from './mixing.mjs';
import { RecordingEditor } from './RecordingEditor';
import type { MixHistory, MixSettings, RecordedTake, RecordingEditorView } from './RecordingEditor';
import { formatTime } from '../shared/bilibili.mjs';
import type { SourceState } from './types';

interface Props {
  engine: KaraokeAudio;
  recorder: SingingRecorder;
  source: SourceState;
  title: string;
  busy: boolean;
  ensureBacking(): Promise<void>;
  onActiveChange(active: boolean): void;
  onOverlayChange(open: boolean): void;
  editorTarget: HTMLElement | null;
  editing: boolean;
  editorWindowControls: ReactNode;
  onEditorChange(open: boolean): void;
  inform(message: string): void;
}

const bridge = window.shengban;
function recordingError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return '麦克风访问被拒绝，请检查 Windows 麦克风隐私设置';
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') return '未找到所选麦克风，请连接设备后刷新';
    if (error.name === 'NotReadableError') return '麦克风无法使用，请检查是否被其他程序占用';
  }
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '录音操作失败，请重试';
}

export function RecordingPanel({ engine, recorder, source, title, busy, ensureBacking, onActiveChange, onOverlayChange,
  editorTarget, editing, editorWindowControls, onEditorChange, inform }: Props) {
  const [status, setStatus] = useState(recorder.status);
  const [starting, setStarting] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [mixed, setMixed] = useState(true);
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [take, setTake] = useState<RecordedTake | null>(null);
  const editHistory = useRef<MixHistory>({ undo: [], redo: [] });
  const editorView = useRef<RecordingEditorView>(undefined);
  const [monitor, setMonitor] = useState({ level: 1, muted: false });
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const [transportBusy, setTransportBusy] = useState(false);
  const startId = useRef(0);
  const takeTitle = useRef('');
  const takeSource = useRef<string | undefined>(undefined);
  const sourceRef = useRef(source);
  const editButton = useRef<HTMLButtonElement>(null);
  sourceRef.current = source;
  const locked = starting || status !== 'idle';
  const hasUnsavedTake = Boolean(take && !take.savedName);
  const openEditor = useCallback(() => {
    const current = sourceRef.current;
    if (current.available) void bridge?.control('pause', undefined, current.requestId).catch(() => {});
    onEditorChange(true);
  }, [onEditorChange]);

  const refreshDevices = useCallback(async () => {
    try {
      const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'audioinput');
      setDevices(inputs);
      setDeviceId(previous => inputs.some(device => device.deviceId === previous) ? previous : '');
    } catch (error) { inform(recordingError(error)); }
  }, [inform]);

  useEffect(() => {
    if (!navigator.mediaDevices) return;
    void refreshDevices();
    navigator.mediaDevices.addEventListener('devicechange', refreshDevices);
    return () => navigator.mediaDevices.removeEventListener('devicechange', refreshDevices);
  }, [refreshDevices]);

  useEffect(() => {
    recorder.onChange = () => { setStatus(recorder.status); setSeconds(recorder.elapsed); };
    recorder.onError = inform;
    recorder.onResult = (tracks, elapsed) => {
      const result = { tracks, seconds: elapsed, title: takeTitle.current, settings: { ...DEFAULT_MIX } };
      editHistory.current = { undo: [], redo: [] };
      editorView.current = undefined;
      setTake(result);
      bridge?.recordingGuard(true);
      openEditor();
    };
    return () => {
      startId.current++;
      recorder.onChange = () => {};
      recorder.onResult = () => {};
      recorder.onError = () => {};
      void recorder.stop();
    };
  }, [recorder, inform, openEditor]);

  useEffect(() => { onActiveChange(locked); }, [locked, onActiveChange]);
  useEffect(() => { bridge?.recordingGuard(locked || hasUnsavedTake); }, [locked, hasUnsavedTake]);

  useEffect(() => {
    onOverlayChange(confirmDiscard);
    return () => onOverlayChange(false);
  }, [confirmDiscard, onOverlayChange]);

  useEffect(() => {
    if (source.available) return;
    startId.current++;
    void recorder.stop();
  }, [source.available, recorder]);

  useEffect(() => {
    if (source.ended && recorder.status !== 'idle') void recorder.stop();
  }, [source.ended, recorder]);

  useEffect(() => {
    if (!locked || !source.available || !takeSource.current || source.url === takeSource.current) return;
    startId.current++;
    void recorder.stop();
    inform('视频已切换，录音已结束');
  }, [locked, source.available, source.url, recorder, inform]);

  useEffect(() => {
    if (!locked) { setLevel(0); return; }
    const samples = new Float32Array(256);
    const timer = setInterval(() => {
      setSeconds(recorder.elapsed);
      if (recorder.analyser && recorder.status === 'recording') {
        recorder.analyser.getFloatTimeDomainData(samples);
        let peak = 0;
        for (const value of samples) peak = Math.max(peak, Math.abs(value));
        setLevel(Math.min(1, peak));
      } else setLevel(0);
    }, 100);
    return () => clearInterval(timer);
  }, [locked, recorder]);

  async function start() {
    if (!bridge || locked || take || busy || !source.available) return;
    const id = ++startId.current;
    setStarting(true);
    setSeconds(0);
    takeTitle.current = title;
    takeSource.current = source.url;
    bridge.recordingGuard(true);
    try {
      await bridge.armMicrophone();
      if (mixed) await ensureBacking();
      else await engine.ready();
      if (id !== startId.current) return;
      await recorder.start({ context: engine.context!, microphoneId: deviceId, backing: mixed ? engine.processor : undefined });
      if (id !== startId.current) { await recorder.stop(); return; }
      void refreshDevices();
      if (!await bridge.control('play')) {
        await recorder.stop();
        inform('伴奏未能播放，请在视频画面点击播放后重试');
      }
    } catch (error) {
      await recorder.stop();
      if (id === startId.current) inform(recordingError(error));
    } finally {
      await bridge.disarmMicrophone().catch(() => {});
      setStarting(false);
    }
  }

  async function pauseResume() {
    if (!bridge || transportBusy) return;
    setTransportBusy(true);
    try {
      if (recorder.status === 'recording') {
        recorder.pause();
        await bridge.control('pause');
      } else if (recorder.status === 'paused') {
        if (!await bridge.control('play')) throw new Error('伴奏未能播放');
        recorder.resume();
      }
    } catch (error) { inform(recordingError(error)); }
    finally { setTransportBusy(false); }
  }

  async function finish() {
    if (starting) {
      startId.current++;
      await recorder.stop();
      return;
    }
    const current = sourceRef.current;
    await recorder.stop();
    if (current.available) await bridge?.control('pause', undefined, current.requestId).catch(() => {});
  }

  function closeEditor(view: RecordingEditorView) {
    editorView.current = view;
    onEditorChange(false);
    requestAnimationFrame(() => editButton.current?.focus());
  }

  async function save(blob: Blob) {
    if (!bridge || !take || saving) return;
    setSaving(true);
    try {
      const savedName = await bridge.saveRecording(new Uint8Array(await blob.arrayBuffer()), take.title);
      if (savedName) {
        setTake({ ...take, savedName });
        inform('录音已保存');
      }
    } catch (error) { inform(recordingError(error)); }
    finally { setSaving(false); }
  }

  function discard() {
    editHistory.current = { undo: [], redo: [] };
    setTake(null);
    setSeconds(0);
    setConfirmDiscard(false);
  }

  function changeMix(settings: MixSettings) {
    setTake(previous => previous ? { ...previous, settings, savedName: undefined } : previous);
  }

  useEffect(() => {
    if (!confirmDiscard) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setConfirmDiscard(false); }
      if (event.key !== 'Tab') return;
      const elements = Array.from(document.querySelectorAll<HTMLElement>('[aria-labelledby="recording-modal-title"] button:not(:disabled), [aria-labelledby="recording-modal-title"] input:not(:disabled), [aria-labelledby="recording-modal-title"] audio'));
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.querySelector<HTMLButtonElement>('[aria-label="关闭录音窗口"]')?.focus();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [confirmDiscard]);

  return <>
    <section className="recording-section" aria-label="录音">
      <div className="section-heading"><h2><Mic size={14} />录音</h2>
        <span className={`recording-status ${status === 'recording' ? 'live' : ''}`}>
          {starting ? '连接中' : status === 'recording' ? '录制中' : status === 'paused' ? '已暂停' : status === 'stopping' ? '整理中' : ''}
        </span>
      </div>
      <div className="recording-select-row">
        <FieldSelect aria-label="录音麦克风" disabled={locked} value={deviceId} onChange={event => setDeviceId(event.target.value)}>
          <option value="">默认麦克风</option>
          {devices.filter(device => device.deviceId && device.deviceId !== 'default').map((device, index) =>
            <option key={device.deviceId} value={device.deviceId}>{device.label || `麦克风 ${index + 1}`}</option>)}
        </FieldSelect>
        <button className="icon-button" aria-label="刷新麦克风" title="刷新麦克风" disabled={locked} onClick={() => void refreshDevices()}><RefreshCcw size={14} /></button>
      </div>
      <FieldSelect className="recording-mode" aria-label="录音内容" disabled={locked} value={mixed ? 'mixed' : 'voice'} onChange={event => setMixed(event.target.value === 'mixed')}>
        <option value="mixed">人声＋伴奏</option><option value="voice">仅人声</option>
      </FieldSelect>
      <meter className="mic-meter" aria-label="麦克风电平" min={0} max={1} low={0.05} high={0.85} optimum={0.4} value={level} />
      <div className="recording-controls">
        <button className="record-button" aria-label="开始录音" title="开始录音" disabled={!bridge || !source.available || busy || locked || Boolean(take)} onClick={() => void start()}><Circle size={17} fill="currentColor" /></button>
        <time aria-label="录音时长">{formatTime(take?.seconds ?? seconds)}</time>
        <button className="icon-button" aria-label={status === 'paused' ? '继续录音' : '暂停录音'} title={status === 'paused' ? '继续录音' : '暂停录音'} disabled={transportBusy || !['recording', 'paused'].includes(status)} onClick={() => void pauseResume()}>{status === 'paused' ? <Play size={16} /> : <Pause size={16} />}</button>
        <button className="icon-button" aria-label="结束录音" title="结束录音" disabled={!locked || status === 'stopping'} onClick={() => void finish()}>{status === 'stopping' ? <LoaderCircle size={16} className="spin" /> : <Square size={15} fill="currentColor" />}</button>
      </div>
      {take && <div className="recording-take">
        <span title={take.savedName || take.title}>{take.savedName ? <Check size={13} /> : <Headphones size={13} />}{take.savedName ? '已保存' : '本次录音'}</span>
        <button ref={editButton} className="icon-button" aria-label="编辑录音" title="编辑录音" onClick={openEditor}><Pencil size={14} /></button>
        <button className="icon-button" aria-label="移除本次录音" title="移除本次录音" disabled={saving} onClick={() => take.savedName ? discard() : setConfirmDiscard(true)}><Trash2 size={14} /></button>
      </div>}
    </section>
    {editing && take && editorTarget && createPortal(<RecordingEditor take={take} history={editHistory.current} initialView={editorView.current}
      monitor={monitor} onMonitorChange={setMonitor} saving={saving} onSettingsChange={changeMix}
      onSave={save} onBack={closeEditor} inform={inform} windowControls={editorWindowControls} />, editorTarget)}
    {confirmDiscard && take && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setConfirmDiscard(false); }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="recording-modal-title">
        <div className="modal-heading"><h2 id="recording-modal-title"><Trash2 size={18} aria-hidden="true" />放弃本次录音？</h2>
          <button className="icon-button" title="关闭录音窗口" aria-label="关闭录音窗口" onClick={() => setConfirmDiscard(false)}><X size={18} /></button>
        </div>
        <div className="recording-preview">
          <strong title={take.title}>{take.title}</strong>
          <p>这段录音尚未保存，放弃后无法恢复。</p>
          <div className="recording-actions">
            <button onClick={() => setConfirmDiscard(false)}>保留录音</button><button className="danger" onClick={discard}><Trash2 size={15} />放弃</button>
          </div>
        </div>
      </section>
    </div>}
  </>;
}
