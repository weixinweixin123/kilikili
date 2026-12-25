import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { activeLyricIndex } from '../shared/lyrics.mjs';
import { defaultDesktopLyricsColor, defaultDesktopLyricsLines, defaultDesktopLyricsLocked, defaultDesktopLyricsOpacity,
  normalizeDesktopLyricsColor, normalizeDesktopLyricsLines, normalizeDesktopLyricsOpacity, normalizeDesktopLyricsScale } from '../shared/desktop-lyrics.mjs';
import { normalizeLyricAppearance } from '../shared/lyric-appearance.mjs';
import { normalizeLyricDisplay, normalizeLyricLayout, type LyricStyle } from '../shared/lyric-display.mjs';
import { normalizeAccent } from '../shared/accent.mjs';
import { fontStack } from '../shared/fonts.mjs';
import type { DesktopLyricsBounds, DesktopLyricsConfig, DesktopLyricsState } from './types';
import './lyrics.css';
import './desktop-lyrics.css';

const emptyState: DesktopLyricsState = {
  available: false, playing: false, title: '', artist: '', cover: '', time: 0, duration: 0,
  scale: 1.2, lines: [], plain: '',
};

const emptyConfig: DesktopLyricsConfig = {
  theme: 'light', accent: 'bilibili', lyricLayout: 'standard',
  lyricAppearance: normalizeLyricAppearance(null), fontFamily: '', fontScale: 1, fontWeight: 400,
  lyricFont: {}, desktopLyricsLocked: defaultDesktopLyricsLocked, desktopLyricsLines: defaultDesktopLyricsLines,
  desktopLyricsColor: defaultDesktopLyricsColor, desktopLyricsOpacity: defaultDesktopLyricsOpacity,
  scale: 1.2, bounds: { x: 0, y: 0, width: 900, height: 228 },
};

function readDisplay() {
  try { return normalizeLyricDisplay(JSON.parse(localStorage.getItem('kilikili:lyric-display') || 'null')); }
  catch { return normalizeLyricDisplay(null); }
}

function normalizeState(value: DesktopLyricsState | null | undefined): DesktopLyricsState {
  if (!value || typeof value !== 'object') return emptyState;
  return {
    available: value.available === true,
    playing: value.playing === true,
    title: typeof value.title === 'string' ? value.title : '',
    artist: typeof value.artist === 'string' ? value.artist : '',
    cover: typeof value.cover === 'string' ? value.cover : '',
    time: typeof value.time === 'number' && Number.isFinite(value.time) ? Math.max(0, value.time) : 0,
    duration: typeof value.duration === 'number' && Number.isFinite(value.duration) ? Math.max(0, value.duration) : 0,
    scale: normalizeDesktopLyricsScale(value.scale),
    lines: Array.isArray(value.lines) ? value.lines.filter(line => line && Number.isFinite(line.time) && typeof line.text === 'string') : [],
    plain: typeof value.plain === 'string' ? value.plain : '',
  };
}

function normalizeBounds(value: unknown): DesktopLyricsBounds {
  const bounds = value && typeof value === 'object' ? value as Partial<DesktopLyricsBounds> : {};
  const finite = (item: unknown, fallback: number) => typeof item === 'number' && Number.isFinite(item) ? Math.round(item) : fallback;
  return { x: finite(bounds.x, 0), y: finite(bounds.y, 0), width: Math.max(320, finite(bounds.width, 900)), height: Math.max(96, finite(bounds.height, 228)) };
}

function normalizeConfig(value: DesktopLyricsConfig | null | undefined): DesktopLyricsConfig {
  if (!value || typeof value !== 'object') return emptyConfig;
  const lyricFont = value.lyricFont && typeof value.lyricFont === 'object' ? value.lyricFont : {};
  return {
    theme: value.theme === 'dark' ? 'dark' : 'light',
    accent: normalizeAccent(value.accent),
    lyricLayout: normalizeLyricLayout(value.lyricLayout),
    lyricAppearance: normalizeLyricAppearance(value.lyricAppearance),
    fontFamily: typeof value.fontFamily === 'string' ? value.fontFamily : '',
    fontScale: typeof value.fontScale === 'number' && Number.isFinite(value.fontScale) ? Math.max(.8, Math.min(1.3, value.fontScale)) : 1,
    fontWeight: Number.isInteger(value.fontWeight) ? Math.max(300, Math.min(800, value.fontWeight)) : 400,
    lyricFont: {
      ...(typeof lyricFont.family === 'string' ? { family: lyricFont.family } : {}),
      ...(typeof lyricFont.scale === 'number' && Number.isFinite(lyricFont.scale) ? { scale: Math.max(.8, Math.min(1.3, lyricFont.scale)) } : {}),
      ...(Number.isInteger(lyricFont.weight) ? { weight: Math.max(300, Math.min(800, Number(lyricFont.weight))) } : {}),
    },
    desktopLyricsLocked: value.desktopLyricsLocked !== false,
    desktopLyricsLines: normalizeDesktopLyricsLines(value.desktopLyricsLines),
    desktopLyricsColor: normalizeDesktopLyricsColor(value.desktopLyricsColor),
    desktopLyricsOpacity: normalizeDesktopLyricsOpacity(value.desktopLyricsOpacity),
    scale: normalizeDesktopLyricsScale(value.scale),
    bounds: normalizeBounds(value.bounds),
  };
}

type ResizeMode = 'move' | 'top' | 'right' | 'bottom' | 'left' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
interface Interaction { mode: ResizeMode; pointerId: number; screenX: number; screenY: number; bounds: DesktopLyricsBounds; }

export function DesktopLyrics() {
  const bridge = window.kilikiliDesktopLyrics;
  const [state, setState] = useState<DesktopLyricsState>(emptyState);
  const [config, setConfig] = useState<DesktopLyricsConfig>(emptyConfig);
  const [display, setDisplay] = useState(readDisplay);
  const interaction = useRef<Interaction | null>(null);
  const pendingBounds = useRef<DesktopLyricsBounds | null>(null);
  const boundsFrame = useRef<number | undefined>(undefined);
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!bridge) return;
    document.documentElement.dataset.desktopLyrics = 'true';
    document.documentElement.dataset.theme = bridge.initialTheme;
    document.documentElement.dataset.accent = 'bilibili';
    const offState = bridge.onState(value => setState(normalizeState(value)));
    const offConfig = bridge.onConfig(value => setConfig(normalizeConfig(value)));
    const offTime = bridge.onTime(time => {
      if (typeof time === 'number' && Number.isFinite(time)) setState(current => ({ ...current, time: Math.max(0, time) }));
    });
    const onStorage = (event: StorageEvent) => { if (event.key === 'kilikili:lyric-display') setDisplay(readDisplay()); };
    window.addEventListener('storage', onStorage);
    return () => { offState(); offConfig(); offTime(); window.removeEventListener('storage', onStorage); };
  }, [bridge]);

  useEffect(() => {
    document.documentElement.dataset.theme = config.theme;
    document.documentElement.dataset.accent = config.accent;
  }, [config.theme, config.accent]);

  const current = useMemo(() => activeLyricIndex(state.lines, state.time), [state.lines, state.time]);
  const visible = useMemo(() => {
    if (!state.lines.length) return [];
    const anchor = current >= 0 ? current : 0;
    const count = config.desktopLyricsLines === 'one' ? 1 : config.desktopLyricsLines === 'two' ? 2 : 6;
    const start = Math.max(0, Math.min(anchor - (count === 1 ? 0 : count === 2 ? 1 : 2), state.lines.length - count));
    return state.lines.slice(start, Math.min(state.lines.length, start + count))
      .map((line, offset) => ({ line, index: start + offset }));
  }, [state.lines, current, config.desktopLyricsLines]);
  const activeStyle: LyricStyle = config.lyricAppearance.style ?? display.style;
  const backgroundImage = activeStyle === 'custom' ? config.lyricAppearance.image
    : activeStyle === 'immersive' ? state.cover : '';
  const show = state.available && (visible.length > 0 || state.plain.trim());
  const lyricFamily = config.lyricFont.family || config.fontFamily;
  const lyricScale = config.lyricFont.scale ?? config.fontScale;
  const lyricWeight = config.lyricFont.weight ?? config.fontWeight;
  const style = {
    '--desktop-lyrics-scale': config.scale,
    '--desktop-lyrics-color': config.desktopLyricsColor,
    '--desktop-lyrics-opacity': config.desktopLyricsOpacity / 100,
    '--lyric-size': `calc(${display.size}px * ${lyricScale})`,
    '--lyric-background-blur': `${config.lyricAppearance.blur}px`,
    '--lyric-background-brightness': `${config.lyricAppearance.brightness}%`,
    '--lyric-background-shade': config.lyricAppearance.shade / 100,
    '--app-font-family': fontStack(lyricFamily),
    '--font-scale': lyricScale,
    '--weight-shift': lyricWeight - 400,
    '--font-stroke': `${Math.max(0, lyricWeight - 400) / 1600}px`,
  } as CSSProperties;

  function sendBounds(next: DesktopLyricsBounds, immediate = false) {
    if (!bridge) return;
    pendingBounds.current = next;
    if (immediate) {
      pendingBounds.current = null;
      void bridge.setBounds(next);
      return;
    }
    if (boundsFrame.current !== undefined) return;
    boundsFrame.current = requestAnimationFrame(() => {
      boundsFrame.current = undefined;
      const value = pendingBounds.current;
      pendingBounds.current = null;
      if (value) void bridge.setBounds(value);
    });
  }

  function boundsForInteraction(event: ReactPointerEvent<HTMLElement>, interactionState: Interaction): DesktopLyricsBounds {
    const dx = event.screenX - interactionState.screenX;
    const dy = event.screenY - interactionState.screenY;
    const start = interactionState.bounds;
    let { x, y, width, height } = start;
    if (interactionState.mode.includes('left')) { x += dx; width -= dx; }
    if (interactionState.mode.includes('right')) width += dx;
    if (interactionState.mode.includes('top')) { y += dy; height -= dy; }
    if (interactionState.mode.includes('bottom')) height += dy;
    if (interactionState.mode === 'move') { x += dx; y += dy; }
    if (interactionState.mode !== 'move') {
      if (width < 320) { if (interactionState.mode.includes('left')) x = start.x + start.width - 320; width = 320; }
      if (height < 96) { if (interactionState.mode.includes('top')) y = start.y + start.height - 96; height = 96; }
    }
    return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
  }

  function beginInteraction(event: ReactPointerEvent<HTMLElement>) {
    if (config.desktopLyricsLocked || event.button !== 0 || !config.bounds.width) return;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-resize]') : null;
    const mode = (target?.dataset.resize || 'move') as ResizeMode;
    interaction.current = { mode, pointerId: event.pointerId, screenX: event.screenX, screenY: event.screenY, bounds: config.bounds };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function moveInteraction(event: ReactPointerEvent<HTMLElement>) {
    const active = interaction.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault();
    sendBounds(boundsForInteraction(event, active));
  }

  function finishInteraction(event: ReactPointerEvent<HTMLElement>) {
    const active = interaction.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const next = boundsForInteraction(event, active);
    interaction.current = null;
    sendBounds(next, true);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  return <main ref={root} className="desktop-lyrics-root desktop-lyrics-page lyrics-page" data-style={activeStyle}
    data-layout={config.lyricLayout} data-lines={config.desktopLyricsLines} data-locked={config.desktopLyricsLocked ? 'true' : 'false'}
    data-playing={state.playing} data-visible={show ? 'true' : 'false'}
    data-interacting={interaction.current ? 'true' : undefined} style={style}
    onPointerDown={beginInteraction} onPointerMove={moveInteraction} onPointerUp={finishInteraction} onPointerCancel={finishInteraction}>
    {backgroundImage && <div className="desktop-lyrics-background lyric-background" aria-hidden="true"><img src={backgroundImage} alt="" /></div>}
    {show && <div className="desktop-lyrics-viewport lyrics-viewport">
      <div className="desktop-lyrics-scroll-frame lyrics-scroll-frame">
        <div className="desktop-lyrics-scroll lyrics-scroll" data-layout={config.lyricLayout} data-alignment={display.alignment}>
          {visible.length > 0 ? <div className="lyrics-lines">
            {visible.map(({ line, index }) => {
              const reading = display.romanized && line.romanized !== line.text ? line.romanized : '';
              const translated = display.translation && line.translation !== line.text ? line.translation : '';
              return <div key={`${line.time}:${index}`} className={`lyric-line desktop-lyrics-line ${index === current ? 'current' : ''}`} aria-current={index === current ? 'true' : undefined}>
                <span className="lyric-text"><span className="lyric-original">{line.text || '· · ·'}</span>
                  {(reading || translated) && <span className="lyric-secondary">
                    {reading && <small className="lyric-romanized">{reading}</small>}
                    {translated && <small>{translated}</small>}
                  </span>}
                </span>
              </div>;
            })}
          </div> : <div className="lyrics-plain desktop-lyrics-plain">{state.plain}</div>}
        </div>
      </div>
    </div>}
    {(['top-left', 'top', 'top-right', 'right', 'bottom-right', 'bottom', 'bottom-left', 'left'] as const).map(mode =>
      <span key={mode} className={`desktop-lyrics-resize desktop-lyrics-resize-${mode}`} data-resize={mode} aria-hidden="true" />)}
  </main>;
}
