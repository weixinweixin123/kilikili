const mediaSelector = `Array.from(document.querySelectorAll('video,audio')).filter(m => Number.isFinite(m.duration) && m.duration > 0).sort((a,b) => Number(!b.paused)-Number(!a.paused) || b.duration-a.duration)[0]`;

exports.requestPlayerFullscreen = `(async () => {
  if (document.fullscreenElement) return true;
  const button = document.querySelector('.bpx-player-ctrl-full');
  if (button) {
    button.click();
    for (let i = 0; i < 80; i++) {
      if (document.fullscreenElement) return true;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  const media = ${mediaSelector};
  const target = document.querySelector('.bpx-player-container') || media?.closest('main') || media;
  if (!target) throw new Error('No video');
  await target.requestFullscreen();
  return true;
})()`;

exports.readMedia = `(() => {
  const media = ${mediaSelector};
  if (!media) return null;
  const metadata = navigator.mediaSession?.metadata;
  const video = globalThis.__INITIAL_STATE__?.videoData;
  const videoId = location.pathname?.split('/')[2];
  const currentVideo = video && videoId && (video.bvid === videoId || 'av' + video.aid === videoId) ? video : null;
  const owner = currentVideo?.owner?.name || '';
  return {
    title: metadata?.title || document.querySelector('h1')?.textContent?.trim() || document.title,
    artist: metadata?.artist || owner || document.querySelector('.up-info-container .up-name, .up-info--right .up-name')?.textContent?.trim() || '',
    time: media.currentTime,
    buffered: (() => {
      for (let i = 0; i < (media.buffered?.length || 0); i++) {
        if (media.buffered.start(i) <= media.currentTime && media.buffered.end(i) >= media.currentTime)
          return media.buffered.end(i) - media.currentTime;
      }
      return 0;
    })(),
    duration: media.duration,
    paused: media.paused,
    volume: media.volume,
    muted: media.muted,
    rate: media.playbackRate,
    ended: media.ended,
    cover: currentVideo?.pic || metadata?.artwork?.[0]?.src || document.querySelector('meta[property="og:image"]')?.getAttribute?.('content') || media.poster || '',
    url: location.href
  };
})()`;

exports.controlMedia = (action, value) => `(() => {
  const media = ${mediaSelector};
  if (!media) return false;
  const action = ${JSON.stringify(action)};
  if (action === 'restart') {
    media.pause();
    media.currentTime = 0;
    return media.play().then(() => {
      // The player may restore watched progress while play() is pending.
      media.currentTime = 0;
      return true;
    }).catch(() => false);
  }
  if (action === 'play') return media.play().then(() => true).catch(() => false);
  if (action === 'pause') media.pause();
  if (action === 'toggle') {
    if (media.paused) return media.play().then(() => true).catch(() => false);
    media.pause();
  }
  if (action === 'seek') media.currentTime = Math.max(0, Math.min(media.duration, ${Number(value) || 0}));
  if (action === 'volume') { media.volume = ${Math.max(0, Math.min(1, Number(value) || 0))}; media.muted = false; }
  if (action === 'loop') media.loop = ${Boolean(value)};
  return true;
})()`;
