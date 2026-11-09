import { useEffect, useState } from 'react';
import { FolderOpen, FolderPen } from 'lucide-react';
import { SettingsGroup, SettingsRow } from './SettingsSearch';

const bridge = window.shengban;
export function DownloadSettings({ onOpen }: { onOpen(): void }) {
  const [directory, setDirectory] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let mounted = true;
    void bridge?.downloadsDirectory().then(value => { if (mounted) setDirectory(value); })
      .catch(() => { if (mounted) setError('无法读取下载文件夹'); });
    return () => { mounted = false; };
  }, []);
  async function choose() {
    if (!bridge || busy) return;
    setBusy(true); setError('');
    try {
      const value = await bridge.chooseDownloadsDirectory();
      if (value) setDirectory(value);
    } catch (value) {
      setError(value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '无法更改下载文件夹');
    } finally { setBusy(false); }
  }
  return <SettingsGroup id="settings-download-title" title="下载">
    <SettingsRow className="settings-download-directory" searchText={`歌曲文件夹 打开文件夹 更改位置 下载目录 下载路径 保存路径 ${directory}`}>
      <div className="settings-label"><strong>歌曲文件夹</strong><span title={directory}>{directory || '读取中'}</span></div>
      <div className="settings-cache-actions">
        <button className="command" title="打开下载文件夹" aria-label="打开文件夹" disabled={!bridge || busy || !directory}
          onClick={onOpen}><FolderOpen size={15} />打开文件夹</button>
        <button className="command" title="更改下载位置" aria-label="更改下载位置" disabled={!bridge || busy}
          onClick={() => void choose()}><FolderPen size={15} />更改位置</button>
      </div>
    </SettingsRow>
    {error && <p className="netease-error" role="alert">{error}</p>}
  </SettingsGroup>;
}
