import { createContext, memo, useContext, useLayoutEffect, useRef, useState } from 'react';

export const InspirationGlowCache = createContext<Map<string, HTMLCanvasElement>>(new Map());

// Cache small, already blurred textures. Moving them needs no live full-belt blur.
export const InspirationGlow = memo(function InspirationGlow({ cover }: { cover: string }) {
  const cache = useContext(InspirationGlowCache);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState('');
  const paint = (image?: HTMLImageElement) => {
    let texture = cache.get(cover);
    if (!texture && image?.naturalWidth) {
      texture = document.createElement('canvas');
      texture.width = texture.height = 112;
      const context = texture.getContext('2d')!;
      const crop = Math.min(image.naturalWidth, image.naturalHeight);
      context.filter = 'blur(8px) saturate(1.5)';
      context.drawImage(image, (image.naturalWidth - crop) / 2, (image.naturalHeight - crop) / 2, crop, crop, 24, 24, 64, 64);
      if (cache.size >= 96) cache.delete(cache.keys().next().value!);
      cache.set(cover, texture);
    }
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, 112, 112);
    if (texture) {
      context.drawImage(texture, 0, 0);
      canvas.current!.dataset.ready = 'true';
      setLoaded(cover);
    } else canvas.current!.dataset.ready = 'false';
  };
  useLayoutEffect(() => { paint(); }, [cover, cache]);
  return <>
    <canvas className="inspiration-glow-texture" width={112} height={112} ref={canvas} />
    {cover && loaded !== cover && !cache.has(cover) &&
      <img className="inspiration-glow-source" src={cover} alt="" referrerPolicy="no-referrer" loading="lazy"
        onLoad={event => paint(event.currentTarget)} onError={() => setLoaded(cover)} />}
  </>;
});
