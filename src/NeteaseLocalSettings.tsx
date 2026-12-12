import { useEffect, useRef, useState } from 'react';
import { FolderOpen, FolderPlus, RefreshCw, Trash2 } from 'lucide-react';
import type { NeteaseLocalStatus } from './types';
import { SettingsGroup, SettingsRow } from './SettingsSearch';

const bridge = window.shengban;
export function NeteaseLocalSettings() {
  const [status, setStatus] = useState<NeteaseLocalStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const refresh = async () => {
      try {
        const value = await bridge?.neteaseLocalStatus();
        if (!mounted.current || !value) return;
        setStatus(value);
      } catch { if (mounted.current) setError('无法读取本地音乐设置'); }
    };
    void refresh();
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!status?.scanning) return;
    const timer = setInterval(() => {
      void bridge?.neteaseLocalStatus().then(value => { if (mounted.current) setStatus(value); }).catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [status?.scanning]);
  async function run(action: () => Promise<NeteaseLocalStatus>) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const value = await action();
      if (mounted.current) setStatus(value);
    } catch (value) {
      if (mounted.current) setError(value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '本地音乐操作失败');
    } finally { if (mounted.current) setBusy(false); }
  }
  const locked = busy || Boolean(status?.scanning);
  return <SettingsGroup id="settings-local-music-title" title="本地音乐文件夹" keywords="网易云 QQ 音乐 下载目录 下载路径">
    <SettingsRow searchText="优先使用本地音乐 网易云 QQ 音乐 可匹配 NCM 加密文件 扫描上限">
      <div className="settings-label"><strong>优先使用本地音乐</strong>
        <span>播放网易云或 QQ 音乐时，优先使用这些文件夹中匹配的音频。</span>
        <span aria-live="polite">{!status ? '读取中' : status.scanning ? '正在扫描' : `${status.count} 首可匹配`}
          {Boolean(status?.ncmCount) && ` · 含 ${status!.ncmCount} 首 NCM`}
          {Boolean(status?.encrypted) && ` · ${status!.encrypted} 个 NCM 文件无法识别`}
          {Boolean(status?.errors) && ` · ${status!.errors} 个文件或目录无法读取`}
          {status?.truncated && ' · 已达扫描上限'}</span>
      </div>
      <button className={`toggle ${status?.enabled ? 'on' : ''}`} role="switch" aria-label="优先使用本地音乐"
        aria-checked={status?.enabled === true} disabled={!bridge || !status || locked}
        onClick={() => void run(() => bridge!.setNeteaseLocalEnabled(!status!.enabled))}><span /></button>
    </SettingsRow>
    {status?.directories.map(directory => <SettingsRow className="netease-local-directory" searchText={`打开音乐文件夹 移除音乐文件夹 移除目录 ${directory}`} key={directory}>
      <div className="settings-label"><span title={directory}>{directory}</span></div>
      <div className="settings-cache-actions">
        <button className="icon-button" aria-label={`打开音乐文件夹：${directory}`} title="打开文件夹"
          onClick={() => void bridge?.openNeteaseLocalDirectory(directory).catch(value => setError(String(value.message)))}><FolderOpen size={15} /></button>
        <button className="icon-button" aria-label={`移除音乐文件夹：${directory}`} title="移除目录" disabled={locked}
          onClick={() => void run(() => bridge!.removeNeteaseLocalDirectory(directory))}><Trash2 size={15} /></button>
      </div>
    </SettingsRow>)}
    <SettingsRow className="netease-local-actions" searchText="添加文件夹 重新扫描 扫描目录">
      <button className="command" disabled={!bridge || locked} onClick={() => void run(() => bridge!.addNeteaseLocalDirectory())}><FolderPlus size={15} />添加文件夹</button>
      <button className="command" disabled={!bridge || locked} onClick={() => void run(() => bridge!.scanNeteaseLocal())}>
        <RefreshCw size={15} className={locked ? 'spin' : ''} />重新扫描</button>
    </SettingsRow>
    {(error || status?.error) && <p className="netease-error" role="alert">{error || status?.error}</p>}
  </SettingsGroup>;
}
