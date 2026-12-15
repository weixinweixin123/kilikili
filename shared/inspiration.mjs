export const inspirationStyles = ['horizontal', 'vertical', 'diagonal', 'vortex'];

export const inspirationLimits = {
  speed: [20, 300], scale: [65, 160], gap: [0, 40], radius: [0, 50],
  angle: [-45, 45], depth: [0, 100], interval: [6, 60],
  brightness: [40, 130], saturation: [0, 180], glow: [0, 150],
};
export const defaultEffect = Object.freeze({
  speed: 100, scale: 100, gap: 16, radius: 2, angle: -18, depth: 60, interval: 26,
  brightness: 100, saturation: 100, glow: 100, reverse: false, hoverPause: true, showTitle: false,
});
/** @typedef {{-readonly [K in keyof typeof defaultEffect]: typeof defaultEffect[K] extends boolean ? boolean : number}} InspirationEffect */
/** @typedef {ReturnType<typeof normalizeInspirationStyle>} InspirationStyle */
/** @typedef {{style: InspirationStyle} & Record<InspirationStyle, InspirationEffect>} InspirationSettings */

/** @param {any} value @returns {value is InspirationEffect} */
export function isInspirationEffect(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === Object.keys(defaultEffect).length &&
    Object.entries(inspirationLimits).every(([key, [min, max]]) =>
      Number.isInteger(value[key]) && value[key] >= min && value[key] <= max) &&
    ['reverse', 'hoverPause', 'showTitle'].every(key => typeof value[key] === 'boolean');
}

/** @param {any} value @returns {InspirationSettings} */
export function normalizeInspiration(value) {
  const effect = key => ({ ...(isInspirationEffect(value?.[key]) ? value[key] : defaultEffect) });
  return { style: normalizeInspirationStyle(value?.style), horizontal: effect('horizontal'),
    vertical: effect('vertical'), diagonal: effect('diagonal'), vortex: effect('vortex') };
}

/** @param {unknown} value @returns {'horizontal' | 'vertical' | 'diagonal' | 'vortex'} */
export function normalizeInspirationStyle(value) {
  return inspirationStyles.includes(/** @type {string} */ (value))
    ? /** @type {'horizontal' | 'vertical' | 'diagonal' | 'vortex'} */ (value) : 'horizontal';
}

/** Size the plane to include the inverse projection of all four viewport corners.
 * @param {number} width @param {number} height @param {string} style @param {InspirationEffect} effect
 */
export function inspirationGeometry(width, height, style, effect = defaultEffect) {
  const vertical = style === 'vertical';
  const diagonal = style === 'diagonal';
  const angle = diagonal ? effect.angle : 0;
  const tilt = diagonal ? effect.depth * 34 / 60 : 0;
  const roll = angle * Math.PI / 180;
  const pitch = tilt * Math.PI / 180;
  const sinRoll = Math.sin(roll), cosRoll = Math.cos(roll);
  const sinPitch = Math.sin(pitch), cosPitch = Math.cos(pitch);
  let planeWidth = width, planeHeight = height, planeTop = -height / 2, perspective = 0;
  if (diagonal) {
    const halfHeight = (width * Math.abs(sinRoll) + height * cosRoll) / 2;
    // Vary convergence along with tilt, keeping the far edge away from the horizon.
    perspective = Math.max(100, halfHeight * Math.tan(pitch) / (0.18 + effect.depth * .005));
    const corners = [-width / 2, width / 2].flatMap(x => [-height / 2, height / 2].map(y => {
      const u = x * cosRoll + y * sinRoll;
      const v = -x * sinRoll + y * cosRoll;
      const scale = 1 + v * Math.tan(pitch) / perspective;
      return { x: u / scale, y: v / (cosPitch * scale) };
    }));
    planeWidth = 2 * Math.max(...corners.map(point => Math.abs(point.x))) + 32;
    planeTop = Math.min(...corners.map(point => point.y)) - 16;
    planeHeight = Math.max(...corners.map(point => point.y)) + 16 - planeTop;
  }
  const length = vertical ? planeHeight : planeWidth;
  const cross = vertical ? planeWidth : planeHeight;
  const spacing = diagonal ? Math.max(172, Math.hypot(planeWidth, planeHeight) / 14) : width < 720 ? 144 : 184;
  const baseCount = Math.max(1, Math.round(cross / spacing));
  const baseSize = (cross + 16) / baseCount - 16;
  const gap = effect.gap;
  // Bound the number of moving elements even on ultra-wide displays.
  const minPitch = diagonal ? Math.hypot(length, cross) / 18 : Math.min(baseSize + 16, Math.hypot(length, cross) / 21);
  const coverSize = Math.max(1, baseSize * effect.scale / 100, minPitch - gap);
  const lanes = Math.max(1, Math.ceil((cross + gap) / (coverSize + gap) - 1e-8));
  // Anchor the first lane so adding another row while sliding doesn't shift all the others.
  const rows = Array.from({ length: lanes }, (_, row) => {
    const offset = row * (coverSize + gap);
    const center = planeTop + offset + coverSize / 2;
    const projected = diagonal ? center * cosPitch / (1 - center * sinPitch / perspective) : 0;
    const keyboard = !diagonal || (Math.abs(projected * cosRoll) < height / 2 && Math.abs(projected * sinRoll) < width / 2);
    // Perspective makes near rows travel faster on screen even at a shared plane speed.
    const speed = diagonal ? -44 : row % 2 ? -30 : 26;
    return { offset, speed: speed * effect.speed / 100 * (effect.reverse ? -1 : 1), keyboard };
  });
  if (!rows.some(row => row.keyboard)) rows[Math.floor(lanes / 2)].keyboard = true;
  return { vertical, angle, tilt, perspective, planeTop, planeWidth, planeHeight, length, coverSize, rows };
}

/** @param {number} width @param {number} height @param {InspirationEffect} effect */
export function inspirationOrbits(width, height, effect = defaultEffect) {
  const coverSize = Math.max((width < 720 ? 104 : 140) * effect.scale / 100, Math.hypot(width, height) / 26);
  const spacing = coverSize * Math.SQRT2 + effect.gap + 2;
  const extent = Math.hypot(width, height) / 2 + coverSize;
  const rings = Array.from({ length: Math.ceil(extent / spacing) + 1 }, (_, index) => ({
    radius: index * spacing,
    count: index ? Math.max(6, Math.floor(Math.PI * 2 * index)) : 1,
  }));
  return { coverSize, rings };
}

/** Draw shuffled bags without repeating the song at a bag boundary.
 * @template T
 * @param {T[]} values
 * @param {() => number} [random]
 */
export function createInspirationDeck(values, random = Math.random) {
  let bag = [], previousOrder = [], last;
  function refill() {
    bag = [...values];
    for (let index = bag.length - 1; index > 0; index--) {
      const next = Math.floor(random() * (index + 1));
      [bag[index], bag[next]] = [bag[next], bag[index]];
    }
    if (bag.length > 1 && bag[0] === last) {
      const next = 1 + Math.floor(random() * (bag.length - 1));
      [bag[0], bag[next]] = [bag[next], bag[0]];
    }
    if (bag.length > 2 && bag.every((value, index) => value === previousOrder[index])) {
      [bag[1], bag[2]] = [bag[2], bag[1]];
    }
    previousOrder = [...bag];
  }
  return {
    /** @param {number} count @returns {T[]} */
    take(count) {
      if (!values.length) return [];
      const result = [];
      while (result.length < count) {
        if (!bag.length) refill();
        last = bag.shift();
        result.push(last);
      }
      return result;
    },
  };
}
