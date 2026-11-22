/**
 * Read metadata only; never fetch playlist songs while choosing sidebar entries.
 * @template {{id: string}} T
 * @param {(page: number) => Promise<{items: T[], page: number, hasMore: boolean}>} fetchPage
 * @param {() => boolean} [isCurrent]
 * @returns {Promise<T[] | null>}
 */
export async function loadNeteaseDirectory(fetchPage, isCurrent = () => true) {
  const items = new Map();
  for (let page = 1; page <= 334; page++) {
    if (!isCurrent()) return null;
    const result = await fetchPage(page);
    if (!isCurrent()) return null;
    if (result.page !== page) throw new Error('歌单分页读取异常，请重试');
    const previous = items.size;
    for (const item of result.items) items.set(item.id, item);
    if (items.size > 10000) throw new Error('歌单数量超过显示设置的上限');
    if (!result.hasMore) return [...items.values()];
    if (items.size === previous) throw new Error('歌单分页没有返回新内容，请重试');
  }
  throw new Error('歌单分页过多，请重试');
}

/** Refresh either the visible page or the selected playlists' complete directory, using each page once.
 * @template {{id: string}} T
 * @param {(page: number) => Promise<{items: T[], page: number, hasMore: boolean}>} fetchPage
 * @param {{page?: number, all?: boolean, isCurrent?: () => boolean}} [options]
 */
export async function refreshNeteaseCollections(fetchPage, { page = 1, all = false, isCurrent = () => true } = {}) {
  try {
    if (!isCurrent()) return null;
    if (!all) {
      const current = await fetchPage(page);
      return isCurrent() ? { current, directory: null } : null;
    }
    const pages = new Map();
    const directory = await loadNeteaseDirectory(async number => {
      const value = await fetchPage(number);
      pages.set(number, value);
      return value;
    }, isCurrent);
    if (!directory || !isCurrent()) return null;
    return { current: pages.get(page) || [...pages.values()].at(-1), directory };
  } catch (error) {
    // A superseded request must not reintroduce an error after a newer successful refresh.
    if (!isCurrent()) return null;
    throw error;
  }
}
