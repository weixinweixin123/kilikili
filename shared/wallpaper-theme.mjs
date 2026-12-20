/** @typedef {{enabled: boolean, blur: number, shade: number}} WallpaperTheme */

export const wallpaperAdjustments = /** @type {const} */ ({
  blur: { min: 0, max: 32 },
  shade: { min: 69, max: 94 },
});

export const defaultWallpaperTheme = Object.freeze({ enabled: false, blur: 5, shade: 73 });

function withinRange(value, { min, max }) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export const wallpaperThemeFields = {
  enabled: value => typeof value === 'boolean',
  blur: value => withinRange(value, wallpaperAdjustments.blur),
  shade: value => withinRange(value, wallpaperAdjustments.shade),
};

/** @returns {WallpaperTheme} */
export function normalizeWallpaperTheme(value) {
  return {
    enabled: value?.enabled === true,
    blur: wallpaperThemeFields.blur(value?.blur) ? value.blur : defaultWallpaperTheme.blur,
    shade: wallpaperThemeFields.shade(value?.shade) ? value.shade : defaultWallpaperTheme.shade,
  };
}
