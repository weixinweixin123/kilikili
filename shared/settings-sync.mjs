// Only these preferences may leave the device. Paths, sessions and playback state are excluded.
const bool = value => typeof value === 'boolean';
const number = (min, max, step = 1) => value => typeof value === 'number' && Number.isFinite(value) &&
  value >= min && value <= max && Math.abs(value / step - Math.round(value / step)) < 1e-7;
const mode = value => ['list', 'tile', 'minimal'].includes(value);
const actions = ['toggle', 'previous', 'next', 'volumeUp', 'volumeDown', 'mute'];
function shortcuts(value) {
  if (!value || !bool(value.enabled) || !value.bindings || Object.keys(value).some(key => !['enabled', 'bindings'].includes(key)) ||
      Object.keys(value.bindings).length !== actions.length) return false;
  const bindings = actions.map(action => value.bindings[action]);
  return bindings.every(binding => typeof binding === 'string' && (binding === '' ||
    /^(?:Ctrl\+(?:Alt\+)?(?:Shift\+)?|Alt\+(?:Shift\+)?)(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Left|Right|Up|Down|Home|End|PageUp|PageDown|Insert|Delete)$/.test(binding))) &&
    new Set(bindings.filter(Boolean)).size === bindings.filter(Boolean).length;
}
const fields = {
  theme: value => value === null || ['light', 'dark'].includes(value),
  fontScale: number(0.8, 1.3, 0.01),
  fontFamily: value => typeof value === 'string' && value.length <= 128 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value),
  pageScale: number(0.75, 1.5, 0.01), webTheme: value => ['app', 'light', 'dark'].includes(value),
  'popupTiming.enabled': bool, 'popupTiming.showDelay': number(0, 2000), 'popupTiming.hideDelay': number(0, 5000),
  'playlistDisplay.local': mode, 'playlistDisplay.netease': mode,
  'trackIndicators.source': bool, 'trackIndicators.download': bool,
  selectOnTrackLocate: bool, reorderAnimation: bool, neteaseRefreshMinutes: number(0, 1440),
  globalShortcuts: shortcuts, volumeLeveling: bool, pauseOnLeaveVideo: bool,
};
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const settingKeys = Object.freeze(Object.keys(fields));
export function checkedSettings(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).some(key => !Object.hasOwn(fields, key) || !fields[key](values[key])))
    throw new Error('设置同步数据格式不正确，已保留本机设置');
  return Object.fromEntries(settingKeys.filter(key => Object.hasOwn(values, key)).map(key => [key, structuredClone(values[key])]));
}
export function portableSettings(snapshot) {
  return checkedSettings(Object.fromEntries(settingKeys.map(key => {
    const value = key.split('.').reduce((object, part) => object?.[part], snapshot);
    return [key, value];
  }).filter(([, value]) => value !== undefined)));
}
export function expandSettings(values) {
  const result = {};
  for (const [key, value] of Object.entries(checkedSettings(values))) {
    const [group, field] = key.split('.');
    if (field) (result[group] ||= {})[field] = value;
    else result[group] = value;
  }
  return result;
}
export function checkedSettingsRecords(value, clock, uuid) {
  if (value?.version !== 1 || !Array.isArray(value.records) || value.records.length > settingKeys.length) throw new Error('不支持的设置同步格式');
  const seen = new Set();
  return { version: 1, records: value.records.map(record => {
    if (!record || !Object.hasOwn(fields, record.key) || seen.has(record.key) || !Number.isSafeInteger(record.at) ||
        record.at < 0 || record.at > clock || !uuid(record.by)) throw new Error('设置同步记录格式不正确');
    seen.add(record.key);
    const values = checkedSettings({ [record.key]: record.value });
    return { key: record.key, at: record.at, by: record.by, value: values[record.key] };
  }) };
}
export function captureSettingsEdits(document, baseline, current, now = Date.now(), seed = false) {
  current = checkedSettings(current);
  const records = new Map((document.settings?.records || []).map(record => [record.key, record]));
  let clock = document.clock;
  for (const [key, value] of Object.entries(current)) {
    // First connection adopts existing cloud preferences; seed only absent fields.
    if (baseline === null ? !seed || records.has(key) : equal(baseline[key], value)) continue;
    clock = Math.max(now, clock + 1);
    records.set(key, { key, at: clock, by: document.device, value });
  }
  return { ...document, clock, settings: { version: 1, records: [...records.values()].sort((a, b) => a.key.localeCompare(b.key, 'en')) } };
}
export function mergeSettingsRecords(documents) {
  const records = new Map();
  for (const document of documents) for (const record of document.settings?.records || []) {
    const old = records.get(record.key);
    if (!old || record.at > old.at || record.at === old.at && record.by > old.by) records.set(record.key, record);
    else if (record.at === old.at && record.by === old.by && !equal(record.value, old.value)) throw new Error('设置同步记录冲突');
  }
  return { version: 1, records: [...records.values()].sort((a, b) => a.key.localeCompare(b.key, 'en')) };
}
export function materializeSettings(document, current) {
  return checkedSettings({ ...current, ...Object.fromEntries((document.settings?.records || []).map(record => [record.key, record.value])) });
}
