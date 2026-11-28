import { ListOrdered, Repeat, Repeat1, Shuffle } from 'lucide-react';
import { OptionSelect } from './OptionSelect';
import type { PlayMode } from './types';

const options = [
  { value: 'order', label: '顺序播放', icon: ListOrdered },
  { value: 'loop', label: '列表循环', icon: Repeat },
  { value: 'single', label: '单曲循环', icon: Repeat1 },
  { value: 'shuffle', label: '随机播放', icon: Shuffle },
] as const;

export function isPlayMode(value: unknown): value is PlayMode {
  return options.some(option => option.value === value);
}

export function PlaybackModeSelect({ value, onChange, onOpenChange }: {
  value: PlayMode;
  onChange(value: PlayMode): void;
  onOpenChange?(open: boolean): void;
}) {
  return <OptionSelect className="play-mode-select" label="播放模式" value={value}
    options={options} iconOnly onChange={onChange} onOpenChange={onOpenChange} />;
}
