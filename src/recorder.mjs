export const MAX_RECORDING_BYTES = 120 * 1024 * 1024;
export const MAX_RECORDING_SECONDS = 10 * 60;

export class SingingRecorder {
  /** @param {{ devices?: MediaDevices, Recorder?: typeof MediaRecorder, now?: () => number }} dependencies */
  constructor(dependencies = {}) {
    this.devices = dependencies.devices;
    this.Recorder = dependencies.Recorder;
    this.now = dependencies.now || (() => performance.now());
    /** @type {'idle' | 'preparing' | 'recording' | 'paused' | 'stopping'} */
    this.status = 'idle';
    /** @type {() => void} */
    this.onChange = () => {};
    /** @type {(tracks: { microphone: Blob, backing?: Blob }, seconds: number) => void} */
    this.onResult = () => {};
    /** @type {(message: string) => void} */
    this.onError = () => {};
    this.version = 0;
    this.accumulated = 0;
    this.started = 0;
    /** @type {MediaStream | undefined} */
    this.microphone = undefined;
    /** @type {MediaRecorder | undefined} */
    this.recorder = undefined;
    /** @type {MediaRecorder | undefined} */
    this.backingRecorder = undefined;
    /** @type {MediaStreamAudioDestinationNode | undefined} */
    this.destination = undefined;
    /** @type {MediaStreamAudioDestinationNode | undefined} */
    this.backingDestination = undefined;
    /** @type {AudioNode | undefined} */
    this.backing = undefined;
    /** @type {MediaStreamAudioSourceNode | undefined} */
    this.micSource = undefined;
    /** @type {AnalyserNode | undefined} */
    this.analyser = undefined;
    /** @type {Promise<void> | undefined} */
    this.stopping = undefined;
  }

  get elapsed() {
    return this.accumulated + (this.status === 'recording' ? (this.now() - this.started) / 1000 : 0);
  }

  /** @param {{ context: AudioContext, microphoneId?: string, backing?: AudioNode }} options */
  async start({ context, microphoneId = '', backing }) {
    if (this.status !== 'idle') throw new Error('录音尚未结束');
    const id = ++this.version;
    this.status = 'preparing';
    this.accumulated = 0;
    this.onChange();
    try {
      const Recorder = this.Recorder || MediaRecorder;
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm'].find(type => Recorder.isTypeSupported(type));
      if (!mimeType) throw new Error('当前环境不支持 WebM 音频录制');
      const stream = await (this.devices || navigator.mediaDevices).getUserMedia({
        video: false,
        audio: {
          ...(microphoneId ? { deviceId: { exact: microphoneId } } : {}),
          echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        },
      });
      if (id !== this.version) { stream.getTracks().forEach(track => track.stop()); return; }
      this.microphone = stream;
      if (!stream.getAudioTracks().length) throw new Error('未收到麦克风音频');
      await context.resume();
      if (id !== this.version) return;
      this.destination = context.createMediaStreamDestination();
      this.micSource = context.createMediaStreamSource(stream);
      this.analyser = context.createAnalyser();
      this.analyser.fftSize = 256;
      // Microphone goes to the recording destination only, never to speakers.
      this.micSource.connect(this.analyser);
      this.analyser.connect(this.destination);
      this.backing = backing;
      if (backing) {
        this.backingDestination = context.createMediaStreamDestination();
        backing.connect(this.backingDestination);
      }
      const entries = [
        { key: 'microphone', destination: this.destination },
        ...(this.backingDestination ? [{ key: 'backing', destination: this.backingDestination }] : []),
      ].map(entry => ({ ...entry, recorder: new Recorder(entry.destination.stream, { mimeType, audioBitsPerSecond: 192000 }), chunks: /** @type {Blob[]} */ ([]) }));
      this.recorder = entries[0].recorder;
      this.backingRecorder = entries[1]?.recorder;
      let size = 0;
      this.stopping = new Promise(resolve => {
        let remaining = entries.length;
        for (const entry of entries) entry.recorder.onstop = () => {
          if (--remaining) return;
          const seconds = this.elapsed;
          const tracks = Object.fromEntries(entries.map(item => [item.key, new Blob(item.chunks, { type: item.recorder.mimeType || mimeType })]));
          this.release();
          this.status = 'idle';
          this.recorder = this.backingRecorder = undefined;
          if (tracks.microphone.size && size <= MAX_RECORDING_BYTES) this.onResult(/** @type {{microphone: Blob, backing?: Blob}} */ (tracks), seconds);
          else this.onError(size ? '录音过大或不完整，无法保存' : '录音为空，请检查麦克风后重试');
          this.onChange();
          resolve();
        };
      });
      for (const entry of entries) {
        entry.recorder.ondataavailable = (event) => {
          if (!event.data.size) return;
          entry.chunks.push(event.data);
          size += event.data.size;
          if (this.status !== 'stopping' && (size >= MAX_RECORDING_BYTES - 1024 * 1024 || this.elapsed >= MAX_RECORDING_SECONDS)) {
            this.onError('已达到单次录音上限，录音已结束，请保存');
            void this.stop();
          }
        };
        entry.recorder.onerror = () => {
          this.onError('录音设备发生错误，正在保留已录制的部分');
          void this.stop();
        };
      }
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => {
        if (this.recorder !== entries[0].recorder) return;
        this.onError('麦克风已断开，录音已结束');
        void this.stop();
      }, { once: true });
      for (const entry of entries) entry.recorder.start(1000);
      this.started = this.now();
      this.status = 'recording';
      this.onChange();
    } catch (error) {
      if (id === this.version) {
        this.release();
        for (const recorder of [this.recorder, this.backingRecorder]) {
          if (!recorder) continue;
          recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
          if (recorder.state !== 'inactive') recorder.stop();
        }
        this.recorder = this.backingRecorder = undefined;
        this.stopping = undefined;
        this.status = 'idle';
        this.onChange();
        throw error;
      }
    }
  }

  pause() {
    if (this.status !== 'recording') return;
    for (const recorder of [this.recorder, this.backingRecorder]) recorder?.pause();
    this.accumulated = this.elapsed;
    this.status = 'paused';
    this.onChange();
  }

  resume() {
    if (this.status !== 'paused') return;
    for (const recorder of [this.recorder, this.backingRecorder]) recorder?.resume();
    this.started = this.now();
    this.status = 'recording';
    this.onChange();
  }

  async stop() {
    if (this.status === 'preparing') {
      this.version++;
      this.release();
      this.status = 'idle';
      this.onChange();
      return;
    }
    if (this.status === 'stopping') return this.stopping;
    if (this.status === 'idle') return;
    this.accumulated = this.elapsed;
    this.status = 'stopping';
    this.onChange();
    for (const recorder of [this.recorder, this.backingRecorder]) {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    }
    return this.stopping;
  }

  release() {
    if (this.backing && this.backingDestination) {
      try { this.backing.disconnect(this.backingDestination); } catch { /* Backing may have ended. */ }
    }
    for (const node of [this.micSource, this.analyser]) node?.disconnect();
    this.microphone?.getTracks().forEach(track => track.stop());
    this.destination?.stream.getTracks().forEach(track => track.stop());
    this.backingDestination?.stream.getTracks().forEach(track => track.stop());
    this.microphone = this.destination = this.micSource = this.backingDestination = undefined;
    this.backing = this.analyser = undefined;
  }
}
