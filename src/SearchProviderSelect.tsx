import { Clapperboard, Headphones, Music2, TvMinimal } from 'lucide-react';
import { OptionSelect } from './OptionSelect';
import type { SearchSuggestionProvider } from '../shared/search-suggestions.mjs';

export type SearchProvider = SearchSuggestionProvider;
export const isMusicProvider = (provider: SearchProvider) => provider === 'netease' || provider === 'qqmusic';
export const searchProviders = [
  { value: 'bilibili', label: 'B站', icon: TvMinimal },
  { value: 'douyin', label: '抖音', icon: Clapperboard },
  { value: 'netease', label: '网易云', icon: Music2 },
  { value: 'qqmusic', label: 'QQ 音乐', icon: Headphones },
] as const;

export function SearchProviderSelect({ value, onChange, onOpenChange, videoOnly }: {
  value: SearchProvider; onChange(value: SearchProvider): void; onOpenChange(open: boolean): void; videoOnly?: boolean;
}) {
  return <OptionSelect label="搜索来源" className="search-provider" value={value}
    options={videoOnly ? searchProviders.filter(option => !isMusicProvider(option.value)) : searchProviders} onChange={onChange} onOpenChange={onOpenChange} />;
}
