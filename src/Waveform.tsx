import { useEffect, useRef } from 'react';
import type { KaraokeAudio } from './audio';

export function Waveform({ engine, active }: { engine: KaraokeAudio; active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    let frame = 0;
    let samples = new Uint8Array(512);
    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (engine.analyser) {
        if (samples.length !== engine.analyser.frequencyBinCount) samples = new Uint8Array(engine.analyser.frequencyBinCount);
        engine.analyser.getByteFrequencyData(samples as Uint8Array<ArrayBuffer>);
      }
      const bars = 48;
      const step = width / bars;
      for (let i = 0; i < bars; i++) {
        const value = active ? (samples[Math.floor(i * 3)] || 0) / 255 : 0;
        const barHeight = Math.max(3, value * height * 0.9);
        ctx.fillStyle = active && value > 0.05 ? '#a5e2ce' : '#424c48';
        ctx.beginPath();
        ctx.roundRect(i * step, (height - barHeight) / 2, Math.max(2, step - 3), barHeight, 2);
        ctx.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [engine, active]);
  return <canvas ref={ref} className="waveform" aria-label={active ? '实时伴奏频谱' : '音频未播放'} />;
}
