import { FieldSelect } from './FieldSelect';
import { useState } from 'react';
import { toHiragana, toRomaji } from 'wanakana';
import { ChevronDown, ChevronUp, Minus, Plus, StickyNote, Wind, X } from 'lucide-react';

const noteKinds = { 换气: Wind, 重音: ChevronUp, 拖音: Minus, 笔记: StickyNote };
type NoteKind = keyof typeof noteKinds;
export type StudyNote = { kind: NoteKind; text: string };
export type WordEdit = { hiragana?: string; romanized?: string; notes?: StudyNote[] };
export type WordTarget = { key: string; text: string; kana?: string; romaji?: string };

export function savedNotes(notes: StudyNote[]) {
  return notes.map(note => ({ ...note, text: note.text.trim() }))
    .filter(note => note.kind !== '笔记' || note.text);
}

export function StudyNotes({ notes, onEdit, compact = false }: {
  notes?: StudyNote[]; onEdit(): void; compact?: boolean;
}) {
  if (!notes?.length) return null;
  return <span className={`study-notes ${compact ? 'compact' : ''}`}>
    {notes.map(({ kind, text }, index) => {
      const Icon = noteKinds[kind];
      const label = [kind, text].filter(Boolean).join(' · ');
      return <button key={index} className="study-note" data-kind={kind} title={label}
        aria-label={`编辑${label}`} onClick={onEdit}>
        <Icon size={14} />{!compact && <span>{text || kind}</span>}
      </button>;
    })}
  </span>;
}

export function StudyNoteFields({ notes, onChange }: { notes: StudyNote[]; onChange(notes: StudyNote[]): void }) {
  function move(index: number, target: number) {
    const next = notes.slice();
    next.splice(target, 0, ...next.splice(index, 1));
    onChange(next);
  }
  return <section className="study-note-fields" aria-label="练唱注释">
    <div className="study-note-tools">
      {(Object.keys(noteKinds) as NoteKind[]).map(kind => {
        const Icon = noteKinds[kind];
        return <button key={kind} type="button" data-kind={kind} className="study-note"
          onClick={() => onChange([...notes, { kind, text: '' }])} aria-label={`添加${kind}`}>
          <Icon size={15} />{kind}<Plus size={11} />
        </button>;
      })}
    </div>
    {notes.map((note, index) => <div key={index} className="study-note-row" data-kind={note.kind}>
      <FieldSelect aria-label={`注释类型 ${index + 1}`} value={note.kind} onChange={event => {
        const kind = event.target.value as NoteKind;
        onChange(notes.map((item, position) => position === index ? { ...item, kind } : item));
      }}>
        {Object.keys(noteKinds).map(kind => <option key={kind}>{kind}</option>)}
      </FieldSelect>
      <label>
        <textarea aria-label={`${note.kind}注释 ${index + 1}`} rows={note.kind === '笔记' ? 2 : 1}
          placeholder={note.kind === '笔记' ? '写下自己的提示' : '可补充位置、拍数等'} maxLength={6000}
          value={note.text} onChange={event => onChange(notes.map((item, position) =>
            position === index ? { ...item, text: event.target.value } : item))} />
      </label>
      {notes.length > 1 && <div className="study-note-order">
        <button type="button" aria-label={`上移注释 ${index + 1}`} title="上移" disabled={!index}
          onClick={() => move(index, index - 1)}><ChevronUp size={15} /></button>
        <button type="button" aria-label={`下移注释 ${index + 1}`} title="下移" disabled={index === notes.length - 1}
          onClick={() => move(index, index + 1)}><ChevronDown size={15} /></button>
      </div>}
      <button type="button" className="icon-button" aria-label={`删除${note.kind}注释 ${index + 1}`}
        onClick={() => onChange(notes.filter((_, position) => position !== index))}><X size={15} /></button>
    </div>)}
  </section>;
}

export function StudyWordForm({ target, initial, onSave, onClose }: {
  target: WordTarget; initial?: WordEdit; onSave(value: WordEdit): void; onClose(): void;
}) {
  const originalKana = target.kana ?? '';
  const [kana, setKana] = useState(initial?.hiragana ?? originalKana);
  const [romaji, setRomaji] = useState(initial?.romanized ?? target.romaji ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? []);
  const [error, setError] = useState('');
  function updateKana(value: string) {
    setError('');
    setKana(value);
    setRomaji(value === target.kana ? target.romaji || '' : value.split('｜').map(part => toRomaji(part)).join('｜'));
  }
  function save() {
    const next: WordEdit = {};
    if (target.kana !== undefined && kana.trim() !== originalKana) {
      const reading = toHiragana(kana.trim(), { passRomaji: true });
      if (!/^[\p{Script=Hiragana}ー｜]+$/u.test(reading) || !/\p{Script=Hiragana}/u.test(reading)) {
        setError('请用假名填写唱法，可用「｜」标记停顿');
        return;
      }
      if (reading !== originalKana) next.hiragana = reading;
    }
    if (romaji.trim() && romaji.trim() !== target.romaji) next.romanized = romaji.trim();
    const cleaned = savedNotes(notes);
    if (cleaned.length) next.notes = cleaned;
    try { onSave(next); }
    catch { setError('保存失败，请重试'); }
  }
  return <form className="library-form study-word-form" onSubmit={event => { event.preventDefault(); save(); }}>
    {target.kana !== undefined && <>
      <div className="study-reading-fields">
        <label>平假名<input aria-label="这个词的平假名" lang="ja" maxLength={80} value={kana}
          onChange={event => updateKana(event.target.value)} /></label>
        <label>罗马音<input aria-label="这个词的罗马音" maxLength={240} value={romaji} required
          onChange={event => setRomaji(event.target.value)} /></label>
      </div>
      <div className="study-reset-reading">
        <span>原读音 <span lang="ja">{target.kana}</span> · {target.romaji}</span>
        <button type="button" onClick={() => updateKana(originalKana)}>恢复原读音</button>
      </div>
    </>}
    <StudyNoteFields notes={notes} onChange={setNotes} />
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="form-actions">
      <button type="button" className="command" onClick={onClose}>取消</button>
      <button type="submit" className="command primary">保存</button>
    </div>
  </form>;
}
