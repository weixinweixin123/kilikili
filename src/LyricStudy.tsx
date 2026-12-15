import { Fragment, memo, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AudioLines, Pencil, Play } from 'lucide-react';
import { formatTime } from '../shared/bilibili.mjs';
import { StudyWordButton, StudyWordText, studyWordSegments, type JapaneseWord, type StudyWordSelection } from './StudyWordLookup';
import { savedNotes, StudyNoteFields, StudyNotes, StudyWordForm, type StudyNote, type WordEdit, type WordTarget } from './StudyAnnotations';
import './lyric-study.css';
import { PhraseText } from './PhraseText';
import { togglePhraseMark, phraseMark as mark } from '../shared/study-phrasing.mjs';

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
type SetBreak = (line: StudyLine, entry: StudyEntry) => void;
type PhraseHandler = (key: StudyField, position: number, word?: { key: string; value: string; fallback: string }) => void;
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

function MarkedText({ value }: { value: string }) {
  return value.split(mark).map((part, index) => <Fragment key={index}>
    {index > 0 && <span className="study-break" aria-label="断句">{mark}</span>}{part}
  </Fragment>);
}

function splitByReading(value: string, parts: string[], ignoreSpaces = false) {
  const ignore = ignoreSpaces ? /[｜\s]/ : /｜/;
  const normalize = (text: string) => text.replace(ignoreSpaces ? /[｜\s]/g : /｜/g, '')
    .replace(/[A-Z]/g, letter => letter.toLowerCase());
  // Match against the reading before distributing existing spacing and break marks.
  if (normalize(value) !== normalize(parts.join(''))) return null;
  const boundaries: number[] = [];
  for (let index = 0; index < value.length; index++) {
    if (!ignore.test(value[index])) boundaries.push(index);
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
  const text = content.original.replaceAll(mark, '');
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

function AlignedStudyText({ aligned, edits, onWord, onEdit, onBreak }: {
  onBreak?: PhraseHandler;
  aligned: NonNullable<ReturnType<typeof alignedReading>>;
  edits?: StudyEntry['words']; onEdit(target: WordTarget): void;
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
      const pronunciation = edit?.hiragana?.replace(/[｜\s]/g, '');
      if (!word.text.trim() && !original.includes(mark)) {
        return word.text.includes('\n') ? <span className="study-aligned-newline" key={index} aria-hidden="true" /> : null;
      }
      function readingText(value: string, label: string, key: 'hiragana' | 'romanized', fallback: string) {
        if (onBreak && value) return <PhraseText value={value}
          onToggle={position => onBreak(key, position, { key: target.key, value, fallback })} />;
        const content = <MarkedText value={value} />;
        return target.kana === undefined ? content :
          <button className="study-reading-edit" onClick={open} aria-label={`修改「${word.text}」的${label}`}
            title="修改唱法与注释">{content}</button>;
      }
      return <span key={index} className="study-aligned-word" data-study-word={target.key} data-corrected={!!(edit?.hiragana || edit?.romanized)}>
        <span className="study-aligned-original" lang="ja">
          {onBreak ? <PhraseText value={original} onToggle={pos => onBreak('original', start + pos)} /> :
          <StudyWordButton term={word.text} reading={word.reading} pronunciation={pronunciation} isJapanese
            onSelect={onWord} onEdit={open}><MarkedText value={original} /></StudyWordButton>}
        </span>
        {showKana && !repeated && <span lang="ja">{readingText(hiragana, '平假名', 'hiragana', aligned.hiragana?.[index] ?? word.reading)}</span>}
        {showRomaji && !repeated && <span lang="ja-Latn">{readingText(romanized, '罗马音', 'romanized', aligned.romanized?.[index] ?? word.romanized)}</span>}
        <StudyNotes notes={edit?.notes} onEdit={open} />
      </span>;
    })}</dd>
  </div>;
}

export const LyricStudyLines = memo(function LyricStudyLines({
  lines, current, playingLine, readings, entries, showJapanese, matches, selectedMatch, onPlay, onEdit, onWord, onBreak, drawing, ready, editorIndex, editor,
}: {
  editorIndex?: number; editor?: ReactNode;
  lines: StudyLine[]; current: number; playingLine?: number; onBreak?: SetBreak; drawing: boolean; ready: boolean; readings: JapaneseReading[]; entries: StudyEntries;
  showJapanese: boolean; matches: Set<number>; selectedMatch: number; onPlay(index: number): void;
  onEdit(index: number, target?: WordTarget): void; onWord(selection: StudyWordSelection): void;
}) {
  return <div className="lyric-study-lines" data-timed={lines[0]?.time !== null}>{lines.map((line, index) =>
    <Fragment key={line.id}><StudyRow line={line} editing={editorIndex === index} index={index} active={index === current} playing={line.time === playingLine}
      reading={readings[index]} entry={entries[line.id]} showJapanese={showJapanese}
      matched={matches.has(index)} selected={selectedMatch === index}
      onPlay={onPlay} onEdit={onEdit} onWord={onWord} onBreak={onBreak} drawing={drawing} ready={ready} />
      {editorIndex === index && editor}</Fragment>)}</div>;
});

const StudyRow = memo(function StudyRow({
  line, index, active, playing, reading, entry, showJapanese, matched, selected, onPlay, onEdit, onWord, onBreak, drawing, ready, editing,
}: {
  line: StudyLine; index: number; editing: boolean; active: boolean; playing: boolean; drawing: boolean; ready: boolean; onBreak?: SetBreak; reading?: JapaneseReading; entry?: StudyEntry;
  showJapanese: boolean; matched: boolean; selected: boolean;
  onPlay(index: number): void; onEdit(index: number, target?: WordTarget): void; onWord(selection: StudyWordSelection): void;
}) {
  const credit = !entry && !line.translation && !line.romanized && creditPrefix.test(line.text);
  const base = defaults(line, credit ? undefined : reading);
  const content = { ...base, ...entry };
  const toggle: PhraseHandler | undefined = onBreak && ((key, position, word) => {
    const next = { ...entry };
    if (word && (key === 'hiragana' || key === 'romanized')) {
      const words = { ...entry?.words };
      const edit = { ...words[word.key] };
      const text = togglePhraseMark(word.value, position);
      if (text === word.fallback) delete edit[key];
      else edit[key] = text;
      if (Object.keys(edit).length) words[word.key] = edit;
      else delete words[word.key];
      if (Object.keys(words).length) next.words = words;
      else delete next.words;
    } else {
      const text = togglePhraseMark(content[key], position);
      if (text === base[key]) delete next[key];
      else next[key] = text;
    }
    onBreak(line, next);
  });
  const aligned = showJapanese && !credit ? alignedReading(content, reading, entry) : null;
  const editWord = (target: WordTarget) => onEdit(index, target);
  const notes = lineNotes(entry);
  const time = line.time;
  return <article data-lyric-index={index} data-credit={credit || undefined} aria-current={active ? 'true' : undefined}
    className={`study-line ${active ? 'current' : ''} ${matched ? 'search-match' : ''} ${selected ? 'selected-match' : ''}`}>
    {time !== null && <button className="study-timestamp" data-playing={playing || undefined}
      aria-label={`播放这一句 ${formatTime(time)} ${line.text || '间奏'}`} title="播放这一句，结束后暂停" onClick={() => onPlay(index)}>
      {playing ? <AudioLines size={13} /> : <Play size={11} fill="currentColor" />}<time>{formatTime(time)}</time>
    </button>}
    {line.text ? <dl inert={drawing}>
      {aligned && <AlignedStudyText aligned={aligned} edits={entry?.words} onBreak={toggle} onWord={onWord} onEdit={editWord} />}
      {fields.map(({ key, label, lang: language }) => {
        if (aligned && (key === 'original' || key === 'hiragana' && aligned.hiragana || key === 'romanized' && aligned.romanized)) return null;
        if (key !== 'original' && !content[key]?.trim()) return null;
        const lang = key === 'original' && !showJapanese ? undefined : language;
        return <div key={key} className={`study-text study-text-${key}`}>
          <dt className="visually-hidden">{aligned?.hasCorrection && (key === 'hiragana' || key === 'romanized') ? '整句' + label : label}</dt>
          <dd lang={lang}>{key === 'original'
            ? <StudyWordText value={content.original} isJapanese={showJapanese} words={reading?.words}
              edits={entry?.words} onEdit={editWord} onSelect={onWord}
              onBreak={toggle && (position => toggle('original', position))} renderMarks={value => <MarkedText value={value} />} />
            : toggle && key !== 'translation' ? <PhraseText value={content[key]} onToggle={pos => toggle(key, pos)} />
            : <MarkedText value={content[key]} />}</dd>
        </div>;
      })}
      {notes.length > 0 && <div className="study-text study-text-note"><dt className="visually-hidden">注释</dt>
        <dd><StudyNotes notes={notes} onEdit={() => onEdit(index)} /></dd>
      </div>}
    </dl> : <span className="study-interlude">· · ·</span>}
    {line.text && <button className="icon-button study-edit" aria-label={`编辑歌词 ${line.text}`} aria-expanded={editing} disabled={!ready || drawing} title="编辑歌词和注释"
      onClick={() => onEdit(index)}><Pencil size={15} /></button>}
  </article>;
});

export function LyricStudyEditor({ line, reading, entry, target, onClose, onSave }: {
  line: StudyLine; reading?: JapaneseReading; entry?: StudyEntry; target?: WordTarget;
  onClose(): void; onSave(entry: StudyEntry): void;
}) {
  const panel = useRef<HTMLElement>(null);
  const latestDefaults = defaults(line, reading);
  const [changes, setChanges] = useState<StudyEntry>({});
  const [notes, setNotes] = useState(() => lineNotes(entry));
  const [error, setError] = useState('');
  const draft = { ...latestDefaults, ...entry, ...changes };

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
    const edits: StudyEntry = {};
    for (const { key } of fields) {
      const value = draft[key].trim();
      if (key === 'original' && !value) {
        setError('请填写原文');
        return;
      }
      if (value !== latestDefaults[key].trim() && value) edits[key] = value;
    }
    if (entry?.words) edits.words = entry.words;
    const cleaned = savedNotes(notes);
    if (cleaned.length) edits.notes = cleaned;
    try { onSave(edits); }
    catch { setError('保存失败，请重试'); }
  }

  function saveWord(key: string, value: WordEdit) {
    const next = { ...entry };
    const words = { ...entry?.words };
    if (Object.keys(value).length) words[key] = value;
    else delete words[key];
    if (Object.keys(words).length) next.words = words;
    else delete next.words;
    onSave(next);
  }

  return <section ref={panel} className="lyric-study-editor" aria-label={target ? '编辑唱法和注释' : '编辑歌词和注释'}>
    {target && <strong>{target.text}</strong>}
    {target ? <StudyWordForm target={target} initial={entry?.words?.[target.key]}
      onSave={value => saveWord(target.key, value)} onClose={onClose} /> : <form className="library-form" onSubmit={save}>
      <StudyNoteFields notes={notes} onChange={setNotes} />
      <details className="study-corrections">
        <summary>修改原文、读音和翻译</summary>
        <div className="study-editor-fields">
        {fields.map(({ key, label }) => <div key={key} className="study-editor-field">
          <div className="study-field-heading">
            <label htmlFor={`study-field-${key}`}>{label}</label>
          </div>
          <textarea id={`study-field-${key}`} name={key} rows={2}
            maxLength={6000} required={key === 'original'} value={draft[key]}
            onChange={event => setChanges(previous => ({ ...previous, [key]: event.target.value }))} />
        </div>)}
        </div>
      </details>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="command" onClick={onClose}>取消</button>
        <button type="submit" className="command primary">保存</button>
      </div>
    </form>}
  </section>;
}
