import { WheelInput } from './WheelInput';
import { useLayoutEffect, useRef, useState } from 'react';
import { Scissors, X } from 'lucide-react';
import { formatTime } from '../shared/bilibili.mjs';
import { normalizeSongTrim, songTrimRange, type SongTrim } from '../shared/song-trim.mjs';
import './song-trim.css';

export function SongTrimDialog({ title, duration, initial, onClose, onSave }: {
  title: string;
  duration: number;
  initial?: SongTrim;
  onClose(): void;
  onSave(trim: SongTrim | null): Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [head, setHead] = useState(String(initial?.head ?? 0));
  const [tail, setTail] = useState(String(initial?.tail ?? 0));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const draft = { head: Number(head), tail: Number(tail) };
  const trim = normalizeSongTrim(draft);
  const full = head !== '' && tail !== '' && draft.head === 0 && draft.tail === 0;
  const range = songTrimRange(trim, duration);
  const valid = Boolean(full || (head !== '' && tail !== '' && range));
  const limit = (other: number) => Math.max(0, Math.min(86400, Math.floor((duration - other - 1) * 10) / 10));
  const beginning = range?.start ?? 0;
  const ending = range?.end ?? duration;

  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);

  async function save(value: SongTrim | null) {
    setSaving(true);
    setError('');
    try { await onSave(value); onClose(); }
    catch { setError('裁剪设置保存失败，请重试'); setSaving(false); }
  }

  return <dialog ref={dialog} className="modal song-trim-modal" aria-labelledby="song-trim-title" aria-describedby="song-trim-track"
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <div className="modal-heading">
      <h2 id="song-trim-title"><Scissors size={17} />裁剪歌曲</h2>
      <button type="button" className="icon-button" aria-label="关闭裁剪设置" disabled={saving} onClick={onClose}><X size={17} /></button>
    </div>
    <form className="library-form song-trim-form" onSubmit={event => { event.preventDefault(); if (valid && !saving) void save(trim); }}>
      <p id="song-trim-track" title={title}><strong>{title}</strong><time>{formatTime(duration)}</time></p>
      <div className="song-trim-fields">
        <label>跳过开头<span><WheelInput type="number" inputMode="decimal" min="0" step="0.1" required disabled={saving}
          max={limit(draft.tail)} value={head} onValueChange={value => setHead(String(value))} onChange={event => setHead(event.target.value)} /><span aria-hidden="true">秒</span></span></label>
        <label>跳过结尾<span><WheelInput type="number" inputMode="decimal" min="0" step="0.1" required disabled={saving}
          max={limit(draft.head)} value={tail} onValueChange={value => setTail(String(value))} onChange={event => setTail(event.target.value)} /><span aria-hidden="true">秒</span></span></label>
      </div>
      <div className="song-trim-timeline" data-valid={valid}>
        <div aria-hidden="true"><i style={{ left: `${100 * beginning / duration}%`, right: `${100 * (duration - ending) / duration}%` }} /></div>
        <p>{valid ? <>保留 <time>{formatTime(beginning)}–{formatTime(ending)}</time> · 播放 {formatTime(ending - beginning)}</>
          : '裁剪后至少保留 1 秒'}</p>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="command" disabled={saving || !initial} onClick={() => void save(null)}>恢复完整播放</button>
        <button type="submit" className="command primary" disabled={saving || !valid}>{saving ? '保存中…' : '保存'}</button>
      </div>
    </form>
  </dialog>;
}
