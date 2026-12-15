import { useEffect, useMemo, useRef } from 'react';
import { Check } from 'lucide-react';
import { createProgressResponse } from '../shared/progress-motion.mjs';
import { vinylEffects, vinylPaths, type VinylEffect } from '../shared/vinyl-effects.mjs';

const labels: Record<VinylEffect, string> = {
  off: '原版黑胶', wave: '流动声纹', bars: '律动音阶', orbit: '环绕星轨', dust: '星尘粒子', ripple: '水波涟漪',
};

function paths(effect: VinylEffect, preview: boolean) {
  return vinylPaths(effect, createProgressResponse()(preview ? [.85, .6, .75] : [0, 0, 0], 0));
}

export function VinylWaves({ effect, sourceKey, onActive, preview = false }: {
  effect: VinylEffect; sourceKey?: string; onActive?(active: boolean): void; preview?: boolean;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const initial = useMemo(() => paths(effect, preview), [effect, preview]);
  useEffect(() => {
    const element = svg.current;
    if (!element || !sourceKey || !onActive || !window.shengban?.onProgressLevels) return;
    const response = createProgressResponse();
    const layers = element.querySelectorAll('path');
    const paint = (data: string[]) => layers.forEach((layer, i) => layer.setAttribute('d', data[i]));
    let active = false;
    const observer = new ResizeObserver(([entry]) => {
      active = entry.contentRect.width > 0;
      onActive(active);
    });
    observer.observe(element);
    const off = window.shengban.onProgressLevels((key, levels) => {
      if (active && key === sourceKey) paint(vinylPaths(effect, response(levels, performance.now())));
    });
    return () => {
      observer.disconnect();
      off();
      onActive(false);
      paint(initial);
    };
  }, [sourceKey, initial, effect, onActive]);

  return <svg ref={svg} className="vinyl-waves" aria-hidden="true" viewBox="-150 -150 300 300"
      data-effect={effect} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
    {initial.map((d, i) => <path key={i} d={d} />)}
  </svg>;
}

export function VinylPicker({ effect, onChange, cover }: {
  effect: VinylEffect; onChange(effect: VinylEffect): void; cover?: string;
}) {
  return <div className="vinyl-picker" role="group" aria-label="黑胶音波">
    {vinylEffects.map(id => <button key={id} type="button" aria-pressed={effect === id} onClick={() => onChange(id)}>
      <span className="vinyl-preview" aria-hidden="true">
        {id !== 'off' && <VinylWaves effect={id} preview />}
        <span className="vinyl-mini">{cover && <img src={cover} alt="" referrerPolicy="no-referrer" />}</span>
        {effect === id && <Check size={15} strokeWidth={3} />}
      </span>
      {labels[id]}
    </button>)}
  </div>;
}
