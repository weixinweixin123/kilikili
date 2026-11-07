import { LoudnessLeveler } from '../shared/loudness.mjs';

class LoudnessProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'enabled', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }];
  }
  constructor() {
    super();
    this.leveler = new LoudnessLeveler(sampleRate);
  }
  process(inputs, outputs, parameters) {
    this.leveler.process(inputs[0] || [], outputs[0] || [], parameters.enabled[0] >= 0.5);
    return true;
  }
}

registerProcessor('kilikili-loudness', LoudnessProcessor);
