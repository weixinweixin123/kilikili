import { WheelInput } from './WheelInput';
import { useEffect, useRef, useState } from 'react';
import { Clock3, Monitor, Moon, PanelTop, RotateCcw, Sun } from 'lucide-react';
import { qqMusicPlaylistId } from '../shared/qqmusic.mjs';
import { defaultPopupTiming } from '../shared/taskbar-hover.mjs';
import type { PopupTiming, TaskbarPlaylist, TaskbarPopupTheme } from './types';
import { SettingsGroup, SettingsRow } from './SettingsSearch';
import { desktopLyricsOpacityMax, desktopLyricsOpacityMin, desktopLyricsOpacityStep, desktopLyricsScaleMax,
  desktopLyricsScaleMin, desktopLyricsScaleStep, defaultDesktopLyricsColor, defaultDesktopLyricsOpacity, defaultDesktopLyricsScale,
  normalizeDesktopLyricsColor, normalizeDesktopLyricsLines, normalizeDesktopLyricsOpacity } from '../shared/desktop-lyrics.mjs';
import type { StartupSettings } from './types';

const bridge = window.shengban;
const popupThemes = [
  { value: 'system', label: '跟随系统', icon: Monitor },
  { value: 'app', label: '跟随应用', icon: PanelTop },
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
] as const;

export function TaskbarPopupSettings({ playlists, taskbarLyrics, onTaskbarLyricsChange, desktopLyrics, onDesktopLyricsChange,
  desktopLyricsScale, onDesktopLyricsScaleChange, desktopLyricsLocked, onDesktopLyricsLockedChange, desktopLyricsLines,
  onDesktopLyricsLinesChange, desktopLyricsColor, onDesktopLyricsColorChange, desktopLyricsOpacity, onDesktopLyricsOpacityChange }: {
  playlists: TaskbarPlaylist[];
  taskbarLyrics: boolean;
  onTaskbarLyricsChange(value: boolean): void;
  desktopLyrics: boolean;
  onDesktopLyricsChange(value: boolean): void;
  desktopLyricsScale: number;
  onDesktopLyricsScaleChange(value: number): void;
  desktopLyricsLocked: boolean;
  onDesktopLyricsLockedChange(value: boolean): void;
  desktopLyricsLines: StartupSettings['desktopLyricsLines'];
  onDesktopLyricsLinesChange(value: StartupSettings['desktopLyricsLines']): void;
  desktopLyricsColor: string;
  onDesktopLyricsColorChange(value: string): void;
  desktopLyricsOpacity: number;
  onDesktopLyricsOpacityChange(value: number): void;
}) {
  const [timing, setTiming] = useState<PopupTiming>(defaultPopupTiming);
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
      for (const key of Object.keys(draft.current) as (keyof PopupTiming)[]) {
        if (timer.current && draft.current[key] !== savedTiming.current[key]) Object.assign(next, { [key]: draft.current[key] });
      }
      revision.current++; savedTiming.current = settings.popupTiming;
      draft.current = next;
      setTiming(current => current.enabled === next.enabled && current.showDelay === next.showDelay &&
        current.hideDelay === next.hideDelay && current.followWindows === next.followWindows ? current : next);
      setReady(true);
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
    }, key === 'showDelay' || key === 'hideDelay' ? 160 : 0);
  }
  const followWindows = timing.followWindows !== false;
  return <SettingsGroup id="settings-taskbar-popup-title" title="任务栏悬浮窗" keywords="鼠标 悬停 时间 延迟">
    <SettingsRow searchText="启用任务栏悬浮窗 Windows 开启 关闭 开关 显示 播放控制">
      <div className="settings-label"><strong>启用任务栏悬浮窗</strong></div>
      <button className={`toggle ${timing.enabled ? 'on' : ''}`} role="switch" aria-label="启用任务栏悬浮窗"
        aria-checked={timing.enabled} disabled={!ready} onClick={() => change('enabled', !timing.enabled)}><span /></button>
    </SettingsRow>
    <SettingsRow searchText="任务栏歌词 Windows 原生任务栏 歌词显示 任务栏按钮文字 显示标签">
      <div className="settings-label"><strong>任务栏歌词</strong><span>把当前歌词显示在 Windows 任务栏按钮文字中，需要系统任务栏启用显示标签。</span></div>
      <button className={`toggle ${taskbarLyrics ? 'on' : ''}`} role="switch" aria-label="任务栏歌词"
        aria-checked={taskbarLyrics} onClick={() => onTaskbarLyricsChange(!taskbarLyrics)}><span /></button>
    </SettingsRow>
    <SettingsRow searchText="桌面歌词 歌词桌面显示 透明歌词窗口 当前歌词 桌面悬浮歌词">
      <div className="settings-label"><strong>桌面歌词</strong><span>在桌面显示当前歌词，锁定后像壁纸一样不会被选中。</span></div>
      <button className={`toggle ${desktopLyrics ? 'on' : ''}`} role="switch" aria-label="桌面歌词"
        aria-checked={desktopLyrics} onClick={() => onDesktopLyricsChange(!desktopLyrics)}><span /></button>
    </SettingsRow>
    <SettingsRow searchText="锁定桌面歌词 解锁桌面歌词 壁纸模式 穿透鼠标 拖动 放大 缩小">
      <div className="settings-label"><strong>锁定桌面歌词</strong><span>{desktopLyricsLocked ? '锁定后不会拦截鼠标，也不能拖动或缩放。' : '解锁后可以直接拖动窗口并从边缘调整大小。'}</span></div>
      <button className={`toggle ${desktopLyricsLocked ? 'on' : ''}`} role="switch" aria-label="锁定桌面歌词"
        aria-checked={desktopLyricsLocked} onClick={() => onDesktopLyricsLockedChange(!desktopLyricsLocked)}><span /></button>
    </SettingsRow>
    <SettingsRow searchText="桌面歌词字号 字体大小 横向缩放 字号 尺寸">
      <div className="settings-label"><strong>桌面歌词字号</strong><span>只调整文字大小，窗口的位置和面积在解锁后直接拖动。</span></div>
      <div className="settings-font-size settings-popup-delay">
        <WheelInput aria-label="桌面歌词字号" type="range" min={desktopLyricsScaleMin} max={desktopLyricsScaleMax}
          step={desktopLyricsScaleStep} value={desktopLyricsScale} aria-valuetext={`${Math.round(desktopLyricsScale * 100)}%`} disabled={!desktopLyrics}
          onValueChange={onDesktopLyricsScaleChange} />
        <output>{Math.round(desktopLyricsScale * 100)}%</output>
        <button type="button" className="icon-button" title={`恢复默认桌面歌词字号（${Math.round(defaultDesktopLyricsScale * 100)}%）`}
          aria-label="恢复默认桌面歌词字号" disabled={!desktopLyrics || desktopLyricsScale === defaultDesktopLyricsScale}
          onClick={() => onDesktopLyricsScaleChange(defaultDesktopLyricsScale)}><RotateCcw size={14} /></button>
      </div>
    </SettingsRow>
    <SettingsRow searchText="桌面歌词显示行数 一句 两句 多句 上一句 当前歌词">
      <div className="settings-label"><strong>桌面歌词显示行数</strong><span>单句更像网易云，两句保留上一句，多句显示当前歌词周围的内容。</span></div>
      <div className="settings-segmented settings-desktop-lyrics-lines" role="group" aria-label="桌面歌词显示行数">
        {([
          ['one', '一句'], ['two', '两句'], ['multi', '多句'],
        ] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={desktopLyricsLines === value}
          className={desktopLyricsLines === value ? 'active' : ''} onClick={() => onDesktopLyricsLinesChange(normalizeDesktopLyricsLines(value))}>{label}</button>)}
      </div>
    </SettingsRow>
    <SettingsRow searchText="桌面歌词颜色 文字颜色 歌词透明度 透明度">
      <div className="settings-label"><strong>桌面歌词颜色与透明度</strong><span>调节歌词主色和整体透明度，背景仍保持独立的沉浸效果。</span></div>
      <div className="settings-desktop-lyrics-visuals">
        <label className="settings-color-control" title="桌面歌词颜色">
          <input type="color" aria-label="桌面歌词颜色" value={normalizeDesktopLyricsColor(desktopLyricsColor)}
            onChange={event => onDesktopLyricsColorChange(normalizeDesktopLyricsColor(event.target.value))} />
          <span>{normalizeDesktopLyricsColor(desktopLyricsColor).toUpperCase()}</span>
        </label>
        <div className="settings-font-size settings-desktop-lyrics-opacity">
          <WheelInput aria-label="桌面歌词透明度" type="range" min={desktopLyricsOpacityMin} max={desktopLyricsOpacityMax}
            step={desktopLyricsOpacityStep} value={desktopLyricsOpacity} aria-valuetext={`${desktopLyricsOpacity}%`}
            onValueChange={value => onDesktopLyricsOpacityChange(normalizeDesktopLyricsOpacity(value))} />
          <output>{desktopLyricsOpacity}%</output>
          <button type="button" className="icon-button" title={`恢复默认桌面歌词颜色与透明度`}
            aria-label="恢复默认桌面歌词颜色与透明度"
            disabled={desktopLyricsColor === defaultDesktopLyricsColor && desktopLyricsOpacity === defaultDesktopLyricsOpacity}
            onClick={() => { onDesktopLyricsColorChange(defaultDesktopLyricsColor); onDesktopLyricsOpacityChange(defaultDesktopLyricsOpacity); }}><RotateCcw size={14} /></button>
        </div>
      </div>
    </SettingsRow>
    <SettingsRow className="settings-popup-theme" searchText="悬浮窗主题 外观 颜色 跟随系统 跟随应用 浅色 深色 黑色 白色 夜间模式">
      <TaskbarThemeSetting />
    </SettingsRow>
    <SettingsRow searchText="出现延时 悬停时机 跟随 Windows 自定义">
      <div className="settings-label"><strong>悬停时机跟随 Windows</strong></div>
      <button className={`toggle ${followWindows ? 'on' : ''}`} role="switch" aria-label="悬停时机跟随 Windows"
        aria-checked={followWindows} disabled={!ready || !timing.enabled} onClick={() => change('followWindows', !followWindows)}><span /></button>
    </SettingsRow>
    {([{ key: 'showDelay', label: '出现延时', max: 2000 }, { key: 'hideDelay', label: '移开后消失延时', max: 5000 }] as const)
      .filter(({ key }) => key !== 'showDelay' || !followWindows)
      .map(({ key, label, max }) => <SettingsRow searchText={label} key={key}>
        <div className="settings-label"><strong>{label}</strong></div>
        <div className="settings-font-size settings-popup-delay">
          <Clock3 size={15} aria-hidden="true" />
          <WheelInput aria-label={`悬浮窗${label}`} type="range" min="0" max={max} step="20" value={timing[key]}
            disabled={!ready || !timing.enabled} onValueChange={value => change(key, value)} />
          <output>{(timing[key] / 1000).toFixed(2)} 秒</output>
        </div>
      </SettingsRow>)}
    {error && <p className="netease-error" role="alert">{error}</p>}
    <SettingsRow id="settings-taskbar-playlists" className="settings-popup-playlists"
      searchText="歌单组件显示范围 歌单切换 选择显示哪些歌单 隐藏 自定义 本地 网易云">
      <TaskbarPlaylistVisibility playlists={playlists} />
    </SettingsRow>
  </SettingsGroup>;
}

function TaskbarThemeSetting() {
  const [theme, setTheme] = useState<TaskbarPopupTheme | null>(null);
  const pending = useRef<symbol | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true, received = false;
    const off = bridge?.onSyncedSettingsChanged?.(value => {
      received = true;
      if (pending.current) return;
      setTheme(value.taskbarPopupTheme);
      setError('');
    });
    void bridge?.loadTaskbarPopupTheme?.().then(value => {
      if (active && !received) setTheme(value);
    }).catch(() => { if (active && !received) setError('无法读取悬浮窗主题'); });
    return () => { active = false; off?.(); };
  }, []);
  async function save(value: TaskbarPopupTheme) {
    if (!bridge || theme === value) return;
    const request = Symbol();
    pending.current = request;
    setTheme(value);
    setError('');
    try { await bridge.saveTaskbarPopupTheme(value); }
    catch {
      const actual = await bridge.loadTaskbarPopupTheme().catch(() => theme);
      if (pending.current === request) { setTheme(actual); setError('悬浮窗主题保存失败'); }
    } finally { if (pending.current === request) pending.current = null; }
  }
  return <>
    <div className="settings-label">
      <strong>悬浮窗主题</strong>
      {error && <span className="netease-error" role="alert">{error}</span>}
    </div>
    <div className="settings-segmented" role="group" aria-label="悬浮窗主题">
      {popupThemes.map(({ value, label, icon: Icon }) => <button type="button" key={value}
        aria-pressed={theme === value} className={theme === value ? 'active' : ''}
        disabled={theme === null} onClick={() => void save(value)}><Icon size={15} aria-hidden="true" />{label}</button>)}
    </div>
  </>;
}

function TaskbarPlaylistVisibility({ playlists }: { playlists: TaskbarPlaylist[] }) {
  const [hidden, setHidden] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const savePending = useRef(false);
  useEffect(() => {
    let active = true, received = false;
    const off = bridge?.onSyncedSettingsChanged?.(value => {
      received = true;
      if (savePending.current) return;
      setHidden(current => current && current.length === value.taskbarHiddenPlaylists.length &&
        current.every((id, i) => id === value.taskbarHiddenPlaylists[i]) ? current : value.taskbarHiddenPlaylists);
      setError('');
    });
    void bridge?.loadTaskbarHiddenPlaylists().then(ids => {
      if (active && !received) setHidden(ids);
    }).catch(() => { if (active && !received) setError('无法读取歌单显示设置'); });
    return () => { active = false; off?.(); };
  }, []);
  async function save(ids: string[]) {
    if (!bridge || savePending.current) return;
    savePending.current = true;
    setHidden(ids);
    setSaving(true);
    setError('');
    try { setHidden(await bridge.saveTaskbarHiddenPlaylists(ids)); }
    catch { setHidden(hidden); setError('歌单显示设置保存失败'); }
    finally { savePending.current = false; setSaving(false); }
  }
  const hiddenIds = new Set(hidden);
  const visibleCount = playlists.filter(list => !hiddenIds.has(list.id)).length;
  return <>
    <div className="settings-popup-playlists-heading">
      <div className="settings-label">
        <strong id="taskbar-playlist-picker-title">歌单组件显示范围</strong>
        <span>勾选要在悬浮窗里显示的歌单</span>
      </div>
      <button type="button" className="command" disabled={!hidden?.length || saving}
        onClick={() => void save([])}>恢复全部显示</button>
    </div>
    {playlists.length > 0 ? <div className="settings-popup-playlist-list" role="group" aria-labelledby="taskbar-playlist-picker-title">
      {playlists.map(list => {
        const provider = list.id.startsWith('netease:') ? '网易云' : qqMusicPlaylistId(list.id) ? 'QQ 音乐' : '本地';
        return <label key={list.id} title={list.name}>
          <input type="checkbox" checked={hidden !== null && !hiddenIds.has(list.id)} disabled={hidden === null || saving}
            aria-label={`${provider}歌单 ${list.name}`}
            onChange={event => {
              if (hidden) void save(event.target.checked ? hidden.filter(id => id !== list.id) : [...hidden, list.id]);
            }} />
          <span>{list.name}</span>
          <small>{provider} · {list.count === undefined ? '曲目数待确认' : `${list.count} 首`}</small>
        </label>;
      })}
    </div> : <p className="settings-popup-playlists-status">{bridge ? '暂无可设置的歌单' : '仅桌面版可用'}</p>}
    {hidden !== null && playlists.length > 0 && <p className="settings-popup-playlists-status" role="status">
      显示 {visibleCount} / {playlists.length} 个歌单
    </p>}
    {error && <p className="netease-error" role="alert">{error}</p>}
  </>;
}
