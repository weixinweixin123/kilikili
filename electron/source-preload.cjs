const { ipcRenderer } = require('electron');

let policy = { requestId: '', active: false };
let completed = null;

ipcRenderer.on('source:playback-policy', (_event, next) => {
  if (next?.requestId !== policy.requestId) completed = null;
  policy = { requestId: typeof next?.requestId === 'string' ? next.requestId : '', active: next?.active === true, hold: next?.hold === true };
  if (policy.hold) selectedMedia()?.pause();
});

function selectedMedia() {
  return [...document.querySelectorAll('video,audio')]
    .filter(media => Number.isFinite(media.duration) && media.duration > 0)
    .sort((a, b) => Number(!b.paused) - Number(!a.paused) || b.duration - a.duration)[0];
}

window.addEventListener('play', event => {
  if (policy.hold && event.target instanceof HTMLMediaElement) event.target.pause();
}, true);

// Capture before the site's player handles completion and starts its own list.
window.addEventListener('ended', event => {
  const media = event.target;
  if (!policy.active || !policy.requestId || !event.isTrusted || !(media instanceof HTMLMediaElement)
      || !media.ended || media.loop || media !== selectedMedia()) return;
  event.stopImmediatePropagation();
  media.pause();
  if (media.hasAttribute?.('data-kilikili-study-line')) return;
  if (completed === media) return;
  completed = media;
  ipcRenderer.send('source:media-ended', { requestId: policy.requestId, url: location.href });
}, true);

window.addEventListener('playing', event => {
  if (event.isTrusted && event.target === completed) completed = null;
  if (policy.active && policy.requestId && event.isTrusted && event.target === selectedMedia()) {
    ipcRenderer.send('source:media-playing', { requestId: policy.requestId, url: location.href });
  }
}, true);

// Navigation from an actual click remains available while unsolicited player
// navigation cannot replace an application-owned queue.
for (const type of ['click', 'keydown']) window.addEventListener(type, event => {
  if (policy.active && event.isTrusted && (type !== 'keydown' || ['Enter', ' '].includes(event.key))) {
    ipcRenderer.send('source:media-gesture', { requestId: policy.requestId, url: location.href });
  }
}, true);

ipcRenderer.send('source:media-ready');
