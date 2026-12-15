const { normalizePlaybackRate } = require('../shared/playback-rate.mjs');
const { playStudyLine } = require('./study-playback.cjs');

const mediaSelector = `Array.from(document.querySelectorAll('video,audio')).filter(m => Number.isFinite(m.duration) && m.duration > 0).sort((a,b) => Number(!b.paused)-Number(!a.paused) || b.duration-a.duration)[0]`;

const { bindSongTrim } = require('../shared/song-trim.mjs');

function installSongTrim(media, range, key, bind) {
  const previous = globalThis.kilikiliSongTrim;
  if (previous && previous.media === media && previous.key === key) return;
  const line = globalThis.kilikiliStudyLine;
  if (line) { line.media.pause(); line.dispose(); }
  previous?.dispose();
  globalThis.kilikiliSongTrim = media && range ? Object.assign(bind(media, range), { key }) : undefined;
}

exports.configureSongTrim = (range, key) =>
  `(${installSongTrim.toString()})(${mediaSelector}, ${JSON.stringify(range)}, ${JSON.stringify(key)}, (${bindSongTrim.toString()}))`;

exports.requestPlayerFullscreen = `(async () => {
  if (document.fullscreenElement) return true;
  const media = ${mediaSelector};
  const douyinPlayer = /(?:^|\\.)douyin\\.com$/.test(location.hostname) ? media?.closest('.xgplayer') : null;
  const button = douyinPlayer?.querySelector('.xgplayer-fullscreen') || document.querySelector('.bpx-player-ctrl-full');
  if (button) {
    button.click();
    for (let i = 0; i < 80; i++) {
      if (document.fullscreenElement) return true;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  const target = douyinPlayer || document.querySelector('.bpx-player-container') || media?.closest('main') || media;
  if (!target) throw new Error('No video');
  await target.requestFullscreen();
  return true;
})()`;
exports.readMedia = `(() => {
  const media = ${mediaSelector};
  if (!media) return null;
  const trim = globalThis.kilikiliSongTrim?.media === media ? globalThis.kilikiliSongTrim : null;
  const metadata = navigator.mediaSession?.metadata;
  const line = globalThis.kilikiliStudyLine?.media === media ? globalThis.kilikiliStudyLine : null;
  const video = globalThis.__INITIAL_STATE__?.videoData;
  const videoId = location.pathname?.split('/')[2];
  const currentVideo = video && videoId && (video.bvid === videoId || 'av' + video.aid === videoId) ? video : null;
  const owner = currentVideo?.owner?.name || '';
  const douyinPlayer = location.hostname === 'open.douyin.com' && location.pathname === '/player/video';
  const platformTitle = douyinPlayer ? document.querySelector('.video-info-container .video-desc')?.textContent?.trim()
    : /(?:^|\\.)douyin\\.com$/.test(location.hostname) ? document.querySelector('meta[property="og:title"]')?.content : '';
  const platformArtist = douyinPlayer ? document.querySelector('.video-info-container .video-title')?.textContent?.trim()?.replace(/^@\\s*/, '') : '';
  return {
    title: metadata?.title || platformTitle || document.querySelector('h1')?.textContent?.trim() || document.title,
    artist: metadata?.artist || platformArtist || owner || document.querySelector('.up-info-container .up-name, .up-info--right .up-name')?.textContent?.trim() || '',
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
    seeking: media.seeking,
    loop: line?.loop ?? media.loop,
    ...(line ? { studyLine: line.start } : {}),
    volume: media.volume,
    muted: media.muted,
    rate: media.playbackRate,
    preservesPitch: media.preservesPitch,
    ended: !line && (media.ended || Boolean(trim?.completed)),
    ...(trim ? { trimStart: trim.start, trimEnd: trim.end, trimKey: trim.key } : {}),
    cover: currentVideo?.pic || metadata?.artwork?.[0]?.src || document.querySelector('meta[property="og:image"]')?.getAttribute?.('content') || media.poster || '',
    url: location.href
  };
})()`;

exports.controlMedia = (action, value) => action === 'playLine'
  ? `(${playStudyLine.toString()})(${mediaSelector}, ${JSON.stringify(value)})`
  : `(() => {
  const media = ${mediaSelector};
  if (!media) return false;
  const action = ${JSON.stringify(action)};
  const line = globalThis.kilikiliStudyLine;
  if (action === 'stopLine') {
    if (line?.media === media) { line.dispose(); media.pause(); }
    return true;
  }
  if (line?.media === media && ['restart', 'play', 'pause', 'toggle', 'seek'].includes(action)) line.dispose();
  const trim = globalThis.kilikiliSongTrim?.media === media ? globalThis.kilikiliSongTrim : null;
  const start = trim?.start ?? 0;
  const end = trim?.end ?? media.duration;
  if (action === 'restart') {
    media.pause();
    media.currentTime = start;
    return media.play().then(() => {
      // The player may restore watched progress while play() is pending.
      media.currentTime = start;
      return true;
    }).catch(() => false);
  }
  if (action === 'play') return media.play().then(() => true).catch(() => false);
  if (action === 'pause') media.pause();
  if (action === 'toggle') {
    if (media.paused) return media.play().then(() => true).catch(() => false);
    media.pause();
  }
  if (action === 'seek') media.currentTime = Math.max(start, Math.min(end, ${Number(value) || 0}));
  if (action === 'volume') { media.volume = ${Math.max(0, Math.min(1, Number(value) || 0))}; media.muted = false; }
  if (action === 'loop') {
    if (line?.media === media) line.loop = ${Boolean(value)};
    else media.loop = ${Boolean(value)};
  }
  if (action === 'rate') {
    const rate = ${normalizePlaybackRate(value) ?? 'null'};
    if (rate === null) return false;
    media.preservesPitch = true;
    media.defaultPlaybackRate = rate;
    media.playbackRate = rate;
  }
  return true;
})()`;
