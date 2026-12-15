import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { SettingsGroup, SettingsRow } from './SettingsSearch';

export function LoginStartupSettings({ onReset }: { onReset(): Promise<void> }) {
  const bridge = window.shengban;
  const [enabled, setEnabled] = useState<boolean | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(false), 3000);
    return () => window.clearTimeout(timer);
  }, [done]);

  async function reset() {
    setResetting(true);
    setResetError(false);
    try {
      await onReset();
      dialog.current?.close();
      setDone(true);
    } catch { setResetError(true); }
    finally { setResetting(false); }
  }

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
    setEnabled(!enabled);
    setError('');
    try {
      setEnabled(await bridge.setLoginStartup(!enabled));
    } catch {
      setEnabled(enabled);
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
    <SettingsRow searchText="恢复默认设置 重置设置 还原 初始设置">
      <div className="settings-label">
        <strong>恢复默认设置</strong>
        <span role="status">{done ? '已恢复默认设置' : '保留账号、歌单、播放记录和本地文件。'}</span>
      </div>
      <button className="command" type="button" aria-label="恢复默认设置" onClick={() => {
        setResetError(false); setDone(false); dialog.current?.showModal();
      }}><RotateCcw size={15} />恢复默认</button>
      <dialog ref={dialog} className="modal settings-reset" aria-labelledby="settings-reset-title"
        aria-describedby="settings-reset-info" onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
        onCancel={event => { if (resetting) event.preventDefault(); }}>
        <div className="modal-heading"><h2 id="settings-reset-title"><RotateCcw size={18} />恢复默认设置？</h2></div>
        <div id="settings-reset-info">
          <p>将重置外观、播放偏好、默认均衡器、歌单展示、自动刷新、悬浮窗偏好和全局快捷键。</p>
          <p>保留账号、歌单、播放记录、下载、缓存、设备均衡器、音量、开机启动和同步配置。</p>
          {bridge && <p>如果已开启设置同步，其他设备也会在同步后应用这些默认值。</p>}
          {resetError && <p className="form-error" role="alert">未能恢复全部设置，请重试。</p>}
        </div>
        <div className="form-actions">
          <button className="command" disabled={resetting} onClick={() => dialog.current?.close()}>取消</button>
          <button className="command primary" disabled={resetting} onClick={() => void reset()}>{resetting ? '正在恢复…' : '确认恢复'}</button>
        </div>
      </dialog>
    </SettingsRow>
  </SettingsGroup>;
}
