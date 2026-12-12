import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Eye, EyeOff, NotebookTabs, Search, X } from 'lucide-react';
import { formatTime } from '../shared/bilibili.mjs';
import type { StudyEntries, StudyLine } from './LyricStudy';
import type { StudyNote } from './StudyAnnotations';
import type { Mark } from './studyInk';

const filters = ['全部', '笔迹', '文字', '词句', '读音'] as const;

function describe(notes?: StudyNote[]) {
  return (notes ?? []).map(note => [note.kind, note.text].filter(Boolean).join(' '));
}

function indexNotes(lines: StudyLine[], entries: StudyEntries, marks: Mark[]) {
  const ink = new Map<string, Mark[]>();
  for (const mark of marks) {
    const key = mark.anchor.line;
    if (!ink.has(key)) ink.set(key, []);
    ink.get(key)!.push(mark);
  }
  return lines.flatMap((line, index) => {
    const entry = entries[line.id];
    const drawings = ink.get(line.id) ?? [];
    if (!entry && !drawings.length) return [];
    const words = Object.entries(entry?.words ?? {});
    const text = drawings.flatMap(item => item.kind === 'text' ? [item.text] : []);
    const strokes = drawings.length - text.length;
    const notes = [...describe(entry?.notes), entry?.note, entry?.translation, entry?.original && '断句与原文'].filter(Boolean);
    const reading = [entry?.hiragana, entry?.romanized].filter(Boolean);
    for (const [key, word] of words) {
      const term = key.slice(key.indexOf(':') + 1);
      notes.push(...describe(word.notes).map(value => term + ' · ' + value));
      if (word.hiragana || word.romanized) reading.push([term, word.hiragana, word.romanized].filter(Boolean).join(' '));
    }
    const sections = {
      笔迹: strokes ? [strokes + ' 笔'] : [],
      文字: text,
      词句: notes,
      读音: reading,
    };
    const title = entry?.original || line.text || '间奏';
    const time = line.time === null ? '第 ' + (index + 1) + ' 行' : formatTime(line.time);
    const all = [...text, ...notes, ...reading, ...sections.笔迹];
    const search = [time, title, line.text, line.translation, line.romanized, ...all].join(' ').toLowerCase();
    return [{ index, title, time, search, sections: { ...sections, 全部: all } }];
  });
}

export function StudyNotebook({ lines, entries, marks, hidden, onVisibility, onOpen, onJump }: {
  lines: StudyLine[]; entries: StudyEntries; marks: Mark[]; hidden: boolean;
  onVisibility(): void; onOpen(): void; onJump(index: number): void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<typeof filters[number]>('全部');
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useMemo(() => open ? indexNotes(lines, entries, marks) : [], [open, lines, entries, marks]);
  const keyword = query.trim().toLowerCase();
  const results = items.filter(item => item.sections[filter].length && item.search.includes(keyword));

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function jump(index: number) {
    close();
    onJump(index);
  }
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  return <div ref={container} className="study-notebook">
    <button ref={trigger} className="icon-button" title="批注目录" aria-label="批注目录" aria-expanded={open}
      onClick={() => { if (!open) onOpen(); setOpen(!open); }}><NotebookTabs size={17} /></button>
    {open && <section className="study-index" role="dialog" aria-label="本曲批注">
      <header><strong>批注目录</strong><span>{results.length} 句</span>
        <button className="icon-button" title="关闭目录" aria-label="关闭目录" onClick={close}><X size={16} /></button>
      </header>
      <label><Search size={15} /><input type="search" autoFocus placeholder="搜索歌词、批注或读音" aria-label="搜索批注"
        value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.key !== 'Enter' || !results.length) return;
          event.preventDefault();
          jump(results[0].index);
        }} /></label>
      <div className="study-index-filters">{filters.map(name => <button key={name} aria-pressed={name === filter}
        onClick={() => setFilter(name)}>{name}</button>)}</div>
      <div className="study-index-list" key={filter + keyword}>
        {results.map(item => <button key={item.index} onClick={() => jump(item.index)}>
          <time>{item.time}</time><span><strong>{item.title}</strong>
            <small>{item.sections[filter].join('  ·  ')}</small></span><ChevronRight size={14} />
        </button>)}
        {!results.length && <p>{items.length ? '没有匹配的批注' : '还没有批注'}</p>}
      </div>
    </section>}
    {!!marks.length && <button className="icon-button" title={hidden ? '显示自由批注' : '隐藏自由批注'}
      aria-label={hidden ? '显示自由批注' : '隐藏自由批注'} onClick={() => { setOpen(false); onVisibility(); }}>
      {hidden ? <EyeOff size={17} /> : <Eye size={17} />}
    </button>}
  </div>;
}
