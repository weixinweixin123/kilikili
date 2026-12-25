import { useEffect, useState } from 'react';
import { Download, RefreshCw, RotateCw } from 'lucide-react';
import { SettingsGroup, SettingsRow } from './SettingsSearch';
import type { AppUpdateStatus } from './types';

const versions = {
  unsupported: '使用 Windows 安装版即可在应用内更新。',
  idle: '等待检查更新。',
  checking: '正在检查更新…',
  current: '已是最新版本。',
  available: '有新版本可以下载。',
  downloading: '正在下载安装包…',
  downloaded: '安装包已校验，可以重启安装。',
  installing: '正在关闭应用以安装更新…',
};

export function AppUpdateSettings() {
  const bridge = window.shengban;
  const [status, setStatus] = useState<AppUpdateStatus>();
  const [working, setWorking] = useState(false);
  const [savingMode, setSavingMode] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!bridge?.appUpdateStatus) return;
    let active = true;
    let received = false;
    const off = bridge.onAppUpdateStatus(value => {
      received = true;
      if (active) setStatus(value);
    });
    void bridge.appUpdateStatus().then(value => {
      if (active && !received) setStatus(value);
    }).catch(() => { if (active) setError('无法读取更新状态。'); });
    return () => { active = false; off(); };
  }, [bridge]);

  async function perform(operation: () => Promise<unknown>, setBusy = setWorking) {
    setBusy(true);
    setError('');
    try { await operation(); }
    catch (value) {
      setError(value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '更新操作失败，请重试。');
    } finally { setBusy(false); }
  }

  const phase = status?.phase || 'unsupported';
  const supported = Boolean(status && phase !== 'unsupported');
  const autoUpdate = status?.autoUpdate === true;
  const busy = working || savingMode || phase === 'checking' || phase === 'downloading' || phase === 'installing';
  const message = !status && bridge && !error ? '正在读取更新状态…'
    : phase === 'downloaded' && autoUpdate ? '安装包已校验，将在正常退出时安装。' : versions[phase];
  return <SettingsGroup id="settings-app-update-title" title="应用更新" keywords="检查更新 版本 下载 安装 GitHub">
    {supported && <SettingsRow searchText="更新方式 自动更新 手动更新" className="settings-sync-directory">
      <div className="settings-label">
        <strong>更新方式</strong>
        <span>{autoUpdate ? '启动时检查，在后台下载，正常退出时安装。' : '由你发起检查、下载和安装。'}</span>
      </div>
      <div className="settings-segmented" role="group" aria-label="更新方式">
        {[{ enabled: true, label: '自动更新' }, { enabled: false, label: '手动更新' }].map(({ enabled, label }) =>
          <button key={label} type="button" className={autoUpdate === enabled ? 'active' : ''}
            aria-pressed={autoUpdate === enabled} disabled={savingMode || phase === 'installing'}
            onClick={() => {
              if (autoUpdate !== enabled) void perform(() => bridge!.saveAppAutoUpdate(enabled), setSavingMode);
            }}>{label}</button>)}
      </div>
    </SettingsRow>}
    <SettingsRow searchText="当前版本 检查更新 立即下载 重启安装" className="settings-sync-directory">
      <div className="settings-label">
        <strong>{status?.version ? `当前版本 ${status.version}` : 'Windows 版本'}</strong>
        <span role="status">{status?.latestVersion && `最新版本 ${status.latestVersion} · `}{message}</span>
        {phase === 'downloading' && <progress aria-label="更新下载进度" max={100} value={status?.progress || 0} />}
      </div>
      {supported && <div className="settings-cache-actions">
        {(phase === 'available' || phase === 'downloading') && <button className="command primary" type="button" title="下载更新" disabled={busy}
          onClick={() => void perform(() => bridge!.downloadAppUpdate())}><Download size={15} />下载更新</button>}
        {(phase === 'downloaded' || phase === 'installing') && <button className="command primary" type="button" title="重启并安装" disabled={busy}
          onClick={() => void perform(() => bridge!.installAppUpdate())}><RotateCw size={15} />重启并安装</button>}
        <button className="command" type="button" title="检查更新" disabled={busy}
          onClick={() => void perform(() => bridge!.checkAppUpdate())}><RefreshCw size={15} />检查更新</button>
      </div>}
    </SettingsRow>
    {(error || status?.error) && <p className="netease-error" role="alert">{error || status?.error}</p>}
  </SettingsGroup>;
}
