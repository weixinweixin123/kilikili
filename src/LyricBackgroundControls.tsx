import { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { lyricAdjustments, maxLyricImageLength, type LyricAppearance } from '../shared/lyric-appearance.mjs';
import { webpDataPrefix } from '../shared/webp-image.mjs';
import { WheelInput } from './WheelInput';

const adjustments = [
  { key: 'blur', label: '背景模糊', unit: ' px' },
  { key: 'brightness', label: '图片亮度', unit: '%' },
  { key: 'shade', label: '遮罩强度', unit: '%' },
] as const;

const acceptedImages = 'image/jpeg,image/png,image/webp,image/avif';
const maxFileBytes = 24 * 1024 * 1024;
const maxWebpBytes = Math.floor((maxLyricImageLength - webpDataPrefix.length) / 4) * 3;

async function readBackground(file: File) {
  if (file.size > maxFileBytes) throw new Error('请选择 24 MB 以内的图片');
  const image = await createImageBitmap(file).catch(() => { throw new Error('无法读取图片，请选择 JPG、PNG、WebP 或 AVIF 格式'); });
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('无法处理背景图片');
    for (const edge of [2560, 1600]) {
      const scale = Math.min(1, edge / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [.88, .72, .55]) {
        const webp = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality));
        if (webp?.type !== 'image/webp') throw new Error('无法保存背景图片');
        if (webp.size > maxWebpBytes) continue;
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('无法保存背景图片'));
          reader.readAsDataURL(webp);
        });
      }
    }
    throw new Error('图片细节过多，请尝试尺寸较小的图片');
  } finally {
    image.close();
  }
}

export function LyricBackgroundControls({ value, onChange, onAdjust, onCommit }: {
  value: LyricAppearance;
  onChange(patch: Partial<LyricAppearance>): void;
  onAdjust(field: keyof typeof lyricAdjustments, value: number): void;
  onCommit(): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function selectImage(file?: File) {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    try {
      const image = await readBackground(file);
      onChange({ image });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '无法读取图片');
    } finally { setBusy(false); }
  }

  return <div className="lyrics-background-controls" role="group" aria-label="背景图片设置">
    <input ref={input} type="file" hidden accept={acceptedImages} aria-label="歌词背景图片文件" onChange={event => {
      void selectImage(event.currentTarget.files?.[0]);
      event.currentTarget.value = '';
    }} />
    <div className="lyrics-background-actions">
      <button type="button" className="command" disabled={busy} onClick={() => input.current?.click()}>
        <ImagePlus size={15} />{busy ? '正在读取图片' : value.image ? '更换背景图片' : '选择背景图片'}
      </button>
      {value.image && <button type="button" className="icon-button" disabled={busy} title="移除背景图片" aria-label="移除背景图片"
        onClick={() => { setError(''); onChange({ image: '' }); }}><X size={15} /></button>}
    </div>
    {error && <p className="lyrics-background-error" role="alert">{error}</p>}
    {value.image && adjustments.map(({ key, label, unit }) => {
      const formatted = value[key] + unit;
      return <label className="lyrics-size-control lyrics-background-adjustment" key={key}>
        <span>{label}</span>
        <WheelInput type="range" {...lyricAdjustments[key]} step={1} value={value[key]}
          aria-label={label} aria-valuetext={formatted} onValueChange={strength => onAdjust(key, strength)}
          onPointerUp={onCommit} onPointerCancel={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
        <output>{formatted}</output>
      </label>;
    })}
  </div>;
}
