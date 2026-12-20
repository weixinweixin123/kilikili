import { defaultMusicMotionStrength, scaleMotionLevel } from './progress-motion.mjs';

// Frequency bands are in Hz. Curves share a 480 × 100 viewBox, with the resting line at y=50.
const bands = [[45, 250], [250, 2000], [2000, 10000]];

/** @param {number} binHz */
export function createBandMeter(binHz) {
  const ranges = bands.map(([from, to]) => [Math.ceil(from / binHz), Math.ceil(to / binHz)]);
  const levels = [0, 0, 0];
  let last = -Infinity;

  /** @param {Uint8Array} bins @param {number} now */
  return function measure(bins, now) {
    const dt = Math.max(0, Math.min(80, now - last));
    const initial = now - last > 250;
    last = now;
    ranges.forEach(([from, to], band) => {
      let power = 0, peak = 0;
      const end = Math.min(to, bins.length);
      for (let i = from; i < end; i++) {
        const magnitude = bins[i] / 255;
        power += magnitude * magnitude;
        peak = Math.max(peak, magnitude);
      }
      const rms = Math.sqrt(power / Math.max(1, end - from));
      const target = Math.min(1, (rms * .65 + peak * .35) * (1 + band * .22));
      // Fast attack keeps percussion sharp, with a slower decay between beats.
      const amount = initial ? 1 : 1 - Math.exp(-dt / (target > levels[band] ? 42 : 195));
      levels[band] += (target - levels[band]) * amount;
    });
    return levels;
  };
}

/** @param {number} binHz */
export function createSpectrumMotion(binHz) {
  const measure = createBandMeter(binHz);
  const phases = [0, 2, 4];
  let last = -Infinity;
  /** @param {Uint8Array} bins @param {number} now */
  return function sample(bins, now, reducedMotion = false, strength = defaultMusicMotionStrength) {
    const gain = strength / 100;
    const levels = measure(bins, now).map(level => scaleMotionLevel(level, gain));
    const dt = Math.max(0, Math.min(80, now - last));
    last = now;
    if (!reducedMotion) levels.forEach((level, band) => {
      phases[band] += dt * Math.sqrt(gain) * .001 * (1.2 + band * .36 + level * 2.4);
    });
    if (Math.max(...levels) < .012) return null;
    return levels.map((level, band) => {
      const secondary = levels[(band + 1) % 3];
      const amplitude = 46 * (level * .86 + secondary * .14);
      const phase = phases[band];
      let d = 'M0 50', previous = 50;
      for (let i = 1; i <= 48; i++) {
        const t = i / 48;
        const x = t * Math.PI;
        const envelope = Math.sin(x) ** 1.35;
        const wave = Math.sin(x * (4 + band * 1.4) - phase) * .76 +
          Math.sin(x * (8 + band + secondary * 2) + phase * .7) * .24;
        const y = 50 - envelope * amplitude * wave;
        // Join adjacent midpoints with a shared tangent so tall windows show no corners.
        d += ' Q' + (i * 10 - 10) + ' ' + previous.toFixed(2) + ' ' + (i * 10 - 5) + ' ' + ((previous + y) / 2).toFixed(2);
        previous = y;
      }
      return d + ' Q480 50 480 50';
    });
  };
}
