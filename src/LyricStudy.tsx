import { Fragment, memo, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Pencil, Play, X } from 'lucide-react';
import { formatTime } from '../shared/bilibili.mjs';
import { StudyWordButton, StudyWordText, studyWordSegments, type JapaneseWord, type StudyWordSelection } from './StudyWordLookup';
import { savedNotes, StudyNoteFields, StudyNotes, StudyWordForm, type StudyNote, type WordEdit, type WordTarget } from './StudyAnnotations';
import './lyric-study.css';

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
  { key: 'original', label: '原文', lang: 'ja', canMark: true },
  { key: 'hiragana', label: '平假名', lang: 'ja', canMark: true },
  { key: 'romanized', label: '罗马音', lang: 'ja-Latn', canMark: true },
  { key: 'translation', label: '中文', lang: 'zh', canMark: false },
] as const;
const mark = '｜';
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

function AlignedStudyText({ aligned, edits, onWord, onEdit }: {
  aligned: NonNullable<ReturnType<typeof alignedReading>>;
  edits?: StudyEntry['words']; onEdit(target: WordTarget): void;
  onWord(selection: StudyWordSelection): void;
}) {
  const showKana = aligned.hasCorrection || !!aligned.hiragana;
  const showRomaji = aligned.hasCorrection || !!aligned.romanized;
  return <div className="study-text study-aligned">
    <dt className="visually-hidden">
      <span>原文</span>
      {showKana && <span>平假名</span>}
      {showRomaji && <span>罗马音</span>}
    </dt>
    <dd className="study-aligned-words">{aligned.words.map((word, index) => {
      const original = aligned.original[index];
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
      function readingText(value: string, label: string) {
        const content = <MarkedText value={value} />;
        return target.kana === undefined ? content :
          <button className="study-reading-edit" onClick={open} aria-label={`修改「${word.text}」的${label}`}
            title="修改唱法与注释">{content}</button>;
      }
      return <span key={index} className="study-aligned-word" data-study-word={target.key} data-corrected={!!(edit?.hiragana || edit?.romanized)}>
        <span className="study-aligned-original" lang="ja">
          <StudyWordButton term={word.text} reading={word.reading} pronunciation={pronunciation} isJapanese
            onSelect={onWord} onEdit={open}><MarkedText value={original} /></StudyWordButton>
        </span>
        {showKana && !repeated && <span lang="ja">{readingText(hiragana, '平假名')}</span>}
        {showRomaji && !repeated && <span lang="ja-Latn">{readingText(romanized, '罗马音')}</span>}
        <StudyNotes notes={edit?.notes} onEdit={open} />
      </span>;
    })}</dd>
  </div>;
}

export const LyricStudyLines = memo(function LyricStudyLines({
  lines, current, canSeek, readings, entries, showJapanese, matches, selectedMatch, onSeek, onEdit, onWord,
}: {
  lines: StudyLine[]; current: number; canSeek: boolean; readings: JapaneseReading[]; entries: StudyEntries;
  showJapanese: boolean; matches: Set<number>; selectedMatch: number; onSeek(time: number): void;
  onEdit(index: number, target?: WordTarget): void; onWord(selection: StudyWordSelection): void;
}) {
  return <div className="lyric-study-lines" data-timed={lines[0]?.time !== null}>{lines.map((line, index) =>
    <StudyRow key={line.id} line={line} index={index} active={index === current} canSeek={canSeek}
      reading={readings[index]} entry={entries[line.id]} showJapanese={showJapanese}
      matched={matches.has(index)} selected={selectedMatch === index}
      onSeek={onSeek} onEdit={onEdit} onWord={onWord} />)}</div>;
});

const StudyRow = memo(function StudyRow({
  line, index, active, canSeek, reading, entry, showJapanese, matched, selected, onSeek, onEdit, onWord,
}: {
  line: StudyLine; index: number; active: boolean; canSeek: boolean; reading?: JapaneseReading; entry?: StudyEntry;
  showJapanese: boolean; matched: boolean; selected: boolean;
  onSeek(time: number): void; onEdit(index: number, target?: WordTarget): void; onWord(selection: StudyWordSelection): void;
}) {
  const credit = !entry && !line.translation && !line.romanized && creditPrefix.test(line.text);
  const content = { ...defaults(line, credit ? undefined : reading), ...entry };
  const aligned = showJapanese && !credit ? alignedReading(content, reading, entry) : null;
  const editWord = (target: WordTarget) => onEdit(index, target);
  const notes = lineNotes(entry);
  const time = line.time;
  return <article data-lyric-index={index} data-credit={credit || undefined} aria-current={active ? 'true' : undefined}
    className={`study-line ${active ? 'current' : ''} ${matched ? 'search-match' : ''} ${selected ? 'selected-match' : ''}`}>
    {time !== null && <button className="study-timestamp" disabled={!canSeek}
      aria-label={`跳转到 ${formatTime(time)} ${line.text || '间奏'}`} title="跳转到这一句" onClick={() => onSeek(time)}>
      <Play size={11} fill="currentColor" /><time>{formatTime(time)}</time>
    </button>}
    {line.text ? <dl>
      {aligned && <AlignedStudyText aligned={aligned} edits={entry?.words} onWord={onWord} onEdit={editWord} />}
      {fields.map(({ key, label, lang: language }) => {
        if (aligned && (key === 'original' || key === 'hiragana' && aligned.hiragana || key === 'romanized' && aligned.romanized)) return null;
        if (key !== 'original' && !content[key]?.trim()) return null;
        const lang = key === 'original' && !showJapanese ? undefined : language;
        return <div key={key} className={`study-text study-text-${key}`}>
          <dt className="visually-hidden">{aligned?.hasCorrection && (key === 'hiragana' || key === 'romanized') ? '整句' + label : label}</dt>
          <dd lang={lang}>{key === 'original'
            ? <StudyWordText value={content.original} isJapanese={showJapanese} words={reading?.words}
              edits={entry?.words} onEdit={editWord} onSelect={onWord} renderMarks={value => <MarkedText value={value} />} />
            : <MarkedText value={content[key]} />}</dd>
        </div>;
      })}
      {notes.length > 0 && <div className="study-text study-text-note"><dt className="visually-hidden">注释</dt>
        <dd><StudyNotes notes={notes} onEdit={() => onEdit(index)} /></dd>
      </div>}
    </dl> : <span className="study-interlude">· · ·</span>}
    {line.text && <button className="icon-button study-edit" aria-label={`编辑歌词 ${line.text}`} title="编辑断句和注释"
      onClick={() => onEdit(index)}><Pencil size={15} /></button>}
  </article>;
});

export function LyricStudyEditor({ line, reading, entry, target, onClose, onSave }: {
  line: StudyLine; reading?: JapaneseReading; entry?: StudyEntry; target?: WordTarget;
  onClose(): void; onSave(entry: StudyEntry): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const latestDefaults = defaults(line, reading);
  const [changes, setChanges] = useState<StudyEntry>({});
  const [notes, setNotes] = useState(() => lineNotes(entry));
  const [error, setError] = useState('');
  const draft = { ...latestDefaults, ...entry, ...changes };

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  function insertBreak(key: StudyField) {
    const input = dialog.current!.querySelector<HTMLTextAreaElement>(`[name="${key}"]`)!;
    const position = input.selectionStart;
    if (draft[key].length >= input.maxLength) return;
    const value = draft[key].slice(0, position) + mark + draft[key].slice(position);
    setChanges(previous => ({ ...previous, [key]: value }));
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(position + mark.length, position + mark.length);
    });
  }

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

  return <dialog ref={dialog} className="modal lyric-study-editor" aria-labelledby="study-editor-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="modal-heading">
      <h2 id="study-editor-title"><Pencil size={18} aria-hidden="true" />{target ? target.text : '编辑学唱标注'}</h2>
      <button type="button" className="icon-button" aria-label="关闭学唱编辑" onClick={onClose}><X size={17} /></button>
    </div>
    {target ? <StudyWordForm target={target} initial={entry?.words?.[target.key]}
      onSave={value => saveWord(target.key, value)} onClose={onClose} /> : <form className="library-form" onSubmit={save}>
      <p className="study-editor-tip">把光标放到停顿处，再点「插入断句」。用退格键删除断句符。</p>
      <div className="study-editor-fields">
        {fields.map(({ key, label, canMark }) => <div key={key} className="study-editor-field">
          <div className="study-field-heading">
            <label htmlFor={`study-field-${key}`}>{label}</label>
            {canMark && <button type="button" className="study-insert-break" aria-label={`在${label}中插入断句`}
              onMouseDown={event => event.preventDefault()} onClick={() => insertBreak(key)}>插入断句</button>}
          </div>
          <textarea id={`study-field-${key}`} name={key} rows={2}
            maxLength={6000} required={key === 'original'} value={draft[key]} autoFocus={key === 'original'}
            onChange={event => setChanges(previous => ({ ...previous, [key]: event.target.value }))} />
        </div>)}
      </div>
      <StudyNoteFields notes={notes} onChange={setNotes} />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="command" onClick={onClose}>取消</button>
        <button type="submit" className="command primary">保存</button>
      </div>
    </form>}
  </dialog>;
}
