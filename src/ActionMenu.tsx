import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';

export interface MenuAction { label: string; icon: LucideIcon; run(): void; disabled?: boolean; danger?: boolean; }

export function ActionMenu({ position, actions, onClose, label = '歌曲操作', trigger }: {
  position: { x: number; y: number; above?: boolean }; actions: MenuAction[]; onClose(): void; label?: string;
  trigger?: RefObject<HTMLButtonElement | null>;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [location, setLocation] = useState(position);
  useLayoutEffect(() => {
    const previous = trigger?.current ?? document.activeElement as HTMLElement | null;
    const element = menu.current!;
    const place = () => {
      const rect = element.getBoundingClientRect();
      const zoom = element.currentCSSZoom || 1;
      setLocation({ x: Math.max(8, Math.min(position.x, innerWidth - rect.width - 8)) / zoom,
        y: Math.max(8, Math.min(position.y - (position.above ? rect.height : 0), innerHeight - rect.height - 8)) / zoom });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    (element.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? element).focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!element.contains(target) && !trigger?.current?.contains(target)) onClose();
    };
    const scroll = (event: Event) => { if (!menu.current?.contains(event.target as Node)) onClose(); };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('resize', onClose);
    window.addEventListener('scroll', scroll, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('scroll', scroll, true);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [position.x, position.y, position.above, onClose, trigger]);
  return createPortal(<div className="action-menu" role="menu" aria-label={label} ref={menu} tabIndex={-1} data-above={position.above}
    style={{ left: location.x, top: location.y }} onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape') event.preventDefault(); onClose(); return; }
      const items = [...menu.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      if (!items.length) return;
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
    }}>{actions.map(({ label, icon: Icon, run, disabled, danger }) =>
      <button key={label} role="menuitem" disabled={disabled} className={danger ? 'danger-text' : ''}
        onClick={() => { onClose(); run(); }}><Icon size={15} strokeWidth={1.7} />{label}</button>)}</div>, document.body);
}
