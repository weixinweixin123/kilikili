import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Music2, TvMinimal } from 'lucide-react';

type Provider = 'bilibili' | 'netease';
const providers = [
  { value: 'bilibili', label: 'B站', icon: TvMinimal },
  { value: 'netease', label: '网易云', icon: Music2 },
] as const;

export function SearchProviderSelect({ value, onChange, onOpenChange }: {
  value: Provider; onChange(value: Provider): void; onOpenChange(open: boolean): void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const selected = providers.findIndex(item => item.value === value);
  useEffect(() => {
    onOpenChange(open);
    return () => onOpenChange(false);
  }, [open, onOpenChange]);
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
  function choose(index: number) { onChange(providers[index].value); setOpen(false); }
  return <div className="search-provider" ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button type="button" role="combobox" aria-label="搜索来源" aria-haspopup="listbox" aria-expanded={open}
      aria-controls={open ? id : undefined} aria-activedescendant={open ? `${id}-${active}` : undefined}
      className="search-provider-trigger" onClick={() => { setActive(selected); setOpen(!open); }}
      onKeyDown={event => {
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          setOpen(true);
          setActive(event.key === 'Home' ? 0 : event.key === 'End' ? providers.length - 1 :
            open ? (active + (event.key === 'ArrowDown' ? 1 : -1) + providers.length) % providers.length : selected);
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (open) choose(active);
          else { setActive(selected); setOpen(true); }
        } else if (event.key === 'Escape' && open) {
          event.preventDefault(); event.stopPropagation(); setOpen(false);
        } else if (event.key === 'Tab') setOpen(false);
      }}>
      <span>{providers[selected].label}</span><ChevronDown size={13} aria-hidden="true" />
    </button>
    {open && <ul id={id} role="listbox" aria-label="搜索来源" className="search-provider-menu">
      {providers.map(({ value: provider, label, icon: Icon }, index) =>
        <li key={provider} id={`${id}-${index}`} role="option" aria-selected={value === provider}
          className={active === index ? 'highlighted' : ''} onPointerMove={() => setActive(index)}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(index)}>
          <Icon size={15} aria-hidden="true" /><span>{label}</span>
          {value === provider && <Check size={14} aria-hidden="true" />}
        </li>)}
    </ul>}
  </div>;
}
