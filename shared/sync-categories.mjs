export const syncCategories = /** @type {const} */ ([
  { id: 'playlists', label: '歌单与收藏', description: '在线歌曲、歌单顺序、歌单来源和在线伴奏绑定' },
  { id: 'settings', label: '应用设置', description: '主题、显示、操作和播放偏好' },
  { id: 'netease', label: '在线歌单管理', description: '网易云和 QQ 音乐的侧栏显示名单与手动排序' },
  { id: 'trims', label: '歌曲裁剪', description: '每首歌曲的开头和结尾裁剪' },
  { id: 'study', label: '学唱批注', description: '手写笔迹、荧光标记、文字、断句、读音修正和词句注释' },
  { id: 'listening', label: '历史与统计', description: '播放记录、听歌时长、歌曲和歌单播放次数' },
  { id: 'playback', label: '播放状态', description: '在线播放队列、暂停位置、播放模式和倍速' },
]);

/** @typedef {typeof syncCategories[number]['id']} SyncCategory */
/** @typedef {Record<SyncCategory, boolean>} SyncCategories */

/** @returns {SyncCategories} */
export function normalizeSyncCategories(value, legacySettingsEnabled = true) {
  const enabled = id => typeof value?.[id] === 'boolean' ? value[id] : true;
  return {
    playlists: enabled('playlists'),
    settings: typeof value?.settings === 'boolean' ? value.settings : legacySettingsEnabled,
    netease: typeof value?.netease === 'boolean' ? value.netease : legacySettingsEnabled,
    trims: enabled('trims'),
    study: enabled('study'),
    listening: enabled('listening'),
    playback: enabled('playback'),
  };
}

/** Exclude disabled categories from peer input. The local document retains their last published records. */
/** @param {any} document @param {SyncCategories} categories @param {any} [existing] */
export function filterSyncDocument(document, categories, existing) {
  const result = { ...document };
  function retain(field) {
    if (existing?.[field] !== undefined) result[field] = existing[field];
    else delete result[field];
  }
  if (!categories.playlists) {
    result.records = existing?.records ?? [];
    retain('playlistBindings');
    retain('songAccompaniments');
    retain('qqMusicTrackLists');
    retain('trackEdits');
    retain('playlistEdits');
  }
  if (!categories.settings) {
    for (const field of ['settings', 'extraSettings', 'appUpdateSettings', 'pageShortcutSettings', 'bottomBarSettings', 'playbackSettings', 'onlinePlaylistSettings', 'audioSettings', 'lyricLayoutSettings', 'lyricAppearanceSettings', 'wallpaperThemeSettings',
      'appearanceSettings', 'vinylSettings', 'vinylEffectSettings', 'vinylThicknessSettings', 'musicMotionSettings', 'studyVoiceSettings', 'progressMotionSettings', 'musicQualitySettings', 'downloadFormatSettings', 'coverPresentationSettings', 'inspirationSettings', 'accentSettings', 'trackListSettings', 'coverGlowSettings', 'glowStrengthSettings', 'typographySettings', 'playlistSectionSettings']) retain(field);
  }
  if (!categories.netease) {
    for (const field of ['neteaseVisibility', 'neteaseOrder', 'qqMusicVisibility', 'qqMusicOrder']) retain(field);
  }
  if (!categories.trims) retain('songTrims');
  if (!categories.study) retain('study');
  if (!categories.listening) retain('listening');
  if (!categories.playback) retain('playbackSession');
  return result;
}
