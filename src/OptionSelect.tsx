import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, type LucideIcon } from 'lucide-react';

export function OptionSelect<Value extends string>({ label, value, options, className, disabled, showIcon, iconOnly, triggerIcon, description, onChange, onOpenChange }: {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string; icon: LucideIcon }[];
  className: string;
  disabled?: boolean;
  showIcon?: boolean;
  iconOnly?: boolean;
  triggerIcon?: LucideIcon;
  description?: string;
  onChange(value: Value): void;
  onOpenChange?(open: boolean): void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const [expanded, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const open = expanded && !disabled;
  const selected = options.findIndex(item => item.value === value);
  const { icon, label: selectedLabel } = options[selected];
  const SelectedIcon = triggerIcon ?? icon;
  useLayoutEffect(() => {
    const list = menu.current, trigger = root.current;
    if (!open || !list || !trigger) return;
    function fitMenu() {
      if (!list || !trigger) return;
      const anchor = trigger.getBoundingClientRect();
      list.style.removeProperty('translate');
      list.style.removeProperty('max-height');
      const box = list.getBoundingClientRect();
      const above = anchor.top - 14;
      const below = innerHeight - anchor.bottom - 14;
      const prefersTop = box.bottom <= anchor.top;
      const placeTop = prefersTop ? above >= box.height || above > below : below < box.height && above > below;
      list.style.maxHeight = Math.max(0, placeTop ? above : below) + 'px';
      const dx = Math.max(8 - box.left, Math.min(0, innerWidth - 8 - box.right));
      const dy = placeTop === prefersTop ? 0 : (anchor.height + list.offsetHeight + 14) * (placeTop ? -1 : 1);
      list.style.translate = dx + 'px ' + dy + 'px';
    }
    fitMenu();
    window.addEventListener('resize', fitMenu);
    return () => window.removeEventListener('resize', fitMenu);
  }, [open]);
  useLayoutEffect(() => {
    const item = menu.current?.children[active];
    if (open && item instanceof HTMLElement) item.scrollIntoView({ block: 'nearest' });
  }, [active, open]);
  useEffect(() => {
    onOpenChange?.(open);
    return () => onOpenChange?.(false);
  }, [open, onOpenChange]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const blur = () => setOpen(false);
    document.addEventListener('pointerdown', dismiss);
    window.addEventListener('blur', blur);
    return () => { document.removeEventListener('pointerdown', dismiss); window.removeEventListener('blur', blur); };
  }, [open]);
  function choose(index: number) { onChange(options[index].value); setOpen(false); }
  return <div className={`option-select ${className}`} ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button type="button" role="combobox" aria-label={label} aria-description={description ?? selectedLabel}
      title={description ?? `${label}：${selectedLabel}`} aria-haspopup="listbox" aria-expanded={open}
      aria-controls={open ? id : undefined} aria-activedescendant={open ? `${id}-${active}` : undefined}
      className="option-select-trigger" disabled={disabled} onClick={() => { setActive(selected); setOpen(!open); }}
      onKeyDown={event => {
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          setOpen(true);
          setActive(event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 :
            open ? (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length : selected);
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (open) choose(active);
          else { setActive(selected); setOpen(true); }
        } else if (event.key === 'Escape' && open) {
          event.preventDefault(); event.stopPropagation(); setOpen(false);
        } else if (event.key === 'Tab') setOpen(false);
      }}>
      {(showIcon || iconOnly) && <SelectedIcon size={16} strokeWidth={1.7} aria-hidden="true" />}
      {!iconOnly && <><span>{selectedLabel}</span><ChevronDown className="option-select-chevron" size={13} aria-hidden="true" /></>}
    </button>
    {open && <ul ref={menu} id={id} role="listbox" aria-label={label} className="option-select-menu">
      {options.map(({ value: option, label: text, icon: Icon }, index) =>
        <li key={option} id={`${id}-${index}`} role="option" aria-selected={value === option} data-value={option}
          className={active === index ? 'highlighted' : ''} onPointerMove={() => setActive(index)}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(index)}>
          <Icon size={15} strokeWidth={1.7} aria-hidden="true" /><span>{text}</span>
          {value === option && <Check size={14} aria-hidden="true" />}
        </li>)}
    </ul>}
  </div>;
}
