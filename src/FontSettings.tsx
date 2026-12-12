import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, LoaderCircle, RefreshCw, RotateCcw, Search, Type, X } from 'lucide-react';
import { fontChoices, fontStack, normalizeFontFamily } from '../shared/fonts.mjs';

let cachedFonts: string[] | null = null;
type FontWindow = Window & { queryLocalFonts?: () => Promise<{ family: string }[]> };

export function FontSettings({ value, saving, onChange }: {
  value: string; saving: boolean; onChange(family: string): Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [fonts, setFonts] = useState<string[] | null>(cachedFonts);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(value);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(100);
  const panel = useRef<HTMLElement>(null);
  const alive = useRef(true);
  const pending = useRef(false);
  const reading = useRef(false);
  const choices = fontChoices(fonts, value);
  const selected = choices.find(item => item.value === value)?.label || value;
  const filtered = choices.filter(item => `${item.label} ${item.value}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const shown = filtered.slice(0, limit);
  const selectedVisible = shown.some(item => item.value === draft);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLInputElement>('input')?.focus();
    return () => { if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, [open]);

  async function readFonts() {
    if (reading.current) return;
    const queryLocalFonts = (window as FontWindow).queryLocalFonts;
    if (!queryLocalFonts) { setError(cachedFonts ? '当前环境无法读取本机字体，已保留原字体列表' : '当前环境无法读取本机字体，已显示常用字体'); return; }
    reading.current = true;
    setLoading(true);
    setError('');
    try {
      const result = await queryLocalFonts.call(window);
      const families = [...new Set(result.map(item => normalizeFontFamily(item.family)).filter(Boolean))];
      if (!families.length) throw new Error('empty');
      cachedFonts = families;
      if (alive.current) setFonts(families);
    } catch {
      if (alive.current) setError(cachedFonts ? '本机字体读取失败，已保留原字体列表' : '本机字体读取失败，已显示常用字体');
    } finally {
      reading.current = false;
      if (alive.current) setLoading(false);
    }
  }
  function close() { if (!pending.current) setOpen(false); }
  async function apply() {
    if (pending.current) return;
    pending.current = true;
    try { await onChange(draft); setOpen(false); }
    catch { setError('字体保存失败，请重试'); }
    finally { pending.current = false; }
  }

  return <>
    <div className="settings-label"><strong>应用字体</strong></div>
    <button className="settings-font-trigger command" title="更改字体" aria-label="更改字体" disabled={saving}
      onClick={() => {
        setDraft(value); setQuery(''); setLimit(100); setError(''); setOpen(true);
        if (!cachedFonts) void readFonts();
      }}>
      <Type size={15} /><span>{selected}</span><ChevronDown size={14} />
    </button>
    {open && createPortal(<div className="modal-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget) close();
    }} onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key === 'Tab') {
        const items = [...panel.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input')];
        const first = items[0], last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}>
      <section ref={panel} className="modal font-modal" role="dialog" aria-modal="true" aria-labelledby="font-modal-title">
        <div className="modal-heading">
          <h2 id="font-modal-title"><Type size={18} aria-hidden="true" />选择字体</h2>
          <button className="icon-button" title="关闭" aria-label="关闭字体选择" disabled={saving} onClick={close}><X size={18} /></button>
        </div>
        <div className="font-search">
          <Search size={16} aria-hidden="true" />
          <input aria-label="搜索字体" type="search" placeholder="搜索字体" value={query}
            onChange={event => { setQuery(event.target.value); setLimit(100); }} />
          <button className="icon-button" title="刷新本机字体" aria-label="刷新本机字体" disabled={loading || saving} onClick={() => void readFonts()}>
            {loading ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
          </button>
        </div>
        <div className="font-options" role="listbox" aria-label="应用字体" aria-busy={loading} onKeyDown={event => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]')];
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          items[next]?.focus();
        }}>
          {shown.map(item => <button key={item.value} role="option" aria-selected={draft === item.value}
            className={draft === item.value ? 'active' : ''} disabled={saving}
            tabIndex={draft === item.value || !selectedVisible && shown[0] === item ? 0 : -1}
            onClick={() => setDraft(item.value)}>
            <span style={{ fontFamily: fontStack(item.value) }}>{item.label}</span>
            {draft === item.value && <Check size={16} />}
          </button>)}
          {!filtered.length && <p className="font-empty">没有匹配的字体</p>}
          {filtered.length > limit && <button className="command" onClick={() => setLimit(count => count + 100)}>显示更多</button>}
        </div>
        <div className="font-preview" aria-label="字体预览" style={{ fontFamily: fontStack(draft) }}>
          <p>音乐，让生活有回响</p><span>kilikili · Music 0123456789</span>
        </div>
        {error && <p className="font-error" role="alert">{error}</p>}
        <div className="font-actions">
          <button className="command" disabled={saving} onClick={() => setDraft('')}><RotateCcw size={14} />恢复默认</button>
          <button className="command primary" disabled={saving} onClick={() => void apply()}>
            {saving ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />}确定
          </button>
        </div>
      </section>
    </div>, document.body)}
  </>;
}
