import { trackIdentity } from './library.mjs';
import { normalizeSongTrim } from './song-trim.mjs';

const limit = 50000;
const invalid = () => new Error('歌曲裁剪同步数据无效');

export function checkedTrimRecords(records, clock, uuid) {
  if (!Array.isArray(records) || records.length > limit) throw invalid();
  const urls = new Set();
  return records.map(record => {
    const { url, trim, at, by } = record ?? {};
    const value = normalizeSongTrim(trim);
    if (!url || trackIdentity(url) !== url || url.startsWith('kilikili-local:') || urls.has(url) ||
        !Number.isSafeInteger(at) || at < 0 || at > clock || !uuid(by) ||
        (trim !== null && (!value || value.head !== trim.head || value.tail !== trim.tail))) throw invalid();
    urls.add(url);
    return { url, trim: value, at, by };
  });
}

export function mergeTrimRecords(documents) {
  const records = new Map();
  for (const document of documents) {
    for (const record of document.songTrims ?? []) {
      const existing = records.get(record.url);
      if (!existing || existing.at < record.at || existing.at === record.at && existing.by < record.by) {
        records.set(record.url, record);
      } else if (existing.at === record.at && existing.by === record.by && !sameTrim(existing.trim, record.trim)) {
        throw invalid();
      }
    }
  }
  if (records.size > limit) throw invalid();
  return [...records.values()].sort((a, b) => a.url.localeCompare(b.url, 'en'));
}

const sameTrim = (a, b) => (a?.head ?? 0) === (b?.head ?? 0) && (a?.tail ?? 0) === (b?.tail ?? 0);

/** @param {any} document @param {{url: string, trim: import('./song-trim.mjs').SongTrim | null}[]} edits */
export function captureTrimEdits(document, edits) {
  let clock = document.clock;
  const records = new Map((document.songTrims ?? []).map(record => [record.url, record]));
  for (const edit of edits) {
    const url = trackIdentity(edit.url);
    const trim = edit.trim;
    if (!url || url.startsWith('kilikili-local:')) continue;
    const current = records.get(url);
    if (current && sameTrim(current.trim, trim)) continue;
    clock = Math.max(Date.now(), clock + 1);
    records.set(url, { url, trim, at: clock, by: document.device });
  }
  if (records.size > limit) throw invalid();
  return clock === document.clock ? document : { ...document, clock,
    songTrims: [...records.values()].sort((a, b) => a.url.localeCompare(b.url, 'en')) };
}

/** @returns {Record<string, import('./song-trim.mjs').SongTrim>} */
export function materializeSongTrims(document) {
  return Object.fromEntries((document?.songTrims ?? []).filter(record => record.trim !== null)
    .map(record => [record.url, record.trim]));
}
