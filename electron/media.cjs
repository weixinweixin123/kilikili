const mediaSelector = `Array.from(document.querySelectorAll('video,audio')).filter(m => Number.isFinite(m.duration) && m.duration > 0).sort((a,b) => Number(!b.paused)-Number(!a.paused) || b.duration-a.duration)[0]`;

exports.readMedia = `(() => {
  const media = ${mediaSelector};
  if (!media) return null;
  const metadata = navigator.mediaSession?.metadata;
  return {
    title: metadata?.title || document.querySelector('h1')?.textContent?.trim() || document.title,
    artist: metadata?.artist || '',
    time: media.currentTime,
    duration: media.duration,
    paused: media.paused,
    volume: media.volume,
    muted: media.muted,
    rate: media.playbackRate,
    ended: media.ended,
    url: location.href
  };
})()`;

exports.controlMedia = (action, value) => `(() => {
  const media = ${mediaSelector};
  if (!media) return false;
  const action = ${JSON.stringify(action)};
  if (action === 'toggle') {
    if (media.paused) return media.play().then(() => true).catch(() => false);
    media.pause();
  }
  if (action === 'seek') media.currentTime = Math.max(0, Math.min(media.duration, ${Number(value) || 0}));
  if (action === 'volume') { media.volume = ${Math.max(0, Math.min(1, Number(value) || 0))}; media.muted = false; }
  if (action === 'loop') media.loop = ${Boolean(value)};
  return true;
})()`;
