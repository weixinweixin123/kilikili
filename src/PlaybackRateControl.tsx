import { useEffect, useId, useRef, useState } from 'react';
import { formatPlaybackRate, normalizePlaybackRate, playbackRateRange } from '../shared/playback-rate.mjs';
import { useRangeWheel } from './useRangeWheel';
import './playback-rate.css';

export function PlaybackRateControl({ rate, disabled, wheelEnabled, onChange, onOpenChange }: {
  rate: number;
  disabled?: boolean;
  wheelEnabled?: boolean;
  onChange(rate: number): void;
  onOpenChange?(open: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const expanded = open && !disabled;
  const { min, max, step } = playbackRateRange;
  const label = formatPlaybackRate(rate);
  function adjustRate(direction: number) {
    const next = normalizePlaybackRate(rate + direction * 0.05);
    if (next !== undefined && next !== rate) onChange(next);
  }
  const trigger = useRangeWheel<HTMLButtonElement>(Boolean(wheelEnabled && !disabled), adjustRate);
  const slider = useRangeWheel(Boolean(wheelEnabled && expanded), adjustRate);

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  useEffect(() => {
    if (!expanded) return;
    onOpenChange?.(true);
    slider.current?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      onOpenChange?.(false);
    };
  }, [expanded, onOpenChange, slider]);

  return <div ref={root} className="playback-rate" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (event.key !== 'Escape' || !expanded) return;
    event.stopPropagation();
    setOpen(false);
    trigger.current?.focus();
  }}>
    <button ref={trigger} type="button" className="playback-rate-trigger" title={`播放倍速 ${label}`}
      aria-label={`播放倍速 ${label}`} aria-expanded={expanded} aria-controls={expanded ? id : undefined}
      data-adjusted={rate !== 1} disabled={disabled} onClick={() => setOpen(!expanded)}>{label}</button>
    {expanded && <div className="playback-rate-popover" id={id} role="group" aria-label="播放倍速">
      <div className="playback-rate-header">
        <span>播放倍速</span>
        <button type="button" className="playback-rate-reset" disabled={rate === 1} onClick={() => {
          slider.current?.focus({ preventScroll: true });
          onChange(1);
        }}>恢复 1×</button>
      </div>
      <input ref={slider} className="playback-rate-slider" type="range" aria-label="播放倍速" aria-valuetext={label}
        min={min} max={max} step={step} value={normalizePlaybackRate(rate) ?? 1} onChange={event => onChange(Number(event.currentTarget.value))} />
      <div className="playback-rate-limits" aria-hidden="true"><span>{formatPlaybackRate(min)}</span><span>{formatPlaybackRate(max)}</span></div>
    </div>}
  </div>;
}
