import { useEventCallback } from './useEventCallback';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { TaskbarPopupBridge } from './types';
import { createBandMeter, createSpectrumMotion } from '../shared/taskbar-spectrum.mjs';

let nextRequest = 0;

export function TaskbarSpectrum({ sourceKey, start, visible, publish, widget, strength }: {
  strength?: number;
  publish?: TaskbarPopupBridge['publishLevels'];
  widget: boolean;
  sourceKey?: string;
  start: TaskbarPopupBridge['startSpectrum'];
  visible: boolean;
}) {
  const readStrength = useEventCallback(() => strength);
  const sampleProgress = useRef<(() => number[]) | undefined>(undefined);
  // A hidden window can suspend animation frames. Sample only while the main
  // transport needs it and keep the popup's SVG work tied to its visibility.
  useEffect(() => {
    if (!sourceKey || !publish) return;
    const timer = window.setInterval(() => {
      const levels = sampleProgress.current?.();
      if (levels) publish(sourceKey, levels);
    }, 1000 / 30);
    return () => window.clearInterval(timer);
  }, [sourceKey, publish]);

  const display = useRef<HTMLDivElement>(null);
  const draw = useRef<((reduced: boolean) => void) | undefined>(undefined);

  useLayoutEffect(() => {
    const element = display.current!;
    element.dataset.live = 'false';
    if (!visible || !sourceKey) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0, previous = -Infinity;
    function tick(now: number) {
      if (now - previous >= (reduced.matches ? 200 : 1000 / 30) - 1) {
        draw.current?.(reduced.matches);
        previous = now;
      }
      frame = requestAnimationFrame(tick);
    }
    tick(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [visible, sourceKey]);

  useEffect(() => {
    const key = sourceKey;
    if (!key || !display.current || !start) return;
    const element = display.current;
    const paths = Array.from(element.querySelectorAll('path'));
    let stopped = false;
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let retry: number | undefined;
    let retryDelay = 250;
    let warmup: number | undefined;
    let requestId = 0;

    function release() {
      draw.current = undefined;
      sampleProgress.current = undefined;
      window.clearInterval(warmup);
      stream?.getTracks().forEach(track => track.stop());
      if (context) void context.close().catch(() => {});
      stream = undefined;
      context = undefined;
      element.dataset.live = 'false';
    }

    function reconnect() {
      release();
      if (!stopped) {
        window.clearTimeout(retry);
        retry = window.setTimeout(connect, retryDelay);
        retryDelay = Math.min(2000, retryDelay * 2);
      }
    }

    function connect() {
      requestId = ++nextRequest;
      void start(key!, requestId).then(started => {
        if (!stopped && !started) reconnect();
      }, () => { if (!stopped) reconnect(); });
    }

    async function capture() {
      try {
        const captured = await navigator.mediaDevices.getDisplayMedia({
          video: { width: 64, height: 64, frameRate: 1 },
          audio: { echoCancellation: false, autoGainControl: false, noiseSuppression: false, suppressLocalAudioPlayback: false } as MediaTrackConstraints,
        });
        captured.getVideoTracks().forEach(track => track.stop());
        if (stopped) {
          captured.getAudioTracks().forEach(track => track.stop());
          return;
        }
        stream = captured;
        const track = stream.getAudioTracks()[0];
        if (!track || track.readyState !== 'live') { reconnect(); return; }
        track.addEventListener('ended', reconnect, { once: true });

        const audio = context = new AudioContext();
        const analyser = audio.createAnalyser();
        analyser.fftSize = 4096;
        analyser.smoothingTimeConstant = 0.32;
        analyser.minDecibels = -78;
        analyser.maxDecibels = -20;
        const silence = audio.createGain();
        silence.gain.value = 0;
        audio.createMediaStreamSource(stream).connect(analyser).connect(silence).connect(audio.destination);
        await audio.resume();
        if (stopped || context !== audio) return;
        retryDelay = 250;

        const spectrum = new Uint8Array(analyser.frequencyBinCount);
        const binSize = audio.sampleRate / analyser.fftSize;
        const sample = createSpectrumMotion(binSize);
        const measure = createBandMeter(binSize);
        sampleProgress.current = () => {
          analyser.getByteFrequencyData(spectrum);
          return measure(spectrum, performance.now());
        };
        // Prime the analyser while the popup is hidden, without drawing.
        let warmupReads = 0;
        warmup = window.setInterval(() => {
          analyser.getByteFrequencyData(spectrum);
          if (++warmupReads >= 20 || spectrum.some(level => level > 0)) window.clearInterval(warmup);
        }, 50);
        draw.current = reduced => {
          analyser.getByteFrequencyData(spectrum);
          const curves = sample(spectrum, performance.now(), reduced, readStrength());
          const live = String(Boolean(curves));
          if (element.dataset.live !== live) element.dataset.live = live;
          if (curves) paths.forEach((path, i) => path.setAttribute('d', curves[i]));
        };
      } catch {
        if (!stopped) reconnect();
      }
    }

    function onCapture(event: Event) {
      if ((event as CustomEvent<number>).detail !== requestId) return;
      event.preventDefault();
      void capture();
    }

    window.addEventListener('kilikili:spectrum', onCapture);
    connect();
    return () => {
      stopped = true;
      window.removeEventListener('kilikili:spectrum', onCapture);
      window.clearTimeout(retry);
      release();
    };
  }, [sourceKey, start, readStrength]);

  return <div ref={display} style={widget ? undefined : { display: 'none' }} className="taskbar-popup-widget taskbar-popup-visualizer" role="img" aria-label="音乐频谱">
    <svg viewBox="0 0 480 100" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="spectrum-gradient" gradientUnits="userSpaceOnUse" x1="0" x2="480">
          <stop stopColor="var(--wave-start)" />
          <stop offset=".5" stopColor="var(--pink)" />
          <stop offset="1" stopColor="var(--wave-end)" />
        </linearGradient>
      </defs>
      {[0, 1, 2].map(index => <g key={index}>
        <path id={'spectrum-' + index} vectorEffect="non-scaling-stroke" />
        <use href={'#spectrum-' + index} transform="translate(0 12) scale(1 .76)" />
        <use href={'#spectrum-' + index} transform="translate(0 23) scale(1 .54)" />
      </g>)}
    </svg>
  </div>;
}
