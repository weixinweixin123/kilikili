import { FolderOpen, RefreshCw } from 'lucide-react';
import { wallpaperAdjustments } from '../shared/wallpaper-theme.mjs';
import { SettingsRow } from './SettingsSearch';
import { WheelInput } from './WheelInput';
import type { WallpaperEngineTheme } from './useWallpaperEngine';

const statusLabels = {
  missing: '未找到 Wallpaper Engine',
  stopped: '请打开 Wallpaper Engine',
  empty: '未读取到当前壁纸',
  'no-preview': '当前壁纸没有可显示的预览',
  unsupported: '需要 Windows 桌面版',
  unavailable: '暂时无法读取 Wallpaper Engine',
};
const kindLabels = { image: '图片壁纸', video: '视频壁纸', preview: '壁纸预览' };
const adjustments = [
  { key: 'blur', label: '壁纸模糊', unit: ' px' },
  { key: 'shade', label: '遮罩强度', unit: '%' },
] as const;

export function WallpaperSettings({ wallpaper }: { wallpaper: WallpaperEngineTheme }) {
  const { appearance, state, busy, error, read, setEnabled, commit, adjust } = wallpaper;
  const title = state?.status === 'ready' && state.media.title;
  const status = !state ? '正在读取 Wallpaper Engine' : state.status === 'ready' ? kindLabels[state.media.kind] : statusLabels[state.status];
  return <SettingsRow className="wallpaper-settings" searchText="Wallpaper Engine 壁纸主题 动态背景 本地壁纸 安装目录 遮罩 模糊">
    <div className="wallpaper-settings-heading">
      <div className="settings-label"><strong>Wallpaper</strong><span>跟随 Wallpaper Engine 的桌面壁纸</span></div>
      <button className="toggle" type="button" role="switch" aria-label="Wallpaper 主题" aria-checked={appearance.enabled}
        onClick={() => setEnabled(!appearance.enabled)}><span /></button>
    </div>
    {appearance.enabled && <div className="wallpaper-settings-body">
      <div className="wallpaper-connection">
        <p role="status" title={title || undefined}>{status}{title && <span> · {title}</span>}</p>
        {state?.status !== 'unsupported' && <div className="wallpaper-connection-actions">
          <button type="button" className="icon-button" title="重新读取壁纸" aria-label="重新读取壁纸" disabled={busy}
            onClick={() => void read('refresh')}><RefreshCw size={15} /></button>
          <button type="button" className="command" disabled={busy} onClick={() => void read('locate')}>
            <FolderOpen size={15} />选择安装目录
          </button>
        </div>}
      </div>
      {error && <p className="wallpaper-settings-error" role="alert">{error}</p>}
      {state?.status === 'ready' && <div className="wallpaper-adjustments">
        {adjustments.map(({ key, label, unit }) => <label key={key}>
          <span>{label}</span>
          <WheelInput aria-label={label} type="range" {...wallpaperAdjustments[key]} step={1} value={appearance[key]}
            aria-valuetext={`${appearance[key]}${unit}`} onValueChange={strength => adjust(key, strength)}
            onPointerUp={commit} onPointerCancel={commit} onKeyUp={commit} onBlur={commit} />
          <output>{appearance[key]}{unit}</output>
        </label>)}
      </div>}
    </div>}
  </SettingsRow>;
}
