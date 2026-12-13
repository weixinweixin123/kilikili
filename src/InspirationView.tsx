import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoveHorizontal, MoveVertical, MoveUpRight, Orbit, Music2, Pause, Play, Shuffle, X } from 'lucide-react';
import { createInspirationDeck, inspirationGeometry, inspirationOrbits, normalizeInspirationStyle } from '../shared/inspiration.mjs';
import type { VideoTrack } from '../shared/library.mjs';
import { InspirationGlow, InspirationGlowCache } from './InspirationGlow';
import { useInspirationMotion } from './inspirationMotion';
import { OptionSelect } from './OptionSelect';

const styles = [
  { value: 'horizontal', label: '横向流动', icon: MoveHorizontal },
  { value: 'vertical', label: '竖向流动', icon: MoveVertical },
  { value: 'diagonal', label: '斜向流动', icon: MoveUpRight },
  { value: 'vortex', label: '漩涡旋转', icon: Orbit },
] as const;

interface Entry { track: VideoTrack; index: number }
interface Props {
  tracks: Entry[];
  activeUrl: string;
  playing: boolean;
  disabled: boolean;
  onPlay(index: number): void;
  onExit(): void;
}

const TileCover = memo(function TileCover({ track }: { track: VideoTrack }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [track.cover]);
  return <>
    {track.cover && !failed
      ? <img src={track.cover} alt="" draggable={false} referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(true)} />
      : <span className="inspiration-fallback"><Music2 size={36} strokeWidth={1} /></span>}
    <span className="inspiration-play"><Play size={24} fill="currentColor" /></span>
  </>;
});

const ConveyorLane = memo(function ConveyorLane({ tracks, activeUrl, playing, disabled, onPlay, row, coverSize, offset, speed, width, stopped, glowTarget, vertical, keyboard }: Omit<Props, 'onExit'> & {
  row: number; coverSize: number; offset: number; speed: number;
  width: number; stopped: boolean; glowTarget: HTMLElement | null; vertical: boolean; keyboard: boolean;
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
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const entries = useMemo(() => new Map(tracks.map(entry => [entry.track.url, entry])), [tracks]);
  const paint = () => {
    const transform = vertical ? `translate3d(0, ${-position.current}px, 0)` : `translate3d(${-position.current}px, 0, 0)`;
    if (belt.current) belt.current.style.transform = transform;
    if (glow.current) glow.current.style.transform = transform;
  };
  useLayoutEffect(() => { paint(); pending.current = false; }, [batches, glowTarget]);

  useInspirationMotion(!stopped && !disabled && !hovered && !focused, elapsed => {
      if (!pending.current) {
        position.current += elapsed * speed;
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
  });

  return <>
    {glowTarget && createPortal(<div className="inspiration-glow-lane" style={vertical
      ? { left: offset, width: coverSize, height: '100%' } : { top: offset, height: coverSize }}>
      <div className="inspiration-glow-belt" ref={glow}>
        {batches.map(batch => <div className="inspiration-group" key={batch.id}>
          {batch.urls.map((url, index) => <span className="inspiration-glow-tile" key={index}>
            <InspirationGlow cover={entries.get(url)?.track.cover || ''} />
          </span>)}
        </div>)}
      </div>
    </div>, glowTarget)}
    <div className="inspiration-lane" data-row={row}
      onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={() => setFocused(false)}
      onTouchStart={() => setHovered(true)}
      onTouchEnd={() => setHovered(false)}
      onTouchCancel={() => setHovered(false)}
      onFocusCapture={event => { if (event.target.matches(':focus-visible')) setFocused(true); }}
      onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}>
      <div className="inspiration-belt" ref={belt}>
        {batches.map((batch, batchIndex) => <div className="inspiration-group" key={batch.id} data-batch={batch.id} aria-hidden={batchIndex !== 1 ? true : undefined}>
          {batch.urls.map((url, slot) => {
            const { track, index } = entries.get(url)!;
            return <button key={`${url}-${slot}`} className={`inspiration-tile${activeUrl === url ? ' current' : ''}`}
              data-inspiration-url={url} tabIndex={batchIndex === 1 && keyboard ? 0 : -1}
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
});

const OrbitRing = memo(function OrbitRing({ tracks, activeUrl, playing, disabled, onPlay, row, radius, count, stopped, glowTarget, keyboard }: Omit<Props, 'onExit'> & {
  row: number; radius: number; count: number; stopped: boolean; glowTarget: HTMLElement | null; keyboard: boolean;
}) {
  const foreground = useRef<HTMLDivElement>(null);
  const ambience = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [deck] = useState(() => createInspirationDeck(tracks.map(entry => entry.track.url)));
  const [urls, setUrls] = useState(() => deck.take(count));
  const currentUrls = useRef(urls);
  const elapsed = useRef(1.2);
  const entries = useMemo(() => new Map(tracks.map(entry => [entry.track.url, entry])), [tracks]);
  const interval = 26 + row * 3;
  const positions = useMemo(() => Array.from({ length: count }, (_, index) => {
    const angle = index / count * Math.PI * 2 + row * .36;
    return `translate(${Math.cos(angle) * radius}px, ${Math.sin(angle) * radius}px) rotate(${angle * 180 / Math.PI + 45}deg)`;
  }), [count, row, radius]);
  const opacity = useRef<number[]>([]);
  const paint = () => {
    const transform = `rotate(${elapsed.current * (row ? 7 / Math.sqrt(row) : -4)}deg)`;
    if (foreground.current) foreground.current.style.transform = transform;
    if (ambience.current) ambience.current.style.transform = transform;
    for (let index = 0; index < count; index++) {
      const phase = (elapsed.current + index * interval / count) % interval;
      const next = stopped || disabled ? 1 : Math.min(1, phase / .8, (interval - phase) / .8);
      // Most covers are fully opaque. Only the fading slots need style writes.
      if (opacity.current[index] === next) continue;
      opacity.current[index] = next;
      for (const ring of [foreground.current, ambience.current]) {
        const slot = ring?.children[index] as HTMLElement | undefined;
        if (slot) slot.style.opacity = String(next);
      }
    }
  };
  useLayoutEffect(() => { opacity.current = []; paint(); }, [urls, glowTarget, stopped, disabled]);
  useInspirationMotion(!stopped && !disabled && !hovered && !focused, delta => {
        const nextElapsed = elapsed.current + delta;
        let next: string[] | undefined;
        for (let index = 0; index < count; index++) {
          const offset = index * interval / count;
          if (Math.floor((nextElapsed + offset) / interval) === Math.floor((elapsed.current + offset) / interval)) continue;
          next ??= [...currentUrls.current];
          next[index] = deck.take(1)[0];
        }
        elapsed.current = nextElapsed;
        if (next) {
          currentUrls.current = next;
          setUrls(next);
        }
        paint();
  });
  return <>
    {glowTarget && createPortal(<div className="inspiration-orbit inspiration-orbit-glow" ref={ambience}>
      {urls.map((url, index) => <span key={index} className="inspiration-orbit-slot" style={{ transform: positions[index] }}>
        <InspirationGlow cover={entries.get(url)?.track.cover || ''} />
      </span>)}
    </div>, glowTarget)}
    <div className="inspiration-orbit" data-ring={row} ref={foreground}
      onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={() => setFocused(false)}
      onTouchStart={() => setHovered(true)}
      onTouchEnd={() => setHovered(false)}
      onTouchCancel={() => setHovered(false)}
      onFocusCapture={event => { if (event.target.matches(':focus-visible')) setFocused(true); }}
      onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}>
      {urls.map((url, slot) => {
        const { track, index } = entries.get(url)!;
        return <button key={slot} className={`inspiration-orbit-slot inspiration-tile${activeUrl === url ? ' current' : ''}`}
          style={{ transform: positions[slot] }} data-inspiration-url={url} tabIndex={keyboard ? 0 : -1}
          aria-label={`播放：${track.title}${track.artist ? ` · ${track.artist}` : ''}`}
          aria-current={activeUrl === url ? 'true' : undefined} disabled={disabled} onClick={() => onPlay(index)}>
          <TileCover track={track} />
          {activeUrl === url && playing && <span className="inspiration-playing playing-bars" aria-hidden="true"><i /><i /><i /></span>}
        </button>;
      })}
    </div>
  </>;
});

function readStyle() {
  try { return normalizeInspirationStyle(localStorage.getItem('kilikili:inspiration-style')); }
  catch { return normalizeInspirationStyle(null); }
}

export function InspirationView({ tracks, activeUrl, playing, disabled, onPlay, onExit, glow }: Props & { glow: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const [glowTarget, setGlowTarget] = useState<HTMLDivElement | null>(null);
  const [stopped, setStopped] = useState(false);
  const [style, setStyle] = useState(readStyle);
  const [epoch, setEpoch] = useState(0);
  const [glowCache] = useState(() => new Map<string, HTMLCanvasElement>());
  const play = useRef(onPlay);
  play.current = onPlay;
  const playTrack = useCallback((index: number) => play.current(index), []);
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [size, setSize] = useState({ width: 800, height: 480 });
  const sequence = useMemo(() => tracks.map(entry => entry.track.url).join('\n'), [tracks]);
  const geometry = inspirationGeometry(size.width, size.height, style);
  const orbits = inspirationOrbits(size.width, size.height);
  const coverSize = style === 'vortex' ? orbits.coverSize : geometry.coverSize;
  const planeStyle = style === 'vortex' ? undefined : {
    width: geometry.planeWidth, height: geometry.planeHeight,
    ...(style === 'diagonal' ? {
      top: `calc(50% + ${geometry.planeTop}px)`,
      transformOrigin: `50% ${-geometry.planeTop}px`,
      transform: `translateX(-50%) rotate(${geometry.angle}deg) perspective(${geometry.perspective}px) rotateX(${geometry.tilt}deg)`,
    } : {}),
  };
  useEffect(() => {
    try { localStorage.setItem('kilikili:inspiration-style', style); } catch { /* Optional visual preference. */ }
  }, [style]);
  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(stage.current);
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(media.matches);
    media.addEventListener('change', change);
    return () => { observer.disconnect(); media.removeEventListener('change', change); };
  }, []);

  return <InspirationGlowCache.Provider value={glowCache}><div className={`inspiration-stage inspiration-${style}`} data-style={style}
    style={{ '--cover-size': `${coverSize}px` } as React.CSSProperties}
    ref={stage} role="region" aria-label="灵感封面墙">
    {glow && <div className="inspiration-ambience" aria-hidden="true">
      <div className="inspiration-plane" style={planeStyle} ref={setGlowTarget} />
    </div>}
    <div className="inspiration-reveal" role="toolbar" aria-label="灵感模式控制">
      <OptionSelect<typeof style> className="inspiration-style" label="灵感样式" value={style}
        options={styles} disabled={disabled} showIcon onChange={setStyle} />
      <button className="icon-button" aria-label={stopped ? '继续流动' : '暂停流动'} title={stopped ? '继续流动' : '暂停流动'}
        aria-pressed={stopped} disabled={disabled || reduced} onClick={() => setStopped(value => !value)}>
        {stopped ? <Play size={16} /> : <Pause size={16} />}
      </button>
      <button className="icon-button" aria-label="换一批" title="换一批" disabled={disabled || tracks.length < 2}
        onClick={() => setEpoch(value => value + 1)}><Shuffle size={16} /></button>
      <button className="icon-button" aria-label="退出灵感模式" title="退出灵感模式 (Esc)" onClick={onExit}><X size={18} /></button>
    </div>
    <div className="inspiration-plane inspiration-foreground" style={planeStyle}>
      {style === 'vortex' ? orbits.rings.map(({ radius, count }, row) =>
        <OrbitRing key={`${sequence}-${epoch}-${row}-${size.width}-${size.height}`}
          tracks={tracks} activeUrl={activeUrl} playing={playing} disabled={disabled} onPlay={playTrack}
          row={row} radius={radius} count={count} stopped={stopped || reduced} glowTarget={glowTarget}
          keyboard={radius + coverSize < Math.min(size.width, size.height) / 2 || row === 0} />)
        : <div className="inspiration-lanes">
          {geometry.rows.map((lane, row) => <ConveyorLane key={`${sequence}-${epoch}-${row}-${style}-${size.width}-${size.height}`}
            tracks={tracks} activeUrl={activeUrl} playing={playing} disabled={disabled} onPlay={playTrack}
            row={row} coverSize={coverSize} offset={lane.offset} speed={lane.speed}
            width={geometry.length} vertical={geometry.vertical} keyboard={lane.keyboard}
            stopped={stopped || reduced} glowTarget={glowTarget} />)}
        </div>}
    </div>
  </div></InspirationGlowCache.Provider>;
}
