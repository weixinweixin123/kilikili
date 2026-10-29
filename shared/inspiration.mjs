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
