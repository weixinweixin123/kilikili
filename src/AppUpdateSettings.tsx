import { useEffect, useState, type FormEvent } from 'react';
import { Download, RefreshCw, RotateCw } from 'lucide-react';
import { SettingsGroup, SettingsRow } from './SettingsSearch';
import type { AppUpdateStatus } from './types';

const versions = {
  unsupported: '使用 Windows 安装版即可在应用内更新。',
  unconfigured: '保存 GitHub 只读凭证后，即可检查私有仓库中的版本。',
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
  const [token, setToken] = useState('');
  const [editing, setEditing] = useState(false);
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
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!bridge || !token.trim() || busy) return;
    await perform(async () => {
      setStatus(await bridge.configureAppUpdates(token));
      setToken('');
      setEditing(false);
      setStatus(await bridge.checkAppUpdate());
    });
  }

  return <SettingsGroup id="settings-app-update-title" title="应用更新" keywords="检查更新 版本 下载 安装 GitHub">
    <SettingsRow searchText="当前版本 检查更新 立即下载 重启安装" className="settings-sync-directory">
      <div className="settings-label">
        <strong>{status?.version ? `当前版本 ${status.version}` : 'Windows 版本'}</strong>
        <span role="status">{status?.latestVersion && `最新版本 ${status.latestVersion} · `}{versions[phase]}</span>
        {phase === 'downloading' && <progress aria-label="更新下载进度" max={100} value={status?.progress || 0} />}
      </div>
      {supported && status?.configured && <div className="settings-cache-actions">
        {(phase === 'available' || phase === 'downloading') && <button className="command primary" disabled={busy}
          onClick={() => void perform(async () => setStatus(await bridge!.downloadAppUpdate()))}><Download size={15} />下载更新</button>}
        {(phase === 'downloaded' || phase === 'installing') && <button className="command primary" disabled={busy}
          onClick={() => void perform(async () => setStatus(await bridge!.installAppUpdate()))}><RotateCw size={15} />重启并安装</button>}
        {phase !== 'downloaded' && phase !== 'installing' && <button className="command" disabled={busy}
          onClick={() => void perform(async () => setStatus(await bridge!.checkAppUpdate()))}><RefreshCw size={15} />检查更新</button>}
      </div>}
    </SettingsRow>
    {supported && <SettingsRow searchText="GitHub 只读 凭证 Token 私有仓库" className="settings-sync-setup-row">
      {(!status?.configured || editing) ? <form className="settings-sync-setup" onSubmit={event => void save(event)}>
        <label>GitHub 只读凭证<input type="password" autoComplete="off" value={token} maxLength={300}
          onChange={event => setToken(event.target.value)} disabled={busy} required /></label>
        <button className="command" type="submit" disabled={busy || !token.trim()}>保存凭证</button>
        {status?.configured && <button className="command" type="button" disabled={busy}
          onClick={() => { setEditing(false); setToken(''); }}>取消</button>}
      </form> : <div className="settings-cache-actions">
        <button className="command" disabled={busy} onClick={() => setEditing(true)}>更换凭证</button>
        <button className="command" disabled={busy} onClick={() => void perform(async () => setStatus(await bridge!.clearAppUpdates()))}>清除凭证</button>
      </div>}
    </SettingsRow>}
    {(error || status?.error) && <p className="netease-error" role="alert">{error || status?.error}</p>}
  </SettingsGroup>;
}
