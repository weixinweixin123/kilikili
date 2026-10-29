import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Music2, Pause, Play, Shuffle, X } from 'lucide-react';
import { createInspirationDeck } from '../shared/inspiration.mjs';
import type { VideoTrack } from '../shared/library.mjs';

interface Entry { track: VideoTrack; index: number }
interface Props {
  tracks: Entry[];
  activeUrl: string;
  playing: boolean;
  disabled: boolean;
  onPlay(index: number): void;
  onExit(): void;
}

function TileCover({ track }: { track: VideoTrack }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [track.cover]);
  return <>
    {track.cover && !failed
      ? <img src={track.cover} alt="" draggable={false} referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(true)} />
      : <span className="inspiration-fallback"><Music2 size={36} strokeWidth={1} /></span>}
    <span className="inspiration-play"><Play size={24} fill="currentColor" /></span>
  </>;
}

function ConveyorLane({ tracks, activeUrl, playing, disabled, onPlay, row, coverSize, width, stopped, glowTarget }: Omit<Props, 'onExit'> & {
  row: number; coverSize: number; width: number; stopped: boolean; glowTarget: HTMLElement | null;
}) {
  const belt = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const pitch = coverSize + 16;
  const count = Math.ceil(width / pitch) + 2;
  const batchWidth = count * pitch;
  const [deck] = useState(() => createInspirationDeck(tracks.map(entry => entry.track.url)));
  const serial = useRef(0);
  const makeBatch = () => ({ id: serial.current++, urls: deck.take(count) });
  const [batches, setBatches] = useState(() => [makeBatch(), makeBatch(), makeBatch()]);
  const currentBatches = useRef(batches);
  const position = useRef(batchWidth);
  const pending = useRef(false);
  const hovered = useRef(false);
  const focused = useRef(false);
  const paused = useRef(false);
  paused.current = stopped || disabled;
  const entries = new Map(tracks.map(entry => [entry.track.url, entry]));
  const paint = () => {
    const transform = `translate3d(${-position.current}px, 0, 0)`;
    if (belt.current) belt.current.style.transform = transform;
    if (glow.current) glow.current.style.transform = transform;
  };
  useLayoutEffect(() => { paint(); pending.current = false; }, [batches, glowTarget]);

  useEffect(() => {
    let frame = 0, previous = 0;
    const animate = (now: number) => {
      const elapsed = previous ? Math.min(now - previous, 50) / 1000 : 0;
      previous = now;
      if (!pending.current && !paused.current && !hovered.current && !focused.current && !document.hidden) {
        position.current += elapsed * (row % 2 ? -30 : 26);
        if (position.current >= batchWidth * 2 || position.current <= 0) {
          // Recycle only the buffer outside the viewport; the visible batch stays in place.
          const next = position.current >= batchWidth * 2
            ? [...currentBatches.current.slice(1), makeBatch()]
            : [makeBatch(), ...currentBatches.current.slice(0, 2)];
          position.current += position.current >= batchWidth * 2 ? -batchWidth : batchWidth;
          currentBatches.current = next;
          pending.current = true;
          setBatches(next);
        } else paint();
      }
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [batchWidth, row]);

  return <>
    {glowTarget && createPortal(<div className="inspiration-glow-lane" style={{ top: row * pitch, height: coverSize }}>
      <div className="inspiration-glow-belt" ref={glow}>
        {batches.map(batch => <div className="inspiration-group" key={batch.id}>
          {batch.urls.map((url, index) => <span className="inspiration-glow-tile" key={index}>
            {entries.get(url)?.track.cover && <img src={entries.get(url)!.track.cover} alt="" referrerPolicy="no-referrer" loading="lazy" />}
          </span>)}
        </div>)}
      </div>
    </div>, glowTarget)}
    <div className="inspiration-lane" data-row={row}
      onPointerEnter={event => { if (event.pointerType !== 'touch') hovered.current = true; }}
      onPointerLeave={() => { hovered.current = false; }}
      onPointerDown={() => { focused.current = false; }}
      onTouchStart={() => { hovered.current = true; }}
      onTouchEnd={() => { hovered.current = false; }}
      onTouchCancel={() => { hovered.current = false; }}
      onFocusCapture={event => { if (event.target.matches(':focus-visible')) focused.current = true; }}
      onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) focused.current = false; }}>
      <div className="inspiration-belt" ref={belt}>
        {batches.map((batch, batchIndex) => <div className="inspiration-group" key={batch.id} data-batch={batch.id} aria-hidden={batchIndex !== 1 ? true : undefined}>
          {batch.urls.map((url, slot) => {
            const { track, index } = entries.get(url)!;
            return <button key={`${url}-${slot}`} className={`inspiration-tile${activeUrl === url ? ' current' : ''}`}
              data-inspiration-url={url} tabIndex={batchIndex === 1 ? 0 : -1}
              aria-label={`播放：${track.title}${track.artist ? ` · ${track.artist}` : ''}`}
              aria-current={activeUrl === url ? 'true' : undefined} disabled={disabled}
              onFocus={event => {
                if (!event.currentTarget.matches(':focus-visible')) return;
                position.current = batchIndex * batchWidth + slot * pitch - (width - coverSize) / 2;
                paint();
              }}
              onClick={() => onPlay(index)}>
              <TileCover track={track} />
              {activeUrl === url && playing && <span className="inspiration-playing playing-bars" aria-hidden="true"><i /><i /><i /></span>}
            </button>;
          })}
        </div>)}
      </div>
    </div>
  </>;
}

export function InspirationView({ tracks, activeUrl, playing, disabled, onPlay, onExit }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const [glowTarget, setGlowTarget] = useState<HTMLDivElement | null>(null);
  const [stopped, setStopped] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [size, setSize] = useState({ width: 800, height: 480 });
  const sequence = useMemo(() => tracks.map(entry => entry.track.url).join('\n'), [tracks]);
  const rowCount = Math.max(1, Math.round(size.height / (size.width < 720 ? 144 : 184)));
  const coverSize = Math.max(1, (size.height - (rowCount - 1) * 16) / rowCount);
  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(stage.current);
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(media.matches);
    media.addEventListener('change', change);
    return () => { observer.disconnect(); media.removeEventListener('change', change); };
  }, []);

  return <div className="inspiration-stage" style={{ '--cover-size': `${coverSize}px` } as React.CSSProperties}
    ref={stage} role="region" aria-label="灵感封面墙">
    <div className="inspiration-ambience" ref={setGlowTarget} aria-hidden="true" />
    <div className="inspiration-reveal" role="toolbar" aria-label="灵感模式控制">
      <button className="icon-button" aria-label={stopped ? '继续流动' : '暂停流动'} title={stopped ? '继续流动' : '暂停流动'}
        aria-pressed={stopped} disabled={disabled || reduced} onClick={() => setStopped(value => !value)}>
        {stopped ? <Play size={16} /> : <Pause size={16} />}
      </button>
      <button className="icon-button" aria-label="换一批" title="换一批" disabled={disabled || tracks.length < 2}
        onClick={() => setEpoch(value => value + 1)}><Shuffle size={16} /></button>
      <button className="icon-button" aria-label="退出灵感模式" title="退出灵感模式 (Esc)" onClick={onExit}><X size={18} /></button>
    </div>
    <div className="inspiration-lanes">
      {Array.from({ length: rowCount }, (_, row) => <ConveyorLane key={`${sequence}-${epoch}-${row}-${size.width}-${coverSize}`}
        tracks={tracks} activeUrl={activeUrl} playing={playing} disabled={disabled} onPlay={onPlay}
        row={row} coverSize={coverSize} width={size.width} stopped={stopped || reduced} glowTarget={glowTarget} />)}
    </div>
  </div>;
}
