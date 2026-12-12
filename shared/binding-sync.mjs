import { canonicalTrackUrl, isBilibiliTrack, isDouyinTrack, isQQMusicTrack, TRASH_PLAYLIST_ID } from './library.mjs';
import { bindingSourceId, MAX_BOUND_TRACKS } from './playlist-bindings.mjs';

export const MAX_BINDINGS = 100;
const MAX_BINDING_RECORDS = 5000;
/** @typedef {'netease' | 'bilibili' | 'qqmusic' | 'douyin'} BindingProvider */
/** @typedef {{id: string, playlistId: string, provider: BindingProvider, sourceId: string, at: number, by: string}} BindingIdentity */
/** @typedef {BindingIdentity & {removed?: false, name: string, nameAt?: number, seen: string[]}} ActiveBindingRecord */
/** @typedef {ActiveBindingRecord | (BindingIdentity & {removed: true})} BindingRecord */
const validId = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
const invalid = () => new Error('歌单绑定同步数据无效，已保留本机绑定');
const maxClock = 8e15;

export const bindingKey = ({ playlistId, provider, sourceId }) => JSON.stringify([playlistId, provider, sourceId]);

/** @param {ActiveBindingRecord} binding @param {unknown} value @param {number} checkedAt @param {ActiveBindingRecord} [previous] */
export function withBindingName(binding, value, checkedAt, previous = binding) {
  if (binding.name !== previous.name || binding.nameAt !== previous.nameAt) return binding;
  const name = typeof value === 'string' ? value.trim().slice(0, 100) : '';
  if (!name || name === binding.name && binding.nameAt !== undefined) return binding;
  const nameAt = Math.min(maxClock, Math.max(checkedAt, binding.at, (binding.nameAt ?? 0) + 1));
  return { ...binding, name, nameAt };
}

/** @param {BindingRecord[]} before @param {BindingRecord[]} after */
export function newActiveBindingIds(before, after) {
  const active = new Set(before.filter(record => !record.removed).map(record => record.id));
  return after.filter(record => !record.removed && !active.has(record.id)).map(record => record.id);
}

export function isBindingTrack(provider, url) {
  if (typeof url !== 'string' || canonicalTrackUrl(url) !== url) return false;
  if (provider === 'netease') return url.startsWith('kilikili-netease:');
  if (provider === 'qqmusic') return isQQMusicTrack(url);
  if (provider === 'douyin') return isDouyinTrack(url);
  return isBilibiliTrack(url);
}

/** @returns {BindingRecord[]} */
export function checkedBindingRecords(records, clock = maxClock) {
  if (!Array.isArray(records) || records.length > MAX_BINDING_RECORDS) throw invalid();
  const keys = new Set(), ids = new Set();
  let count = 0;
  const result = records.map(/** @returns {BindingRecord} */ record => {
    const { id, playlistId, provider, sourceId, at, by } = record || {};
    if (!validId(id) || !validId(by) || !Number.isSafeInteger(at) || at < 0 || at > clock ||
        typeof playlistId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(playlistId) || playlistId === TRASH_PLAYLIST_ID ||
        !sourceId || sourceId === 'favorites' || bindingSourceId(provider, sourceId) !== sourceId) throw invalid();
    const current = { id, playlistId, provider, sourceId, at, by };
    const key = bindingKey(current);
    if (keys.has(key) || ids.has(id)) throw invalid();
    keys.add(key);
    ids.add(id);
    if (record.removed === true) return { ...current, removed: true };
    if (++count > MAX_BINDINGS || typeof record.name !== 'string' || record.name.length > 100 ||
        !Array.isArray(record.seen) || record.seen.length > MAX_BOUND_TRACKS ||
        new Set(record.seen).size !== record.seen.length || !Array.from(record.seen).every(url => isBindingTrack(provider, url))) throw invalid();
    const { nameAt } = record;
    if (nameAt !== undefined && (!Number.isSafeInteger(nameAt) || nameAt < at || nameAt > clock)) throw invalid();
    return { ...current, name: record.name, ...(nameAt === undefined ? {} : { nameAt }), seen: [...record.seen].sort() };
  });
  return result.sort((a, b) => bindingKey(a).localeCompare(bindingKey(b), 'en'));
}

/** @param {...BindingRecord[]} groups */
export function mergeBindingRecords(...groups) {
  /** @type {Map<string, BindingRecord>} */
  const records = new Map();
  for (const record of groups.flat()) {
    const key = bindingKey(record), previous = records.get(key);
    if (!previous || record.at > previous.at || record.at === previous.at && record.by > previous.by) {
      records.set(key, record);
    } else if (record.at === previous.at && record.by === previous.by) {
      if (record.id !== previous.id || Boolean(record.removed) !== Boolean(previous.removed)) throw invalid();
      if (record.removed || previous.removed) continue;
      const seen = [...new Set([...previous.seen, ...record.seen])];
      const nameAt = record.nameAt ?? -1, previousNameAt = previous.nameAt ?? -1;
      const latestName = nameAt > previousNameAt || nameAt === previousNameAt && record.name > previous.name ? record : previous;
      records.set(key, { ...latestName, seen });
    }
  }
  return checkedBindingRecords([...records.values()]);
}

export function withBindingRecords(document, records) {
  if (!records.length && document.playlistBindings === undefined) return document;
  const clock = records.reduce((latest, record) => Math.max(latest, record.at, record.removed ? 0 : record.nameAt ?? 0), document.clock);
  return { ...document, clock, playlistBindings: records };
}
