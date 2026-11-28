export const inspirationStyles = ['horizontal', 'vertical', 'diagonal', 'vortex'];

/** @param {unknown} value @returns {'horizontal' | 'vertical' | 'diagonal' | 'vortex'} */
export function normalizeInspirationStyle(value) {
  return inspirationStyles.includes(/** @type {string} */ (value))
    ? /** @type {'horizontal' | 'vertical' | 'diagonal' | 'vortex'} */ (value) : 'horizontal';
}

/** Size the plane to include the inverse projection of all four viewport corners.
 * @param {number} width @param {number} height @param {string} style
 */
export function inspirationGeometry(width, height, style) {
  const vertical = style === 'vertical';
  const diagonal = style === 'diagonal';
  const angle = diagonal ? -18 : 0;
  const tilt = diagonal ? 34 : 0;
  const roll = angle * Math.PI / 180;
  const pitch = tilt * Math.PI / 180;
  const sinRoll = Math.sin(roll), cosRoll = Math.cos(roll);
  const sinPitch = Math.sin(pitch), cosPitch = Math.cos(pitch);
  let planeWidth = width, planeHeight = height, planeTop = -height / 2, perspective = 0;
  if (diagonal) {
    const halfHeight = (width * Math.abs(sinRoll) + height * cosRoll) / 2;
    perspective = Math.max(100, halfHeight * Math.tan(pitch) / 0.48);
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
  const lanes = Math.max(1, Math.round(cross / spacing));
  const coverSize = Math.max(1, (cross - (lanes - 1) * 16) / lanes);
  const rows = Array.from({ length: lanes }, (_, row) => {
    const offset = row * (coverSize + 16);
    const center = planeTop + offset + coverSize / 2;
    const projected = diagonal ? center * cosPitch / (1 - center * sinPitch / perspective) : 0;
    const keyboard = !diagonal || (Math.abs(projected * cosRoll) < height / 2 && Math.abs(projected * sinRoll) < width / 2);
    // Perspective makes near rows travel faster on screen even at a shared plane speed.
    const speed = diagonal ? -44 : row % 2 ? -30 : 26;
    return { offset, speed, keyboard };
  });
  return { vertical, angle, tilt, perspective, planeTop, planeWidth, planeHeight, length, coverSize, rows };
}

/** @param {number} width @param {number} height */
export function inspirationOrbits(width, height) {
  const coverSize = width < 720 ? 104 : 140;
  const spacing = coverSize * Math.SQRT2 + 18;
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
