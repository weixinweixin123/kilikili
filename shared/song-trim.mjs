/** @typedef {{head: number, tail: number}} SongTrim */

/** @param {any} value @returns {SongTrim | null} */
export function normalizeSongTrim(value) {
  if (![value?.head, value?.tail].every(time => Number.isFinite(time) && time >= 0 && time <= 86400)) return null;
  const head = Math.round(value.head * 10) / 10;
  const tail = Math.round(value.tail * 10) / 10;
  return head || tail ? { head, tail } : null;
}

/** @param {SongTrim | null | undefined} trim @param {number} duration */
export function songTrimRange(trim, duration) {
  if (!trim || !Number.isFinite(duration) || duration - trim.head - trim.tail < 1 - 1e-8) return null;
  return { start: trim.head, end: duration - trim.tail };
}

// Run next to the media clock so the tail also stops between renderer polls.
/** @param {HTMLMediaElement} media @param {{start: number, end: number}} range @param {() => void} [onCompletion] */
export function bindSongTrim(media, range, onCompletion) {
  const { start, end } = range;
  // Media timestamps can round to the adjacent microsecond after a seek.
  const seekTolerance = 0.001;
  const page = location.href;
  const events = new AbortController();
  let timer;
  const trim = {
    media, start, end, completed: false,
    dispose() { events.abort(); clearTimeout(timer); },
  };

  function enforce(event) {
    clearTimeout(timer);
    if (page !== location.href || !media.isConnected) { trim.dispose(); return; }
    if (media.seeking || media.hasAttribute?.('data-kilikili-study-line')) return;
    if (media.currentTime < start - seekTolerance || (event?.type === 'play' && media.currentTime >= end)) {
      trim.completed = false;
      media.currentTime = start;
    }
    if (media.currentTime >= end && (!media.paused || media.ended) && !trim.completed) {
      if (media.loop) media.currentTime = start;
      else {
        trim.completed = true;
        media.pause();
        media.currentTime = end;
        onCompletion?.();
        return;
      }
    }
    if (media.currentTime > end + seekTolerance) media.currentTime = end;
    if (media.currentTime < end) trim.completed = false;
    if (!media.paused && !media.seeking) {
      const delay = (end - media.currentTime) * 1000 / (media.playbackRate || 1);
      timer = setTimeout(enforce, Math.max(25, delay));
    }
  }
  for (const name of ['play', 'pause', 'playing', 'seeked', 'seeking', 'ratechange', 'timeupdate', 'ended']) {
    media.addEventListener(name, enforce, { signal: events.signal });
  }
  // Saving a new range outside the current position starts at its beginning.
  if (media.currentTime >= end) media.currentTime = start;
  enforce();
  return trim;
}
