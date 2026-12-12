import { useEffect, useRef, useState } from 'react';
import { studyEdits, studyPrefix } from '../shared/study-sync.mjs';
import type { StudyEntries } from './LyricStudy';
import { inkKeys, loadInk, saveInk, type Mark } from './studyInk';

export type StudyPage = { entries: StudyEntries; marks: Mark[] };
const migrationKey = 'kilikili:study-imported-v1';
let migration: Promise<Set<string>> | undefined;

async function importPages() {
  const bridge = window.shengban;
  const failed = new Set<string>();
  if (!bridge?.saveStudyEdits || localStorage.getItem(migrationKey)) return failed;
  const songs = new Set([...Object.keys(localStorage), ...await inkKeys()]);
  for (const song of songs) {
    if (typeof song !== 'string' || !song.startsWith(studyPrefix)) continue;
    try {
      const entries = JSON.parse(localStorage.getItem(song) || '{}');
      const marks = await loadInk(song);
      const edits = studyEdits(song, {}, { entries, marks });
      if (edits.length) await bridge.saveStudyEdits(edits, true);
    } catch { failed.add(song); }
  }
  if (!failed.size) {
    try { localStorage.setItem(migrationKey, '1'); } catch { /* Import is idempotent on the next launch. */ }
  }
  return failed;
}

export function migrateStudyPages() {
  return migration ??= importPages().catch(error => {
    migration = undefined;
    throw error;
  });
}

async function readPage(song: string): Promise<StudyPage> {
  if (!window.shengban?.loadStudyPage) {
    return { entries: JSON.parse(localStorage.getItem(song) || '{}'), marks: await loadInk(song) };
  }
  const failed = await migrateStudyPages();
  if (failed.has(song)) {
    migration = undefined;
    throw new Error('旧批注导入失败');
  }
  return window.shengban.loadStudyPage(song);
}

export function useStudyPage(song: string) {
  const [page, setPage] = useState<StudyPage>({ entries: {}, marks: [] });
  const [status, setStatus] = useState<'loading' | 'ready' | 'loadError' | 'saveError'>('loading');
  const [revision, setRevision] = useState(0);
  const [remoteVersion, setRemoteVersion] = useState(0);
  const latest = useRef(page);
  const pending = useRef<unknown[]>([]);
  const saving = useRef(false);
  const refreshPending = useRef(false);

  useEffect(() => {
    let active = true;
    async function refresh() {
      if (saving.current || pending.current.length) { refreshPending.current = true; return; }
      const previous = latest.current;
      try {
        const result = await readPage(song);
        if (!active) return;
        if (latest.current !== previous) { setRevision(value => value + 1); return; }
        latest.current = result;
        setPage(result);
        if (JSON.stringify(previous.marks) !== JSON.stringify(result.marks)) setRemoteVersion(value => value + 1);
        setStatus('ready');
      } catch { if (active) setStatus('loadError'); }
    }
    const unsubscribe = window.shengban?.onStudyChanged?.(songs => {
      if (songs.includes(song)) setRevision(value => value + 1);
    });
    void refresh();
    return () => { active = false; unsubscribe?.(); };
  }, [song, revision]);

  async function flush() {
    if (saving.current) return;
    saving.current = true;
    try {
      while (pending.current.length) {
        const edits = pending.current.slice();
        if (window.shengban?.saveStudyEdits) await window.shengban.saveStudyEdits(edits);
        else {
          localStorage.setItem(song, JSON.stringify(latest.current.entries));
          await saveInk(song, latest.current.marks);
        }
        pending.current.splice(0, edits.length);
      }
      setStatus('ready');
      if (refreshPending.current) {
        refreshPending.current = false;
        setRevision(value => value + 1);
      }
    } catch { setStatus('saveError'); }
    finally { saving.current = false; }
  }

  function change(update: Partial<StudyPage>) {
    const before = latest.current;
    const next = { ...before, ...update };
    pending.current.push(...studyEdits(song, update.marks ? { marks: before.marks } : { entries: before.entries }, update));
    latest.current = next;
    setPage(next);
    void flush();
  }

  return { ...page, change, status, remoteVersion,
    retry: () => status === 'saveError' ? void flush() : setRevision(value => value + 1) };
}
