/** @typedef {'netease' | 'qqmusic'} PlaylistProvider */
/** @typedef {{ netease: boolean, qqmusic: boolean, first: PlaylistProvider }} PlaylistSections */

/** @type {Readonly<PlaylistSections>} */
export const defaultPlaylistSections = Object.freeze({ netease: true, qqmusic: true, first: 'netease' });

/** @returns {PlaylistSections} */
export function normalizePlaylistSections(value) {
  return {
    netease: value?.netease !== false,
    qqmusic: value?.qqmusic !== false,
    first: value?.first === 'qqmusic' ? 'qqmusic' : 'netease',
  };
}

/** @param {PlaylistSections} sections @returns {PlaylistProvider[]} */
export function playlistSectionOrder(sections) {
  return sections.first === 'qqmusic' ? ['qqmusic', 'netease'] : ['netease', 'qqmusic'];
}
