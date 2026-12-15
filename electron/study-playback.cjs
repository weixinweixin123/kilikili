// Serialized by media.cjs and run in the local audio player, beside its media
// clock. A renderer poll can easily span the beginning of the following line.
async function playStudyLine(media, range) {
  if (!media || !Number.isFinite(range?.start) || range.start < 0 ||
      (range.end !== null && (!Number.isFinite(range.end) || range.end <= range.start))) return false;
  const trim = globalThis.kilikiliSongTrim?.media === media ? globalThis.kilikiliSongTrim : null;
  const start = Math.max(trim?.start ?? 0, range.start);
  const end = Math.min(trim?.end ?? media.duration, range.end ?? media.duration);
  if (!(end > start)) return false;
  globalThis.kilikiliStudyLine?.dispose();
  const events = new AbortController();
  const src = media.currentSrc;
  let timer;
  const session = {
    media, start: range.start, loop: media.loop,
    dispose() {
      if (events.signal.aborted) return;
      events.abort();
      clearTimeout(timer);
      media.loop = session.loop;
      media.removeAttribute('data-kilikili-study-line');
      if (globalThis.kilikiliStudyLine === session) globalThis.kilikiliStudyLine = undefined;
    },
  };
  // Stay just inside this timestamp so the practiced line remains highlighted.
  const stopAt = Math.max(start, end - Math.min(.008, (end - start) / 10));
  function check(event) {
    clearTimeout(timer);
    if (events.signal.aborted) return;
    if (event?.type === 'emptied' || event?.type === 'error' || media.currentSrc !== src || !media.isConnected) {
      session.dispose();
      return;
    }
    const remaining = stopAt - media.currentTime;
    if (remaining <= .002 || media.ended) {
      media.pause();
      if (media.currentTime >= end || media.ended) media.currentTime = stopAt;
      session.dispose();
      return;
    }
    if (media.paused) {
      if (event?.type === 'pause') session.dispose();
      return;
    }
    if (media.seeking) return;
    // Always recheck the clock after buffering, seeking or changing speed.
    timer = setTimeout(check, Math.max(4, remaining * 1000 / (media.playbackRate || 1)));
  }
  globalThis.kilikiliStudyLine = session;
  try {
    media.setAttribute('data-kilikili-study-line', '');
    if (trim) trim.completed = false;
    media.loop = false;
    for (const type of ['timeupdate', 'seeked', 'playing', 'ratechange', 'pause', 'ended', 'emptied', 'error']) {
      media.addEventListener(type, check, { signal: events.signal });
    }
    media.currentTime = start;
    const playing = media.play();
    check();
    await playing;
    check();
    return true;
  } catch {
    session.dispose();
    return false;
  }
}

module.exports = { playStudyLine };
