export const vinylEffects = /** @type {const} */ (['off', 'wave', 'bars', 'orbit', 'dust', 'ripple']);
/** @typedef {typeof vinylEffects[number]} VinylEffect */

/** @param {unknown} value @returns {value is VinylEffect} */
export function isVinylEffect(value) {
  return vinylEffects.some(effect => effect === value);
}

/** @param {unknown} value */
export function normalizeVinylEffect(value) {
  return isVinylEffect(value) ? value : 'off';
}

export const defaultVinylThickness = 52;
export const minVinylThickness = 5;
export const maxVinylThickness = 80;

/** @param {unknown} value @returns {value is number} */
export function isVinylThickness(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= minVinylThickness && value <= maxVinylThickness;
}

/** @param {unknown} value */
export function normalizeVinylThickness(value) {
  return isVinylThickness(value) ? value : defaultVinylThickness;
}

const turn = 2 * Math.PI;
const point = (angle, r) => (Math.cos(angle) * r).toFixed(2) + ' ' + (Math.sin(angle) * r).toFixed(2);

// The cover has radius 100. Draw three layers from the same band response
// as the progress bar, keeping movement tied to the signal even at low volume.
/** @param {VinylEffect} effect @param {ReturnType<ReturnType<typeof import('./progress-motion.mjs').createProgressResponse>>} frame */
export function vinylPaths(effect, frame) {
  const { mid, accent } = frame;
  const bass = Math.min(1, frame.amplitude / 5.1 + .22 * accent), treble = frame.detail / 1.2;
  const bands = [bass, mid, treble];
  const phase = frame.distance * turn / 380;
  const layers = ['', '', ''];
  if (effect === 'off') return layers;
  if (effect === 'orbit') {
    for (let i = 0; i < 3; i++) {
      const tilt = phase * (i === 1 ? -1 : 1) + i * turn / 3;
      const r = 114 + i * 4 + bass * 9 + bands[i] * 10;
      const x = Math.cos(tilt) * r, y = Math.sin(tilt) * r;
      const arc = 'A' + r + ' ' + (92 + treble * 9) + ' ' + tilt * 360 / turn + ' 0 1 ';
      layers[i] = 'M' + x + ' ' + y + arc + -x + ' ' + -y + arc + x + ' ' + y;
      // A satellite at each ellipse's outer edge.
      const dot = 1.6 + 2.6 * bands[i] + accent;
      layers[0] += 'M' + (x - dot) + ' ' + y + 'a' + dot + ' ' + dot + ' 0 1 0 ' + 2 * dot + ' 0a' + dot + ' ' + dot + ' 0 1 0 ' + -2 * dot + ' 0';
    }
  } else if (effect === 'ripple') {
    for (let i = 0; i < 3; i++) {
      const r = 104 + i * 6 + (7 + i * 4) * bass + i * 4 * mid + i * 3 * treble + 2 * accent;
      layers[i] = 'M-' + r + ' 0a' + r + ' ' + r + ' 0 1 0 ' + 2 * r + ' 0a' + r + ' ' + r + ' 0 1 0 ' + -2 * r + ' 0';
    }
  } else if (effect === 'dust') {
    for (let i = 0; i < 210; i++) {
      // Keep the radial sequence independent of the golden angle.
      const age = (i * Math.SQRT2 + frame.distance / 190) % 1;
      const angle = i * 2.39996 + phase + age * .2;
      const r = 103 + 5 * accent + age * (10 + 14 * bass + 7 * mid + 8 * treble);
      layers[Math.floor(age * 3)] += 'M' + point(angle, r) + 'l0 .01';
    }
  } else if (effect === 'bars') {
    for (let i = 0; i < 96; i++) {
      const t = turn * i / 96;
      // Mirror low, mid and high frequencies around the vertical axis.
      const position = 1 - Math.sin(t);
      const energy = position < 1 ? bass + (mid - bass) * position : mid + (treble - mid) * (position - 1);
      const envelope = .7 + .2 * Math.cos(t * 5 + phase * 3) + .1 * Math.sin(19 * t - 5 * phase);
      const height = 2 + (4 + 30 * energy) * envelope + 4 * accent;
      layers[i % 2] += 'M' + point(t, 104) + 'L' + point(t, 104 + height);
      layers[2] += 'M' + point(t, 108 + height) + 'l0 .01';
    }
  } else {
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < 160; i++) {
        const t = turn * i / 160;
        const wave = .5 + .28 * Math.sin(3 * t + phase * 2 + k * .56) +
          (.09 + .06 * mid) * Math.cos(5 * t - phase * 3 + k) + .07 * treble * Math.sin(9 * t + phase * 4);
        const r = 103 + 2 * k + (6 + 18 * bass + 8 * bands[k] + 7 * treble) * wave;
        layers[k] += (i ? 'L' : 'M') + point(t, r);
      }
      layers[k] += 'Z';
    }
  }
  return layers;
}
