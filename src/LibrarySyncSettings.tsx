import { useEffect, useState } from 'react';
import { Cloud, Download, FolderOpen, FolderSync, LogIn, LogOut, RefreshCw, Upload } from 'lucide-react';
import { SettingsGroup, SettingsRow } from './SettingsSearch';
import type { BaiduDriveStatus, LibrarySyncStatus } from './types';

const bridge = window.shengban;
export function LibrarySyncSettings() {
  const [status, setStatus] = useState<LibrarySyncStatus>({ enabled: false, settingsEnabled: true, backend: 'folder', directory: '', busy: false, lastSyncedAt: 0, error: '', devices: 0 });
  const [baidu, setBaidu] = useState<BaiduDriveStatus>({ configured: false, clientId: '', appName: '', loggedIn: false,
    loggingIn: false, account: null, expiresAt: 0, scope: '', directory: '', error: '' });
  const [clientId, setClientId] = useState('');
  const [appName, setAppName] = useState('kilikili');
  const [editing, setEditing] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const busy = working || status.busy || baidu.loggingIn;
  useEffect(() => {
    if (!bridge?.librarySyncStatus) return;
    let active = true;
    const off = bridge.onLibrarySyncStatus(value => { if (active) setStatus(value); });
    void bridge.librarySyncStatus().then(value => { if (active) setStatus(value); })
      .catch(() => { if (active) setError('无法读取歌单同步设置'); });
    return () => { active = false; off(); };
  }, []);
  useEffect(() => {
    if (!bridge?.baiduDriveStatus) return;
    let active = true;
    const accept = (value: BaiduDriveStatus) => {
      if (!active) return;
      setBaidu(value); setClientId(value.clientId); setAppName(value.appName || 'kilikili');
    };
    const off = bridge.onBaiduDriveStatus(accept);
    void bridge.baiduDriveStatus().then(accept).catch(() => { if (active) setError('无法读取百度网盘登录状态'); });
    return () => { active = false; off(); };
  }, []);
  async function perform(action: () => Promise<void>) {
    if (!bridge || busy) return;
    setWorking(true); setError(''); setMessage('');
    try { await action(); }
    catch (value) {
      setError(value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '歌单同步操作失败，请重试');
    } finally { setWorking(false); }
  }
  const syncTime = status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleString() : '尚未同步';
  const direct = status.backend === 'baidu';
  const canSync = status.enabled && (!direct || baidu.loggedIn);
  return <SettingsGroup id="settings-library-sync-title" title="歌单与设置同步" keywords="百度网盘 跨设备 云同步 备份 迁移">
    <SettingsRow className="settings-sync-directory" searchText="百度网盘直连 登录 授权 退出 账号 云端 自动同步 AppKey 应用配置">
      <div className="settings-label"><strong>百度网盘直连</strong><span>
        {baidu.loggedIn ? `${baidu.account?.name} · ${direct ? '当前同步方式' : '已登录'} · 授权至 ${new Date(baidu.expiresAt).toLocaleDateString()}`
          : baidu.configured ? '登录后直接同步歌单与设置，无需打开百度网盘客户端' : '首次配置百度开放平台应用，之后在这里登录并自动同步'}
      </span></div>
      <div className="settings-cache-actions">
        {baidu.configured && <button className="command" title={baidu.loggedIn ? '重新授权百度网盘' : '登录百度网盘'} disabled={!bridge || busy}
          onClick={() => void perform(async () => {
            setBaidu(await bridge!.loginBaiduDrive()); setStatus(await bridge!.librarySyncStatus());
            setMessage('已授权并启用百度网盘直连，正在合并云端歌单与设置');
          })}><LogIn size={15} />{baidu.loggingIn ? '等待授权' : baidu.loggedIn ? '重新授权' : '登录百度网盘'}</button>}
        {baidu.loggedIn && !direct && <button className="command" title="使用百度网盘直连" disabled={!bridge || busy}
          onClick={() => void perform(async () => { setStatus(await bridge!.enableBaiduDrive()); setMessage('已切换为百度网盘直连'); })}>
          <Cloud size={15} />使用直连</button>}
        {baidu.account && <button className="command" title="退出百度网盘" disabled={!bridge || busy}
          onClick={() => void perform(async () => {
            setBaidu(await bridge!.logoutBaiduDrive()); setStatus(await bridge!.librarySyncStatus());
            setMessage('已退出百度网盘，本机歌单和云端文件均已保留');
          })}><LogOut size={15} />退出</button>}
        {baidu.configured && <button className="command" title="修改百度应用配置" disabled={!bridge || busy}
          onClick={() => setEditing(!editing)}>应用配置</button>}
      </div>
    </SettingsRow>
    <SettingsRow className="settings-sync-setup-row" searchText="百度应用配置 首次接入 创建应用 AppKey 应用名称 开放平台 个人使用 实名认证">
      {(!baidu.configured || editing) ? <form className="settings-sync-setup" onSubmit={event => {
        event.preventDefault(); void perform(async () => {
          setBaidu(await bridge!.configureBaiduDrive({ clientId: clientId.trim(), appName: appName.trim() }));
          setStatus(await bridge!.librarySyncStatus()); setEditing(false); setMessage('配置已保存，点击“登录百度网盘”完成授权');
        });
      }}>
        <p className="settings-sync-note">首次接入：在百度网盘开放平台完成个人实名认证，创建“个人使用 / 软件”应用，
          并确认上传、下载权限已开通。填写该应用的 AppKey 和准确名称，两台电脑须使用同一应用。无需填写 SecretKey。</p>
        <label>AppKey<input aria-label="百度应用 AppKey" autoComplete="off" value={clientId} disabled={!bridge || busy}
          onChange={event => setClientId(event.target.value)} maxLength={128} placeholder="开放平台应用详情中的 AppKey" required /></label>
        <label>应用名称<input aria-label="百度应用名称" autoComplete="off" value={appName} disabled={!bridge || busy}
          onChange={event => setAppName(event.target.value)} maxLength={12} required /></label>
        <button className="command" type="submit" disabled={!bridge || busy || !clientId.trim() || !appName.trim()}>保存应用配置</button>
      </form> : <p className="settings-sync-note">同步数据保存在 {baidu.directory}；直连模式自动上传、下载并合并。登录授权在 kilikili 的百度官方授权窗口完成。</p>}
    </SettingsRow>
    <SettingsRow className="settings-sync-directory" searchText={`网盘同步文件夹 选择同步文件夹 打开 同步空间 百度网盘 OneDrive 坚果云 NAS ${status.directory}`}>
      <div className="settings-label"><strong>本机同步文件夹（可选）</strong><span title={status.directory}>
        {direct ? '当前使用百度网盘直连，无需选择；选择文件夹会切换同步方式'
          : status.directory || '也可使用网盘客户端的双向同步文件夹'}</span></div>
      <div className="settings-cache-actions">
        <button className="command" title="选择网盘自动同步的本机文件夹" disabled={!bridge || busy} onClick={() => void perform(async () => {
          const value = await bridge!.chooseLibrarySyncDirectory();
          if (value) { setStatus(value); setMessage('已启用，将合并两台设备的在线歌单与设置'); }
        })}><FolderSync size={15} />{status.directory ? '更换同步文件夹' : '选择同步文件夹'}</button>
        <button className="icon-button" aria-label="打开歌单同步文件夹" title="打开歌单同步文件夹" disabled={!bridge || busy || !status.directory}
          onClick={() => void perform(() => bridge!.openLibrarySyncDirectory())}><FolderOpen size={16} /></button>
      </div>
    </SettingsRow>
    <SettingsRow searchText="自动同步 开启 关闭 暂停 歌单变化 离线 最近同步 时间 设备">
      <div className="settings-label"><strong>自动同步</strong><span>
        {status.enabled ? `${direct ? '百度网盘直连' : '本机同步文件夹'}，每 30 秒检查；最近同步：${syncTime}${status.devices ? `，${status.devices} 台设备` : ''}` : '关闭后保留本机歌单和网盘文件'}
      </span></div>
      <button className={`toggle ${status.enabled ? 'on' : ''}`} role="switch" aria-label="自动同步歌单" aria-checked={status.enabled}
        disabled={!bridge || busy || (direct ? !baidu.loggedIn : !status.directory)} onClick={() => void perform(async () => {
          setStatus(await bridge!.setLibrarySyncEnabled(!status.enabled));
        })}><span /></button>
    </SettingsRow>
    <SettingsRow searchText="同步应用设置 跨设备 主题 字体 缩放 快捷键 播放偏好 开启 关闭">
      <div className="settings-label"><strong>同步应用设置</strong><span>同步主题、字体、缩放、网易云侧栏显示名单、快捷键、悬浮窗与播放偏好。首次连接采用云端已有设置。</span></div>
      <button className={`toggle ${status.settingsEnabled ? 'on' : ''}`} role="switch" aria-label="同步应用设置"
        aria-checked={status.settingsEnabled} disabled={!bridge || busy} onClick={() => void perform(async () => {
          setStatus(await bridge!.setSettingsSyncEnabled(!status.settingsEnabled));
          setMessage(status.settingsEnabled ? '已关闭设置同步，歌单继续同步' : '已开启设置同步，下次同步时合并云端设置');
        })}><span /></button>
    </SettingsRow>
    <SettingsRow className="settings-sync-directory" searchText="立即同步 手动同步 导出歌单 导入并合并 备份 恢复 百度网盘 上传 下载 json">
      <div className="settings-label"><strong>同步与备份</strong><span>备份包含在线歌单；开启设置同步时也包含应用偏好。导入会合并歌单并应用备份中的设置</span></div>
      <div className="settings-cache-actions">
        <button className="command" title="立即同步" disabled={!bridge || busy || !canSync} onClick={() => void perform(async () => {
          setStatus(await bridge!.syncLibrary()); setMessage(direct ? '已直接与百度网盘交换并合并歌单与设置，另一台电脑会在下次同步时更新'
            : '已与本机同步目录交换歌单与设置，跨设备传输还需等待网盘完成');
        })}><RefreshCw size={15} />{status.busy ? '同步中' : '立即同步'}</button>
        <button className="command" title="导出备份" disabled={!bridge || busy} onClick={() => void perform(async () => {
          if (await bridge!.exportLibrary()) setMessage('备份已导出，可上传到百度网盘后在另一台设备导入');
        })}><Upload size={15} />导出备份</button>
        <button className="command" title="导入并合并" disabled={!bridge || busy} onClick={() => void perform(async () => {
          if (await bridge!.importLibrary()) setMessage('备份已导入，歌单已合并；如已开启设置同步，备份中的设置也已应用');
        })}><Download size={15} />导入并合并</button>
      </div>
    </SettingsRow>
    <p className="settings-sync-note">推荐两台电脑配置同一百度应用、登录同一网盘账号，直接同步在线歌单与应用设置。两台电脑需使用支持设置同步的新版。
      下载路径、麦克风、音量、静音、播放进度与登录凭据留在本机。关闭设置同步后，仅同步歌单。官方授权到期后需重新登录；也可使用同步文件夹或手动导入、导出。</p>
    {!bridge && <p className="settings-sync-note">请在桌面版中选择文件夹或导入、导出歌单。</p>}
    {(error || status.error || baidu.error) && <p className="netease-error" role="alert">{error || status.error || baidu.error}</p>}
    {message && <p className="settings-sync-note" role="status">{message}</p>}
  </SettingsGroup>;
}
