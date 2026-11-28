import { Music2, TvMinimal } from 'lucide-react';
import { OptionSelect } from './OptionSelect';

type Provider = 'bilibili' | 'netease';
const providers = [
  { value: 'bilibili', label: 'B站', icon: TvMinimal },
  { value: 'netease', label: '网易云', icon: Music2 },
] as const;

export function SearchProviderSelect({ value, onChange, onOpenChange }: {
  value: Provider; onChange(value: Provider): void; onOpenChange(open: boolean): void;
}) {
  return <OptionSelect label="搜索来源" className="search-provider" value={value}
    options={providers} onChange={onChange} onOpenChange={onOpenChange} />;
}
