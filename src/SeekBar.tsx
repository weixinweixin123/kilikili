import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ProgressLine } from './ProgressLine';
import type { ProgressMotion } from '../shared/progress-motion.mjs';
import type { PlaybackClock } from '../shared/playback-clock';
import { formatTime } from '../shared/bilibili.mjs';
import { seekWheelStep, useRangeWheel } from './useRangeWheel';

interface Props {
  time: number;
  duration: number;
  displayDuration: number;
  disabled: boolean;
  wheelEnabled: boolean;
  motion?: ProgressMotion;
  strength?: number;
  spectrumKey?: string;
  onSeek(value: number): Promise<boolean>;
}

const seekKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

export function PlaybackSeekBar({ clock, restoredTime, timeOffset = 0, ...props }: Omit<Props, 'time'> & {
  clock: PlaybackClock; restoredTime?: number; timeOffset?: number;
}) {
  const time = useSyncExternalStore(clock.subscribe, clock.read);
  return <SeekBar {...props} time={Math.max(0, (restoredTime ?? time) - timeOffset)} />;
}

export function SeekBar({ time, duration, displayDuration, disabled, wheelEnabled, motion = 'off', strength, spectrumKey, onSeek }: Props) {
  const [preview, setPreview] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState<{ id: number; value: number; started: number; acknowledged: boolean } | null>(null);
  const submissionId = useRef(0);
  const pending = useRef<number | null>(null);
  const interaction = useRef<'pointer' | 'keyboard' | null>(null);
  function cancel() {
    interaction.current = null;
    pending.current = null;
    setPreview(null);
  }
  function commit() {
    const value = pending.current;
    cancel();
    if (value !== null && !disabled) submit(value);
  }
  function submit(value: number) {
    const id = ++submissionId.current;
    setSubmitted({ id, value, started: performance.now(), acknowledged: false });
    void Promise.resolve().then(() => onSeek(value)).then(success => {
      setSubmitted(current => current?.id === id ? success ? { ...current, acknowledged: true } : null : current);
    }).catch(() => {
      setSubmitted(current => current?.id === id ? null : current);
    });
  }
  useEffect(() => {
    if (disabled) { cancel(); setSubmitted(null); }
  }, [disabled]);
  useEffect(() => {
    // Keep the released position until a post-seek media poll catches up.
    if (submitted?.acknowledged && Math.abs(time - submitted.value) <= 0.75 + Math.min(2, (performance.now() - submitted.started) / 1000)) {
      setSubmitted(null);
    }
  }, [time, submitted]);
  useEffect(() => {
    if (!submitted) return;
    const id = submitted.id;
    const timer = setTimeout(() => setSubmitted(current => current?.id === id ? null : current),
      Math.max(0, 5000 - (performance.now() - submitted.started)));
    return () => clearTimeout(timer);
  }, [submitted]);
  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, []);
  const displayed = Math.max(0, Math.min(preview ?? submitted?.value ?? time, duration || 1));
  const progress = duration ? displayed / duration * 100 : 0;
  const range = useRangeWheel(wheelEnabled && !disabled && duration > 0, direction => {
    if (interaction.current) return;
    const value = Math.max(0, Math.min(duration, Math.round((displayed + direction * seekWheelStep) * 10) / 10));
    if (value !== displayed) submit(value);
  });
  return <div className="progress-row">
    <time>{formatTime(displayed)}</time>
    <input ref={range} aria-label="播放进度" type="range" min="0" max={duration || 1} step="0.1" value={displayed} disabled={disabled}
      style={{ '--progress': `${progress}%` } as React.CSSProperties}
      onPointerDown={event => {
        if (event.button !== 0 || disabled) return;
        interaction.current = 'pointer';
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onChange={event => {
        // The range emits a final change after pointerup, in addition to input.
        if (event.nativeEvent.type !== 'input') return;
        const value = Number(event.target.value);
        if (interaction.current) { pending.current = value; setPreview(value); }
        else submit(value);
      }}
      onPointerUp={() => { if (interaction.current === 'pointer') commit(); }}
      onPointerCancel={cancel}
      onLostPointerCapture={() => { if (interaction.current === 'pointer') cancel(); }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); cancel(); }
        else if (seekKeys.has(event.key)) interaction.current = 'keyboard';
      }}
      onKeyUp={event => { if (seekKeys.has(event.key) && interaction.current === 'keyboard') commit(); }}
      onBlur={() => { if (interaction.current === 'keyboard') commit(); else cancel(); }}
    />
    {motion !== 'off' && !disabled && preview === null && !submitted && progress > 0 && progress < 100 &&
      <ProgressLine strength={strength} motion={motion} progress={progress} spectrumKey={spectrumKey} />}
    <time>{formatTime(displayDuration)}</time>
  </div>;
}
