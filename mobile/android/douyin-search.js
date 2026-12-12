(() => {
  const root = document.getElementById('search-content-area');
  if (!root) return null;
  const text = (node, limit) => node?.textContent?.trim().slice(0, limit) || '';
  const officialLink = link => {
    try {
      const url = new URL(link.href, location.href);
      return url.origin === 'https://www.douyin.com' && !url.username && !url.password ? url : null;
    } catch { return null; }
  };
  const tracks = new Map();
  const results = root.querySelectorAll('[data-e2e="scroll-list"] li, [data-e2e="search-result-item"], a[href*="/video/"]');
  for (const card of results) {
    if (!card.getClientRects().length) continue;
    const links = card.matches('a[href]') ? [card] : [...card.querySelectorAll('a[href]')];
    let videoLink;
    let id;
    for (const link of links) {
      const url = officialLink(link);
      id = url?.pathname.match(/^\/video\/([0-9]{10,25})\/?$/)?.[1];
      if (!id && url?.pathname === location.pathname) id = url.searchParams.get('modal_id');
      if (!/^[0-9]{10,25}$/.test(id)) continue;
      if (id) { videoLink = link; break; }
    }
    if (!videoLink) id = (card.matches('[data-e2e-aweme-id]') ? card : card.querySelector('[data-e2e-aweme-id]'))
      ?.getAttribute('data-e2e-aweme-id');
    if (!/^[0-9]{10,25}$/.test(id) || tracks.has(id)) continue;

    const image = card.querySelector('img');
    const publisher = links.find(link => officialLink(link)?.pathname.startsWith('/user/'));
    const title = text(card.querySelector('[data-e2e="video-desc"], h2, h3'), 300)
      || videoLink?.getAttribute('title')?.trim().slice(0, 300)
      || text(videoLink, 300) || image?.alt.trim().slice(0, 300);
    if (!title) continue;
    tracks.set(id, { url: 'https://www.douyin.com/video/' + id, title,
      artist: text(publisher, 100), cover: (image?.currentSrc || image?.src || '').slice(0, 2000) });
    if (tracks.size === 30) break;
  }
  if (tracks.size) return { tracks: [...tracks.values()] };
  const login = [...document.querySelectorAll('article')].some(node => node.getClientRects().length &&
    node.innerText.includes('登录后即可搜索更多精彩视频'));
  return login ? { login: true } : null;
})()
