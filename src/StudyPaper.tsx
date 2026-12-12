import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { StudyLine } from './LyricStudy';
import { anchorLookup, locateInk, strokeCenter, type Mark, type Point } from './studyInk';
import { createPreview, cutStroke, drawPath, insideLasso, sampleStroke, selectionOutline, strokePieces } from './inkGeometry';
import { InkToolbar, useInkPreferences, type Tool, type Shape } from './InkToolbar';
import { useEventCallback } from './useEventCallback';
import './study-ink.css';

type Label = Extract<Mark, { kind: 'text' }>;
type InkElement = SVGElement | HTMLElement;
type Cut = { samples: (Point | null)[]; element: InkElement; paths?: string[] };
type Gesture = { pointer: number } & (
  | { kind: 'stroke'; points: Point[]; brush: 'marker' | 'pen'; color: string; size: number; shape?: Shape; trace: ReturnType<typeof createPreview> }
  | { kind: 'lasso'; points: Point[] }
  | { kind: 'erase'; ids: Set<string>; cuts: Map<string, Cut>; last: Point }
  | { kind: 'move'; start: Point; elements: InkElement[]; label?: Label }
  | { kind: 'hand'; startY: number; scrollTop: number; scroller: HTMLElement }
);

function pointAt(event: PointerEvent<HTMLDivElement>) {
  const bounds = event.currentTarget.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

function elements(page: HTMLElement) {
  return Array.from(page.querySelectorAll<InkElement>('[data-ink-id]'));
}

function eraseAlong(action: Extract<Gesture, { kind: 'erase' }>, event: PointerEvent<HTMLDivElement>,
  partial: boolean, positions: Map<string, Point>) {
  const { last, ids, cuts } = action;
  const dx = event.clientX - last.x, dy = event.clientY - last.y;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 4));
  const bounds = event.currentTarget.getBoundingClientRect();
  for (let i = 1; i <= steps; i++) {
    const x = last.x + dx * i / steps, y = last.y + dy * i / steps;
    const hit = document.elementFromPoint(x, y);
    const element = hit?.closest<InkElement>('[data-ink-id]');
    if (!element || !event.currentTarget.contains(element)) continue;
    const id = element.dataset.inkId!;
    const path = element.querySelector('path');
    const origin = positions.get(id);
    if (partial && path && origin) {
      const cut: Cut = cuts.get(id) ?? { samples: sampleStroke(path), element };
      const point = { x: x - bounds.left - origin.x, y: y - bounds.top - origin.y };
      if (cutStroke(cut.samples, point, 9 + Number(path.getAttribute('stroke-width')) / 2)) {
        cut.paths = undefined;
        cuts.set(id, cut);
      }
    } else {
      ids.add(id);
      element.style.visibility = 'hidden';
    }
  }
  action.last = { x: event.clientX, y: event.clientY };
}

function paintPreview(action: Gesture, path: SVGPathElement) {
  if (action.kind === 'erase') {
    for (const cut of action.cuts.values()) {
      if (cut.paths) continue;
      cut.paths = strokePieces(cut.samples);
      const data = cut.paths.join('');
      cut.element.querySelectorAll('path').forEach(item => item.setAttribute('d', data));
    }
  } else if (action.kind === 'lasso') {
    const points = selectionOutline(action.points);
    path.setAttribute('d', 'M' + points.map(p => p.x + ' ' + p.y).join('L') + 'Z');
  } else if (action.kind === 'stroke') {
    path.setAttribute('d', action.shape ? drawPath(action.points, { x: 0, y: 0 }, action.shape) : action.trace.path());
  }
}

const SavedStroke = memo(function SavedStroke({ item, point, selected, interactive }: {
  item: Exclude<Mark, Label>; point: Point; selected: boolean; interactive: boolean;
}) {
  return <g data-ink-id={item.id} data-kind={item.kind} data-selected={selected}
    transform={`translate(${point.x} ${point.y})`}>
    <path stroke={item.color} strokeWidth={item.size} opacity={item.kind === 'marker' ? .36 : 1} d={item.path} />
    {interactive && <path stroke="transparent" strokeWidth={item.size + 12} d={item.path} />}
  </g>;
});

export function StudyPaper({ lines, active, toolbar, marks, onChange, remoteVersion, onDone, children }: {
  lines: StudyLine[]; active: boolean; toolbar: RefObject<HTMLDivElement | null>;
  marks: Mark[]; onChange(marks: Mark[]): void; remoteVersion: number;
  onDone(): void; children: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  const preview = useRef<SVGPathElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [tool, setTool] = useState<Tool>('pen');
  const lastPen = useRef<Tool>('pen');
  const { prefs, update } = useInkPreferences();
  const { color, size } = tool === 'marker' || tool === 'text' || tool === 'shape' ? prefs[tool] : prefs.pen;
  const [positions, setPositions] = useState(new Map<string, Point>());
  const [draft, setDraft] = useState<{ label: Label; point: Point } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const selection = useMemo(() => new Set(selected), [selected]);
  const undo = useRef<Mark[][]>([]);
  const redo = useRef<Mark[][]>([]);
  const cursor = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  function schedulePaint() {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (gesture.current && preview.current) paintPreview(gesture.current, preview.current);
    });
  }
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const layout = useRef(new WeakMap<Mark, Point>());
  const hasMarks = marks.length > 0;
  const measure = useEventCallback(() => {
    if (page.current && marks.length) setPositions(locateInk(page.current, lines, marks, layout.current));
  });
  useLayoutEffect(() => {
    if (!hasMarks) return;
    const paper = page.current!;
    const invalidate = () => {
      layout.current = new WeakMap();
      measure();
    };
    const observer = new ResizeObserver(invalidate);
    observer.observe(paper);
    paper.querySelectorAll('[data-lyric-index]').forEach(row => observer.observe(row));
    const textChanges = new MutationObserver(invalidate);
    textChanges.observe(paper.firstElementChild!, { subtree: true, childList: true, characterData: true });
    return () => { observer.disconnect(); textChanges.disconnect(); layout.current = new WeakMap(); };
  }, [lines, hasMarks, measure]);
  useLayoutEffect(measure, [marks, lines, measure]);

  function commit(next: Mark[]) {
    undo.current.push(marks);
    if (undo.current.length > 80) undo.current.shift();
    redo.current = [];
    onChange(next);
  }

  const travel = useEventCallback((back: boolean) => {
    if (gesture.current) return;
    const next = (back ? undo : redo).current.pop();
    if (!next) return;
    (back ? redo : undo).current.push(marks);
    setSelected([]);
    onChange(next);
  });

  function saveText(value: string) {
    if (!draft) return;
    setDraft(null);
    const { label } = draft;
    const text = value.trim();
    if (text === label.text) return;
    const next = marks.filter(item => item.id !== label.id);
    if (text) next.push({ ...label, text });
    commit(next);
  }

  function select(tool: Tool) {
    setSelected([]);
    setTool(tool);
    if (tool === 'pen' || tool === 'marker' || tool === 'shape' || tool === 'text') lastPen.current = tool;
  }

  function removeSelection() {
    if (!selected.length) return;
    commit(marks.filter(mark => !selection.has(mark.id)));
    setSelected([]);
  }

  function transformSelection(ids: string[], dx: number, dy: number, copy = false, scale = 1) {
    const paper = page.current!;
    const chosen = new Set(ids);
    const anchorAt = anchorLookup(paper, lines);
    const center = strokeCenter(ids.flatMap(id => positions.has(id) ? [positions.get(id)!] : []));
    const moved: Mark[] = [];
    for (const mark of marks) {
      const point = positions.get(mark.id);
      if (!point || !chosen.has(mark.id)) continue;
      const anchor = anchorAt({
        x: Math.max(0, Math.min(paper.clientWidth - 1, center.x + (point.x - center.x) * scale + dx)),
        y: Math.max(0, Math.min(paper.clientHeight - 1, center.y + (point.y - center.y) * scale + dy)),
      });
      const size = scale === 1 ? mark.size : Math.max(mark.kind === 'text' ? 8 : .5, Math.min(96, mark.size * scale));
      const next = { ...mark, size, id: copy ? crypto.randomUUID() : mark.id, anchor };
      // All saved M/L/Q coordinates are relative to the mark's anchor.
      if (scale !== 1 && next.kind !== 'text') {
        next.path = next.path.replace(/-?\d+(?:\.\d+)?/g, value => (Number(value) * scale).toFixed(2));
      }
      moved.push(next);
    }
    if (!moved.length) return;
    commit([...(copy ? marks : marks.filter(mark => !chosen.has(mark.id))), ...moved]);
    if (copy) setSelected(moved.map(item => item.id));
  }

  const cancel = useEventCallback(() => {
    const action = gesture.current;
    gesture.current = null;
    preview.current?.removeAttribute('d');
    if (!action || !page.current) return;
    for (const element of elements(page.current)) {
      element.style.visibility = '';
      element.style.translate = '';
      const id = element.dataset.inkId!;
      if (action.kind === 'erase' && action.cuts.has(id)) {
        const original = marks.find(mark => mark.id === id);
        if (original && original.kind !== 'text') {
          element.querySelectorAll('path').forEach(path => path.setAttribute('d', original.path));
        }
      }
    }
  });

  useEffect(() => {
    undo.current = [];
    redo.current = [];
    setSelected([]);
    cancel();
  }, [remoteVersion, cancel]);

  const handleKey = useEventCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || document.querySelector('.modal, .comments-panel') ||
      event.target instanceof HTMLElement && event.target.closest('input,textarea,[contenteditable]')) return;
    if (event.key === 'Escape' && (gesture.current || selected.length)) {
      event.preventDefault();
      if (gesture.current) cancel();
      else setSelected([]);
    }
    if (gesture.current) return;
    if (selected.length && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
      transformSelection(selected, dx, dy);
      return;
    }
    if (selected.length && ['Delete', 'Backspace'].includes(event.key)) { event.preventDefault(); removeSelection(); }
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'd' && selected.length) {
      event.preventDefault();
      transformSelection(selected, 16, 16, true);
    }
    if (key === 'z' || key === 'y') { event.preventDefault(); travel(key === 'z' && !event.shiftKey); }
  });
  useEffect(() => {
    if (!active) { cancel(); setDraft(null); setSelected([]); return; }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [active, handleKey, cancel]);

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!active || gesture.current || event.button !== 0 || event.target instanceof HTMLTextAreaElement) return;
    if (draft) { event.preventDefault(); page.current?.querySelector('textarea')?.blur(); return; }
    event.preventDefault();
    const point = pointAt(event);
    const pointer = event.pointerId;
    const paper = page.current!;
    const target = (event.target as Element).closest<InkElement>('[data-ink-id]');
    event.currentTarget.setPointerCapture(pointer);
    if (tool === 'hand') {
      const scroller = paper.parentElement!;
      gesture.current = { kind: 'hand', pointer, startY: event.clientY, scrollTop: scroller.scrollTop, scroller };
    } else if (tool === 'lasso') {
      if (target) {
        const id = target.dataset.inkId!;
        const ids = selected.includes(id) ? selected : [id];
        setSelected(ids);
        gesture.current = { kind: 'move', pointer, start: point,
          elements: elements(paper).filter(element => ids.includes(element.dataset.inkId!)) };
      } else {
        setSelected([]);
        gesture.current = { kind: 'lasso', pointer, points: [point] };
      }
    } else if (tool === 'text') {
      const label = marks.find(item => item.id === target?.dataset.inkId);
      if (target && label?.kind === 'text') {
        gesture.current = { kind: 'move', pointer, start: point, label, elements: [target] };
      } else {
        point.x = Math.max(0, Math.min(point.x, paper.clientWidth - size * 5));
        point.y = Math.max(0, Math.min(point.y - size * .7, paper.clientHeight - 40));
        setDraft({ point, label: { id: crypto.randomUUID(), kind: 'text', anchor: anchorLookup(paper, lines)(point), color, size, text: '' } });
      }
    } else if (tool === 'eraser') {
      gesture.current = { kind: 'erase', pointer, ids: new Set(), cuts: new Map(), last: { x: event.clientX, y: event.clientY } };
      eraseAlong(gesture.current, event, prefs.partial, positions);
      schedulePaint();
    } else {
      const shape = tool === 'shape' ? prefs.shapeType : event.shiftKey || tool === 'marker' && prefs.straight ? 'line' : undefined;
      const trace = createPreview();
      trace.append(point);
      gesture.current = { kind: 'stroke', pointer, points: [point], brush: tool === 'marker' ? 'marker' : 'pen', color, size, shape, trace };
      preview.current!.setAttribute('d', trace.path());
    }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const action = gesture.current;
    if (!action && tool !== 'eraser') return;
    const point = pointAt(event);
    if (cursor.current) cursor.current.style.translate = `${point.x}px ${point.y}px`;
    if (!action || action.pointer !== event.pointerId) return;
    if (action.kind === 'hand') {
      action.scroller.scrollTop = action.scrollTop + action.startY - event.clientY;
    } else if (action.kind === 'erase') {
      eraseAlong(action, event, prefs.partial, positions);
      schedulePaint();
    }
    else if (action.kind === 'move') {
      const offset = `${point.x - action.start.x}px ${point.y - action.start.y}px`;
      for (const element of action.elements) element.style.translate = offset;
    } else {
      const last = action.points[action.points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) < .65) return;
      const shape = action.kind === 'stroke' ? action.shape : undefined;
      if (shape) {
        if (action.kind === 'stroke' && action.brush === 'marker' && Math.abs(point.y - action.points[0].y) < 10) {
          point.y = action.points[0].y;
        }
        action.points[1] = point;
      } else {
        action.points.push(point);
        if (action.kind === 'stroke') action.trace.append(point);
      }
      schedulePaint();
    }
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const action = gesture.current;
    if (!action || action.pointer !== event.pointerId) return;
    move(event);
    gesture.current = null;
    const paper = page.current!;
    preview.current!.removeAttribute('d');
    if (action.kind === 'stroke') {
      const center = strokeCenter(action.points);
      commit([...marks, { id: crypto.randomUUID(), kind: action.brush, size: action.size, color: action.color,
        anchor: anchorLookup(paper, lines)(center), path: drawPath(action.points, center, action.shape) }]);
    } else if (action.kind === 'lasso') {
      const bounds = paper.getBoundingClientRect();
      const outline = selectionOutline(action.points);
      setSelected(elements(paper).filter(element => {
        const box = element.getBoundingClientRect();
        return insideLasso(outline, box.x + box.width / 2 - bounds.x, box.y + box.height / 2 - bounds.y);
      }).map(element => element.dataset.inkId!));
    } else if (action.kind === 'erase') {
      if (action.ids.size || action.cuts.size) {
        const next: Mark[] = [];
        for (const mark of marks) {
          if (action.ids.has(mark.id)) continue;
          const cut = action.cuts.get(mark.id);
          if (!cut || mark.kind === 'text') next.push(mark);
          else for (const path of cut.paths ?? strokePieces(cut.samples)) next.push({ ...mark, id: crypto.randomUUID(), path });
        }
        commit(next);
      }
      if (prefs.autoReturn) select(lastPen.current);
    } else if (action.kind === 'move') {
      for (const element of action.elements) element.style.translate = '';
      const point = pointAt(event);
      const dx = point.x - action.start.x, dy = point.y - action.start.y;
      if (Math.hypot(dx, dy) >= 3) transformSelection(action.elements.map(item => item.dataset.inkId!), dx, dy);
      else if (action.label) setDraft({ label: action.label, point: positions.get(action.label.id)! });
    }
  }

  // Playback advances the current lyric independently of the saved drawing.
  const interactive = active && (tool === 'eraser' || tool === 'lasso');
  const drawing = useMemo(() => {
    const strokes: ReactNode[] = [];
    const labels: ReactNode[] = [];
    for (const item of marks) {
      const point = positions.get(item.id);
      if (!point) continue;
      if (item.kind !== 'text') {
        strokes.push(<SavedStroke key={item.id} item={item} point={point} selected={selection.has(item.id)}
          interactive={interactive} />);
      } else if (draft?.label.id !== item.id) {
        labels.push(<span className="ink-label" data-selected={selection.has(item.id)} key={item.id} data-ink-id={item.id}
          style={{ left: point.x, top: point.y, color: item.color, fontSize: item.size }}>{item.text}</span>);
      }
    }
    return { strokes, labels };
  }, [marks, positions, selection, interactive, draft?.label.id]);

  return <div className="study-paper" ref={page}>
    {toolbar.current && active && createPortal(<InkToolbar tool={tool} select={select} prefs={prefs} update={update}
      canUndo={!!undo.current.length} canRedo={!!redo.current.length} travel={travel} selection={selected.length}
      onColor={value => commit(marks.map(mark => selection.has(mark.id) ? { ...mark, color: value } : mark))}
      onScale={factor => transformSelection(selected, 0, 0, false, factor)}
      onCopy={() => transformSelection(selected, 16, 16, true)} onDelete={removeSelection} onDone={onDone} />, toolbar.current)}
    <div inert={active}>{children}</div>
    <div className="ink-layer" data-tool={active ? tool : undefined} data-marker-only={tool === 'eraser' && prefs.markerOnly}
      onPointerDown={begin} onPointerMove={move} onPointerUp={finish}
      onLostPointerCapture={event => { if (gesture.current?.pointer === event.pointerId) cancel(); }}
      onContextMenu={event => event.preventDefault()}>
      <svg width="100%" height="100%" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {drawing.strokes}
        <path ref={preview} stroke={tool === 'lasso' ? 'var(--blue)' : color} strokeWidth={tool === 'lasso' ? 1.5 : size}
          strokeDasharray={tool === 'lasso' ? '5 4' : undefined} fill={tool === 'lasso' ? 'var(--blue-soft)' : 'none'}
          opacity={tool === 'marker' ? .36 : 1} />
      </svg>
      {active && tool === 'eraser' && <div className="ink-eraser" ref={cursor} />}
      {drawing.labels}
      {active && draft && <textarea aria-label="文字批注" autoFocus defaultValue={draft.label.text} placeholder="写点什么"
          style={{ left: draft.point.x, top: draft.point.y, color: draft.label.color, fontSize: draft.label.size,
            maxWidth: `min(16em, 100% - ${draft.point.x}px)`, minWidth: `min(5em, 100% - ${draft.point.x}px)` }}
        onBlur={event => saveText(event.currentTarget.value)}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') { event.preventDefault(); setDraft(null); }
          if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.blur(); }
        }} />}
    </div>
  </div>;
}
