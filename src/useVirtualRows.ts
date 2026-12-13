import { useCallback, type RefObject } from 'react';
import { defaultRangeExtractor, measureElement, useVirtualizer, type Range } from '@tanstack/react-virtual';

interface RowOptions {
  container: RefObject<HTMLElement | null>;
  count: number;
  getItemKey(index: number): string;
  height?: number;
  margin?: number;
  toolbar?: number;
  overscan?: number;
  pinnedIndex?: number;
}

// Keep the native drag source mounted when it scrolls outside the rendered range.
export function useVirtualRows<Row extends HTMLElement>({
  container, count, getItemKey, height = 56, margin = 0, toolbar = 0, overscan = 8, pinnedIndex = -1,
}: RowOptions) {
  const virtualized = count > 80;
  const rangeExtractor = useCallback((range: Range) => {
    const indices = defaultRangeExtractor(range);
    if (pinnedIndex >= 0 && pinnedIndex < range.count) {
      if (pinnedIndex < indices[0]) indices.unshift(pinnedIndex);
      else if (pinnedIndex > indices[indices.length - 1]) indices.push(pinnedIndex);
    }
    return indices;
  }, [pinnedIndex]);
  const virtualizer = useVirtualizer<HTMLElement, Row>({
    count: virtualized ? count : 0,
    enabled: virtualized,
    getScrollElement: () => container.current,
    getItemKey,
    rangeExtractor,
    estimateSize: () => height,
    measureElement(node, entry, instance) {
      const size = measureElement(node, entry, instance);
      if (size > 0) return size;
      // Settings and lyrics hide the list. Zero-height rows would shift the scroll anchor.
      const key = getItemKey(instance.indexFromElement(node));
      return instance.itemSizeCache.get(key) ?? height;
    },
    scrollMargin: margin,
    scrollPaddingStart: toolbar,
    overscan,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const first = virtualRows[0];
  const last = virtualRows.at(-1);
  function gapBefore(offset: number) {
    if (!virtualized || !offset) return 0;
    return Math.max(0, virtualRows[offset].start - virtualRows[offset - 1].end);
  }
  return {
    virtualized, virtualizer, virtualRows, gapBefore,
    start: first?.index ?? 0,
    end: virtualized ? (last?.index ?? -1) + 1 : count,
    paddingTop: first ? Math.max(0, first.start - margin) : 0,
    paddingBottom: virtualized ? Math.max(0, virtualizer.getTotalSize() - ((last?.end ?? margin) - margin)) : 0,
  };
}
