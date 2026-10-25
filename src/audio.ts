import { SoundTouchNode } from '@soundtouchjs/audio-worklet';
import processorUrl from '@soundtouchjs/audio-worklet/processor?url';

export class KaraokeAudio {
  context?: AudioContext;
  analyser?: AnalyserNode;
  processor?: SoundTouchNode;
  gain?: GainNode;
  private source?: AudioBufferSourceNode | MediaStreamAudioSourceNode;
  private stream?: MediaStream;
  private demo?: AudioBuffer;
  private started = 0;
  private offset = 0;
  private demoPlaying = false;
  private pitch = 0;
  private volume = 0.75;
  onStop?: () => void;
  onError?: (message: string) => void;

  async ready() {
    if (this.context) return;
    const context = new AudioContext({ latencyHint: 'playback' });
    try {
      await SoundTouchNode.register(context, processorUrl);
      this.context = context;
      this.gain = context.createGain();
      this.gain.gain.value = this.volume;
      this.analyser = context.createAnalyser();
      this.analyser.fftSize = 1024;
      this.gain.connect(this.analyser);
      this.analyser.connect(context.destination);
    } catch (error) {
      await context.close();
      throw error;
    }
  }

  private newProcessor() {
    this.processor?.disconnect();
    this.processor?.port.close();
    this.processor = new SoundTouchNode({ context: this.context! });
    this.processor.pitchSemitones.value = this.pitch;
    this.processor.connect(this.gain!);
    this.processor.onprocessorerror = () => {
      this.stop();
      this.onError?.('音频处理器已停止，已恢复 B站原声，请重新连接');
    };
  }

  setPitch(value: number) {
    this.pitch = Math.round(Math.max(-12, Math.min(12, value)));
    if (this.processor) this.processor.pitchSemitones.value = this.pitch;
  }

  setVolume(value: number) {
    this.volume = Math.max(0, Math.min(1, value));
    this.gain?.gain.setTargetAtTime(this.volume, this.context!.currentTime, 0.025);
  }

  setRate(value: number) {
    if (this.processor) this.processor.playbackRate.value = value;
  }

  async capture() {
    this.stop();
    await this.ready();
    await this.context!.resume();
    await window.shengban!.armCapture();
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 1, width: 320, height: 180 },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (!stream.getAudioTracks().length) throw new Error('未收到 B站音频，请确认视频正在播放后重试');
      this.stream = stream;
      this.newProcessor();
      this.source = this.context!.createMediaStreamSource(stream);
      this.source.connect(this.processor!);
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => {
        this.stop();
        this.onError?.('B站音频接入已结束，已恢复原声');
      }, { once: true });
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      this.stop();
      throw error;
    } finally {
      await window.shengban!.disarmCapture();
    }
  }

  async playDemo(from = this.offset) {
    this.stop();
    await this.ready();
    await this.context!.resume();
    if (!this.demo) this.demo = createDemo(this.context!);
    this.newProcessor();
    const source = this.context!.createBufferSource();
    source.buffer = this.demo;
    source.connect(this.processor!);
    this.offset = Math.min(Math.max(0, from), 63.99);
    this.started = this.context!.currentTime;
    this.demoPlaying = true;
    this.source = source;
    source.onended = () => {
      if (this.source === source && this.demoPlaying) {
        this.offset = 64;
        this.demoPlaying = false;
        this.onStop?.();
      }
    };
    source.start(0, this.offset);
  }

  get time() {
    return Math.min(64, this.demoPlaying ? this.offset + this.context!.currentTime - this.started : this.offset);
  }

  pauseDemo() {
    this.offset = this.time;
    this.stop();
  }

  seekDemo(time: number) {
    this.offset = Math.min(64, Math.max(0, time));
  }

  stop() {
    this.demoPlaying = false;
    if (this.source instanceof AudioBufferSourceNode) {
      this.source.onended = null;
      try { this.source.stop(); } catch { /* The buffer may already have finished. */ }
    }
    this.source?.disconnect();
    this.source = undefined;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    this.processor?.disconnect();
    this.processor?.port.close();
    this.processor = undefined;
  }

  async dispose() { this.stop(); await this.context?.close(); }
}

function createDemo(context: AudioContext) {
  const sampleRate = context.sampleRate;
  const buffer = context.createBuffer(2, sampleRate * 64, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const chords = [[48, 52, 55, 59], [45, 48, 52, 55], [41, 45, 48, 52], [43, 47, 50, 55]];
  const melody = [72, 76, 79, 76, 74, 72, 69, 67, 65, 69, 72, 76, 74, 71, 67, 71];
  const tone = (midi: number, start: number, duration: number, gain: number, pan: number) => {
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    for (let i = 0, n = Math.min(Math.floor(duration * sampleRate), left.length - Math.floor(start * sampleRate)); i < n; i++) {
      const t = i / sampleRate;
      const envelope = Math.min(1, t / 0.012) * Math.exp(-t * 2.8 / duration) * Math.min(1, (duration - t) / 0.06);
      const wave = Math.sin(2 * Math.PI * frequency * t) + 0.22 * Math.sin(4 * Math.PI * frequency * t);
      const index = Math.floor(start * sampleRate) + i;
      left[index] += wave * envelope * gain * (1 - pan * 0.3);
      right[index] += wave * envelope * gain * (1 + pan * 0.3);
    }
  };
  for (let beat = 0; beat < 128; beat++) {
    const chord = chords[Math.floor(beat / 8) % chords.length];
    tone(chord[beat % 4] + 12, beat * 0.5, 1.2, 0.065, beat % 2 ? -0.5 : 0.5);
    if (beat % 4 === 0) tone(chord[0] - 12, beat * 0.5, 1.8, 0.09, 0);
    if (beat % 2 === 0) tone(melody[Math.floor(beat / 2) % melody.length], beat * 0.5, 0.85, 0.065, 0.1);
  }
  return buffer;
}
