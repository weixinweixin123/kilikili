import { normalizeShufflePrevious } from '../shared/listening.mjs';

export const preferencesKey = 'kilikili:preferences:v1';
export const readPreference = (key: string) => {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); }
  catch { return null; }
};
export const refreshInterval = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1440
  ? value : 30;
export function mobilePreferences(value: Record<string, any> | null) {
  const qqMusicRefreshMinutes = refreshInterval(value?.qqMusicRefreshMinutes ?? value?.neteaseRefreshMinutes);
  return {
    theme: value?.theme ?? null,
    fontScale: value?.fontScale ?? 1,
    fontFamily: value?.fontFamily ?? '',
    skipUnavailable: value?.skipUnavailable === true,
    shufflePrevious: normalizeShufflePrevious(value?.shufflePrevious),
    neteaseRefreshMinutes: refreshInterval(value?.neteaseRefreshMinutes),
    qqMusicRefreshMinutes,
    qqMusicRefreshExplicit: value?.qqMusicRefreshExplicit === true,
    qqMusicLastRefreshMinutes: qqMusicRefreshMinutes || refreshInterval(value?.qqMusicLastRefreshMinutes) || 30,
  };
}
