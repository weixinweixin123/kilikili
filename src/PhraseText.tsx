import { Fragment, useState } from 'react';
import { phraseCharacters, phraseMarkKind, phraseMarkPattern, phraseTools, stripPhraseMarks, type PhraseTool } from '../shared/study-phrasing.mjs';

const markerGlyph = { break: phraseTools.break.mark, sustain: '—' };

export function MarkedText({ value }: { value: string }) {
  return value.split(phraseMarkPattern).map((part, index) => {
    const kind = phraseMarkKind(part);
    return kind
      ? <span key={index} className="study-phrase-mark" data-phrase-mark={kind} aria-label={phraseTools[kind].label}>{markerGlyph[kind]}</span>
      : <Fragment key={index}>{part}</Fragment>;
  });
}

export function PhraseText({ value, tool, onToggle }: { value: string; tool: PhraseTool; onToggle(position: number): void }) {
  const [cursor, setCursor] = useState<number>();
  const chars = phraseCharacters(value).map(part => ({ ...part, kind: phraseMarkKind(part.segment) }));
  const letters = chars.filter(part => !part.kind);
  const first = letters[0];
  const boundaries = [first?.index ?? 0, ...letters.map(part => part.index + part.segment.length)];
  const position = cursor ?? boundaries[1] ?? boundaries[0];
  const { label } = phraseTools[tool];
  function boundary(element: HTMLElement, x: number, part: typeof chars[number]) {
    const rect = element.getBoundingClientRect();
    return part.kind || x < rect.left + rect.width / 2 ? part.index : part.index + part.segment.length;
  }
  return <span className="study-phrase" data-phrase-tool={tool} role="button" tabIndex={0} aria-label={`${label} ${stripPhraseMarks(value)}`}
    title={`点击字间添加或取消${label}，方向键移动，回车确认`}
    onPointerLeave={() => setCursor(undefined)} onBlur={() => setCursor(undefined)}
    onKeyDown={event => {
      if (!['Enter', ' ', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'ArrowRight') setCursor(boundaries.find(index => index > position) ?? boundaries[boundaries.length - 1]);
      else if (event.key === 'ArrowLeft') setCursor(boundaries.slice().reverse().find(index => index < position) ?? boundaries[0]);
      else onToggle(position);
    }}>
    {chars.map(part => <span key={part.index} className={part.kind ? 'study-phrase-mark' : undefined}
      data-phrase-mark={part.kind} aria-label={part.kind && phraseTools[part.kind].label}
      data-side={position === part.index ? 'left' : position === value.length && position === part.index + part.segment.length ? 'right' : undefined}
      onPointerMove={event => setCursor(boundary(event.currentTarget, event.clientX, part))}
      onClick={event => onToggle(boundary(event.currentTarget, event.clientX, part))}>{part.kind ? markerGlyph[part.kind] : part.segment}</span>)}
  </span>;
}
