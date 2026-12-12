import { FieldSelect } from './FieldSelect';
import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { equalizerBands, equalizerLimitDb, type EqualizerSettings as EqualizerValue } from '../shared/equalizer.mjs';
import type { AudioOutputs, EqualizerDeviceProfile } from './types';

const presets = [
  { name: '平直', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: '低音增强', gains: [5, 5, 3, 1, 0, 0, 0, 0, 0, 0] },
  { name: '人声清晰', gains: [-3, -2, -1, 0, 1, 2, 4, 2, 0, -1] },
  { name: '高音增强', gains: [0, 0, 0, 0, 0, 0, 1, 2, 4, 5] },
];

export function EqualizerSettings({ value: fallback, disabled, onChange: onFallbackChange, outputs, profiles, profilesReady, onDeviceChange }: {
  value: EqualizerValue;
  disabled: boolean;
  onChange(value: EqualizerValue): void;
  outputs: AudioOutputs | null;
  profiles: EqualizerDeviceProfile[];
  profilesReady: boolean;
  onDeviceChange(id: string, value: EqualizerValue | null): void;
}) {
  const [chosenDevice, setChosenDevice] = useState('');
  const devices = outputs?.devices ?? [];
  const disconnected = profiles.filter(profile => !devices.some(device => device.id === profile.id));
  const current = devices.find(device => device.id === outputs?.currentId);
  const currentProfile = current && profiles.find(profile => profile.id === current.id);
  const device = devices.find(device => device.id === chosenDevice) ?? disconnected.find(profile => profile.id === chosenDevice);
  const profile = device && profiles.find(profile => profile.id === device.id);
  const value = profile?.settings ?? fallback;
  const onChange = device ? (settings: EqualizerValue) => onDeviceChange(device.id, settings) : onFallbackChange;
  const editingDisabled = disabled || Boolean(device && !profile);
  const selected = presets.find(preset => preset.gains.every((gain, index) => gain === value.gains[index]));
  const controlsDisabled = editingDisabled || !value.enabled;
  return <div className="equalizer-settings">
    <div className="equalizer-heading">
      <div className="settings-label"><strong>均衡器</strong><span>{current
        ? `${current.name} 正在使用${currentProfile ? '专用配置' : '通用配置'}`
        : '实时调节不同频段的增益'}</span></div>
    </div>
    <div className="equalizer-controls">
      {(outputs || profiles.length > 0) && <div className="equalizer-output">
        <label className="equalizer-output-picker">
          <span>编辑配置</span>
          <FieldSelect aria-label="均衡器配置" value={device?.id ?? ''} disabled={disabled || !profilesReady}
            onChange={event => setChosenDevice(event.currentTarget.value)}>
            <option value="">通用配置</option>
            {devices.map(device => <option key={device.id} value={device.id}>
              {device.name}{device.id === outputs?.currentId ? '（当前输出）' : ''}
            </option>)}
            {disconnected.map(profile => <option key={profile.id} value={profile.id}>{profile.name}（未连接）</option>)}
          </FieldSelect>
        </label>
        {device && <button className="equalizer-bind" type="button" disabled={disabled || !profilesReady}
          onClick={() => onDeviceChange(device.id, profile ? null : fallback)}>
          {profile ? '解除绑定' : '绑定此设备'}
        </button>}
      </div>}
      <div className="equalizer-toolbar">
        <span className="equalizer-toggle-label">启用均衡器</span>
        <button className={`toggle ${value.enabled ? 'on' : ''}`} type="button" role="switch" aria-label="启用均衡器"
          aria-checked={value.enabled} disabled={editingDisabled} onClick={() => onChange({ ...value, enabled: !value.enabled })}><span /></button>
      </div>
      <div className="equalizer-toolbar">
        <div className="settings-segmented" role="group" aria-label="均衡器预设">
          {presets.map(preset => <button key={preset.name} type="button" disabled={controlsDisabled}
            aria-pressed={preset === selected} className={preset === selected ? 'active' : ''}
            onClick={() => onChange({ ...value, gains: preset.gains })}>{preset.name}</button>)}
        </div>
        <button className="icon-button" type="button" aria-label="重置均衡器" title="重置均衡器"
          disabled={controlsDisabled || selected === presets[0]} onClick={() => onChange({ ...value, gains: presets[0].gains })}>
          <RotateCcw size={15} />
        </button>
      </div>
      <div className="equalizer-bands" role="group" aria-label="频段增益">
        {equalizerBands.map((frequency, index) => {
          const label = frequency >= 1000 ? `${frequency / 1000} kHz` : `${frequency} Hz`;
          const gain = value.gains[index];
          const gainLabel = `${gain > 0 ? '+' : ''}${gain} dB`;
          return <label className="equalizer-band" key={frequency}>
            <span className="equalizer-gain" aria-hidden="true">{gainLabel}</span>
            <input type="range" aria-label={label} aria-orientation="vertical" aria-valuetext={gainLabel}
              min={-equalizerLimitDb} max={equalizerLimitDb} value={gain} disabled={controlsDisabled}
              onChange={event => {
                const nextGain = Number(event.currentTarget.value);
                onChange({ ...value, gains: value.gains.map((current, i) => i === index ? nextGain : current) });
              }} />
            <span aria-hidden="true">{frequency >= 1000 ? `${frequency / 1000}k` : Math.round(frequency)}</span>
          </label>;
        })}
      </div>
    </div>
  </div>;
}
