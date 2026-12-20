import { useEventCallback } from './useEventCallback';
import { useEffect, useId, useRef, type CSSProperties } from 'react';
import { createProgressResponse } from '../shared/progress-motion.mjs';
import type { ProgressMotion } from '../shared/progress-motion.mjs';
import './progress-line.css';

export const motionLabels: Record<ProgressMotion, string> = {
  off: '静态', shine: '流光', pulse: '呼吸', wave: '波浪', aurora: '极光',
};

export function ProgressLine({ motion, progress, spectrumKey, strength }: {
  strength?: number; motion: ProgressMotion; progress: number; spectrumKey?: string;
}) {
  const readStrength = useEventCallback(() => strength);
  const fill = useRef<HTMLSpanElement>(null);
  const patternId = useId();
  const live = Boolean(spectrumKey) && (motion === 'wave' || motion === 'aurora');
  useEffect(() => {
    const bar = fill.current;
    if (!bar || !live) return;
    const response = createProgressResponse();
    const path = bar.querySelector('path');
    const pattern = bar.querySelector('pattern');
    let last = 0;
    const paint = (levels: number[]) => {
      const frame = response(levels, performance.now(), readStrength());
      if (path && pattern) {
        const a = frame.amplitude, b = frame.detail;
        const points = [];
        for (let i = 0; i <= 48; i++) {
          const t = i * Math.PI / 24;
          const y = 8 + Math.sin(t) * a + Math.sin(t * 3) * b;
          points.push(i + ',' + y.toFixed(2));
        }
        path.setAttribute('d', 'M' + points.join(' '));
        pattern.setAttribute('patternTransform', 'translate(' + (frame.distance % 48) + ' 0)');
      } else {
        bar.style.setProperty('--drift', (frame.distance * 2 % 380) + 'px');
        bar.style.setProperty('--violet', frame.violet * 100 + '%');
        bar.style.setProperty('--cyan', frame.cyan * 100 + '%');
        bar.style.setProperty('--light', String(frame.light));
      }
    };
    const off = window.shengban?.onProgressLevels?.((key, levels) => {
      if (key !== spectrumKey) return;
      last = performance.now();
      paint(levels);
    });
    const timer = window.setInterval(() => {
      if (last && performance.now() - last > 400) {
        last = 0;
        paint([0, 0, 0]);
      }
    }, 250);
    return () => { off?.(); window.clearInterval(timer); };
  }, [live, motion, spectrumKey, readStrength]);
  return <span className="progress-line" data-motion={motion} data-reactive={live || undefined} aria-hidden="true"
    style={{ '--progress': progress + '%' } as CSSProperties}>
    <span ref={fill} key={motion}>
      {live && motion === 'wave' && <svg width="100%" height="16">
        <defs><pattern id={patternId} width="48" height="16" patternUnits="userSpaceOnUse">
          <path d="M0 8H48" stroke="var(--pink)" strokeWidth="2.5" strokeLinejoin="round" fill="none" />
        </pattern></defs>
        <rect width="100%" height="16" fill={'url(#' + patternId + ')'} />
      </svg>}
    </span>
  </span>;
}
