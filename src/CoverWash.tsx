import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { defaultGlowStrength } from '../shared/cover-glow.mjs';

export function glowStyle(strength: number) {
  return { '--glow-strength': strength / defaultGlowStrength } as CSSProperties;
}

// Keep the last loaded wash until the replacement is usable. Keys preserve the
// image nodes when switching back during a fade, including cached artwork.
export const CoverWash = memo(function CoverWash({ cover, fallback }: { cover: string; fallback?: string }) {
  const [failed, setFailed] = useState<string>();
  const src = cover === failed ? fallback : cover;
  const [layers, setLayers] = useState<{ visible?: string; previous?: string }>({});
  const { visible, previous } = layers;
  const background = visible === src ? previous : visible;
  const outgoing = useRef<HTMLImageElement>(null);
  useEffect(() => { setFailed(undefined); }, [cover]);
  useEffect(() => {
    if (!outgoing.current || !previous || visible !== src) return;
    // An interrupted fade may be cancelled or never start. In either case
    // there is no transitionend, so release the old image once its fades settle.
    let active = true;
    void Promise.allSettled(outgoing.current.getAnimations().map(animation => animation.finished)).then(() => {
      if (active) setLayers({ visible });
    });
    return () => { active = false; };
  }, [src, visible, previous]);
  function reveal(image: HTMLImageElement | null) {
    if (!image?.naturalWidth || visible === src) return;
    setLayers({ visible: src, previous: matchMedia('(prefers-reduced-motion: reduce)').matches ? undefined : visible });
  }
  if (!src) return null;
  return <>
    <img key={src} ref={reveal} src={src} alt="" referrerPolicy="no-referrer" draggable={false}
      data-visible={visible === src} onLoad={event => reveal(event.currentTarget)}
      onError={() => { if (src === cover) setFailed(cover); }} />
    {background && <img key={background} ref={outgoing} src={background} alt="" referrerPolicy="no-referrer"
      draggable={false} data-visible={visible === background} />}
  </>;
});
