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

// Follow changes in bass relative to the recent mix, so even a loud track
// has room for kick transients. Integrate speed to avoid jumps in phase.
export function createProgressResponse() {
  let bassFloor = 0, previousBass = 0, accent = 0, distance = 0, last = -Infinity;
  /** @param {number[]} levels @param {number} now */
  return function update([low, mid, high], now) {
    const dt = Math.max(0, Math.min(90, now - last));
    if (now - last > 350) { bassFloor = previousBass = low; accent = 0; }
    last = now;
    bassFloor += (low - bassFloor) * (1 - Math.exp(-dt / 450));
    const attack = Math.max(0, low - previousBass);
    accent = Math.max(accent * Math.exp(-dt / 130), Math.min(1, attack * 5, (low - bassFloor) * 5));
    previousBass = low;
    const energy = Math.min(1, low * .8 + mid * .6 + high * .45);
    const amplitude = Math.min(5.1, low * 3.7 + mid * 1.8 + accent * 2.1);
    distance = (distance + dt * (.041 * energy + .11 * high + .095 * accent)) % 4560;
    return {
      amplitude, detail: high * 1.2, distance,
      violet: Math.min(1, .9 * mid + .75 * low + .38 * accent),
      cyan: Math.min(1, high * 1.65 + mid * .36),
      light: Math.min(1, accent * .72 + high * .54 + energy * .28),
    };
  };
}
