const minWidth = 320;
const minHeight = 96;
const maxWidth = 4096;
const maxHeight = 2048;

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeDesktopLyricsLayout(value) {
  const bounds = value?.bounds;
  if (!bounds || !['x', 'y', 'width', 'height'].every(key => finite(bounds[key]))) {
    return { version: 1, bounds: null };
  }
  return {
    version: 1,
    bounds: {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(Math.max(minWidth, Math.min(maxWidth, bounds.width))),
      height: Math.round(Math.max(minHeight, Math.min(maxHeight, bounds.height))),
    },
  };
}

module.exports = { minWidth, minHeight, maxWidth, maxHeight, normalizeDesktopLyricsLayout };
