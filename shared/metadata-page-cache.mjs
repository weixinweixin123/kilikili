/**
 * Bounded session metadata only. Never store playback URLs or credentials here.
 * @template T
 * @param {{ maxPages?: number, ttlMs?: number, now?: () => number }} options
 */
export function createMetadataPageCache({ maxPages = 20, ttlMs = 300000, now = Date.now } = {}) {
  /** @type {Map<string, { value: T, at: number }>} */
  const entries = new Map();
  /** @type {Map<string, Promise<T>>} */
  const pending = new Map();
  let generation = 0;
  /** @param {string} key */
  function peek(key) {
    const entry = entries.get(key);
    if (!entry) return undefined;
    entries.delete(key);
    entries.set(key, entry);
    return { value: entry.value, fresh: now() - entry.at < ttlMs };
  }
  /** @param {string} key @param {T} value */
  function store(key, value) {
    entries.delete(key);
    entries.set(key, { value, at: now() });
    while (entries.size > maxPages) entries.delete(entries.keys().next().value);
  }
  return {
    peek,
    /** @param {string} key @param {T} value */
    set(key, value) { pending.delete(key); store(key, value); },
    /** @param {string} key @param {() => Promise<T>} loader */
    load(key, loader) {
      const existing = pending.get(key);
      if (existing) return existing;
      const revision = generation;
      const task = Promise.resolve().then(loader).then(value => {
        if (revision === generation && pending.get(key) === task) store(key, value);
        return value;
      }).finally(() => {
        if (pending.get(key) === task) pending.delete(key);
      });
      pending.set(key, task);
      return task;
    },
    clear() { generation++; entries.clear(); pending.clear(); },
  };
}
