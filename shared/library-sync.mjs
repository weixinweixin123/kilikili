import { canonicalTrackUrl, emptyLibrary, MAX_PLAYLISTS, MAX_PLAYLIST_TRACKS, MAX_TRASH_TRACKS,
  normalizeLibrary, normalizeTrack, trashTracks, TRASH_PLAYLIST_ID } from './library.mjs';
import { checkedSettingsRecords, mergeSettingsRecords } from './settings-sync.mjs';
import { checkedVisibilityRecords, mergeVisibilityRecords } from './netease-visibility-sync.mjs';
import { checkedTrimRecords, mergeTrimRecords } from './song-trim-sync.mjs';

const FORMAT = 'kilikili-playlist-sync';
const MAX_SYNC_RECORDS = 400000;
const uuid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const key = (...parts) => JSON.stringify(parts);
const invalid = () => new Error('歌单同步文件格式不正确，已保留本机歌单');
const portable = track => track.kind !== 'local';

/** Validate without silently truncating a library. @returns {import('./library.mjs').MusicLibrary} */
export function checkedLibrary(value) {
  if (value?.version !== 1 || !Array.isArray(value.playlists)) throw invalid();
  const normalized = normalizeLibrary(value);
  if (new Set(value.playlists.map(item => item?.id)).size !== value.playlists.length ||
      value.playlists.length > MAX_PLAYLISTS || !value.playlists.every(item => item && Array.isArray(item.tracks) &&
        normalized.playlists.some(list => list.id === item.id && list.tracks.length === item.tracks.length)) ||
      ('trash' in value && (!Array.isArray(value.trash) || value.trash.length !== normalized.trash.length))) throw invalid();
  return normalized;
}

/** Explicit allowlist: no local paths, recordings, account data or download locations. */
export function portableLibrary(value) {
  const library = checkedLibrary(value);
  return { version: 1, playlists: library.playlists.map(list => ({ ...list, tracks: list.tracks.filter(portable) })), trash: [] };
}

export function libraryBackup(value, date = new Date()) {
  return { format: 'kilikili-playlist-backup', version: 1, exportedAt: date.toISOString(), library: portableLibrary(value) };
}

export function readLibraryBackup(value) {
  if (value?.format === 'kilikili-playlist-backup') {
    if (value.version !== 1) throw invalid();
    return portableLibrary(value.library);
  }
  return portableLibrary(value);
}

/** Apply only edits made since base, preserving newer unrelated changes and local files.
 * @returns {import('./library.mjs').MusicLibrary} */
export function mergeLibraryEdits(base, local, remote) {
  if (equal(base, local)) return remote;
  const lists = new Map(remote.playlists.map(list => [list.id, { ...list, tracks: [...list.tracks] }]));
  const before = new Map(base.playlists.map(list => [list.id, list]));
  const after = new Map(local.playlists.map(list => [list.id, list]));
  for (const list of base.playlists) if (!after.has(list.id) && list.id !== 'favorites') lists.delete(list.id);
  for (const list of local.playlists) {
    const old = before.get(list.id);
    if (old && equal(old, list)) continue;
    const target = lists.get(list.id) || { id: list.id, name: list.name, tracks: [] };
    if (!old || old.name !== list.name) target.name = list.name;
    const tracks = new Map(target.tracks.map(track => [track.url, track]));
    const previous = new Map((old?.tracks || []).map(track => [track.url, track]));
    const current = new Set(list.tracks.map(track => track.url));
    for (const track of old?.tracks || []) if (!current.has(track.url)) tracks.delete(track.url);
    for (const track of list.tracks) {
      const prior = previous.get(track.url);
      if (!prior) tracks.set(track.url, track);
      else if (tracks.has(track.url) && !equal(prior, track)) {
        const updated = { ...tracks.get(track.url) };
        for (const field of new Set([...Object.keys(prior), ...Object.keys(track)])) {
          if (!equal(prior[field], track[field])) {
            if (track[field] === undefined) delete updated[field];
            else updated[field] = track[field];
          }
        }
        tracks.set(track.url, updated);
      }
    }
    const changedOrder = !equal(old?.tracks.map(track => track.url), list.tracks.map(track => track.url));
    const order = changedOrder ? [...list.tracks.map(track => track.url), ...target.tracks.map(track => track.url)]
      : [...target.tracks.map(track => track.url), ...list.tracks.map(track => track.url)];
    target.tracks = [...new Set(order)].flatMap(url => tracks.has(url) ? [tracks.get(url)] : []);
    lists.set(list.id, target);
  }
  const changedOrder = !equal(base.playlists.map(list => list.id), local.playlists.map(list => list.id));
  const order = changedOrder ? [...local.playlists.map(list => list.id), ...remote.playlists.map(list => list.id)]
    : [...remote.playlists.map(list => list.id), ...local.playlists.map(list => list.id)];
  const trash = new Map(remote.trash.map(entry => [entry.id, entry]));
  const localTrash = new Set(local.trash.map(entry => entry.id));
  for (const entry of base.trash) if (!localTrash.has(entry.id)) trash.delete(entry.id);
  const oldTrash = new Set(base.trash.map(entry => entry.id));
  for (const entry of local.trash) if (!oldTrash.has(entry.id)) trash.set(entry.id, entry);
  const result = checkedLibrary({ version: 1, playlists: [...new Set(order)].flatMap(id => lists.has(id) ? [lists.get(id)] : []),
    trash: [...trash.values()] });
  return equal(result, remote) ? remote : equal(result, local) ? local : result;
}

/** Merge an explicit import without deleting existing songs. */
export function importLibrary(current, incoming) {
  const imported = readLibraryBackup(incoming);
  const existing = new Map(current.playlists.flatMap(list => list.tracks).map(track => [track.url, track]));
  for (const list of imported.playlists) list.tracks = list.tracks.map(track => {
    const previous = existing.get(track.url);
    if (!previous) return track;
    const result = { ...track };
    for (const field of ['title', 'artist']) {
      const custom = field === 'title' ? 'customTitle' : 'customArtist';
      if (previous[custom] && !track[custom]) { result[field] = previous[field]; result[custom] = true; }
    }
    return result;
  });
  return mergeLibraryEdits({ ...emptyLibrary(), playlists: [] }, imported, current);
}

export function emptySyncDocument(device) {
  if (!uuid(device)) throw invalid();
  return { format: FORMAT, version: 1, device, clock: 0, records: [] };
}

function checkedRecord(record) {
  if (!record || typeof record.key !== 'string' || !Number.isSafeInteger(record.at) || record.at < 0 || record.at > 8e15 ||
      !uuid(record.by)) throw invalid();
  let parts;
  try { parts = JSON.parse(record.key); } catch { throw invalid(); }
  if (!Array.isArray(parts) || ![2, 3].includes(parts.length) || key(...parts) !== record.key ||
      !parts.every(part => typeof part === 'string' && part.length > 0) ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(parts[0]) || parts[0] === TRASH_PLAYLIST_ID) throw invalid();
  const field = parts.at(-1), value = record.value;
  const url = parts.length === 3 ? parts[1] : '';
  if (url && (canonicalTrackUrl(url) !== url || url.startsWith('kilikili-local:'))) throw invalid();
  let valid = false;
  if (field === 'present') valid = typeof value === 'boolean';
  if (field === 'position') valid = Number.isInteger(value) && value >= 0 && value <= MAX_PLAYLIST_TRACKS;
  if (!url && field === 'name') valid = typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 80;
  if (url && ['title', 'artist'].includes(field)) valid = value && typeof value.text === 'string' &&
    value.text.length <= (field === 'title' ? 300 : 100) && typeof value.custom === 'boolean' &&
    Object.keys(value).every(name => ['text', 'custom'].includes(name));
  if (url && field === 'metadata') {
    const track = normalizeTrack({ ...value, url, title: 'x', ...(url.startsWith('kilikili-netease:') ? { kind: 'netease' } : {}) });
    const metadata = track && { duration: track.duration, cover: track.cover, ...(track.aliases ? { aliases: track.aliases } : {}) };
    valid = equal(metadata, value);
  }
  if (!valid) throw invalid();
  return { key: record.key, at: record.at, by: record.by, value };
}

export function checkedSyncDocument(value) {
  if (value?.format !== FORMAT || value.version !== 1 || !uuid(value.device) || !Number.isSafeInteger(value.clock) ||
      value.clock < 0 || value.clock > 8e15 || !Array.isArray(value.records) || value.records.length > MAX_SYNC_RECORDS) throw invalid();
  const records = value.records.map(checkedRecord);
  if (new Set(records.map(record => record.key)).size !== records.length || records.some(record => record.at > value.clock)) throw invalid();
  return { format: FORMAT, version: 1, device: value.device, clock: value.clock, records,
    ...(value.settings === undefined ? {} : { settings: checkedSettingsRecords(value.settings, value.clock, uuid) }),
    ...(value.neteaseVisibility === undefined ? {} : { neteaseVisibility: checkedVisibilityRecords(value.neteaseVisibility, value.clock, uuid) }),
    ...(value.songTrims === undefined ? {} : { songTrims: checkedTrimRecords(value.songTrims, value.clock, uuid) }) };
}

function setRecord(records, record) {
  if (records.size >= MAX_SYNC_RECORDS && !records.has(record.key)) {
    throw new Error('同步历史已达容量上限，本机数据已保留');
  }
  records.set(record.key, record);
}

export function mergeSyncDocuments(local, documents) {
  const records = new Map(local.records.map(record => [record.key, record]));
  let clock = local.clock;
  for (const input of documents) {
    const document = checkedSyncDocument(input);
    clock = Math.max(clock, document.clock);
    for (const record of document.records) {
      const old = records.get(record.key);
      if (!old || record.at > old.at || record.at === old.at && record.by > old.by) setRecord(records, record);
      else if (record.at === old.at && record.by === old.by && !equal(record.value, old.value)) throw invalid();
    }
  }
  return { ...local, clock, records: [...records.values()].sort((a, b) => a.key.localeCompare(b.key, 'en')),
    ...([local, ...documents].some(document => document.settings) ? { settings: mergeSettingsRecords([local, ...documents]) } : {}),
    ...([local, ...documents].some(document => document.neteaseVisibility)
      ? { neteaseVisibility: mergeVisibilityRecords([local, ...documents]) } : {}),
    ...([local, ...documents].some(document => document.songTrims)
      ? { songTrims: mergeTrimRecords([local, ...documents]) } : {}) };
}

/** Record only local changes. Deletions remain as tombstones so offline peers cannot resurrect them. */
export function captureLibraryEdits(document, baseline, library, now = Date.now()) {
  const before = new Map((baseline?.playlists || []).map((list, index) => [list.id, { list, index }]));
  const current = portableLibrary(library);
  const records = new Map(document.records.map(record => [record.key, record]));
  let clock = document.clock;
  const put = (parts, value) => {
    clock = Math.max(now, clock + 1);
    setRecord(records, { key: key(...parts), value, at: clock, by: document.device });
  };
  const ids = new Set(current.playlists.map(list => list.id));
  for (const id of before.keys()) if (!ids.has(id) && id !== 'favorites') put([id, 'present'], false);
  const recreated = new Map();
  if (current.playlists.some(list => !before.has(list.id))) {
    for (const record of document.records) {
      if (record.value !== true) continue;
      const parts = JSON.parse(record.key), id = parts[0];
      if (parts.length !== 3 || parts[2] !== 'present' || !ids.has(id) || before.has(id)) continue;
      if (!recreated.has(id)) recreated.set(id, []);
      recreated.get(id).push(parts);
    }
  }
  current.playlists.forEach((list, position) => {
    const old = before.get(list.id)?.list;
    if (before.get(list.id)?.index !== position) put([list.id, 'position'], position);
    if (old && equal(old, list)) return;
    if (!old || records.get(key(list.id, 'present'))?.value === false) put([list.id, 'present'], true);
    if (!old || old.name !== list.name) put([list.id, 'name'], list.name);
    const tracks = new Map((old?.tracks || []).map((track, index) => [track.url, { track, index }]));
    const urls = new Set(list.tracks.map(track => track.url));
    for (const url of tracks.keys()) if (!urls.has(url)) put([list.id, url, 'present'], false);
    // A deliberately recreated playlist must not revive memberships from its old incarnation.
    for (const parts of recreated.get(list.id) || []) if (!urls.has(parts[1])) put(parts, false);
    list.tracks.forEach((track, index) => {
      const prior = tracks.get(track.url);
      const previous = prior?.track;
      if (!previous) put([list.id, track.url, 'present'], true);
      for (const field of ['title', 'artist']) {
        const custom = field === 'title' ? 'customTitle' : 'customArtist';
        const value = { text: track[field], custom: track[custom] === true };
        if (!previous || !equal(value, { text: previous[field], custom: previous[custom] === true })) put([list.id, track.url, field], value);
      }
      const metadata = item => ({ duration: item.duration, cover: item.cover, ...(item.aliases ? { aliases: item.aliases } : {}) });
      if (!previous || !equal(metadata(previous), metadata(track))) put([list.id, track.url, 'metadata'], metadata(track));
      if (prior?.index !== index) put([list.id, track.url, 'position'], index);
    });
  });
  return { ...document, clock, records: [...records.values()].sort((a, b) => a.key.localeCompare(b.key, 'en')) };
}

/** Apply the merged online view, retaining device-local audio and recovery records. */
export function materializeLibrary(document, current) {
  const groups = new Map();
  for (const record of document.records) {
    const parts = JSON.parse(record.key), id = parts[0];
    if (!groups.has(id)) groups.set(id, { fields: new Map(), tracks: new Map() });
    const group = groups.get(id);
    if (parts.length === 2) group.fields.set(parts[1], record.value);
    else {
      if (!group.tracks.has(parts[1])) group.tracks.set(parts[1], new Map());
      group.tracks.get(parts[1]).set(parts[2], record.value);
    }
  }
  let recovered = current;
  const result = new Map(current.playlists.map(list => [list.id, list]));
  for (const [id, group] of groups) {
    const old = result.get(id);
    const active = id === 'favorites' || group.fields.get('present') === true;
    const online = [];
    if (active) {
      if (!group.fields.has('name') || !group.fields.has('position')) throw invalid();
      for (const [url, fields] of group.tracks) {
        if (fields.get('present') !== true) continue;
        if (!['title', 'artist', 'metadata', 'position'].every(field => fields.has(field))) throw invalid();
        const title = fields.get('title'), artist = fields.get('artist');
        const track = normalizeTrack({ url, ...fields.get('metadata'), title: title.text, artist: artist.text,
          customTitle: title.custom, customArtist: artist.custom, ...(url.startsWith('kilikili-netease:') ? { kind: 'netease' } : {}) });
        if (!track) throw invalid();
        online.push(track);
      }
      online.sort((a, b) => group.tracks.get(a.url).get('position') - group.tracks.get(b.url).get('position') || a.url.localeCompare(b.url, 'en'));
    }
    const present = new Set(online.map(track => track.url));
    const removed = old?.tracks.filter(track => portable(track) && !present.has(track.url)).map(track => track.url) || [];
    if (removed.length) {
      if (recovered.trash.length + removed.length > MAX_TRASH_TRACKS) throw new Error('回收站空间不足，请整理后再同步；歌单未修改');
      recovered = trashTracks(recovered, id, removed);
    }
    const tracks = [...online];
    old?.tracks.forEach((track, index) => { if (!portable(track)) tracks.splice(Math.min(index, tracks.length), 0, track); });
    if (active || tracks.length) result.set(id, { id, name: active ? group.fields.get('name') : old.name, tracks });
    else result.delete(id);
  }
  const positions = new Map(current.playlists.map((list, index) => [list.id, index]));
  const position = id => groups.get(id)?.fields.get('position') ?? positions.get(id) ?? -1;
  const playlists = [...result.values()].sort((a, b) => position(a.id) - position(b.id) || a.id.localeCompare(b.id, 'en'));
  if (playlists.length > MAX_PLAYLISTS || playlists.some(list => list.tracks.length > MAX_PLAYLIST_TRACKS))
    throw new Error('合并后超过歌单容量上限，请先整理歌单；本机数据已保留');
  const merged = checkedLibrary({ version: 1, playlists, trash: recovered.trash });
  return equal(merged, current) ? current : merged;
}
