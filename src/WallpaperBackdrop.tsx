import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { WallpaperTheme } from '../shared/wallpaper-theme.mjs';
import type { WallpaperMedia } from './types';

export function WallpaperBackdrop({ media, appearance }: { media: WallpaperMedia; appearance: WallpaperTheme }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState('');
  const playingVideo = media.kind === 'video' && media.url !== failed;
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      if (document.hidden || reduced.matches) element.pause();
      else void element.play().catch(() => { /* The poster remains visible if playback is unavailable. */ });
    };
    update();
    reduced.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      element.pause();
      reduced.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [media.url, playingVideo]);

  const image = media.kind === 'video' ? media.preview : media.url;
  return <div className="wallpaper-backdrop" style={{ '--wallpaper-blur': `${appearance.blur}px`, '--wallpaper-shade': `${appearance.shade}%` } as CSSProperties}>
    {playingVideo ? <video key={media.url} ref={video} src={media.url} poster={media.preview} muted loop playsInline preload="auto"
      onError={() => setFailed(media.url)} /> : image && <img src={image} alt="" draggable={false} />}
  </div>;
}
