export const studyLanguages = /** @type {const} */ (['ja', 'en']);
/** @typedef {typeof studyLanguages[number]} StudyLanguage */

export const studyVoicePresets = /** @type {const} */ ({
  natural: { label: '自然', rate: 1 },
  warm: { label: '低沉', rate: 0.89 },
  bright: { label: '清亮', rate: 1.12 },
});

/** @typedef {keyof typeof studyVoicePresets} StudyVoicePreset */
/** @typedef {StudyVoicePreset | `system:${string}`} StudyVoice */
/** @typedef {Record<StudyLanguage, StudyVoice>} StudyVoices */
/** @typedef {{id: StudyVoice, language: StudyLanguage, name: string, gender: string}} SystemStudyVoice */

/** @type {Readonly<StudyVoices>} */
export const defaultStudyVoices = Object.freeze({ ja: 'natural', en: 'natural' });

/** @param {unknown} value @returns {value is StudyVoicePreset} */
export function isStudyVoicePreset(value) {
  return typeof value === 'string' && Object.hasOwn(studyVoicePresets, value);
}

/** @param {unknown} value @returns {value is StudyVoice} */
export function isStudyVoice(value) {
  return isStudyVoicePreset(value) || typeof value === 'string' &&
    /^system:(?:ja|en)(?:-[A-Za-z0-9]{2,8})*:[^/\\\u0000-\u001f\u007f]{1,128}$/.test(value);
}

/** @param {unknown} value @param {StudyLanguage} language @returns {value is StudyVoice} */
export function isStudyVoiceFor(value, language) {
  return isStudyVoice(value) && (isStudyVoicePreset(value) ||
    value.slice('system:'.length).split(':', 1)[0].split('-', 1)[0] === language);
}

/** @param {Partial<Record<StudyLanguage, unknown>> | null | undefined} value @returns {StudyVoices} */
export function normalizeStudyVoices(value) {
  return {
    ja: isStudyVoiceFor(value?.ja, 'ja') ? value.ja : defaultStudyVoices.ja,
    en: isStudyVoiceFor(value?.en, 'en') ? value.en : defaultStudyVoices.en,
  };
}
