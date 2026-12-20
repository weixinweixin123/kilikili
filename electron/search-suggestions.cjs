const { searchSuggestionQuery } = require('../shared/search-suggestions.mjs');

const suggestionSources = {
  bilibili: { endpoint: 'https://s.search.bilibili.com/main/suggest', parameter: 'term', referer: 'https://www.bilibili.com/' },
  netease: { endpoint: 'https://music.163.com/api/search/suggest/web', parameter: 's', referer: 'https://music.163.com/' },
  qqmusic: { endpoint: 'https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json', parameter: 'key', referer: 'https://y.qq.com/' },
};

const rows = value => Array.isArray(value) ? value.slice(0, 8) : [];
const clean = value => typeof value === 'string'
  ? value.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').trim().slice(0, 80) : '';

function normalizeSuggestions(provider, body) {
  let candidates;
  if (provider === 'bilibili') {
    if (body?.code !== 0) return [];
    candidates = rows(body.result?.tag).map(item => ({ text: item?.value || item?.term, kind: 'keyword' }));
  } else if (provider === 'netease') {
    if (body?.code !== 200) return [];
    const result = body.result;
    const songs = rows(result?.songs).slice(0, 5).map(song => ({
      text: song?.name,
      detail: rows(song?.artists).map(artist => clean(artist?.name)).filter(Boolean).join(' / '),
      kind: 'song',
    }));
    const artists = rows(result?.artists).slice(0, 3).map(artist => ({ text: artist?.name, kind: 'artist' }));
    const first = rows(result?.order).find(key => key === 'songs' || key === 'artists');
    candidates = first === 'artists' ? [...artists, ...songs] : [...songs, ...artists];
  } else {
    if (body?.code !== 0) return [];
    const songs = rows(body.data?.song?.itemlist).slice(0, 5)
      .map(song => ({ text: song?.name, detail: song?.singer, kind: 'song' }));
    const artists = rows(body.data?.singer?.itemlist).slice(0, 3)
      .map(artist => ({ text: artist?.name || artist?.singer, kind: 'artist' }));
    candidates = [...songs, ...artists];
  }
  const seen = new Set();
  return candidates.flatMap(candidate => {
    const text = searchSuggestionQuery(clean(candidate.text));
    if (!text) return [];
    const detail = clean(candidate.detail);
    const query = detail && searchSuggestionQuery(text + ' ' + detail) || text;
    const key = query.normalize('NFKC').toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ text, kind: candidate.kind, ...(detail ? { detail } : {}), ...(query !== text ? { query } : {}) }];
  });
}

function createSearchSuggestions({ fetch = globalThis.fetch, now = Date.now } = {}) {
  let active;
  const retryAt = new Map();
  return async function suggest(provider, input) {
    const query = searchSuggestionQuery(input);
    if (!query || typeof provider !== 'string' || !Object.hasOwn(suggestionSources, provider)) return [];
    if (now() < (retryAt.get(provider) ?? 0)) return [];
    const { endpoint, parameter, referer } = suggestionSources[provider];
    active?.abort();
    const request = new AbortController();
    active = request;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(4000)]);
    const url = new URL(endpoint);
    url.searchParams.set(parameter, query);
    try {
      const response = await fetch(url, { headers: { Referer: referer }, redirect: 'error', credentials: 'omit', signal });
      if (!response.ok) {
        if (response.status === 429 || response.status === 403) retryAt.set(provider, now() + 60000);
        await response.body?.cancel();
        return [];
      }
      const body = await response.json();
      if (body?.code === -460 || body?.code === -352) retryAt.set(provider, now() + 60000);
      return signal.aborted ? [] : normalizeSuggestions(provider, body);
    } catch {
      return [];
    } finally {
      if (active === request) active = undefined;
    }
  };
}

module.exports = { createSearchSuggestions };
