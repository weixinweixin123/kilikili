// Stereo-linked RMS leveling, with gated measurement and a separate peak ceiling.
export class LoudnessLeveler {
  constructor(rate = 48000) {
    this.rate = rate;
    this.energy = 0;
    this.measured = false;
    this.gain = 1;
    this.limiterGain = 1;
    this.reduce = Math.exp(-1 / (rate * 0.06));
    this.raise = Math.exp(-1 / (rate * 1.5));
    this.release = Math.exp(-1 / (rate * 0.12));
  }

  process(input, output, enabled = true) {
    const frames = output[0]?.length || 0;
    const channels = input.length;
    if (!enabled && Math.abs(this.gain - 1) < 0.00001 && Math.abs(this.limiterGain - 1) < 0.00001) {
      this.gain = this.limiterGain = 1;
      for (let channel = 0; channel < output.length; channel++) {
        const source = input[channel] || input[0];
        if (source) {
          if (source.length < frames) output[channel].fill(0);
          output[channel].set(source.subarray(0, frames));
        }
        else output[channel].fill(0);
      }
      return;
    }
    let energy = 0;
    for (let channel = 0; channel < channels; channel++) {
      for (let i = 0; i < frames; i++) energy += input[channel][i] ** 2;
    }
    energy /= Math.max(1, channels * frames);
    const audible = energy > 0.003 ** 2;
    if (enabled && audible) {
      const smoothing = Math.exp(-frames / (this.rate * (energy > this.energy ? 0.4 : 3)));
      this.energy = this.measured ? smoothing * this.energy + (1 - smoothing) * energy : energy;
      this.measured = true;
    }
    const target = enabled && this.measured
      ? Math.max(0.2, Math.min(4, 0.1 / Math.sqrt(this.energy))) : 1;
    for (let i = 0; i < frames; i++) {
      if (!enabled || audible) {
        const slew = target < this.gain ? this.reduce : this.raise;
        this.gain = slew * this.gain + (1 - slew) * target;
      }
      let peak = 0;
      for (let channel = 0; channel < channels; channel++) peak = Math.max(peak, Math.abs(input[channel][i] * this.gain));
      const ceiling = enabled && peak > 0.98 ? 0.98 / peak : 1;
      this.limiterGain = Math.min(ceiling, this.release * this.limiterGain + (1 - this.release));
      for (let channel = 0; channel < output.length; channel++) {
        output[channel][i] = (input[channel] || input[0])?.[i] * this.gain * this.limiterGain || 0;
      }
    }
  }
}
