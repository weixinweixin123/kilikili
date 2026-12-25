import { playlistEditFields, validPlaylistEdit, applyTrackEdits, canonicalTrackUrl, emptyLibrary, MAX_PLAYLISTS, MAX_PLAYLIST_TRACKS, MAX_TRASH_TRACKS, MAX_TRACK_EDITS,
  isDouyinTrack, isQQMusicTrack, normalizeLibrary, normalizeTrack, trackEditFields, trashTracks, TRASH_PLAYLIST_ID } from './library.mjs';
import { checkedSettingsRecords, mergeSettingsRecords } from './settings-sync.mjs';
import { checkedVisibilityRecords, mergeVisibilityRecords, validQQMusicId } from './netease-visibility-sync.mjs';
import { checkedTrimRecords, mergeTrimRecords } from './song-trim-sync.mjs';
import { checkedStudyRecords, mergeStudyRecords } from './study-sync.mjs';
import { checkedPlaybackSession, latestPlaybackSession } from './playback-sync.mjs';
import { checkedListeningSnapshot } from './listening-sync.mjs';
import { checkedBindingRecords, mergeBindingRecords, withBindingRecords } from './binding-sync.mjs';
import { checkedAccompanimentRecords, mergeAccompanimentRecords } from './accompaniment.mjs';
import { qqMusicPlaylistId } from './qqmusic.mjs';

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
      Object.keys(normalized.trackEdits ?? {}).length !== Object.keys(value.trackEdits ?? {}).length ||
      ('trash' in value && (!Array.isArray(value.trash) || value.trash.length !== normalized.trash.length))) throw invalid();
  return normalized;
}

/** Explicit allowlist: no local paths, recordings, account data or download locations.
 * @returns {import('./library.mjs').MusicLibrary} */
export function portableLibrary(value) {
  const library = checkedLibrary(value);
  const trackEdits = Object.fromEntries(Object.entries(library.trackEdits ?? {}).filter(([url]) => !url.startsWith('kilikili-local:')));
  const playlistEdits = {};
  for (const [id, { pinnedUrl, cover }] of Object.entries(library.playlistEdits ?? {})) {
    const pin = pinnedUrl && !pinnedUrl.startsWith('kilikili-local:') ? pinnedUrl : undefined;
    if (pin || cover) playlistEdits[id] = { ...(pin && { pinnedUrl: pin }), ...(cover && { cover }) };
  }
  return { version: 1, ...(Object.keys(playlistEdits).length ? { playlistEdits } : {}), playlists: library.playlists.map(list => ({ ...list, tracks: list.tracks.filter(portable) })), trash: [],
    ...(Object.keys(trackEdits).length ? { trackEdits } : {}) };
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
  const playlistEdits = { ...remote.playlistEdits };
  forEachPlaylistChange(base, local, (id, field, value) => {
    playlistEdits[id] = { ...playlistEdits[id], [field]: value };
  });
  const trackEdits = { ...remote.trackEdits };
  for (const [url, edits] of Object.entries(local.trackEdits ?? {})) {
    for (const field of trackEditFields) if (edits[field] !== undefined && edits[field] !== base.trackEdits?.[url]?.[field]) {
      trackEdits[url] = { ...trackEdits[url], [field]: edits[field] };
    }
  }
  const overrides = new Map(Object.entries(trackEdits));
  const playlists = [...new Set(order)].flatMap(id => lists.has(id) ? [lists.get(id)] : []);
  const result = checkedLibrary({ version: 1, trackEdits, playlistEdits,
    playlists: playlists.map(list => ({ ...list, tracks: list.tracks.map(track => applyTrackEdits(track, overrides)) })),
    trash: [...trash.values()].map(entry => ({ ...entry, track: applyTrackEdits(entry.track, overrides) })) });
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

function checkedQQMusicTrackLists(lists, clock) {
  if (!Array.isArray(lists) || new Set(lists.map(list => list?.id)).size !== lists.length) throw invalid();
  return lists.map(list => {
    if (!list || !qqMusicPlaylistId(list.id) || !uuid(list.by) ||
        !Number.isSafeInteger(list.at) || list.at < 0 || list.at > clock ||
        !Array.isArray(list.urls) || list.urls.length > MAX_PLAYLIST_TRACKS ||
        new Set(list.urls).size !== list.urls.length ||
        !list.urls.every(url => canonicalTrackUrl(url) === url && url && !url.startsWith('kilikili-local:'))) throw invalid();
    return { id: list.id, at: list.at, by: list.by, urls: list.urls };
  }).sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

function checkedTrackEditRecords(records, clock) {
  if (!Array.isArray(records) || records.length > MAX_TRACK_EDITS * trackEditFields.length) throw invalid();
  const seen = new Set();
  return records.map(record => {
    const { url, field, text, at, by } = record ?? {};
    const id = key(url, field);
    if (!url || canonicalTrackUrl(url) !== url || url.startsWith('kilikili-local:') || seen.has(id) ||
        !trackEditFields.includes(field) || typeof text !== 'string' || text.trim() !== text ||
        text.length > (field === 'title' ? 300 : 100) || field === 'title' && !text ||
        !Number.isSafeInteger(at) || at < 0 || at > clock || !uuid(by)) throw invalid();
    seen.add(id);
    return { url, field, text, at, by };
  });
}

function forEachPlaylistChange(base, current, apply) {
  const ids = new Set([...Object.keys(base?.playlistEdits ?? {}), ...Object.keys(current.playlistEdits ?? {})]);
  for (const id of ids) for (const field of playlistEditFields) {
    const value = current.playlistEdits?.[id]?.[field];
    if (value !== base?.playlistEdits?.[id]?.[field]) apply(id, field, value ?? '');
  }
}

function checkedPlaylistEdits(records, clock) {
  if (!Array.isArray(records) || records.length > MAX_SYNC_RECORDS) throw invalid();
  const seen = new Set();
  return records.map(record => {
    const { id, field, value, at, by } = record ?? {};
    if (!validPlaylistEdit(id, field, value) || value.startsWith('kilikili-local:') ||
        !Number.isSafeInteger(at) || at < 0 || at > clock || !uuid(by) || seen.has(key(id, field))) throw invalid();
    seen.add(key(id, field));
    return { id, field, value, at, by };
  });
}

export function checkedSyncDocument(value) {
  if (value?.format !== FORMAT || value.version !== 1 || !uuid(value.device) || !Number.isSafeInteger(value.clock) ||
      value.clock < 0 || value.clock > 8e15 || !Array.isArray(value.records) || value.records.length > MAX_SYNC_RECORDS) throw invalid();
  const extensions = [value.douyin, value.qqmusic].filter(extension => extension !== undefined);
  if (extensions.some(extension => !extension || typeof extension !== 'object' || !Array.isArray(extension.records)) ||
      value.records.length + extensions.reduce((count, extension) => count + extension.records.length, 0) > MAX_SYNC_RECORDS) throw invalid();
  const records = [...value.records, ...extensions.flatMap(extension => extension.records)].map(checkedRecord);
  if (extensions.length) records.sort((a, b) => a.key.localeCompare(b.key, 'en'));
  if (new Set(records.map(record => record.key)).size !== records.length || records.some(record => record.at > value.clock)) throw invalid();
  const playback = value.qqmusic?.playbackSession ?? value.douyin?.playbackSession ?? value.playbackSession;
  const trimParts = [value, ...extensions].filter(part => part.songTrims !== undefined);
  const trims = trimParts.length ? mergeTrimRecords(trimParts.map(part =>
    ({ songTrims: checkedTrimRecords(part.songTrims, value.clock, uuid) }))) : undefined;
  const listening = value.qqmusic?.listening ?? value.douyin?.listening ?? value.listening;
  const qqMusicVisibility = value.qqmusic?.qqMusicVisibility ?? value.qqMusicVisibility;
  const qqMusicOrder = value.qqmusic?.qqMusicOrder ?? value.qqMusicOrder;
  const qqMusicTrackLists = value.qqmusic?.qqMusicTrackLists ?? value.qqMusicTrackLists;
  return { format: FORMAT, version: 1, device: value.device, clock: value.clock, records,
    ...(qqMusicVisibility === undefined ? {} : { qqMusicVisibility: checkedVisibilityRecords(qqMusicVisibility, value.clock, uuid, validQQMusicId) }),
    ...(qqMusicOrder === undefined ? {} : { qqMusicOrder: checkedVisibilityRecords(qqMusicOrder, value.clock, uuid, validQQMusicId) }),
    ...(qqMusicTrackLists === undefined ? {} : { qqMusicTrackLists: checkedQQMusicTrackLists(qqMusicTrackLists, value.clock) }),
    ...(value.playlistBindings === undefined ? {} : { playlistBindings: checkedBindingRecords(value.playlistBindings, value.clock) }),
    ...(value.songAccompaniments === undefined ? {} : { songAccompaniments: checkedAccompanimentRecords(value.songAccompaniments, value.clock) }),
    ...(value.settings === undefined ? {} : { settings: checkedSettingsRecords(value.settings, value.clock, uuid) }),
    ...(value.extraSettings === undefined ? {} : { extraSettings: checkedSettingsRecords(value.extraSettings, value.clock, uuid, 'extraSettings') }),
    ...(value.popupHoverSettings === undefined ? {} : { popupHoverSettings: checkedSettingsRecords(value.popupHoverSettings, value.clock, uuid, 'popupHoverSettings') }),
    ...(value.appUpdateSettings === undefined ? {} : { appUpdateSettings: checkedSettingsRecords(value.appUpdateSettings, value.clock, uuid, 'appUpdateSettings') }),
    ...(value.pageShortcutSettings === undefined ? {} : { pageShortcutSettings: checkedSettingsRecords(value.pageShortcutSettings, value.clock, uuid, 'pageShortcutSettings') }),
    ...(value.bottomBarSettings === undefined ? {} : { bottomBarSettings: checkedSettingsRecords(value.bottomBarSettings, value.clock, uuid, 'bottomBarSettings') }),
    ...(value.playbackSettings === undefined ? {} : { playbackSettings: checkedSettingsRecords(value.playbackSettings, value.clock, uuid, 'playbackSettings') }),
    ...(value.onlinePlaylistSettings === undefined ? {} : { onlinePlaylistSettings: checkedSettingsRecords(value.onlinePlaylistSettings, value.clock, uuid, 'onlinePlaylistSettings') }),
    ...(value.audioSettings === undefined ? {} : { audioSettings: checkedSettingsRecords(value.audioSettings, value.clock, uuid, 'audioSettings') }),
    ...(value.appearanceSettings === undefined ? {} : { appearanceSettings: checkedSettingsRecords(value.appearanceSettings, value.clock, uuid, 'appearanceSettings') }),
    ...(value.trackListSettings === undefined ? {} : { trackListSettings: checkedSettingsRecords(value.trackListSettings, value.clock, uuid, 'trackListSettings') }),
    ...(value.coverGlowSettings === undefined ? {} : { coverGlowSettings: checkedSettingsRecords(value.coverGlowSettings, value.clock, uuid, 'coverGlowSettings') }),
    ...(value.glowStrengthSettings === undefined ? {} : { glowStrengthSettings: checkedSettingsRecords(value.glowStrengthSettings, value.clock, uuid, 'glowStrengthSettings') }),
    ...(value.musicMotionSettings === undefined ? {} : { musicMotionSettings: checkedSettingsRecords(value.musicMotionSettings, value.clock, uuid, 'musicMotionSettings') }),
    ...(value.lyricLayoutSettings === undefined ? {} : { lyricLayoutSettings: checkedSettingsRecords(value.lyricLayoutSettings, value.clock, uuid, 'lyricLayoutSettings') }),
    ...(value.lyricAppearanceSettings === undefined ? {} : { lyricAppearanceSettings: checkedSettingsRecords(value.lyricAppearanceSettings, value.clock, uuid, 'lyricAppearanceSettings') }),
    ...(value.wallpaperThemeSettings === undefined ? {} : { wallpaperThemeSettings: checkedSettingsRecords(value.wallpaperThemeSettings, value.clock, uuid, 'wallpaperThemeSettings') }),
    ...(value.studyVoiceSettings === undefined ? {} : { studyVoiceSettings: checkedSettingsRecords(value.studyVoiceSettings, value.clock, uuid, 'studyVoiceSettings') }),
    ...(value.vinylThicknessSettings === undefined ? {} : { vinylThicknessSettings: checkedSettingsRecords(value.vinylThicknessSettings, value.clock, uuid, 'vinylThicknessSettings') }),
    ...(value.vinylEffectSettings === undefined ? {} : { vinylEffectSettings: checkedSettingsRecords(value.vinylEffectSettings, value.clock, uuid, 'vinylEffectSettings') }),
    ...(value.vinylSettings === undefined ? {} : { vinylSettings: checkedSettingsRecords(value.vinylSettings, value.clock, uuid, 'vinylSettings') }),
    ...(value.progressMotionSettings === undefined ? {} : { progressMotionSettings: checkedSettingsRecords(value.progressMotionSettings, value.clock, uuid, 'progressMotionSettings') }),
    ...(value.musicQualitySettings === undefined ? {} : { musicQualitySettings: checkedSettingsRecords(value.musicQualitySettings, value.clock, uuid, 'musicQualitySettings') }),
    ...(value.downloadFormatSettings === undefined ? {} : { downloadFormatSettings: checkedSettingsRecords(value.downloadFormatSettings, value.clock, uuid, 'downloadFormatSettings') }),
    ...(value.coverPresentationSettings === undefined ? {} : { coverPresentationSettings: checkedSettingsRecords(value.coverPresentationSettings, value.clock, uuid, 'coverPresentationSettings') }),
    ...(value.inspirationSettings === undefined ? {} : { inspirationSettings: checkedSettingsRecords(value.inspirationSettings, value.clock, uuid, 'inspirationSettings') }),
    ...(value.accentSettings === undefined ? {} : { accentSettings: checkedSettingsRecords(value.accentSettings, value.clock, uuid, 'accentSettings') }),
    ...(value.typographySettings === undefined ? {} : { typographySettings: checkedSettingsRecords(value.typographySettings, value.clock, uuid, 'typographySettings') }),
    ...(value.playlistSectionSettings === undefined ? {} : { playlistSectionSettings: checkedSettingsRecords(value.playlistSectionSettings, value.clock, uuid, 'playlistSectionSettings') }),
    ...(value.playlistEdits === undefined ? {} : { playlistEdits: checkedPlaylistEdits(value.playlistEdits, value.clock) }),
    ...(value.trackEdits === undefined ? {} : { trackEdits: checkedTrackEditRecords(value.trackEdits, value.clock) }),
    ...(value.neteaseOrder === undefined ? {} : { neteaseOrder: checkedVisibilityRecords(value.neteaseOrder, value.clock, uuid) }),
    ...(playback === undefined ? {} : { playbackSession: checkedPlaybackSession(playback, value.clock, uuid) }),
    ...(value.neteaseVisibility === undefined ? {} : { neteaseVisibility: checkedVisibilityRecords(value.neteaseVisibility, value.clock, uuid) }),
    ...(trims === undefined ? {} : { songTrims: checkedTrimRecords(trims, value.clock, uuid) }),
    ...(value.study === undefined ? {} : { study: checkedStudyRecords(value.study, value.clock) }),
    ...(listening === undefined ? {} : { listening: checkedListeningSnapshot(listening) }) };
}

/** Older apps skip the extension and can still sync songs from their supported platforms. */
export function wireSyncDocument(value) {
  const document = checkedSyncDocument(value);
  // Strip newer providers first so a Douyin-capable client never sees unknown QQ Music track identities.
  for (const [name, matches] of [['qqmusic', isQQMusicTrack], ['douyin', isDouyinTrack]]) {
    const records = document.records.filter(record => {
      const [playlistId, trackUrl] = JSON.parse(record.key);
      return matches(trackUrl) || name === 'qqmusic' && Boolean(qqMusicPlaylistId(playlistId));
    });
    const extension = { records };
    if (name === 'qqmusic') {
      for (const field of ['qqMusicVisibility', 'qqMusicOrder', 'qqMusicTrackLists']) {
        if (document[field] === undefined) continue;
        extension[field] = document[field];
        delete document[field];
      }
    }
    if (records.length) {
      const keys = new Set(records.map(record => record.key));
      document.records = document.records.filter(record => !keys.has(record.key));
    }
    const session = document.playbackSession;
    if (session && (matches(session.state.playback?.track) || session.state.queue?.tracks.some(matches))) {
      extension.playbackSession = session;
      delete document.playbackSession;
    }
    const trims = document.songTrims?.filter(record => matches(record.url));
    if (trims?.length) {
      extension.songTrims = trims;
      document.songTrims = document.songTrims.filter(record => !matches(record.url));
    }
    const listening = document.listening;
    if (listening && (Object.keys(listening.tracks).some(matches) || listening.history.some(entry => matches(entry.track)))) {
      extension.listening = listening;
      document.listening = { ...listening, tracks: Object.fromEntries(Object.entries(listening.tracks).filter(([url]) => !matches(url))),
        history: listening.history.filter(entry => !matches(entry.track)) };
    }
    if (records.length || Object.keys(extension).length > 1) document[name] = extension;
  }
  return document;
}

function setRecord(records, record) {
  if (records.size >= MAX_SYNC_RECORDS && !records.has(record.key)) {
    throw new Error('同步历史已达容量上限，本机数据已保留');
  }
  records.set(record.key, record);
}

const newer = (record, previous) => record.at > previous.at || record.at === previous.at && record.by > previous.by;

export function mergeSyncDocuments(local, documents) {
  const records = new Map(local.records.map(record => [record.key, record]));
  const playlistEdits = new Map((local.playlistEdits ?? []).map(record => [key(record.id, record.field), record]));
  const trackEdits = new Map((local.trackEdits ?? []).map(record => [key(record.url, record.field), record]));
  const trackLists = new Map((local.qqMusicTrackLists ?? []).map(list => [list.id, list]));
  let clock = local.clock;
  const validated = documents.map(checkedSyncDocument);
  for (const document of validated) {
    clock = Math.max(clock, document.clock);
    for (const record of document.records) {
      const old = records.get(record.key);
      if (!old || newer(record, old)) setRecord(records, record);
      else if (record.at === old.at && record.by === old.by && !equal(record.value, old.value)) throw invalid();
    }
    for (const record of document.playlistEdits ?? []) {
      const id = key(record.id, record.field), old = playlistEdits.get(id);
      if (!old || newer(record, old)) playlistEdits.set(id, record);
      else if (record.at === old.at && record.by === old.by && record.value !== old.value) throw invalid();
    }
    for (const record of document.trackEdits ?? []) {
      const id = key(record.url, record.field), old = trackEdits.get(id);
      if (!old || newer(record, old)) trackEdits.set(id, record);
      else if (record.at === old.at && record.by === old.by && record.text !== old.text) throw invalid();
    }
    for (const list of document.qqMusicTrackLists ?? []) {
      const previous = trackLists.get(list.id);
      if (!previous || newer(list, previous)) trackLists.set(list.id, list);
      else if (list.at === previous.at && list.by === previous.by && !equal(list.urls, previous.urls)) throw invalid();
    }
  }
  const peers = [local, ...validated];
  const playbackSession = latestPlaybackSession(peers);
  if (new Set([...trackEdits.values()].map(record => record.url)).size > MAX_TRACK_EDITS) throw invalid();
  return { ...local, clock, records: [...records.values()].sort((a, b) => a.key.localeCompare(b.key, 'en')),
    ...(playlistEdits.size ? { playlistEdits: [...playlistEdits.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([, record]) => record) } : {}),
    ...(trackEdits.size ? { trackEdits: [...trackEdits.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([, record]) => record) } : {}),
    ...(trackLists.size ? { qqMusicTrackLists: [...trackLists.values()].sort((a, b) => a.id.localeCompare(b.id, 'en')) } : {}),
    ...(peers.some(document => document.playlistBindings) ? { playlistBindings: mergeBindingRecords(...peers.map(document => document.playlistBindings ?? [])) } : {}),
    ...(peers.some(document => document.songAccompaniments) ? { songAccompaniments: mergeAccompanimentRecords(...peers.map(document => document.songAccompaniments ?? [])) } : {}),
    ...(peers.some(document => document.settings || document.extraSettings || document.appUpdateSettings || document.pageShortcutSettings || document.bottomBarSettings || document.playbackSettings || document.onlinePlaylistSettings ||
      document.audioSettings || document.appearanceSettings || document.trackListSettings || document.coverGlowSettings || document.lyricLayoutSettings || document.lyricAppearanceSettings || document.wallpaperThemeSettings ||
      document.musicMotionSettings || document.studyVoiceSettings || document.vinylThicknessSettings || document.vinylEffectSettings || document.vinylSettings || document.progressMotionSettings || document.musicQualitySettings || document.downloadFormatSettings || document.coverPresentationSettings || document.inspirationSettings || document.accentSettings || document.glowStrengthSettings || document.typographySettings || document.playlistSectionSettings || document.popupHoverSettings) ? mergeSettingsRecords(peers) : {}),
    ...(playbackSession ? { playbackSession } : {}),
    ...(peers.some(document => document.neteaseOrder) ? { neteaseOrder: mergeVisibilityRecords(peers, 'neteaseOrder') } : {}),
    ...(peers.some(document => document.neteaseVisibility) ? { neteaseVisibility: mergeVisibilityRecords(peers) } : {}),
    ...(peers.some(document => document.qqMusicVisibility) ? { qqMusicVisibility: mergeVisibilityRecords(peers, 'qqMusicVisibility') } : {}),
    ...(peers.some(document => document.qqMusicOrder) ? { qqMusicOrder: mergeVisibilityRecords(peers, 'qqMusicOrder') } : {}),
    ...(peers.some(document => document.study) ? { study: mergeStudyRecords(peers) } : {}),
    ...(peers.some(document => document.songTrims) ? { songTrims: mergeTrimRecords(peers) } : {}) };
}

export function retireDeletedPlaylistBindings(document) {
  const bindings = document.playlistBindings;
  if (!bindings?.some(record => !record.removed)) return document;
  const deleted = new Set();
  for (const record of document.records) {
    if (record.value !== false) continue;
    const parts = JSON.parse(record.key);
    if (parts.length === 2 && parts[1] === 'present' && parts[0] !== 'favorites') deleted.add(parts[0]);
  }
  if (!bindings.some(record => !record.removed && deleted.has(record.playlistId))) return document;
  const at = document.clock + 1;
  return withBindingRecords(document, bindings.map(record => !record.removed && deleted.has(record.playlistId)
    ? { id: record.id, playlistId: record.playlistId, provider: record.provider, sourceId: record.sourceId,
      at, by: document.device, removed: true }
    : record));
}

/** Record only local changes. Deletions remain as tombstones so offline peers cannot resurrect them. */
export function captureLibraryEdits(document, baseline, library, now = Date.now()) {
  const before = new Map((baseline?.playlists || []).map((list, index) => [list.id, { list, index }]));
  const current = portableLibrary(library);
  const records = new Map(document.records.map(record => [record.key, record]));
  const playlistEdits = new Map((document.playlistEdits ?? []).map(record => [key(record.id, record.field), record]));
  const trackEdits = new Map((document.trackEdits ?? []).map(record => [key(record.url, record.field), record]));
  const trackLists = new Map((document.qqMusicTrackLists ?? []).map(list => [list.id, list]));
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
    if (qqMusicPlaylistId(list.id) && !equal(old?.tracks.map(track => track.url), [...urls])) {
      // Stamp the complete membership and order after the individual records retained for older clients.
      clock = Math.max(now, clock + 1);
      trackLists.set(list.id, { id: list.id, at: clock, by: document.device, urls: [...urls] });
    }
  });
  forEachPlaylistChange(baseline, current, (id, field, value) => {
    clock = Math.max(now, clock + 1);
    playlistEdits.set(key(id, field), { id, field, value, at: clock, by: document.device });
  });
  for (const [url, edits] of Object.entries(current.trackEdits ?? {})) {
    for (const field of trackEditFields) if (edits[field] !== undefined && edits[field] !== baseline?.trackEdits?.[url]?.[field]) {
      clock = Math.max(now, clock + 1);
      trackEdits.set(key(url, field), { url, field, text: edits[field], at: clock, by: document.device });
    }
  }
  return { ...document, clock, records: [...records.values()].sort((a, b) => a.key.localeCompare(b.key, 'en')),
    ...(playlistEdits.size ? { playlistEdits: [...playlistEdits.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([, record]) => record) } : {}),
    ...(trackEdits.size ? { trackEdits: [...trackEdits.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([, record]) => record) } : {}),
    ...(trackLists.size ? { qqMusicTrackLists: [...trackLists.values()].sort((a, b) => a.id.localeCompare(b.id, 'en')) } : {}) };
}

/** Apply the merged online view, retaining device-local audio and recovery records. */
export function materializeLibrary(document, current) {
  const playlistEdits = { ...current.playlistEdits };
  for (const { id, field, value } of document.playlistEdits ?? []) {
    if (field === 'pinnedUrl' && playlistEdits[id]?.pinnedUrl?.startsWith('kilikili-local:')) continue;
    playlistEdits[id] = { ...playlistEdits[id], [field]: value };
  }
  const trackEdits = { ...current.trackEdits };
  for (const { url, field, text } of document.trackEdits ?? []) {
    trackEdits[url] = { ...trackEdits[url], [field]: text };
  }
  const overrides = new Map(Object.entries(trackEdits));
  const groups = new Map();
  const trackLists = new Map((document.qqMusicTrackLists ?? []).map(list => [list.id, list]));
  for (const record of document.records) {
    const parts = JSON.parse(record.key), id = parts[0];
    if (!groups.has(id)) groups.set(id, { fields: new Map(), tracks: new Map() });
    const group = groups.get(id);
    if (parts.length === 2) group.fields.set(parts[1], record.value);
    else {
      if (!group.tracks.has(parts[1])) group.tracks.set(parts[1], new Map());
      group.tracks.get(parts[1]).set(parts[2], record);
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
      const trackList = trackLists.get(id);
      const snapshotPositions = new Map(trackList?.urls.map((url, index) => [url, index]));
      const trackPositions = new Map();
      if (trackList?.urls.some(url => !group.tracks.has(url))) throw invalid();
      for (const [url, fields] of group.tracks) {
        const membership = fields.get('present');
        // An older client can still publish changes newer than the complete list.
        const fromSnapshot = trackList && (!membership || !newer(membership, trackList));
        if (!(fromSnapshot ? snapshotPositions.has(url) : membership?.value === true)) continue;
        if (!['title', 'artist', 'metadata', 'position'].every(field => fields.has(field))) throw invalid();
        const title = fields.get('title').value, artist = fields.get('artist').value;
        const track = normalizeTrack({ url, ...fields.get('metadata').value, title: title.text, artist: artist.text,
          customTitle: title.custom, customArtist: artist.custom, ...(url.startsWith('kilikili-netease:') ? { kind: 'netease' } : {}) });
        if (!track) throw invalid();
        online.push(track);
        const position = fields.get('position');
        trackPositions.set(url, snapshotPositions.has(url) && !newer(position, trackList)
          ? snapshotPositions.get(url) : position.value);
      }
      online.sort((a, b) => trackPositions.get(a.url) - trackPositions.get(b.url) || a.url.localeCompare(b.url, 'en'));
    }
    const present = new Set(online.map(track => track.url));
    const followedQQMusic = Boolean(qqMusicPlaylistId(id));
    // A provider refresh updates the followed playlist without creating local recovery entries.
    const removed = old?.tracks.filter(track => portable(track) &&
      !(followedQQMusic && track.kind === 'qqmusic') && !present.has(track.url)).map(track => track.url) || [];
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
  const merged = checkedLibrary({ version: 1, trackEdits, playlistEdits,
    playlists: playlists.map(list => ({ ...list, tracks: list.tracks.map(track => applyTrackEdits(track, overrides)) })),
    trash: recovered.trash.map(entry => ({ ...entry, track: applyTrackEdits(entry.track, overrides) })) });
  return equal(merged, current) ? current : merged;
}
