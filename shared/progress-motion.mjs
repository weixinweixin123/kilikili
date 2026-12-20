export const progressMotions = /** @type {const} */ (['off', 'shine', 'pulse', 'wave', 'aurora']);
/** @typedef {typeof progressMotions[number]} ProgressMotion */
export const defaultProgressMotion = 'shine';

/** @param {unknown} value @returns {value is ProgressMotion} */
export function isProgressMotion(value) {
  return progressMotions.some(style => style === value);
}

/** @param {unknown} value */
export function normalizeProgressMotion(value) {
  return isProgressMotion(value) ? value : defaultProgressMotion;
}

export const defaultMusicMotionStrength = 100;
export const maxMusicMotionStrength = 250;

/** @param {unknown} value @returns {value is number} */
export function isMusicMotionStrength(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maxMusicMotionStrength;
}

/** @param {unknown} value */
export function normalizeMusicMotionStrength(value) {
  return isMusicMotionStrength(value) ? value : defaultMusicMotionStrength;
}

// Raise quieter bands without flattening peaks against a hard limit.
export function scaleMotionLevel(value, gain) {
  return gain <= 1 ? gain * value : gain * value / (1 + (gain - 1) * value);
}

// Follow changes in bass relative to the recent mix, so even a loud track
// has room for kick transients. Integrate speed to avoid jumps in phase.
export function createProgressResponse() {
  let bassFloor = 0, midFloor = 0, previousBass = 0, accent = 0, distance = 0, last = -Infinity;
  /** @param {number[]} levels @param {number} now */
  return function update([low, mid, high], now, strength = defaultMusicMotionStrength) {
    const gain = strength / 100;
    const dt = Math.max(0, Math.min(90, now - last));
    if (now - last > 350) { bassFloor = previousBass = low; midFloor = mid; accent = 0; }
    last = now;
    bassFloor += (low - bassFloor) * (1 - Math.exp(-dt / 450));
    const attack = Math.max(0, low - previousBass);
    accent = Math.max(accent * Math.exp(-dt / 130), Math.min(1, attack * 5, (low - bassFloor) * 5));
    previousBass = low;
    // Use unscaled levels for transients so moving the slider cannot create a false beat.
    midFloor += (mid - midFloor) * (1 - Math.exp(-dt / 360));
    const rise = Math.min(1, Math.max(0, mid - midFloor) * 5);
    const emphasis = rise * Math.max(0, strength - 100) / (maxMusicMotionStrength - 100);
    const pulse = accent + (1 - accent) * emphasis;
    const scale = value => scaleMotionLevel(value, gain);
    const energy = Math.min(1, low * .8 + mid * .6 + high * .45);
    const amplitude = Math.min(5.1, low * 3.7 + mid * 1.8 + pulse * 2.1);
    distance = (distance + dt * Math.sqrt(gain) * (.041 * energy + .11 * high + .095 * pulse)) % 4560;
    return {
      amplitude: gain === 1 ? amplitude : 5.1 * scale(amplitude / 5.1),
      detail: scale(high) * 1.2, distance, mid: scale(mid), accent: scale(pulse),
      violet: scale(Math.min(1, .9 * mid + .75 * low + .38 * pulse)),
      cyan: scale(Math.min(1, high * 1.65 + mid * .36)),
      light: scale(Math.min(1, pulse * .72 + high * .54 + energy * .28)),
    };
  };
}
