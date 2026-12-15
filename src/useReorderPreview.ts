import { useLayoutEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { previewOrder, previewTarget } from '../shared/reorder-preview.mjs';

interface Options {
  root: RefObject<HTMLElement | null>;
  ids: string[];
  dragging: string;
  enabled: boolean;
  tile?: boolean;
  /** Fraction of the row height where the pointer grabbed a vertical list item. */
  verticalGrab?: number;
  windowRows?: readonly { index: number }[];
  context: string;
  type: string;
  onReorder(from: string, target: string, after: boolean): void | Promise<void>;
  onFinish(): void;
}

export function useReorderPreview(options: Options) {
  const live = useRef(options);
  live.current = options;
  const committing = useRef(false);
  const cleanup = useRef<() => void>(() => {});
  const generation = useRef(0);
  const { ids } = options;
  const orderKey = useMemo(() => JSON.stringify(ids), [ids]);
  useLayoutEffect(() => {
    generation.current++;
    cleanup.current();
    committing.current = false;
  }, [orderKey, options.context, options.enabled]);
  useLayoutEffect(() => {
    if (committing.current) return;
    cleanup.current();
    const { root, dragging, enabled, tile, type, verticalGrab } = live.current;
    const container = root.current;
    if (!enabled || !dragging || !container) return;
    const eventRoot = container.tagName === 'TBODY' ? container.closest('table')! : container;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    if (reducedMotion.matches) return;
    const ids = live.current.ids;
    const visible = live.current.windowRows ? null : new Set(ids);
    const nodes = [...container.querySelectorAll<HTMLElement>('[data-reorder-key]')]
      .filter(node => !visible || visible.has(node.dataset.reorderKey!));
    const origin = container.getBoundingClientRect();
    // offsetWidth is rounded. Treating a fractional pixel as zoom skews distant drop targets.
    const width = container.offsetWidth;
    const scale = width && Math.abs(origin.width - width) > 0.5 ? origin.width / width : 1;
    const slots = nodes.map(node => {
      const rect = node.getBoundingClientRect();
      return { id: node.dataset.reorderKey!, x: (rect.left - origin.left) / scale + container.scrollLeft,
        y: (rect.top - origin.top) / scale + container.scrollTop, width: rect.width / scale, height: rect.height / scale };
    });
    const sourceIndex = slots.findIndex(slot => slot.id === dragging);
    if (sourceIndex < 0) return;
    const source = slots[sourceIndex];
    const moving = verticalGrab === undefined ? null : nodes[sourceIndex];
    let lastTarget: ReturnType<typeof previewTarget> = null;
    let timer: ReturnType<typeof setTimeout> | undefined, disposed = false;
    const restore = (immediate = false) => {
      if (timer) clearTimeout(timer);
      moving?.removeAttribute('data-follow-y');
      for (const node of nodes) {
        if (immediate) node.classList.remove('reorder-motion-item');
        node.style.removeProperty('transform');
        node.removeAttribute('data-reorder-shift');
      }
      container.removeAttribute('data-reorder-preview');
      lastTarget = null;
      if (!immediate) timer = setTimeout(() => nodes.forEach(node => node.classList.remove('reorder-motion-item')), 200);
    };
    const targetAt = (event: DragEvent, bounds = container.getBoundingClientRect()) => {
      if (event.clientY < bounds.top || event.clientY > bounds.bottom || event.clientX < bounds.left || event.clientX > bounds.right) return null;
      return previewTarget(slots, (event.clientX - bounds.left) / scale + container.scrollLeft,
        (event.clientY - bounds.top) / scale + container.scrollTop, Boolean(tile));
    };
    let landingY = 0;
    const over = (event: DragEvent) => {
      if (committing.current || !event.dataTransfer?.types.includes(type) ||
          (event.target as Element).closest('[data-reorder-excluded]')) return;
      event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move';
      const bounds = container.getBoundingClientRect();
      const target = targetAt(event, bounds);
      if (!target) return;
      // Follow the pointer even inside one slot. Only the neighbours snap to slots.
      if (moving && verticalGrab !== undefined) {
        const top = (event.clientY - bounds.top) / scale - source.height * verticalGrab;
        const y = Math.max(0, Math.min(top, bounds.height / scale - source.height));
        moving.dataset.followY = 'true';
        moving.style.transform = `translateY(${y + container.scrollTop - source.y}px)`;
      }
      if (lastTarget?.id === target.id && lastTarget.after === target.after) return;
      lastTarget = target;
      if (timer) clearTimeout(timer);
      container.dataset.reorderPreview = 'true';
      const targetIndex = slots.findIndex(slot => slot.id === target.id);
      const destination = slots[targetIndex];
      const order = live.current.windowRows ? [] : previewOrder(ids, dragging, target.id, target.after);
      const positions = new Map(order.map((id, index) => [id, slots[index]]));
      // Virtual rows can have a large gap between the source and the viewport.
      // Shift neighbours by the source height, never by the size of that gap.
      const insertion = targetIndex + Number(target.after);
      nodes.forEach((node, index) => {
        let x = 0, y = 0;
        if (!live.current.windowRows) {
          const slot = positions.get(node.dataset.reorderKey!)!;
          if (!moving) x = slot.x - slots[index].x;
          y = slot.y - slots[index].y;
        } else if (index === sourceIndex && targetIndex !== sourceIndex) {
          y = destination.y - source.y + (target.after ? destination.height : 0)
            - (targetIndex > sourceIndex ? source.height : 0);
        } else if (index > sourceIndex && index < insertion) y = -source.height;
        else if (index < sourceIndex && index >= insertion) y = source.height;
        node.classList.add('reorder-motion-item');
        if (node === moving) landingY = y;
        else node.style.transform = `translate(${x}px, ${y}px)`;
        node.dataset.reorderShift = String(Boolean(x || y));
      });
    };
    const drop = (event: DragEvent) => {
      if (committing.current || !event.dataTransfer?.types.includes(type) || event.dataTransfer.getData(type) !== dragging ||
          (event.target as Element).closest('[data-reorder-excluded]')) return;
      event.preventDefault(); event.stopPropagation();
      const target = targetAt(event);
      const from = ids.indexOf(dragging);
      const insert = target ? ids.indexOf(target.id) + Number(target.after) : -1;
      if (!target || insert === from || insert === from + 1) {
        restore(); live.current.onFinish(); return;
      }
      committing.current = true;
      if (moving) {
        moving.removeAttribute('data-follow-y');
        moving.style.transform = `translateY(${landingY}px)`;
      }
      const revision = generation.current;
      // Retain the placeholder until React commits the actual order (or the remote write fails).
      void Promise.resolve().then(() => live.current.onReorder(dragging, target.id, target.after)).finally(() => {
        requestAnimationFrame(() => {
          if (disposed || revision !== generation.current) return;
          restore(true); committing.current = false; live.current.onFinish();
        });
      });
    };
    const leave = (event: DragEvent) => {
      if (!committing.current && !eventRoot.contains(event.relatedTarget as Node | null)) restore();
    };
    const cancel = () => { if (!committing.current) { restore(); live.current.onFinish(); } };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') cancel(); };
    const resize = () => { restore(true); live.current.onFinish(); };
    eventRoot.addEventListener('dragover', over, true);
    eventRoot.addEventListener('drop', drop, true);
    eventRoot.addEventListener('dragleave', leave);
    window.addEventListener('dragend', cancel);
    window.addEventListener('keydown', key);
    window.addEventListener('resize', resize);
    reducedMotion.addEventListener('change', resize);
    cleanup.current = () => {
      disposed = true;
      restore(true);
      eventRoot.removeEventListener('dragover', over, true);
      eventRoot.removeEventListener('drop', drop, true);
      eventRoot.removeEventListener('dragleave', leave);
      window.removeEventListener('dragend', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('resize', resize);
      reducedMotion.removeEventListener('change', resize);
    };
  }, [options.dragging, options.enabled, options.context, orderKey, options.dragging ? options.windowRows : undefined]);
  useLayoutEffect(() => () => cleanup.current(), []);
}
