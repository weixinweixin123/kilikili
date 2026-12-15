import { trackIdentity } from './library.mjs';

export const studyPrefix = 'kilikili:lyric-study:';
const invalid = () => new Error('学唱批注数据无效，已保留原有批注');
const id = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
const text = (value, limit = 65536) => typeof value === 'string' && value.length <= limit;
const point = value => [value?.x, value?.y].every(n => Number.isFinite(n) && Math.abs(n) < 1e7);
const lineFields = ['original', 'hiragana', 'romanized', 'translation', 'notes'];
const wordFields = ['hiragana', 'romanized', 'notes'];

function checkSong(song) {
  if (!text(song, 256) || !song.startsWith(studyPrefix)) throw invalid();
  const url = song.slice(studyPrefix.length);
  if (!url || trackIdentity(url) !== url || url.startsWith('kilikili-local:')) throw invalid();
}

function checkMark(mark, key) {
  const { anchor, color, size, kind } = mark ?? {};
  if (mark?.id !== key || !text(anchor?.line) || !point(anchor) ||
      (anchor.word !== undefined && (!text(anchor.word) || !point(anchor.offset))) ||
      (anchor.wordHeight !== undefined && (!Number.isFinite(anchor.wordHeight) || anchor.wordHeight <= 0)) ||
      (anchor.marginWidth !== undefined && !Number.isFinite(anchor.marginWidth)) ||
      !Number.isFinite(size) || size < .1 || size > 128 ||
      !text(color, 20) || !(color === 'var(--text)' || /^#[0-9a-f]{6}$/i.test(color))) throw invalid();
  if (kind === 'text') {
    if (!text(mark.text, 1000000)) throw invalid();
  } else if (!['marker', 'pen'].includes(kind) || !text(mark.path, 4000000) ||
    !/^M[0-9MLQ .-]+$/.test(mark.path)) throw invalid();
}

function checkEdit(edit) {
  const { song, line, field, word, value } = edit ?? {};
  checkSong(song);
  if (field === 'ink') {
    if (!id(word) || line !== undefined) throw invalid();
    if (value !== null) checkMark(value, word);
    return { song, field, word, value };
  }
  if (!text(line) || !(word === undefined ? lineFields : wordFields).includes(field) ||
      (word !== undefined && (!text(word) || !/^\d+:/.test(word)))) throw invalid();
  if (value !== null) {
    if (field === 'notes') {
      if (!Array.isArray(value) || value.some(note =>
        !['重音', '拖音', '笔记', '换气'].includes(note?.kind) || !text(note.text))) throw invalid();
    } else if (!text(value)) throw invalid();
  }
  return { song, line, field, ...(word === undefined ? {} : { word }), value };
}

const keyOf = record => JSON.stringify([record.song, record.line, record.word, record.field]);
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function checkedStudyRecords(records, clock) {
  if (!Array.isArray(records) || records.length > 200000) throw invalid();
  const seen = new Set();
  return records.map(record => {
    const edit = checkEdit(record);
    const key = keyOf(edit);
    const { at, by } = record;
    if (seen.has(key) || !Number.isSafeInteger(at) || at < 0 || at > clock || !id(by)) throw invalid();
    seen.add(key);
    return { ...edit, at, by };
  });
}

// Null values are retained as tombstones, including for notes erased while offline.
export function mergeStudyRecords(documents) {
  const latest = new Map();
  for (const document of documents) {
    for (const record of document.study ?? []) {
      const key = keyOf(record);
      const old = latest.get(key);
      if (!old || record.at > old.at || record.at === old.at && record.by > old.by) latest.set(key, record);
      else if (old.at === record.at && old.by === record.by && !same(old.value, record.value)) throw invalid();
    }
  }
  if (latest.size > 200000) throw invalid();
  return [...latest.values()].sort((a, b) => a.at - b.at || a.by.localeCompare(b.by, 'en'));
}

export function applyStudyEdits(document, edits, importing = false) {
  if (!Array.isArray(edits)) throw invalid();
  let clock = document.clock;
  const existing = new Map((document.study ?? []).map(record => [keyOf(record), record]));
  let changed = false;
  for (const input of edits) {
    const edit = checkEdit(input);
    const key = keyOf(edit);
    const old = existing.get(key);
    if (importing && old || same(old?.value ?? null, edit.value)) continue;
    // Old local data has no timestamp. Never let a migration supersede an explicit edit.
    const at = importing ? 0 : Math.max(clock + 1, Date.now());
    clock = Math.max(clock, at);
    const record = { ...edit, at, by: document.device };
    // Updated records have the newest clock and belong at the end of the drawing order.
    if (old) existing.delete(key);
    existing.set(key, record);
    changed = true;
  }
  if (!changed) return document;
  if (existing.size > 200000 || clock > 8e15) throw invalid();
  const study = [...existing.values()];
  if (importing) study.sort((a, b) => a.at - b.at || a.by.localeCompare(b.by, 'en'));
  return { ...document, clock, study };
}

export function studyPage(records, song) {
  checkSong(song);
  const marks = [], entries = {};
  for (const record of records ?? []) {
    if (record.song !== song || record.value === null) continue;
    const { line, word, field, value } = record;
    if (field === 'ink') { marks.push(value); continue; }
    if (!Object.hasOwn(entries, line)) Object.defineProperty(entries, line, { value: {}, enumerable: true });
    const entry = entries[line];
    if (word === undefined) entry[field] = value;
    else {
      entry.words ??= {};
      entry.words[word] ??= {};
      entry.words[word][field] = value;
    }
  }
  return { entries, marks };
}

// Diff the page the user saw. An unrelated change arriving during the edit must survive.
export function studyEdits(song, before, after) {
  const edits = [];
  function compareFields(line, word, previous, next, fields) {
    for (const field of fields) {
      const read = entry => field === 'notes' && entry?.note && !entry.notes
        ? [{ kind: '笔记', text: entry.note }] : entry?.[field] ?? null;
      const value = read(next);
      if (!same(read(previous), value)) edits.push({ song, line, field, word, value });
    }
  }
  const keys = (a, b) => new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const line of keys(before.entries, after.entries)) {
    const previous = before.entries?.[line], next = after.entries?.[line];
    if (previous === next) continue;
    compareFields(line, undefined, previous, next, lineFields);
    for (const word of keys(previous?.words, next?.words)) {
      compareFields(line, word, previous?.words?.[word], next?.words?.[word], wordFields);
    }
  }
  const oldMarks = before.marks ?? [], newMarks = after.marks ?? [];
  let start = 0;
  while (start < oldMarks.length && oldMarks[start] === newMarks[start]) start++;
  const previous = new Map(oldMarks.slice(start).map(mark => [mark.id, mark]));
  for (const mark of newMarks.slice(start)) {
    if (!same(previous.get(mark.id), mark)) edits.push({ song, field: 'ink', word: mark.id, value: mark });
    previous.delete(mark.id);
  }
  for (const word of previous.keys()) edits.push({ song, field: 'ink', word, value: null });
  return edits;
}
