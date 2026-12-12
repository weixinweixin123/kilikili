/** @param {string[]} ids @param {string} from @param {string} target @param {boolean} after */
export function previewOrder(ids, from, target, after) {
  if (from === target || !ids.includes(from) || !ids.includes(target)) return ids;
  const next = ids.filter(id => id !== from);
  next.splice(next.indexOf(target) + Number(after), 0, from);
  return next;
}

/**
 * Hit-test original slots, never the animated elements.
 * @param {{id:string,x:number,y:number,width:number,height:number}[]} slots
 * @param {number} x @param {number} y @param {boolean} tile
 */
export function previewTarget(slots, x, y, tile) {
  let nearest, distance = Infinity;
  for (const slot of slots) {
    const dx = Math.max(slot.x - x, 0, x - slot.x - slot.width);
    const dy = Math.max(slot.y - y, 0, y - slot.y - slot.height);
    const score = dx * dx + dy * dy;
    if (score < distance) { nearest = slot; distance = score; }
    if (distance === 0) break;
  }
  return nearest ? { id: nearest.id, after: tile ? x > nearest.x + nearest.width / 2 : y > nearest.y + nearest.height / 2 } : null;
}
