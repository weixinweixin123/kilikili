import { useEffect, useState } from 'react';
import { SettingsGroup, SettingsRow } from './SettingsSearch';

export function LoginStartupSettings() {
  const bridge = window.shengban;
  const [enabled, setEnabled] = useState<boolean | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!bridge?.loginStartupStatus) {
      setEnabled(null);
      return;
    }
    let active = true;
    void bridge.loginStartupStatus().then(value => {
      if (active) setEnabled(value ?? null);
    }).catch(() => {
      if (active) setError('无法读取开机自动启动状态，请重新打开设置。');
    });
    return () => { active = false; };
  }, [bridge]);

  async function toggle() {
    if (!bridge || typeof enabled !== 'boolean' || saving) return;
    setSaving(true);
    setError('');
    try {
      setEnabled(await bridge.setLoginStartup(!enabled));
    } catch {
      setError('无法保存开机自动启动设置，请重试。');
      const status = await bridge.loginStartupStatus().catch(() => undefined);
      if (typeof status === 'boolean') setEnabled(status);
    } finally {
      setSaving(false);
    }
  }

  return <SettingsGroup id="settings-general-title" title="常规">
    <SettingsRow searchText="开机自动启动 开机自启动 登录 Windows 启动项">
      <div className="settings-label">
        <strong>开机自动启动</strong>
        <span>{enabled === null ? '此功能在 Windows 桌面版中可用。' : '登录 Windows 后自动打开 kilikili。'}</span>
        {error && <span className="netease-error" role="alert">{error}</span>}
      </div>
      <button type="button" className={`toggle ${enabled ? 'on' : ''}`} role="switch" aria-label="开机自动启动"
        aria-checked={enabled === true} disabled={typeof enabled !== 'boolean' || saving} onClick={() => void toggle()}><span /></button>
    </SettingsRow>
  </SettingsGroup>;
}
