export const visibilityAccountLimit = 50;
export const validNeteaseId = value => typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
export const validQQMusicId = value => typeof value === 'string' && /^[1-9]\d{0,17}$/.test(value);
export const validNeteaseSelection = (value, validId = validNeteaseId) => Array.isArray(value) && value.length <= 10000 && Array.from(value).every(validId);
/** @typedef {{id: string, selected: string[], at: number, by: string}} VisibilityRecord */

export function checkedVisibilityAccounts(accounts, validId = validNeteaseId) {
  if (!Array.isArray(accounts) || accounts.length > visibilityAccountLimit) throw invalid();
  const seen = new Set();
  return accounts.map(account => {
    const { id, selected } = account || {};
    if (!validId(id) || seen.has(id) || !validNeteaseSelection(selected, validId) || new Set(selected).size !== selected.length) throw invalid();
    seen.add(id);
    return { id, selected: [...selected] };
  });
}

const invalid = () => new Error('在线歌单显示同步数据无效');
const sameSelection = (a, b) => a.length === b.length && a.every((id, index) => id === b[index]);
const byAccount = (a, b) => a.id.localeCompare(b.id, 'en');

function orderedRecords(records) {
  return [...records].sort((a, b) => b.at - a.at || byAccount(a, b)).slice(0, visibilityAccountLimit).sort(byAccount);
}

/** @returns {VisibilityRecord[]} */
export function checkedVisibilityRecords(records, clock, uuid, validId = validNeteaseId) {
  const accounts = checkedVisibilityAccounts(records, validId);
  return orderedRecords(accounts.map((account, index) => {
    const { at, by } = records[index];
    if (!Number.isSafeInteger(at) || at < 0 || at > clock || !uuid(by)) throw invalid();
    return { ...account, at, by };
  }));
}

export function mergeVisibilityRecords(documents, field = 'neteaseVisibility') {
  const records = new Map();
  for (const document of documents) {
    for (const record of document[field] || []) {
      const existing = records.get(record.id);
      if (!existing || record.at > existing.at || record.at === existing.at && record.by > existing.by) {
        records.set(record.id, record);
      } else if (record.at === existing.at && record.by === existing.by && !sameSelection(record.selected, existing.selected)) {
        throw invalid();
      }
    }
  }
  return orderedRecords(records.values());
}

export function captureVisibilityEdits(document, accounts, now, seedOnly = false, field = 'neteaseVisibility') {
  const records = new Map((document[field] || []).map(record => [record.id, record]));
  let clock = document.clock;
  for (const account of accounts) {
    const existing = records.get(account.id);
    if (existing && (seedOnly || sameSelection(existing.selected, account.selected))) continue;
    clock = Math.max(now, clock + 1);
    records.set(account.id, { ...account, at: clock, by: document.device });
  }
  if (clock === document.clock) return document;
  return { ...document, clock, [field]: orderedRecords(records.values()) };
}

/** @typedef {{qqMusicVisibility?: VisibilityRecord[], qqMusicOrder?: VisibilityRecord[]}} QQMusicPreferences */
/** @template {{clock: number} & QQMusicPreferences} T
 * @param {T} target @param {QQMusicPreferences} source */
export function mergeQQMusicPreferences(target, source) {
  let result = target;
  for (const field of /** @type {const} */ (['qqMusicVisibility', 'qqMusicOrder'])) {
    if (!source[field]?.length) continue;
    const records = mergeVisibilityRecords([result, source], field);
    if (JSON.stringify(result[field]) === JSON.stringify(records)) continue;
    const clock = records.reduce((latest, record) => Math.max(latest, record.at), result.clock);
    result = { ...result, clock, [field]: records };
  }
  return result;
}
