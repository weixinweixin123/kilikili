import { SoundTouchNode } from '@soundtouchjs/audio-worklet';
import processorUrl from './audio-processor.mjs?worker&url';

export class KaraokeAudio {
  context?: AudioContext;
  processor?: SoundTouchNode;
  gain?: GainNode;
  private source?: MediaStreamAudioSourceNode;
  private stream?: MediaStream;
  private pitch = 0;
  private volume = 0.75;
  onError?: (message: string) => void;

  async ready() {
    if (this.context) return;
    const context = new AudioContext({ latencyHint: 'playback' });
    try {
      await SoundTouchNode.register(context, processorUrl);
      this.context = context;
      this.gain = context.createGain();
      this.gain.gain.value = this.volume;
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

  stop() {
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
