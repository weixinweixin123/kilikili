const { createVideoMetadataService, createVideoAvailabilityService } = require('./video-metadata.cjs');
const { createVideoCommentsService } = require('./video-comments.cjs');

async function registerVideoIpc({
  handle, libraryTools, douyin, ses, douyinPlayer,
}) {
  const videoMetadata = createVideoMetadataService({ ...libraryTools, fetch: (url, options) => ses.fetch(url, options) });
  const { createMetadataPageCache } = await import('../shared/metadata-page-cache.mjs');
  const douyinMetadata = createMetadataPageCache({ maxPages: 100 });
  handle('library:metadata', async url => {
    const canonical = douyin.canonicalDouyinUrl(url);
    if (!canonical) return videoMetadata.get(url);
    const cached = douyinMetadata.peek(canonical);
    if (cached?.fresh) return cached.value;
    return douyinMetadata.load(canonical, async () => {
      const metadata = await douyinPlayer.readMetadata(canonical, AbortSignal.timeout(10000)).catch(() => null);
      return metadata && libraryTools.normalizeTrack({ ...metadata, url: canonical });
    });
  });
  const videoAvailability = createVideoAvailabilityService({ ...libraryTools, fetch: (url, options) => ses.fetch(url, options) });
  handle('library:check-video', url => {
    const canonical = douyin.canonicalDouyinUrl(url);
    return canonical ? douyinPlayer.check(canonical) : videoAvailability.check(url);
  });
  const videoComments = createVideoCommentsService({ ...libraryTools, fetch: (url, options) => ses.fetch(url, options) });
  handle('video:comments', input => videoComments.get(input));
}

module.exports = { registerVideoIpc };
