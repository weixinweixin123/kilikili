export const defaultBottomBarButtons = Object.freeze({
  favorite: true,
  collect: true,
  accompaniment: true,
  trim: false,
  revealFile: false,
  download: false,
  openDouyin: false,
  lyricOptions: false,
  lyricStudy: false,
  lyricInk: false,
  comments: true,
  inspiration: true,
  queue: true,
  viewPage: true,
  viewStage: true,
  viewScreen: true,
});

/** @typedef {keyof typeof defaultBottomBarButtons} BottomBarButton */
/** @typedef {Record<BottomBarButton, boolean>} BottomBarButtons */

export const bottomBarButtonIds = /** @type {BottomBarButton[]} */ (Object.keys(defaultBottomBarButtons));

/** @param {Partial<BottomBarButtons> | null | undefined} value @returns {BottomBarButtons} */
export function normalizeBottomBarButtons(value) {
  return /** @type {BottomBarButtons} */ (Object.fromEntries(bottomBarButtonIds.map(id =>
    [id, typeof value?.[id] === 'boolean' ? value[id] : defaultBottomBarButtons[id]])));
}
