import { trackIdentity } from './library.mjs';

/** @typedef {{kind: 'file', name: string} | {kind: 'link', url: string}} Accompaniment */
/** @typedef {{url: string, source: string | null, at: number, by: string}} AccompanimentRecord */

export const MAX_ACCOMPANIMENTS = 50000;
const invalid = () => new Error('歌曲伴奏数据无效');

export function accompanimentTrackUrls(track) {
  return [track.url, ...(track.aliases ?? [])];
}

/**
 * @template {{kind: 'file' | 'link'}} T
 * @param {Record<string, T>} bindings
 * @param {Pick<import('./library.mjs').VideoTrack, 'url' | 'aliases'> | null | undefined} track
 */
export function trackAccompaniment(bindings, track) {
  if (!track) return;
  let online;
  for (const url of accompanimentTrackUrls(track)) {
    const source = bindings[url];
    if (source?.kind === 'file') return source;
    online ??= source;
  }
  return online;
}

export function onlineAccompanimentUrl(value) {
  const url = trackIdentity(value);
  return url.startsWith('kilikili-local:') ? '' : url;
}

/** @returns {AccompanimentRecord[]} */
export function checkedAccompanimentRecords(records, clock = 8e15) {
  if (!Array.isArray(records) || records.length > MAX_ACCOMPANIMENTS) throw invalid();
  const urls = new Set();
  return records.map(record => {
    const { url, source, at, by } = record ?? {};
    if (!url || onlineAccompanimentUrl(url) !== url || urls.has(url) ||
        source !== null && (!source || source === url || onlineAccompanimentUrl(source) !== source) ||
        !Number.isSafeInteger(at) || at < 0 || at > clock ||
        typeof by !== 'string' || !/^[a-f0-9-]{36}$/.test(by)) throw invalid();
    urls.add(url);
    return { url, source, at, by };
  });
}

/** @param {...AccompanimentRecord[]} groups */
export function mergeAccompanimentRecords(...groups) {
  const records = new Map();
  for (const group of groups) for (const record of group) {
    const previous = records.get(record.url);
    if (!previous || record.at > previous.at || record.at === previous.at && record.by > previous.by) {
      records.set(record.url, record);
    } else if (record.at === previous.at && record.by === previous.by && record.source !== previous.source) {
      throw invalid();
    }
  }
  return checkedAccompanimentRecords([...records.values()]).sort((a, b) => a.url.localeCompare(b.url, 'en'));
}

/** @param {any} document @param {AccompanimentRecord[]} records */
export function withAccompanimentRecords(document, records) {
  const clock = records.reduce((value, record) => Math.max(value, record.at), document.clock);
  return { ...document, clock, songAccompaniments: records };
}
