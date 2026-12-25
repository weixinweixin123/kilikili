import { RotateCcw } from 'lucide-react';
import { bottomBarButtonIds, defaultBottomBarButtons, type BottomBarButtons } from '../shared/bottom-bar.mjs';
import { bottomBarLabels } from './bottom-bar-actions';
import { SettingsGroup, SettingsRow } from './SettingsSearch';

export function BottomBarSettings({ value, onChange }: {
  value: BottomBarButtons;
  onChange(value: BottomBarButtons): void;
}) {
  return <SettingsGroup id="settings-bottom-bar-title" title="底栏按钮" keywords="播放器 播放栏 工具栏 快捷操作 固定 更多功能">
    <SettingsRow className="settings-bottom-bar-heading" searchText="恢复默认显示 底栏按钮 更多操作">
      <div className="settings-label"><span>开启后直接显示在适用页面的底栏，关闭后可在「更多操作」中找到。</span></div>
      <button type="button" className="command" disabled={bottomBarButtonIds.every(id => value[id] === defaultBottomBarButtons[id])}
        onClick={() => onChange({ ...defaultBottomBarButtons })}><RotateCcw size={14} />恢复默认显示</button>
    </SettingsRow>
    <div className="settings-bottom-bar-buttons">
      {bottomBarButtonIds.map(id => {
        const { label, icon: Icon } = bottomBarLabels[id];
        return <SettingsRow key={id} searchText={label} className="settings-bottom-bar-button">
          <span className="settings-bottom-bar-label"><Icon size={16} strokeWidth={1.7} aria-hidden="true" />{label}</span>
          <button type="button" className={`toggle ${value[id] ? 'on' : ''}`} role="switch"
            aria-label={`在底栏显示${label}`} aria-checked={value[id]}
            onClick={() => onChange({ ...value, [id]: !value[id] })}><span /></button>
        </SettingsRow>;
      })}
    </div>
  </SettingsGroup>;
}
