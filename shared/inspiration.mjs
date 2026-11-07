export const inspirationStyles = ['horizontal', 'vertical', 'diagonal', 'vortex'];

/** @param {unknown} value @returns {'horizontal' | 'vertical' | 'diagonal' | 'vortex'} */
export function normalizeInspirationStyle(value) {
  return inspirationStyles.includes(/** @type {string} */ (value))
    ? /** @type {'horizontal' | 'vertical' | 'diagonal' | 'vortex'} */ (value) : 'horizontal';
}

/** The rotated plane includes all four viewport corners, including its tile edges.
 * @param {number} width @param {number} height @param {string} style
 */
export function inspirationGeometry(width, height, style) {
  const vertical = style === 'vertical';
  const angle = style === 'diagonal' ? -24 : 0;
  const radians = Math.abs(angle) * Math.PI / 180;
  const planeWidth = angle ? width * Math.cos(radians) + height * Math.sin(radians) + 32 : width;
  const planeHeight = angle ? width * Math.sin(radians) + height * Math.cos(radians) + 32 : height;
  const length = vertical ? planeHeight : planeWidth;
  const cross = vertical ? planeWidth : planeHeight;
  const lanes = Math.max(1, Math.round(cross / (width < 720 ? 144 : 184)));
  const coverSize = Math.max(1, (cross - (lanes - 1) * 16) / lanes);
  return { vertical, angle, planeWidth, planeHeight, length, lanes, coverSize };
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
