import { useLayoutEffect, useRef, useState } from 'react';
import { AudioLines, FolderOpen, Link2, LoaderCircle, Unlink2, X } from 'lucide-react';
import type { Accompaniment } from '../shared/accompaniment.mjs';
import type { VideoTrack } from '../shared/library.mjs';
import { TrackThumbnail } from './PlaylistPresentation';
import type { AccompanimentSelection } from './types';

export function AccompanimentDialog({ track, current, onSave, onClose }: {
  track: VideoTrack;
  current?: Accompaniment;
  onSave(source: AccompanimentSelection): Promise<boolean>;
  onClose(): void;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState(current?.kind === 'link' ? current.url : '');
  const [operation, setOperation] = useState<'file' | 'link' | 'remove' | null>(null);
  const busy = operation !== null;
  const [error, setError] = useState('');
  const title = current ? '管理伴奏' : '绑定伴奏';

  useLayoutEffect(() => {
    const dialog = panel.current!;
    dialog.showModal();
    input.current?.focus();
    return () => dialog.close();
  }, []);

  async function save(source: AccompanimentSelection) {
    if (busy) return;
    setError('');
    setOperation(source?.kind ?? 'remove');
    try {
      if (await onSave(source)) onClose();
    } catch (value) {
      setError(value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '伴奏绑定保存失败，请重试');
    } finally {
      setOperation(null);
    }
  }

  return <dialog ref={panel} className="modal library-modal accompaniment-dialog" aria-labelledby="accompaniment-title"
    aria-describedby="accompaniment-track" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="modal-heading">
      <TrackThumbnail cover={track.cover} />
      <div className="library-modal-caption">
        <h2 id="accompaniment-title">{title}</h2>
        <p id="accompaniment-track" title={track.title}>{track.title}</p>
      </div>
      <button type="button" className="icon-button" disabled={busy} aria-label="关闭伴奏设置" onClick={onClose}><X size={17} /></button>
    </div>
    <form className="library-form" onSubmit={event => { event.preventDefault(); if (link.trim()) void save({ kind: 'link', link: link.trim() }); }}>
      {current?.kind === 'file' && <p className="collect-track-title" title={current.name}><AudioLines size={16} />{current.name}</p>}
      <label>伴奏链接
        <input ref={input} type="text" value={link} disabled={busy} onChange={event => setLink(event.target.value)} maxLength={2000}
          placeholder="粘贴 B站、抖音、网易云或 QQ 音乐链接" />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        {current && <button type="button" className="command" disabled={busy} onClick={() => void save(null)}>
          {operation === 'remove' ? <LoaderCircle size={15} className="spin" /> : <Unlink2 size={15} />}解除绑定
        </button>}
        <button type="button" className="command" disabled={busy} onClick={() => void save({ kind: 'file' })}>
          {operation === 'file' ? <LoaderCircle size={15} className="spin" /> : <FolderOpen size={15} />}选择文件
        </button>
        <button type="submit" className="command primary" disabled={busy || !link.trim() || link.trim() === (current?.kind === 'link' && current.url)}>
          {operation === 'link' ? <LoaderCircle size={15} className="spin" /> : <Link2 size={15} />}绑定链接
        </button>
      </div>
    </form>
  </dialog>;
}
