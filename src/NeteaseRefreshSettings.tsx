import { useEffect, useRef, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { SettingsGroup, SettingsRow } from './SettingsSearch';

const bridge = window.shengban;
export function NeteaseRefreshSettings() {
  const [minutes, setMinutes] = useState(30);
  const [draft, setDraft] = useState('30');
  const [ready, setReady] = useState(!bridge);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const revision = useRef(0);
  const lastInterval = useRef(30);
  useEffect(() => {
    mounted.current = true;
    void bridge?.loadNeteaseRefreshMinutes().then(value => {
      if (!mounted.current) return;
      setMinutes(value);
      if (value) lastInterval.current = value;
      setDraft(String(lastInterval.current)); setReady(true);
    }).catch(() => { if (mounted.current) setError('无法读取歌单刷新设置'); });
    const off = bridge?.onSyncedSettingsChanged?.(settings => {
      revision.current++;
      setMinutes(settings.neteaseRefreshMinutes);
      if (settings.neteaseRefreshMinutes) lastInterval.current = settings.neteaseRefreshMinutes;
      setDraft(String(lastInterval.current)); setReady(true);
    });
    return () => { mounted.current = false; off?.(); };
  }, []);
  async function save(value: number) {
    const id = ++revision.current;
    setError('');
    const previous = minutes;
    const next = value === 0 ? 0 : Math.round(Math.max(1, Math.min(1440, value)));
    setMinutes(next);
    if (next) { lastInterval.current = next; setDraft(String(next)); }
    try {
      await bridge?.saveNeteaseRefreshMinutes(next);
    } catch {
      if (mounted.current && id === revision.current) {
        setMinutes(previous); setError('歌单刷新设置保存失败');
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
  return <SettingsGroup id="settings-netease-refresh-title" title="网易云歌单刷新" keywords="自动 同步 更新 后台 启动 缓存">
    <SettingsRow searchText="自动刷新网易云歌单 开启 关闭 开关">
      <div className="settings-label"><strong>自动刷新歌单</strong></div>
      <button className={`toggle ${minutes ? 'on' : ''}`} role="switch" aria-label="自动刷新网易云歌单"
        aria-checked={Boolean(minutes)} disabled={!ready} onClick={() => void save(minutes ? 0 : lastInterval.current)}><span /></button>
    </SettingsRow>
    <SettingsRow searchText="自动刷新间隔 时间 分钟 周期">
      <div className="settings-label"><strong>刷新间隔</strong></div>
      <label className="settings-refresh-interval"><Clock3 size={15} aria-hidden="true" />
        <input type="number" min="1" max="1440" step="1" aria-label="网易云歌单自动刷新间隔"
          disabled={!ready || !minutes} value={draft} onChange={event => setDraft(event.target.value)}
          onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
        <span>分钟</span>
      </label>
    </SettingsRow>
    {error && <p className="netease-error" role="alert">{error}</p>}
  </SettingsGroup>;
}
