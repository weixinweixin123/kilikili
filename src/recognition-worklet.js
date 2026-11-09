class RecognitionProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(64000);
    this.count = 0;
    this.phase = 0;
    this.sum = 0;
    this.weight = 0;
  }
  process(inputs) {
    const channels = inputs[0];
    if (!channels?.length || this.count === this.samples.length) return true;
    // Fractional box-filter resampling handles both 44.1 kHz and 48 kHz devices.
    const ratio = sampleRate / 8000;
    for (let i = 0; i < channels[0].length && this.count < this.samples.length; i++) {
      let mono = 0;
      for (const channel of channels) mono += channel[i] / channels.length;
      let remaining = 1;
      while (remaining > 0 && this.count < this.samples.length) {
        const take = Math.min(remaining, ratio - this.phase);
        this.sum += mono * take;
        this.weight += take;
        this.phase += take;
        remaining -= take;
        if (this.phase >= ratio - 1e-8) {
          this.samples[this.count++] = Math.max(-1, Math.min(1, this.sum / this.weight));
          this.phase = this.sum = this.weight = 0;
          if (this.count % 2000 === 0) this.port.postMessage({ seconds: this.count / 8000 });
          if (this.count === this.samples.length) this.port.postMessage({ samples: this.samples.buffer }, [this.samples.buffer]);
        }
      }
    }
    return this.count < 64000;
  }
}
registerProcessor('song-recognition', RecognitionProcessor);
