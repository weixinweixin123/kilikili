import { SoundTouchNode } from '@soundtouchjs/audio-worklet';
import processorUrl from './audio-processor.mjs?worker&url';
import loudnessUrl from './loudness-processor.mjs?worker&url';
import { createEqualizer, normalizeEqualizer, type EqualizerSettings } from '../shared/equalizer.mjs';

export class KaraokeAudio {
  context?: AudioContext;
  processor?: SoundTouchNode;
  gain?: GainNode;
  private leveler?: AudioWorkletNode;
  private equalizer?: ReturnType<typeof createEqualizer>;
  private equalizerSettings = normalizeEqualizer(null);
  private source?: MediaStreamAudioSourceNode;
  private stream?: MediaStream;
  private captureTask?: Promise<void>;
  private readyTask?: Promise<void>;
  private version = 0;
  private leveling = false;
  private pitch = 0;
  private volume = 0.75;
  onError?: (message: string) => void;
  onConnectionChange?: (connected: boolean) => void;
  get connected() { return Boolean(this.source); }

  async ready() {
    if (this.context) return;
    if (this.readyTask) return this.readyTask;
    this.readyTask = this.initialize();
    try { await this.readyTask; }
    finally { this.readyTask = undefined; }
  }

  private async initialize() {
    const context = new AudioContext({ latencyHint: 'playback' });
    try {
      await SoundTouchNode.register(context, processorUrl);
      await context.audioWorklet.addModule(loudnessUrl);
      this.context = context;
      this.gain = context.createGain();
      this.gain.gain.value = this.volume;
      this.equalizer = createEqualizer(context);
      this.equalizer.apply(this.equalizerSettings);
      this.equalizer.output.connect(this.gain);
      this.gain.connect(context.destination);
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
    this.leveler = new AudioWorkletNode(this.context!, 'kilikili-loudness', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      parameterData: { enabled: this.leveling ? 1 : 0 },
    });
    this.processor.connect(this.leveler);
    this.leveler.connect(this.equalizer!.input);
    this.processor.onprocessorerror = () => {
      this.stop();
      this.onError?.('音频处理器已停止，已恢复 B站原声，请重新连接');
    };
    this.leveler.onprocessorerror = this.processor.onprocessorerror;
  }

  setLeveling(enabled: boolean) {
    this.leveling = enabled;
    this.leveler?.parameters.get('enabled')?.setValueAtTime(enabled ? 1 : 0, this.context!.currentTime);
  }

  setEqualizer(settings: EqualizerSettings) {
    this.equalizerSettings = settings;
    this.equalizer?.apply(settings);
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
    if (this.captureTask) {
      try { await this.captureTask; }
      catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) throw error; }
    }
    if (this.connected) return;
    const version = ++this.version;
    const task = this.connect(version);
    this.captureTask = task;
    try { await task; }
    finally { if (this.captureTask === task) this.captureTask = undefined; }
  }

  private async connect(version: number) {
    const check = () => { if (version !== this.version) throw new DOMException('音源已切换', 'AbortError'); };
    await this.ready();
    check();
    await this.context!.resume();
    check();
    await window.shengban!.armCapture();
    let stream: MediaStream | undefined;
    try {
      check();
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 1, width: 320, height: 180 },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      check();
      if (!stream.getAudioTracks().length) throw new Error('未收到 B站音频，请确认视频正在播放后重试');
      this.stream = stream;
      this.newProcessor();
      this.source = this.context!.createMediaStreamSource(stream);
      this.source.connect(this.processor!);
      this.onConnectionChange?.(true);
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => {
        if (this.stream !== stream) return;
        this.stop();
        this.onError?.('B站音频接入已结束，已恢复原声');
      }, { once: true });
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (version === this.version) this.stop();
      throw error;
    } finally {
      await window.shengban!.disarmCapture();
    }
  }

  stop() {
    this.version++;
    this.source?.disconnect();
    this.source = undefined;
    const stream = this.stream;
    this.stream = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    this.processor?.disconnect();
    this.processor?.port.close();
    this.processor = undefined;
    this.leveler?.disconnect();
    this.leveler?.port.close();
    this.leveler = undefined;
    this.onConnectionChange?.(false);
  }

  async dispose() { this.stop(); await this.context?.close(); }
}
