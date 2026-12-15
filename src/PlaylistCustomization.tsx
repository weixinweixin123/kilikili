import { createPortal } from 'react-dom';
import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, RotateCcw, X, ZoomIn } from 'lucide-react';
import { MAX_COVER_LENGTH, type MusicLibrary, type PlaylistEdits } from '../shared/library.mjs';
import { qqMusicPlaylistId } from '../shared/qqmusic.mjs';
import './playlist-customization.css';

export function libraryPlaylistKey(id: string) {
  const qq = qqMusicPlaylistId(id);
  return qq ? 'qqmusic:' + qq : 'local:' + id;
}

export const PlaylistCustomization = createContext<{
  edits: MusicLibrary['playlistEdits'];
  save(id: string, patch: PlaylistEdits): Promise<boolean>;
} | null>(null);

export const usePlaylistCustomization = () => useContext(PlaylistCustomization);

const center = { x: .5, y: .5, zoom: 1 };
const clamp = (n: number) => Math.max(0, Math.min(1, n));

export function EditCover({ id, original }: { id: string; original: string }) {
  const custom = usePlaylistCustomization();
  const [open, setOpen] = useState(false);
  if (!custom) return null;
  return <>
    <button type="button" title="修改歌单封面" aria-label="修改歌单封面" className="cover-edit-trigger"
      onClick={() => setOpen(true)}><Camera size={22} /></button>
    {open && createPortal(<CoverDialog key={id} original={original} cover={custom.edits?.[id]?.cover}
      onClose={() => setOpen(false)} save={cover => custom.save(id, { cover })} />, document.body)}
  </>;
}

function CoverDialog({ original, cover, onClose, save }: {
  original: string; cover?: string; onClose(): void; save(value: string): Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<ImageBitmap>();
  const [crop, setCrop] = useState(center);
  const [reset, setReset] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useLayoutEffect(() => () => image?.close(), [image]);
  const size = image ? Math.min(image.width, image.height) / crop.zoom : 0;
  useLayoutEffect(() => {
    if (!image) return;
    const ctx = canvas.current!.getContext('2d', { alpha: false })!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 480, 480);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (image.width - size) * crop.x, (image.height - size) * crop.y, size, size, 0, 0, 480, 480);
  }, [image, crop, size]);

  async function choose(file?: File) {
    if (!file || busy) return;
    if (file.size > 24 * 1024 * 1024) { setError('请选择 24 MB 以内的图片'); return; }
    setBusy(true);
    setError('');
    try {
      const next = await createImageBitmap(file);
      if (!dialog.current?.open) { next.close(); return; }
      setImage(next); setCrop(center); setReset(false);
    } catch { setError('无法读取图片，请尝试 JPG、PNG 或 WebP 格式'); }
    finally { setBusy(false); }
  }
  async function confirm() {
    setBusy(true); setError('');
    try {
      let value = '';
      if (image) {
        for (const quality of [.88, .75, .6, .45, .3]) {
          value = canvas.current!.toDataURL('image/webp', quality);
          if (value.length <= MAX_COVER_LENGTH) break;
        }
        if (value.length > MAX_COVER_LENGTH) { setError('图片细节过多，请放大裁剪或更换图片'); return; }
      }
      if (await save(value)) onClose();
      else setError('封面保存失败，请重试');
    } finally { setBusy(false); }
  }
  return <dialog className="cover-editor" ref={dialog} aria-label="修改歌单封面" onCancel={event => {
    event.preventDefault(); if (!busy) onClose();
  }} onKeyDown={event => event.stopPropagation()}
    onDragOver={event => event.preventDefault()} onDrop={event => {
      event.preventDefault(); void choose(event.dataTransfer.files[0]);
    }}>
    <header><strong>修改歌单封面</strong><button className="icon-button" aria-label="关闭" disabled={busy} onClick={onClose}><X size={17} /></button></header>
    <div className="cover-preview">
      {image ? <canvas ref={canvas} width={480} height={480} aria-label="拖动调整封面位置"
        onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY, left: crop.x, top: crop.y };
        }} onLostPointerCapture={() => { drag.current = null; }}
        onPointerMove={event => {
          const start = drag.current;
          if (!start || busy) return;
          const scale = size / event.currentTarget.clientWidth;
          setCrop({ zoom: crop.zoom,
            x: image.width > size ? clamp(start.left + (start.x - event.clientX) * scale / (image.width - size)) : .5,
            y: image.height > size ? clamp(start.top + (start.y - event.clientY) * scale / (image.height - size)) : .5 });
        }} /> : <img src={reset ? original : cover || original} alt="封面预览" referrerPolicy="no-referrer" />}
    </div>
    {image && <label className="cover-zoom"><ZoomIn size={15} />
      <input type="range" min="1" max="4" step=".01" value={crop.zoom} aria-label="缩放封面" disabled={busy}
        onChange={event => setCrop({ ...crop, zoom: Number(event.target.value) })} />
    </label>}
    <input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" onChange={event => {
      void choose(event.target.files?.[0]); event.target.value = '';
    }} />
    {error && <p role="alert">{error}</p>}
    <footer>
      <button className="command" disabled={busy} onClick={() => input.current?.click()}><ImagePlus size={15} />选择图片</button>
      <button className="command" disabled={busy || !image && (!cover || reset)} onClick={() => {
        setImage(undefined); setReset(true); setError('');
      }}><RotateCcw size={15} />恢复默认</button>
      <button className="command primary" disabled={busy || !image && !(reset && cover)} onClick={confirm}>保存</button>
    </footer>
  </dialog>;
}
