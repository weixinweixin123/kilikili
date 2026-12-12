import { useEffect, useState } from 'react';
import { Download, RefreshCw, RotateCw } from 'lucide-react';
import { SettingsGroup, SettingsRow } from './SettingsSearch';
import type { AppUpdateStatus } from './types';

const versions = {
  unsupported: '使用 Windows 安装版即可在应用内更新。',
  idle: '启动时自动检查，也可以手动检查。',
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

  async function perform(operation: () => Promise<unknown>) {
    setWorking(true);
    setError('');
    try { await operation(); }
    catch (value) {
      setError(value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '更新操作失败，请重试。');
    } finally { setWorking(false); }
  }

  const phase = status?.phase || 'unsupported';
  const supported = Boolean(status && phase !== 'unsupported');
  const busy = working || phase === 'checking' || phase === 'downloading' || phase === 'installing';
  return <SettingsGroup id="settings-app-update-title" title="应用更新" keywords="检查更新 版本 下载 安装 GitHub">
    <SettingsRow searchText="当前版本 检查更新 立即下载 重启安装" className="settings-sync-directory">
      <div className="settings-label">
        <strong>{status?.version ? `当前版本 ${status.version}` : 'Windows 版本'}</strong>
        <span role="status">{status?.latestVersion && `最新版本 ${status.latestVersion} · `}{versions[phase]}</span>
        {phase === 'downloading' && <progress aria-label="更新下载进度" max={100} value={status?.progress || 0} />}
      </div>
      {supported && <div className="settings-cache-actions">
        {(phase === 'available' || phase === 'downloading') && <button className="command primary" disabled={busy}
          onClick={() => void perform(async () => setStatus(await bridge!.downloadAppUpdate()))}><Download size={15} />下载更新</button>}
        {(phase === 'downloaded' || phase === 'installing') && <button className="command primary" disabled={busy}
          onClick={() => void perform(async () => setStatus(await bridge!.installAppUpdate()))}><RotateCw size={15} />重启并安装</button>}
        {phase !== 'downloaded' && phase !== 'installing' && <button className="command" disabled={busy}
          onClick={() => void perform(async () => setStatus(await bridge!.checkAppUpdate()))}><RefreshCw size={15} />检查更新</button>}
      </div>}
    </SettingsRow>
    {(error || status?.error) && <p className="netease-error" role="alert">{error || status?.error}</p>}
  </SettingsGroup>;
}
