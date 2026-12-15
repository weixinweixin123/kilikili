import { Check, RotateCcw, X } from 'lucide-react';
import { defaultEffect, inspirationLimits, type InspirationEffect, type InspirationStyle } from '../shared/inspiration.mjs';
import { WheelInput } from './WheelInput';
import './inspiration-controls.css';

const presets = [
  { name: '舒缓', values: { speed: 40, scale: 125, gap: 24, radius: 8, angle: -12, depth: 35, brightness: 82, saturation: 85, interval: 45 } },
  { name: '穿梭', values: { speed: 170, scale: 80, gap: 10, angle: -28, depth: 90, saturation: 125, glow: 135, interval: 14 } },
  { name: '黑胶', values: { speed: 65, scale: 110, gap: 8, radius: 50, saturation: 30, glow: 60, depth: 20 } },
] as const;

export function InspirationControls({ style, effect, change, close, reduced, glowEnabled }: {
  style: InspirationStyle; effect: InspirationEffect; change(value: InspirationEffect): void;
  close(): void; reduced: boolean; glowEnabled: boolean;
}) {
  function slider(key: keyof typeof inspirationLimits, label: string, unit = '%', step = 1) {
    const [min, max] = inspirationLimits[key];
    const value = effect[key];
    const display = key === 'speed' ? (value / 100).toFixed(2) + '×' : value + unit;
    return <label className="inspiration-adjust">
      <span>{label}</span>
      <WheelInput type="range" min={min} max={max} value={value} step={step} aria-label={label}
        aria-valuetext={display} disabled={key === 'glow' && !glowEnabled}
        style={{ '--fill': (value - min) * 100 / (max - min) + '%' } as React.CSSProperties}
        onValueChange={next => change({ ...effect, [key]: next })} />
      <output>{key === 'glow' && !glowEnabled ? '已关闭' : display}</output>
    </label>;
  }
  return <section className="inspiration-controls" id="inspiration-controls" aria-label="画面调节">
    <header><strong>画面调节</strong>
      <button className="icon-button" title="恢复当前样式默认值" aria-label="恢复当前样式默认值"
        onClick={() => change({ ...defaultEffect })}><RotateCcw size={15} /></button>
      <button className="icon-button" aria-label="收起画面调节" title="收起画面调节" onClick={close}><X size={16} /></button>
    </header>
    <div className="inspiration-adjustments">
      <div className="inspiration-choices" role="group" aria-label="效果预设">
        {presets.map(({ name, values }) => {
          const preset = { ...defaultEffect, ...values };
          return <button key={name} aria-pressed={Object.keys(preset).every(k => effect[k as keyof InspirationEffect] === preset[k as keyof InspirationEffect])}
            onClick={() => change(preset)}>{name}</button>;
        })}
      </div>
      {reduced && <small>系统已启用减少动态效果，画面保持静止。</small>}
      {slider('speed', style === 'vortex' ? '旋转速度' : '流动速度', '', 5)}
      {style === 'diagonal' && <>{slider('angle', '倾斜角度', '°')}{slider('depth', '纵深')}</>}
      {style === 'vortex' && slider('interval', '换图周期', ' 秒')}
      <div className="inspiration-choices" role="group" aria-label="交互与方向">
        {([['reverse', '反向'], ['hoverPause', '悬停暂停'], ['showTitle', '显示歌名']] as const).map(([key, name]) =>
          <button key={key} aria-pressed={effect[key]} onClick={() => change({ ...effect, [key]: !effect[key] })}>
            {effect[key] && <Check size={12} />}{name}</button>)}
      </div>
      <div className="inspiration-divider" />
      {slider('scale', '封面大小', '%', 5)}
      {slider('gap', '封面间距', ' px')}
      {slider('radius', '圆角')}
      {slider('brightness', '亮度', '%', 5)}
      {slider('saturation', '饱和度', '%', 5)}
      {slider('glow', '光晕', '%', 5)}
      {!glowEnabled && <small>可在「设置 → 外观」开启灵感模式光晕。</small>}
    </div>
  </section>;
}
