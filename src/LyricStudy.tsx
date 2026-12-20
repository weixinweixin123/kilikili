import { Fragment, memo, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AudioLines, Pencil, Play } from 'lucide-react';
import { formatTime } from '../shared/bilibili.mjs';
import { StudyWordButton, StudyWordText, studyWordSegments, type JapaneseWord, type StudyWordSelection } from './StudyWordLookup';
import { savedNotes, StudyNoteFields, StudyNotes, StudyWordForm,
  type StudyEditMode, type StudyNote, type WordEdit, type WordTarget } from './StudyAnnotations';
import { isInkTool, type StudyTool } from './InkToolbar';
import './lyric-study.css';
import { MarkedText, PhraseText } from './PhraseText';
import { phraseMarkKind, stripPhraseMarks, togglePhraseMark, type PhraseTool } from '../shared/study-phrasing.mjs';

export type StudyLine = {
  id: string;
  time: number | null;
  text: string;
  translation: string;
  romanized: string;
};
export type JapaneseReading = { hiragana: string; romanized: string; words: JapaneseWord[] } | null;
type StudyField = 'original' | 'hiragana' | 'romanized' | 'translation';
type StudyEntry = Partial<Record<StudyField, string>> & {
  note?: string;
  notes?: StudyNote[];
  words?: Record<string, WordEdit>;
};
export type StudyEntries = Record<string, StudyEntry>;

const fields = [
  { key: 'original', label: '原文', lang: 'ja' },
  { key: 'hiragana', label: '平假名', lang: 'ja' },
  { key: 'romanized', label: '罗马音', lang: 'ja-Latn' },
  { key: 'translation', label: '中文', lang: 'zh' },
] as const;
type SetStudyEntry = (line: StudyLine, entry: StudyEntry) => void;
type EditStudyLine = (index: number, target?: WordTarget, mode?: StudyEditMode) => void;
type PhraseEditor = {
  tool: PhraseTool;
  toggle(key: StudyField, position: number, word?: { key: string; value: string; fallback: string }): void;
};
const creditPrefix = /^\s*(?:作[词詞曲]|[编編]曲|[词詞]曲|[词詞]|曲|演唱|制作人|製作人|混音|录音|监制|吉他|贝斯|和声|母带|lyrics by|composed by|arranged by|produced by)\s*[:：]/i;

function defaults(line: StudyLine, reading?: JapaneseReading) {
  return {
    original: line.text,
    hiragana: reading?.hiragana || '',
    romanized: line.romanized || reading?.romanized || '',
    translation: line.translation,
  };
}

function lineNotes(entry?: StudyEntry): StudyNote[] {
  return entry?.notes ?? (entry?.note ? [{ kind: '笔记', text: entry.note }] : []);
}

function replaceNotes<T extends { notes?: StudyNote[]; note?: string }>(entry: T, notes: StudyNote[]): T {
  const next = { ...entry };
  delete next.note;
  if (notes.length) next.notes = notes;
  else delete next.notes;
  return next;
}

function replaceWord(entry: StudyEntry | undefined, key: string, edit: WordEdit): StudyEntry {
  const next = { ...entry };
  const words = { ...entry?.words };
  if (Object.keys(edit).length) words[key] = edit;
  else delete words[key];
  if (Object.keys(words).length) next.words = words;
  else delete next.words;
  return next;
}

function splitByReading(value: string, parts: string[], ignoreSpaces = false) {
  const normalize = (text: string) => stripPhraseMarks(ignoreSpaces ? text.replace(/\s/g, '') : text)
    .replace(/[A-Z]/g, letter => letter.toLowerCase());
  // Match against the reading before distributing existing spacing and markers.
  if (normalize(value) !== normalize(parts.join(''))) return null;
  const boundaries: number[] = [];
  for (let index = 0; index < value.length; index++) {
    if (!phraseMarkKind(value[index]) && !(ignoreSpaces && /\s/.test(value[index]))) boundaries.push(index);
  }
  boundaries.push(value.length);
  let offset = 0;
  let start = 0;
  return parts.map(part => {
    const length = normalize(part).length;
    if (!length) return '';
    offset += length;
    const end = boundaries[offset];
    const segment = value.slice(start, end);
    start = end;
    return ignoreSpaces ? segment.trim() : segment;
  });
}

function alignedReading(content: ReturnType<typeof defaults>, reading: JapaneseReading | undefined, entry?: StudyEntry) {
  if (!reading) return null;
  const text = stripPhraseMarks(content.original);
  if (reading.words.map(word => word.text).join('') !== text) return null;
  const words = studyWordSegments(text, true, reading.words);
  const original = splitByReading(content.original, words.map(word => word.text));
  if (!original) return null;
  const kana = words.map(word => word.reading);
  const romaji = words.map(word => word.romanized);
  const hiragana = splitByReading(content.hiragana, kana) ?? (!entry?.hiragana ? kana : null);
  const romanized = splitByReading(content.romanized, romaji, true) ?? (!entry?.romanized ? romaji : null);
  let offset = 0;
  const targets = words.map((word, index) => {
    const key = `${offset}:${word.text}`;
    offset += word.text.length;
    const target: WordTarget = { key, text: word.text };
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word.text)) {
      target.kana = hiragana?.[index] || word.reading;
      target.romaji = romanized?.[index] || word.romanized;
    }
    return target;
  });
  const hasCorrection = targets.some(({ key }) => entry?.words?.[key]?.hiragana || entry?.words?.[key]?.romanized);
  return { words, original, targets, hiragana, romanized, hasCorrection };
}

function AlignedStudyText({ aligned, edits, onWord, onEdit, phrasing }: {
  phrasing?: PhraseEditor;
  aligned: NonNullable<ReturnType<typeof alignedReading>>;
  edits?: StudyEntry['words']; onEdit(target: WordTarget, mode?: StudyEditMode): void;
  onWord(selection: StudyWordSelection): void;
}) {
  const showKana = aligned.hasCorrection || !!aligned.hiragana;
  const showRomaji = aligned.hasCorrection || !!aligned.romanized;
  let offset = 0;
  return <div className="study-text study-aligned">
    <dt className="visually-hidden">
      <span>原文</span>
      {showKana && <span>平假名</span>}
      {showRomaji && <span>罗马音</span>}
    </dt>
    <dd className="study-aligned-words">{aligned.words.map((word, index) => {
      const original = aligned.original[index];
      const start = offset;
      offset += original.length;
      const target = aligned.targets[index];
      const edit = edits?.[target.key];
      const open = () => onEdit(target);
      const hiragana = edit?.hiragana ?? aligned.hiragana?.[index] ?? word.reading;
      const romanized = edit?.romanized ?? aligned.romanized?.[index] ?? word.romanized;
      const repeated = target.kana === undefined && hiragana === original && romanized === original;
      const pronunciation = edit?.hiragana && stripPhraseMarks(edit.hiragana).replace(/\s/g, '');
      if (!word.text.trim() && !original.trim()) {
        return word.text.includes('\n') ? <span className="study-aligned-newline" key={index} aria-hidden="true" /> : null;
      }
      function readingText(value: string, label: string, key: 'hiragana' | 'romanized', fallback: string) {
        if (phrasing && value) return <PhraseText value={value} tool={phrasing.tool}
          onToggle={position => phrasing.toggle(key, position, { key: target.key, value, fallback })} />;
        const content = <MarkedText value={value} />;
        return target.kana === undefined ? content :
          <button className="study-reading-edit" onClick={open} aria-label={`修改「${word.text}」的${label}`}
            title="修改唱法与注释">{content}</button>;
      }
      return <span key={index} className="study-aligned-word" data-study-word={target.key} data-corrected={!!(edit?.hiragana || edit?.romanized)}>
        <span className="study-aligned-original" lang="ja">
          {phrasing ? <PhraseText value={original} tool={phrasing.tool} onToggle={pos => phrasing.toggle('original', start + pos)} /> :
            <StudyWordButton term={word.text} reading={word.reading} pronunciation={pronunciation} isJapanese
              onSelect={onWord} onEdit={open}><MarkedText value={original} /></StudyWordButton>}
        </span>
        {showKana && !repeated && <span lang="ja">{readingText(hiragana, '平假名', 'hiragana', aligned.hiragana?.[index] ?? word.reading)}</span>}
        {showRomaji && !repeated && <span lang="ja-Latn">{readingText(romanized, '罗马音', 'romanized', aligned.romanized?.[index] ?? word.romanized)}</span>}
        <StudyNotes notes={edit?.notes} onEdit={() => onEdit(target, 'notes')} />
      </span>;
    })}</dd>
  </div>;
}

export const LyricStudyLines = memo(function LyricStudyLines({
  lines, current, playingLine, readings, entries, showJapanese, matches, selectedMatch, onPlay, onEdit, onWord, onChange, tool, ready, editorIndex, editor,
}: {
  editorIndex?: number; editor?: ReactNode;
  lines: StudyLine[]; current: number; playingLine?: number; onChange: SetStudyEntry; tool: StudyTool; ready: boolean; readings: JapaneseReading[]; entries: StudyEntries;
  showJapanese: boolean; matches: Set<number>; selectedMatch: number; onPlay(index: number): void;
  onEdit: EditStudyLine; onWord(selection: StudyWordSelection): void;
}) {
  const drawing = isInkTool(tool);
  return <div className="lyric-study-lines" data-timed={lines[0]?.time !== null}>{lines.map((line, index) =>
    <Fragment key={line.id}><StudyRow line={line} editing={editorIndex === index} index={index} active={index === current} playing={line.time === playingLine}
      reading={readings[index]} entry={entries[line.id]} showJapanese={showJapanese}
      matched={matches.has(index)} selected={selectedMatch === index}
      onPlay={onPlay} onEdit={onEdit} onWord={onWord} onChange={onChange} tool={tool} drawing={drawing} ready={ready} />
      {editorIndex === index && editor}</Fragment>)}</div>;
});

const StudyRow = memo(function StudyRow({
  line, index, active, playing, reading, entry, showJapanese, matched, selected, onPlay, onEdit, onWord, onChange, tool, drawing, ready, editing,
}: {
  line: StudyLine; index: number; editing: boolean; active: boolean; playing: boolean; tool: StudyTool; drawing: boolean; ready: boolean; onChange: SetStudyEntry; reading?: JapaneseReading; entry?: StudyEntry;
  showJapanese: boolean; matched: boolean; selected: boolean;
  onPlay(index: number): void; onEdit: EditStudyLine; onWord(selection: StudyWordSelection): void;
}) {
  const credit = !entry && !line.translation && !line.romanized && creditPrefix.test(line.text);
  const base = defaults(line, credit ? undefined : reading);
  const content = { ...base, ...entry };
  const phrasing: PhraseEditor | undefined = ready && (tool === 'break' || tool === 'sustain') ? {
    tool,
    toggle(key, position, word) {
      if (word && (key === 'hiragana' || key === 'romanized')) {
        const edit = { ...entry?.words?.[word.key] };
        const text = togglePhraseMark(word.value, position, tool);
        if (text === word.fallback) delete edit[key];
        else edit[key] = text;
        onChange(line, replaceWord(entry, word.key, edit));
      } else {
        const next = { ...entry };
        const text = togglePhraseMark(content[key], position, tool);
        if (text === base[key]) delete next[key];
        else next[key] = text;
        onChange(line, next);
      }
    }
  } : undefined;
  const aligned = showJapanese && !credit ? alignedReading(content, reading, entry) : null;
  const editWord = (target: WordTarget, mode?: StudyEditMode) => onEdit(index, target, mode);
  const notes = lineNotes(entry);
  const time = line.time;
  return <article data-lyric-index={index} data-credit={credit || undefined} aria-current={active ? 'true' : undefined}
    className={`study-line ${active ? 'current' : ''} ${matched ? 'search-match' : ''} ${selected ? 'selected-match' : ''}`}>
    {time !== null && <button className="study-timestamp" data-playing={playing || undefined}
      aria-label={`播放这一句 ${formatTime(time)} ${line.text || '间奏'}`} title="播放这一句，结束后暂停" onClick={() => onPlay(index)}>
      {playing ? <AudioLines size={13} /> : <Play size={11} fill="currentColor" />}<time>{formatTime(time)}</time>
    </button>}
    {line.text ? <dl inert={drawing}>
      {aligned && <AlignedStudyText aligned={aligned} edits={entry?.words} phrasing={phrasing} onWord={onWord} onEdit={editWord} />}
      {fields.map(({ key, label, lang: language }) => {
        if (aligned && (key === 'original' || key === 'hiragana' && aligned.hiragana || key === 'romanized' && aligned.romanized)) return null;
        if (key !== 'original' && !content[key]?.trim()) return null;
        const lang = key === 'original' && !showJapanese ? undefined : language;
        return <div key={key} className={`study-text study-text-${key}`}>
          <dt className="visually-hidden">{aligned?.hasCorrection && (key === 'hiragana' || key === 'romanized') ? '整句' + label : label}</dt>
          <dd lang={lang}>{key === 'original'
            ? <StudyWordText value={content.original} isJapanese={showJapanese} words={reading?.words}
              edits={entry?.words} onEdit={editWord} onSelect={onWord}
              phrasing={phrasing && { tool: phrasing.tool, toggle: position => phrasing.toggle('original', position) }} />
            : phrasing && key !== 'translation' ? <PhraseText value={content[key]} tool={phrasing.tool} onToggle={pos => phrasing.toggle(key, pos)} />
            : <MarkedText value={content[key]} />}</dd>
        </div>;
      })}
      {notes.length > 0 && <div className="study-text study-text-note"><dt className="visually-hidden">注释</dt>
        <dd><StudyNotes notes={notes} onEdit={() => onEdit(index, undefined, 'notes')} /></dd>
      </div>}
    </dl> : <span className="study-interlude">· · ·</span>}
    {line.text && <button className="icon-button study-edit"
      aria-label={`编辑批注 ${line.text}`} aria-expanded={editing}
      disabled={!ready || drawing} title="编辑整句批注"
      onClick={() => onEdit(index, undefined, 'notes')}><Pencil size={15} /></button>}
  </article>;
});

export function LyricStudyEditor({ entry, target, mode, onClose, onSave }: {
  entry?: StudyEntry; target?: WordTarget; mode?: StudyEditMode;
  onClose(): void; onSave(entry: StudyEntry): void;
}) {
  const panel = useRef<HTMLElement>(null);
  const word = target && entry?.words?.[target.key];
  const [notes, setNotes] = useState<StudyNote[]>(() => {
    const existing = target ? word?.notes ?? [] : lineNotes(entry);
    return existing.length ? existing : [{ kind: '笔记', text: '' }];
  });
  const [error, setError] = useState('');
  const readingEditor = !!target && target.kana !== undefined && !mode;

  useLayoutEffect(() => {
    const editor = panel.current;
    const scroller = editor?.closest<HTMLElement>('.lyrics-scroll');
    if (!editor || !scroller) return;
    const reveal = () => {
      const area = scroller.getBoundingClientRect(), rect = editor.getBoundingClientRect();
      const overflow = Math.min(rect.bottom - area.bottom + 8, rect.top - area.top - 8);
      if (overflow > 0) scroller.scrollTop += overflow;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(editor);
    return () => observer.disconnect();
  }, []);

  function save(event: FormEvent) {
    event.preventDefault();
    const cleaned = savedNotes(notes);
    const next = target ? replaceWord(entry, target.key, replaceNotes(word ?? {}, cleaned)) : replaceNotes(entry ?? {}, cleaned);
    try { onSave(next); }
    catch { setError('保存失败，请重试'); }
  }

  return <section ref={panel} className="lyric-study-editor" aria-label={readingEditor ? '编辑唱法和注释' : target ? '词语批注' : '整句批注'}>
    {target && <strong>{target.text}</strong>}
    {target && readingEditor ? <StudyWordForm target={target} initial={word}
      onSave={value => onSave(replaceWord(entry, target.key, value))} onClose={onClose} /> : <form className="library-form" onSubmit={save}>
      <StudyNoteFields notes={notes} onChange={setNotes} />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="command" onClick={onClose}>取消</button>
        <button type="submit" className="command primary">保存</button>
      </div>
    </form>}
  </section>;
}
