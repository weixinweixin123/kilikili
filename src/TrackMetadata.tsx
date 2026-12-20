import type { ReactNode } from 'react';
import { AudioLines, Crown, Disc3, Gem, Radio, Sparkles } from 'lucide-react';
import { neteaseQualities, qqMusicQualities, qualityLabels, streamQualityTier } from '../shared/music-quality.mjs';
import { OptionSelect } from './OptionSelect';

type Quality = keyof typeof qualityLabels;
const icons = { auto: Radio, standard: Disc3, exhigh: AudioLines, lossless: Gem, hires: Sparkles, jymaster: Crown };

export interface QualityControl {
  provider: 'netease' | 'qqmusic';
  value: Quality;
  actual?: string;
  onChange(value: Quality): void;
}

function QualitySelect({ provider, value, actual, onChange }: QualityControl) {
  const qq = provider === 'qqmusic';
  const options = (qq ? qqMusicQualities : neteaseQualities).map(level => ({
    value: level, icon: icons[level], label: qualityLabels[level],
  }));
  const label = qq ? 'QQ 音乐播放音质' : '网易云音乐播放音质';
  const hint = actual ? `当前音源 · ${actual}，首选 · ${qualityLabels[value]}` : `首选 · ${qualityLabels[value]}`;
  return <OptionSelect className="stream-quality" iconOnly label={label} value={value} options={options}
    description={hint + '，点击切换音质'} triggerIcon={icons[actual ? streamQualityTier(actual) : value]} onChange={onChange} />;
}

export function TrackMetadata({ artist, quality, children }: {
  artist?: string; quality?: QualityControl; children?: ReactNode;
}) {
  if (!artist && !quality && !children) return null;
  return <div className="now-playing-meta">
    {artist && <span className="now-playing-artist" title={artist}>{artist}</span>}
    {quality && <QualitySelect key={quality.provider} {...quality} />}
    {children}
  </div>;
}
