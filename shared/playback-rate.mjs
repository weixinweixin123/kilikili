export const playbackRateRange = { min: 0.5, max: 2, step: 0.01 };

export function normalizePlaybackRate(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const { min, max } = playbackRateRange;
  return Number(Math.max(min, Math.min(max, value)).toFixed(2));
}

export function formatPlaybackRate(value) {
  return `${Number(value.toFixed(2))}×`;
}
