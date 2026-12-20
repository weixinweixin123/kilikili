import { useEffect, useMemo, useRef } from 'react';
import { Check } from 'lucide-react';
import { useEventCallback } from './useEventCallback';
import { createProgressResponse, defaultMusicMotionStrength } from '../shared/progress-motion.mjs';
import { vinylEffects, vinylPaths, type VinylEffect } from '../shared/vinyl-effects.mjs';

const labels: Record<VinylEffect, string> = {
  off: '原版黑胶', wave: '流动声纹', bars: '律动音阶', orbit: '环绕星轨', dust: '星尘粒子', ripple: '水波涟漪',
};

function paths(effect: VinylEffect, preview: boolean) {
  return vinylPaths(effect, createProgressResponse()(preview ? [.85, .6, .75] : [0, 0, 0], 0, defaultMusicMotionStrength));
}

export function VinylWaves({ effect, sourceKey, onActive, strength = defaultMusicMotionStrength, preview = false }: {
  effect: VinylEffect; strength?: number; sourceKey?: string; onActive?(active: boolean): void; preview?: boolean;
}) {
  const readStrength = useEventCallback(() => strength);
  const svg = useRef<SVGSVGElement>(null);
  const initial = useMemo(() => paths(effect, preview), [effect, preview]);
  useEffect(() => {
    const element = svg.current;
    if (!element || !sourceKey || !onActive || !window.shengban?.onProgressLevels) return;
    const response = createProgressResponse();
    const layers = element.querySelectorAll('path');
    const paint = (data: string[]) => layers.forEach((layer, i) => layer.setAttribute('d', data[i]));
    let active = false;
    let stale: number | undefined;
    const reset = () => {
      window.clearTimeout(stale);
      element.style.removeProperty('opacity');
      paint(initial);
    };
    const observer = new ResizeObserver(([entry]) => {
      active = entry.contentRect.width > 0;
      if (!active) reset();
      onActive(active);
    });
    observer.observe(element);
    const off = window.shengban.onProgressLevels((key, levels) => {
      if (!active || key !== sourceKey) return;
      const frame = response(levels, performance.now(), readStrength());
      paint(vinylPaths(effect, frame));
      element.style.opacity = String(.55 + .45 * frame.light);
      window.clearTimeout(stale);
      stale = window.setTimeout(reset, 400);
    });
    return () => {
      observer.disconnect();
      off();
      onActive(false);
      reset();
    };
  }, [sourceKey, initial, effect, onActive, readStrength]);

  return <svg ref={svg} className="vinyl-waves" aria-hidden="true" viewBox="-150 -150 300 300"
      data-effect={effect} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
    {initial.map((d, i) => <path key={i} d={d} />)}
  </svg>;
}

export function VinylPicker({ effect, onChange, cover }: {
  effect: VinylEffect; onChange(effect: VinylEffect): void; cover?: string;
}) {
  return <div className="vinyl-picker" role="group" aria-label="音乐律动">
    {vinylEffects.filter(id => id !== 'off').map(id => <button key={id} type="button" title={labels[id]} aria-label={labels[id]} aria-pressed={effect === id} onClick={() => onChange(id)}>
      <span className="vinyl-preview" aria-hidden="true">
        <VinylWaves effect={id} preview />
        <span className="vinyl-mini">{cover && <img src={cover} alt="" referrerPolicy="no-referrer" />}</span>
        {effect === id && <Check size={15} strokeWidth={3} />}
      </span>
      {labels[id].slice(-2)}
    </button>)}
  </div>;
}
