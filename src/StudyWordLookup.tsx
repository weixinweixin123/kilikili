import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MarkedText, PhraseText } from './PhraseText';
import { Pencil, Volume2, X } from 'lucide-react';
import { phraseMarkKind, stripPhraseMarks, type PhraseTool } from '../shared/study-phrasing.mjs';
import { StudyNotes, type StudyEditMode, type WordEdit, type WordTarget } from './StudyAnnotations';
import { isStudyVoicePreset, type StudyVoice } from '../shared/study-voices.mjs';
import { StudyVoiceSelect, useSystemStudyVoices } from './StudyVoiceSelect';
import { useStudyPronunciation } from './useStudyPronunciation';

export type StudyWord = { text: string; language: 'ja' | 'en'; reading?: string; pronunciation?: string; edit(): void };
export type StudyWordSelection = { word: StudyWord; anchor: HTMLButtonElement };
export type JapaneseWord = { text: string; reading: string; romanized: string };
export type WordDefinition = { headword: string; reading: string; meanings: string[]; explanation?: string };

const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const english = /^\p{Script=Latin}[\p{Script=Latin}\p{M}'’-]*$/u;
const japaneseTerm = /^[\p{L}\p{M}][\p{L}\p{M}ー・]*$/u;
const japaneseWords = new Intl.Segmenter('ja', { granularity: 'word' });
const englishWordSegments = new Intl.Segmenter('en', { granularity: 'word' });

export function studyWordSegments(text: string, isJapanese: boolean, words?: JapaneseWord[]): JapaneseWord[] {
  if (isJapanese && words?.map(word => word.text).join('') === text) {
    // Keep contractions intact when English words appear inside a Japanese lyric.
    const result: JapaneseWord[] = [];
    let other = '';
    for (const word of words) {
      if (!japanese.test(word.text)) { other += word.text; continue; }
      result.push(...studyWordSegments(other, false), word);
      other = '';
    }
    result.push(...studyWordSegments(other, false));
    return result;
  }
  const result: JapaneseWord[] = [];
  for (const { segment } of (isJapanese ? japaneseWords : englishWordSegments).segment(text)) {
    const previous = result.at(-1);
    if (previous && /^['’]$/.test(segment) && /^[a-z]{2,}in$/i.test(previous.text)) {
      previous.text += segment;
      previous.reading += segment;
      previous.romanized += segment;
    } else result.push({ text: segment, reading: segment, romanized: segment });
  }
  return result;
}

export function StudyWordButton({ term, reading, pronunciation, isJapanese, onSelect, onEdit, children }: {
  term: string; reading?: string; pronunciation?: string; isJapanese: boolean;
  onSelect(selection: StudyWordSelection): void; onEdit(): void; children: ReactNode;
}) {
  const language = isJapanese && japanese.test(term) && japaneseTerm.test(term) ? 'ja' : english.test(term) ? 'en' : null;
  if (!language || term.length > 80) return children;
  return <button className="study-word" aria-label={`点读 ${term}`} aria-haspopup="dialog"
    title="点击点读，右键编辑标注" onContextMenu={event => { event.preventDefault(); onEdit(); }}
    onClick={event => onSelect({ word: { text: term, language, reading, pronunciation, edit: onEdit }, anchor: event.currentTarget })}>{children}</button>;
}

export function StudyWordText({ value, isJapanese, words, edits, onSelect, onEdit, phrasing }: {
  phrasing?: { tool: PhraseTool; toggle(position: number): void };
  value: string; isJapanese: boolean; words?: JapaneseWord[];
  edits?: Record<string, WordEdit>; onEdit(target: WordTarget, mode?: StudyEditMode): void;
  onSelect(selection: StudyWordSelection): void;
}) {
  const text = stripPhraseMarks(value);
  const end = [0];
  for (let index = 0; index < value.length; index++) {
    if (!phraseMarkKind(value[index])) end.push(index + 1);
  }
  let offset = 0;
  return <>{studyWordSegments(text, isJapanese, words).map(({ text: term, reading }) => {
    const start = offset;
    offset += term.length;
    const part = value.slice(end[start], offset === text.length ? value.length : end[offset]);
    const key = `${start}:${term}`;
    const target = { key, text: term };
    const edit = () => onEdit(target);
    return <span key={key} data-study-word={key}>{phrasing ? <PhraseText value={part} tool={phrasing.tool} onToggle={pos => phrasing.toggle(end[start] + pos)} /> :
        <StudyWordButton term={term} reading={reading} isJapanese={isJapanese}
          onEdit={edit} onSelect={onSelect}><MarkedText value={part} /></StudyWordButton>}
      <StudyNotes compact notes={edits?.[key]?.notes} onEdit={() => onEdit(target, 'notes')} /></span>;
  })}{!text && <MarkedText value={value} />}</>;
}

export function StudyWordLookup({ word, anchor, voice, onVoiceChange, onClose }: StudyWordSelection & {
  voice: StudyVoice; onVoiceChange(value: StudyVoice): void; onClose(restoreFocus?: boolean): void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [meaning, setMeaning] = useState<WordDefinition>();
  const [lookupStatus, setLookupStatus] = useState<'loading' | 'failed' | 'done'>('loading');
  const voices = useSystemStudyVoices();
  const available = isStudyVoicePreset(voice) || voices?.some(({ id }) => id === voice);
  const { status: voiceStatus, play } = useStudyPronunciation(word.pronunciation || word.text, word.language, voice, available);

  useLayoutEffect(() => {
    const element = panel.current!;
    element.showPopover();
    element.focus({ preventScroll: true });
    function position() {
      const rect = anchor.getBoundingClientRect();
      const width = element.offsetWidth;
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left));
      const top = rect.bottom + 7 + element.offsetHeight <= window.innerHeight
        ? rect.bottom + 7 : Math.max(8, rect.top - element.offsetHeight - 7);
      element.style.left = `${left}px`;
      element.style.top = `${top}px`;
    }
    const observer = new ResizeObserver(position);
    observer.observe(element);
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!element.contains(target) && !target.closest('.study-word')) onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || element.querySelector('select:open')) return;
      event.preventDefault();
      onClose(true);
    };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', escape, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('keydown', escape, true);
      element.hidePopover();
    };
  }, [anchor, onClose]);

  useEffect(() => {
    let active = true;
    const lookup = window.shengban?.lookupStudyWord;
    if (lookup) {
      void lookup(word.text, word.language).then(result => {
        if (active) { setMeaning(result); setLookupStatus('done'); }
      }).catch(() => { if (active) setLookupStatus('failed'); });
    } else setLookupStatus('failed');
    return () => { active = false; };
  }, [word.text, word.language]);

  const reading = word.pronunciation || (word.language === 'ja' && word.reading && word.reading !== word.text ? word.reading : meaning?.reading);
  const headword = meaning?.headword !== word.text ? meaning?.headword : undefined;
  return <div className="study-word-popup" popover="manual" role="dialog" aria-label={`${word.text}的词义`} tabIndex={-1} ref={panel}>
    <div className="study-word-popup-heading">
      <strong lang={word.language}>{word.text}</strong>
      <button className="icon-button" disabled={voiceStatus === 'loading' || voiceStatus === 'unavailable'} aria-label="再读一次"
        title="再读一次" onClick={() => void play()}><Volume2 size={17} /></button>
      <button className="icon-button" aria-label="关闭词义" onClick={() => onClose(true)}><X size={17} /></button>
    </div>
    {(reading || headword) && <p className="study-word-reading">
      {reading && <span lang={word.language === 'ja' ? 'ja' : undefined}>{reading}</span>}
      {headword && <span>{word.language === 'ja' ? '原形 ' : ''}<span lang={word.language}>{headword}</span></span>}
    </p>}
    {meaning?.meanings.length ? <ul>{meaning.meanings.map(value => <li key={value}>{value}</li>)}</ul>
      : <p role="status">{lookupStatus === 'loading' ? '正在查询词义' : lookupStatus === 'failed' ? '词典连接失败，重新点击单词可再试' : '暂未收录中文释义'}</p>}
    {meaning?.explanation && <p className="study-word-explanation">{meaning.explanation}</p>}
    {voiceStatus === 'failed' && <p className="study-word-status" role="status">朗读暂不可用，点击扬声器重试</p>}
    {voiceStatus === 'unavailable' && <p className="study-word-status" role="status">当前设备没有安装这个人声</p>}
    {voiceStatus === 'play' && <p className="study-word-status" role="status">点击扬声器播放读音</p>}
    <div className="study-word-actions">
      <button type="button" className="study-edit-word" onClick={word.edit}><Pencil size={13} />
        {word.language === 'ja' ? '修改唱法与注释' : '编辑词语注释'}</button>
      <label><span>人声</span><StudyVoiceSelect label="点读人声" language={word.language} value={voice}
        systemVoices={voices} onChange={onVoiceChange} /></label>
    </div>
  </div>;
}
