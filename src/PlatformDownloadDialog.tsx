import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Copy, Download, X } from 'lucide-react';
import { officialSongPage, type VideoTrack } from '../shared/library.mjs';
import { FieldSelect } from './FieldSelect';

export function PlatformDownloadDialog({ songs, onClose }: { songs: VideoTrack[]; onClose(): void }) {
  const panel = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [message, setMessage] = useState('');
  const song = songs[index];
  const platform = song.kind === 'netease' ? '网易云音乐' : 'QQ 音乐';
  useLayoutEffect(() => {
    const dialog = panel.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function open() {
    try {
      if (window.shengban) await window.shengban.openSongPage(song.url);
      else window.open(officialSongPage(song.url), '_blank', 'noopener,noreferrer');
    } catch { setMessage('打开失败，请复制链接后在浏览器中打开'); }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(songs.map(item => officialSongPage(item.url)).join('\n'));
      setMessage(`已复制 ${songs.length} 个歌曲链接`);
    } catch { setMessage('复制失败，请重试'); }
  }
  return <dialog className="modal library-modal" ref={panel} aria-labelledby="platform-download-title" onCancel={onClose}>
    <div className="modal-heading">
      <h2 id="platform-download-title"><Download size={18} />在原平台下载</h2>
      <button className="icon-button" aria-label="关闭下载窗口" onClick={onClose}><X size={18} /></button>
    </div>
    <div className="library-form">
      <label>在线歌曲 · {songs.length} 首
        <FieldSelect aria-label="选择在线歌曲" value={index} onChange={event => setIndex(Number(event.target.value))}>
          {songs.map((item, i) => <option value={i} key={item.url}>{item.title}{item.artist && ' · ' + item.artist}</option>)}
        </FieldSelect>
      </label>
      <p>在浏览器打开官方歌曲页，按平台提示使用客户端下载。可用性取决于账号和歌曲版权。</p>
      {message && <p role="status">{message}</p>}
      <div className="form-actions">
        <button className="command" onClick={copy}><Copy size={15} />{songs.length > 1 ? '复制全部链接' : '复制链接'}</button>
        <button className="command primary" onClick={open}>打开{platform}<ArrowUpRight size={15} /></button>
      </div>
    </div>
  </dialog>;
}
