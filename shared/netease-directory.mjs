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
