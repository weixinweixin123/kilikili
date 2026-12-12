class RecordingNoiseGate extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: -48, minValue: -75, maxValue: -20, automationRate: 'k-rate' },
      { name: 'reduction', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.envelope = 0;
    this.gain = 1;
    this.detectorRelease = Math.exp(-1 / (sampleRate * 0.025));
    this.open = Math.exp(-1 / (sampleRate * 0.002));
    this.close = Math.exp(-1 / (sampleRate * 0.09));
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    const threshold = parameters.threshold[0];
    const floor = 10 ** (-48 * parameters.reduction[0] / 20);
    const below = 10 ** ((threshold - 4) / 20);
    const above = 10 ** ((threshold + 4) / 20);
    for (let frame = 0; frame < output[0].length; frame++) {
      let peak = 0;
      for (const channel of input) peak = Math.max(peak, Math.abs(channel[frame]));
      this.envelope = Math.max(peak, this.envelope * this.detectorRelease);
      const openness = Math.max(0, Math.min(1, (this.envelope - below) / (above - below)));
      const target = floor + (1 - floor) * openness;
      const rate = target > this.gain ? this.open : this.close;
      this.gain = target + (this.gain - target) * rate;
      for (let channel = 0; channel < output.length; channel++) {
        output[channel][frame] = (input[channel]?.[frame] ?? 0) * this.gain;
      }
    }
    return true;
  }
}

registerProcessor('recording-noise-gate', RecordingNoiseGate);
