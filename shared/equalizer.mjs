export const equalizerBands = Object.freeze([31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
export const equalizerLimitDb = 12;

/** @typedef {{ enabled: boolean, gains: number[] }} EqualizerSettings */

/** @param {unknown} value @returns {value is EqualizerSettings} */
export function isEqualizerSettings(value) {
  if (!value || typeof value !== 'object' || !('enabled' in value) || !('gains' in value)) return false;
  return Object.keys(value).length === 2 && typeof value.enabled === 'boolean' &&
    Array.isArray(value.gains) && value.gains.length === equalizerBands.length &&
    Array.from(value.gains).every(gain => Number.isInteger(gain) && Math.abs(gain) <= equalizerLimitDb);
}

/** @param {unknown} value @returns {EqualizerSettings} */
export function normalizeEqualizer(value) {
  return isEqualizerSettings(value) ? { enabled: value.enabled, gains: [...value.gains] }
    : { enabled: false, gains: equalizerBands.map(() => 0) };
}

/** @param {BaseAudioContext} context */
export function createEqualizer(context) {
  const input = context.createGain();
  const output = context.createGain();
  const filters = equalizerBands.map((frequency, index) => {
    if (frequency >= context.sampleRate / 2) return null;
    const filter = context.createBiquadFilter();
    filter.type = 'peaking';
    filter.frequency.value = frequency;
    filter.Q.value = 1.4;
    return { filter, index };
  }).filter(entry => entry !== null);
  let previous = /** @type {AudioNode} */ (input);
  for (const { filter } of filters) {
    previous.connect(filter);
    previous = filter;
  }
  previous.connect(output);
  return {
    input, output,
    /** @param {EqualizerSettings} settings */
    apply(settings) {
      let peakBoost = 0;
      for (const { filter, index } of filters) {
        const gain = settings.enabled ? settings.gains[index] : 0;
        filter.gain.setTargetAtTime(gain, context.currentTime, 0.012);
        peakBoost = Math.max(peakBoost, gain);
      }
      // Leave headroom for boosted bands before applying the user's master volume.
      input.gain.setTargetAtTime(10 ** (-peakBoost / 20), context.currentTime, 0.012);
    },
  };
}
