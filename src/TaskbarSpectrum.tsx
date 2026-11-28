import { useEffect, useLayoutEffect, useRef } from 'react';
import type { TaskbarPopupBridge } from './types';

const barCount = 18;
const lowFrequency = 45;
const highFrequency = 10000;
let nextRequest = 0;

export function TaskbarSpectrum({ sourceKey, start, visible }: {
  sourceKey?: string;
  start: TaskbarPopupBridge['startSpectrum'];
  visible: boolean;
}) {
  const display = useRef<HTMLDivElement>(null);
  const draw = useRef<(() => void) | undefined>(undefined);

  useLayoutEffect(() => {
    if (!visible) {
      display.current?.querySelectorAll('i').forEach(bar => bar.style.removeProperty('--spectrum-level'));
      return;
    }
    draw.current?.();
    const timer = window.setInterval(() => draw.current?.(), 1000 / 30);
    return () => window.clearInterval(timer);
  }, [visible]);

  useEffect(() => {
    const key = sourceKey;
    if (!key || !display.current || !start) return;
    const bars = Array.from(display.current.querySelectorAll('i'));
    let stopped = false;
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let retry: number | undefined;
    let retryDelay = 250;
    let warmup: number | undefined;
    let requestId = 0;

    function release() {
      draw.current = undefined;
      window.clearInterval(warmup);
      stream?.getTracks().forEach(track => track.stop());
      if (context) void context.close().catch(() => {});
      stream = undefined;
      context = undefined;
      bars.forEach(bar => bar.style.removeProperty('--spectrum-level'));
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
        analyser.smoothingTimeConstant = 0.55;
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
        const boundaries = Array.from({ length: bars.length + 1 }, (_, index) =>
          Math.min(spectrum.length, Math.ceil(lowFrequency * (highFrequency / lowFrequency) ** (index / bars.length) / binSize)));
        // Prime the analyser while the popup is hidden, without updating the bars.
        let warmupReads = 0;
        warmup = window.setInterval(() => {
          analyser.getByteFrequencyData(spectrum);
          if (++warmupReads >= 20 || spectrum.some(level => level > 0)) window.clearInterval(warmup);
        }, 50);
        draw.current = () => {
          analyser.getByteFrequencyData(spectrum);
          bars.forEach((bar, index) => {
            let peak = 0;
            for (let bin = boundaries[index]; bin < Math.max(boundaries[index] + 1, boundaries[index + 1]); bin++) {
              peak = Math.max(peak, spectrum[bin] ?? 0);
            }
            bar.style.setProperty('--spectrum-level', (0.035 + 0.965 * peak / 255).toFixed(3));
          });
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
  }, [sourceKey, start]);

  return <div ref={display} className="taskbar-popup-widget taskbar-popup-visualizer" role="img" aria-label="音乐频谱">
    {Array.from({ length: barCount }, (_, index) => <i key={index} aria-hidden="true" />)}
  </div>;
}
