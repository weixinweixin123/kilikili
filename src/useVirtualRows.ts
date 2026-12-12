import type { RefObject } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

interface RowOptions {
  container: RefObject<HTMLElement | null>;
  count: number;
  getItemKey(index: number): string;
  height?: number;
  margin?: number;
  toolbar?: number;
  overscan?: number;
  dragging?: boolean;
}

// Drag previews need all drop targets. Normal scrolling keeps only a small buffer around the viewport.
export function useVirtualRows<Row extends HTMLElement>({
  container, count, getItemKey, height = 56, margin = 0, toolbar = 0, overscan = 8, dragging = false,
}: RowOptions) {
  const virtualized = count > 80 && !dragging;
  const virtualizer = useVirtualizer<HTMLElement, Row>({
    count: virtualized ? count : 0,
    enabled: virtualized,
    getScrollElement: () => container.current,
    getItemKey,
    estimateSize: () => height,
    scrollMargin: margin,
    scrollPaddingStart: toolbar,
    overscan,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const first = virtualRows[0];
  const last = virtualRows.at(-1);
  return {
    virtualized, virtualizer, virtualRows,
    start: first?.index ?? 0,
    end: virtualized ? (last?.index ?? -1) + 1 : count,
    paddingTop: first ? Math.max(0, first.start - margin) : 0,
    paddingBottom: virtualized ? Math.max(0, virtualizer.getTotalSize() - ((last?.end ?? margin) - margin)) : 0,
  };
}
