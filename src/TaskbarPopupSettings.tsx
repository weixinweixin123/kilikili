import { useEffect, useRef, useState } from 'react';
import { Clock3 } from 'lucide-react';
import type { PopupTiming } from './types';
import { SettingsGroup, SettingsRow } from './SettingsSearch';

const bridge = window.shengban;
export function TaskbarPopupSettings() {
  const [timing, setTiming] = useState<PopupTiming>({ enabled: true, showDelay: 60, hideDelay: 260 });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0);
  const draft = useRef(timing);
  const savedTiming = useRef(timing);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    void bridge?.loadPopupTiming().then(value => {
      if (mounted.current) { savedTiming.current = value; draft.current = value; setTiming(value); setReady(true); }
    }).catch(() => { if (mounted.current) setError('无法读取悬浮窗设置'); });
    const off = bridge?.onSyncedSettingsChanged?.(settings => {
      const next = { ...settings.popupTiming };
      for (const key of Object.keys(next) as (keyof PopupTiming)[]) {
        if (timer.current && draft.current[key] !== savedTiming.current[key]) Object.assign(next, { [key]: draft.current[key] });
      }
      revision.current++; savedTiming.current = settings.popupTiming;
      draft.current = next; setTiming(next); setReady(true);
    });
    return () => {
      off?.();
      mounted.current = false;
      if (timer.current) { clearTimeout(timer.current); void bridge?.savePopupTiming(draft.current, savedTiming.current).catch(() => {}); }
    };
  }, []);
  function change<K extends keyof PopupTiming>(key: K, value: PopupTiming[K]) {
    const next = { ...draft.current, [key]: value };
    draft.current = next; setTiming(next); setError('');
    const id = ++revision.current;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const request = revision.current;
      void bridge?.savePopupTiming(draft.current, savedTiming.current).then(saved => {
        if (mounted.current && request === revision.current) { savedTiming.current = saved; draft.current = saved; setTiming(saved); }
      }).catch(() => { if (mounted.current && id === revision.current) setError('悬浮窗设置保存失败'); });
    }, key === 'enabled' ? 0 : 160);
  }
  return <SettingsGroup id="settings-taskbar-popup-title" title="任务栏悬浮窗" keywords="鼠标 悬停 时间 延迟">
    <SettingsRow searchText="启用任务栏悬浮窗 Windows 开启 关闭 开关 显示 播放控制">
      <div className="settings-label"><strong>启用任务栏悬浮窗</strong></div>
      <button className={`toggle ${timing.enabled ? 'on' : ''}`} role="switch" aria-label="启用任务栏悬浮窗"
        aria-checked={timing.enabled} disabled={!ready} onClick={() => change('enabled', !timing.enabled)}><span /></button>
    </SettingsRow>
    {([{ key: 'showDelay', label: '出现延时', max: 2000 }, { key: 'hideDelay', label: '移开后消失延时', max: 5000 }] as const)
      .map(({ key, label, max }) => <SettingsRow searchText={label} key={key}>
        <div className="settings-label"><strong>{label}</strong></div>
        <div className="settings-font-size settings-popup-delay">
          <Clock3 size={15} aria-hidden="true" />
          <input aria-label={`悬浮窗${label}`} type="range" min="0" max={max} step="20" value={timing[key]}
            disabled={!ready || !timing.enabled} onChange={event => change(key, Number(event.target.value))} />
          <output>{(timing[key] / 1000).toFixed(2)} 秒</output>
        </div>
      </SettingsRow>)}
    {error && <p className="netease-error" role="alert">{error}</p>}
  </SettingsGroup>;
}
