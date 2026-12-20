export const webpDataPrefix = 'data:image/webp;base64,';

export function isWebpDataUrl(value, maxLength) {
  if (typeof value !== 'string' || value.length > maxLength || !value.startsWith(webpDataPrefix)) return false;
  const data = value.slice(webpDataPrefix.length);
  return data.length >= 32 && data.length % 4 === 0 && /^UklGR[A-Za-z0-9+/]+={0,2}$/.test(data) &&
    atob(data.slice(0, 20)).slice(8) === 'WEBPVP8';
}
