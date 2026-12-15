import { useState } from 'react';
import { phraseCharacters, phraseMark } from '../shared/study-phrasing.mjs';

export function PhraseText({ value, onToggle }: { value: string; onToggle(position: number): void }) {
  const [cursor, setCursor] = useState<number>();
  const chars = phraseCharacters(value);
  const position = cursor ?? chars[0]?.segment.length ?? 0;
  function boundary(element: HTMLElement, x: number, segment: string, index: number) {
    const rect = element.getBoundingClientRect();
    return segment === phraseMark || x < rect.left + rect.width / 2 ? index : index + segment.length;
  }
  return <span className="study-phrase" role="button" tabIndex={0} aria-label={`断句 ${value}`}
    title="点击字间添加或取消断句，方向键移动，回车确认"
    onPointerLeave={() => setCursor(undefined)} onBlur={() => setCursor(undefined)}
    onKeyDown={event => {
      if (!['Enter', ' ', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'ArrowRight') setCursor(chars.find(part => part.index > position)?.index ?? value.length);
      else if (event.key === 'ArrowLeft') setCursor(chars.slice().reverse().find(part => part.index < position)?.index ?? 0);
      else onToggle(position);
    }}>
    {chars.map(({ segment, index }) => <span key={index} className={segment === phraseMark ? 'study-break' : undefined}
      data-side={position === index ? 'left' : position === value.length && position === index + segment.length ? 'right' : undefined}
      onPointerMove={event => setCursor(boundary(event.currentTarget, event.clientX, segment, index))}
      onClick={event => onToggle(boundary(event.currentTarget, event.clientX, segment, index))}>{segment}</span>)}
  </span>;
}
