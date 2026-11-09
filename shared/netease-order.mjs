/** @template {{ id: string }} T @param {T[]} items @param {string[]} order @returns {T[]} */
export function sortNeteaseCollections(items, order) {
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...items].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
}

/** @param {string[]} order @param {string[]} visible @param {string} from @param {string} target @param {boolean} after */
export function moveNeteaseCollection(order, visible, from, target, after) {
  if (from === target || !visible.includes(from) || !visible.includes(target)) return order;
  const merged = [...new Set([...order, ...visible])];
  const visibleSet = new Set(visible);
  const moved = merged.filter(id => visibleSet.has(id) && id !== from);
  moved.splice(moved.indexOf(target) + Number(after), 0, from);
  let index = 0;
  // Replace only this page's slots, preserving other pages' saved positions.
  return merged.map(id => visibleSet.has(id) ? moved[index++] : id);
}
