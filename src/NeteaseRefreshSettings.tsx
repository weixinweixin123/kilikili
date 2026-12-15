import { WheelInput } from './WheelInput';
import { useEffect, useRef, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { SettingsGroup, SettingsRow } from './SettingsSearch';

const bridge = window.shengban;
export function NeteaseRefreshSettings() {
  return <SettingsGroup id="settings-netease-refresh-title" title="在线歌单刷新" keywords="自动 同步 更新 后台 启动 缓存">
    <RefreshPreference provider="netease" />
    <RefreshPreference provider="qqmusic" />
  </SettingsGroup>;
}

function RefreshPreference({ provider }: { provider: 'netease' | 'qqmusic' }) {
  const qq = provider === 'qqmusic';
  const name = qq ? 'QQ 音乐' : '网易云';
  const aliases = qq ? 'QQ音乐 qqmusic' : '网易云音乐 netease';
  const [minutes, setMinutes] = useState(30);
  const [draft, setDraft] = useState('30');
  const [ready, setReady] = useState(!bridge);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const revision = useRef(0);
  const lastInterval = useRef(30);
  useEffect(() => {
    mounted.current = true;
    const started = revision.current;
    const read = qq ? bridge?.loadQQMusicRefreshMinutes() : bridge?.loadNeteaseRefreshMinutes();
    void read?.then(value => {
      if (!mounted.current || started !== revision.current) return;
      setMinutes(value);
      if (value) lastInterval.current = value;
      setDraft(String(lastInterval.current)); setReady(true);
    }).catch(() => { if (mounted.current) setError('无法读取歌单刷新设置'); });
    const off = bridge?.onSyncedSettingsChanged?.(settings => {
      revision.current++;
      const value = qq ? settings.qqMusicRefreshMinutes : settings.neteaseRefreshMinutes;
      setMinutes(value);
      if (value) lastInterval.current = value;
      setDraft(String(lastInterval.current)); setReady(true);
    });
    return () => { mounted.current = false; off?.(); };
  }, [qq]);
  async function save(value: number) {
    const id = ++revision.current;
    setError('');
    const previous = minutes;
    const next = value === 0 ? 0 : Math.round(Math.max(1, Math.min(1440, value)));
    setMinutes(next);
    if (next) { lastInterval.current = next; setDraft(String(next)); }
    try {
      if (qq) await bridge?.saveQQMusicRefreshMinutes(next);
      else await bridge?.saveNeteaseRefreshMinutes(next);
    } catch {
      if (mounted.current && id === revision.current) {
        setMinutes(previous);
        if (previous) { lastInterval.current = previous; setDraft(String(previous)); }
        setError('歌单刷新设置保存失败');
      }
    }
  }
  function commit() {
    if (!minutes) return;
    const value = draft.trim() ? Number(draft) : NaN;
    if (!Number.isFinite(value)) { setDraft(String(minutes)); return; }
    if (value !== minutes) void save(value);
    else setDraft(String(minutes));
  }
  return <>
    <SettingsRow searchText={`自动刷新${name}歌单 ${aliases} 开启 关闭 开关`}>
      <div className="settings-label"><strong>自动刷新{name}歌单</strong><span>{qq ? '更新账号歌单和已关注歌单' : '更新账号歌单和已浏览的歌曲页'}</span></div>
      <button className={`toggle ${minutes ? 'on' : ''}`} role="switch" aria-label={`自动刷新${name}歌单`}
        aria-checked={Boolean(minutes)} disabled={!ready} onClick={() => void save(minutes ? 0 : lastInterval.current)}><span /></button>
    </SettingsRow>
    <SettingsRow searchText={`${name}自动刷新间隔 ${name}刷新间隔 ${aliases} 时间 分钟 周期`}>
      <div className="settings-label"><strong>{name}刷新间隔</strong></div>
      <label className="settings-number-control"><Clock3 size={15} aria-hidden="true" />
        <WheelInput type="number" min="1" max="1440" step="1" aria-label={`${name}刷新间隔`}
          disabled={!ready || !minutes} value={draft} onValueChange={save} onChange={event => setDraft(event.target.value)}
          onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
        <span>分钟</span>
      </label>
    </SettingsRow>
    {error && <p className="netease-error" role="alert">{error}</p>}
  </>;
}
