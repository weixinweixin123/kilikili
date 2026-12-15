/** @typedef {'page' | 'stage' | 'screen'} Presentation */
/** @typedef {{lyrics: Presentation, video: Presentation}} CoverPresentation */

/** @type {Readonly<CoverPresentation>} */
export const defaultCoverPresentation = Object.freeze({ lyrics: 'page', video: 'stage' });

/** @param {unknown} value @returns {value is Presentation} */
export function isPresentation(value) {
  return value === 'page' || value === 'stage' || value === 'screen';
}

/** @param {any} value @returns {CoverPresentation} */
export function normalizeCoverPresentation(value) {
  return {
    lyrics: isPresentation(value?.lyrics) ? value.lyrics : defaultCoverPresentation.lyrics,
    video: isPresentation(value?.video) ? value.video : defaultCoverPresentation.video,
  };
}
