/** @typedef {'bilibili' | 'douyin' | 'netease' | 'qqmusic'} SearchSuggestionProvider */
/** @typedef {{ text: string, detail?: string, query?: string, kind?: 'song' | 'artist' | 'keyword' | 'video' }} SearchSuggestion */

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const link = /\b(?:[a-z][a-z0-9+.-]*:\/\/|https?:|www\.|(?:b23\.tv|163cn\.tv|bilibili\.com|douyin\.com|iesdouyin\.com|music\.163\.com|y\.qq\.com|c6\.y\.qq\.com)\b)/i;

/** @param {unknown} input */
export function searchSuggestionQuery(input) {
  if (typeof input !== 'string' || input.length > 200) return '';
  const query = input.trim();
  if (!query || query.length > 80 || link.test(query) || /[\p{Cc}\p{Bidi_Control}]/u.test(query)) return '';
  if (/^(?:bv[\da-z]{10}|av\d+|kilikili-[\w-]+:\S+)$/i.test(query)) return '';
  return /[\p{L}\p{N}]/u.test(query) && (cjk.test(query) || [...query].length >= 2) ? query : '';
}
