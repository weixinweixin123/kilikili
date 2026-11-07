import { useEffect, useRef, useState } from 'react';
import { Check, FolderOpen, HardDrive, Monitor, Moon, RefreshCw, Sun, Trash2, Type, ZoomIn } from 'lucide-react';
import type { AudioCacheStats, Theme, WebTheme } from './types';

interface Props {
  theme: Theme;
  onThemeChange(theme: Theme): void;
  fontScale: number;
  onFontScaleChange(scale: number): void;
  pageScale: number;
  onPageScaleChange(scale: number): void;
  volumeLeveling: boolean;
  levelingDisabled: boolean;
  onVolumeLevelingChange(enabled: boolean): void;
  pauseOnLeaveVideo: boolean;
  playbackSettingsDisabled: boolean;
  onPauseOnLeaveVideoChange(enabled: boolean): void;
  webTheme: WebTheme;
  webThemeSaving: boolean;
  onWebThemeChange(theme: WebTheme): void;
  cache: AudioCacheStats | null;
  cacheBusy: boolean;
  onRefreshCache(): void;
  onClearCache(): void;
  onOpenDownloads(): void;
}

export function SettingsPage({ theme, onThemeChange, fontScale, onFontScaleChange, pageScale, onPageScaleChange, volumeLeveling, levelingDisabled, onVolumeLevelingChange, pauseOnLeaveVideo, playbackSettingsDisabled, onPauseOnLeaveVideoChange, webTheme, webThemeSaving, onWebThemeChange, cache, cacheBusy, onRefreshCache, onClearCache, onOpenDownloads }: Props) {
  const [clearing, setClearing] = useState(false);
  const [pageScaleDraft, setPageScaleDraft] = useState(pageScale);
  const pageScaleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pageScaleDraftRef = useRef(pageScale);
  const pageScalePointerDown = useRef(false);
  function commitPageScale(value = pageScaleDraftRef.current) {
    if (pageScaleTimer.current) { clearTimeout(pageScaleTimer.current); pageScaleTimer.current = null; }
    const normalized = Math.round(Math.max(0.75, Math.min(1.5, value)) * 100) / 100;
    pageScaleDraftRef.current = normalized;
    setPageScaleDraft(normalized);
    if (normalized !== pageScale) onPageScaleChange(normalized);
  }
  function schedulePageScale(value: number) {
    const normalized = Math.round(Math.max(0.75, Math.min(1.5, value)) * 100) / 100;
    pageScaleDraftRef.current = normalized;
    setPageScaleDraft(normalized);
    if (pageScaleTimer.current) clearTimeout(pageScaleTimer.current);
    if (pageScalePointerDown.current) return;
    pageScaleTimer.current = setTimeout(() => {
      pageScaleTimer.current = null;
      commitPageScale(normalized);
    }, 140);
  }
  useEffect(() => () => {
    if (pageScaleTimer.current) clearTimeout(pageScaleTimer.current);
  }, []);
  useEffect(() => {
    if (!pageScaleTimer.current) {
      pageScaleDraftRef.current = pageScale;
      setPageScaleDraft(pageScale);
    }
  }, [pageScale]);
  async function clear() {
    setClearing(true);
    try { await onClearCache(); }
    finally { setClearing(false); }
  }
  const cacheSize = cache ? `${(cache.bytes / 1048576).toFixed(1)} MB / ${cache.limitBytes / 1073741824} GB` : '读取中';
  return <main className="settings-workspace" aria-label="设置">
    <section className="settings-page">
      <header className="settings-heading">
        <h1>设置</h1>
      </header>
      <section className="settings-group" aria-labelledby="settings-appearance-title">
        <h2 id="settings-appearance-title">外观</h2>
        <div className="settings-row">
          <div className="settings-label"><strong>页面缩放</strong></div>
          <div className="settings-font-size">
            <ZoomIn size={15} aria-hidden="true" />
            <input aria-label="页面缩放" type="range" min="0.75" max="1.5" step="0.05" value={pageScaleDraft}
              onChange={event => schedulePageScale(Number(event.target.value))}
              onPointerDown={() => { pageScalePointerDown.current = true; }}
              onPointerUp={() => { pageScalePointerDown.current = false; commitPageScale(); }}
              onPointerCancel={() => { pageScalePointerDown.current = false; commitPageScale(); }}
              onBlur={() => {
                if (pageScalePointerDown.current) pageScalePointerDown.current = false;
                commitPageScale();
              }} />
            <output>{Math.round(pageScaleDraft * 100)}%</output>
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-label"><strong>字体大小</strong><span>调整界面文字尺寸</span></div>
          <div className="settings-font-size">
            <Type size={15} aria-hidden="true" />
            <input aria-label="字体大小" type="range" min="0.8" max="1.3" step="0.05" value={fontScale}
              onChange={event => onFontScaleChange(Number(event.target.value))} />
            <output>{Math.round(fontScale * 100)}%</output>
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-label"><strong>颜色主题</strong><span>选择 kilikili 的显示外观</span></div>
          <div className="settings-segmented" role="group" aria-label="颜色主题">
            <button aria-pressed={theme === 'light'} className={theme === 'light' ? 'active' : ''} onClick={() => onThemeChange('light')}>
              <Sun size={15} />浅色{theme === 'light' && <Check size={13} />}
            </button>
            <button aria-pressed={theme === 'dark'} className={theme === 'dark' ? 'active' : ''} onClick={() => onThemeChange('dark')}>
              <Moon size={15} />深色{theme === 'dark' && <Check size={13} />}
            </button>
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-label"><strong>B站网页外观</strong></div>
          <div className="settings-segmented settings-web-theme" role="group" aria-label="B站网页外观">
            {([{ value: 'app', label: '跟随应用', icon: Monitor }, { value: 'light', label: '浅色', icon: Sun },
              { value: 'dark', label: '深色', icon: Moon }] as const).map(({ value, label, icon: Icon }) =>
              <button key={value} aria-pressed={webTheme === value} disabled={webThemeSaving}
                className={webTheme === value ? 'active' : ''} onClick={() => onWebThemeChange(value)}>
                <Icon size={15} />{label}
              </button>)}
          </div>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="settings-playback-title">
        <h2 id="settings-playback-title">播放</h2>
        <div className="settings-row">
          <div className="settings-label"><strong>离开视频页时暂停播放</strong></div>
          <button className={`toggle ${pauseOnLeaveVideo ? 'on' : ''}`} role="switch" aria-label="离开视频页时暂停播放"
            aria-checked={pauseOnLeaveVideo} disabled={playbackSettingsDisabled}
            onClick={() => onPauseOnLeaveVideoChange(!pauseOnLeaveVideo)}><span /></button>
        </div>
        <div className="settings-row">
          <div className="settings-label"><strong>音量平衡</strong><span>减小歌曲之间的音量差异</span></div>
          <button className={`toggle ${volumeLeveling ? 'on' : ''}`} role="switch" aria-label="音量平衡"
            aria-checked={volumeLeveling} disabled={levelingDisabled}
            onClick={() => onVolumeLevelingChange(!volumeLeveling)}><span /></button>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="settings-download-title">
        <h2 id="settings-download-title">下载</h2>
        <div className="settings-row">
          <div className="settings-label"><strong>歌曲文件夹</strong><span>音乐 / kilikili</span></div>
          <button className="command" onClick={onOpenDownloads}><FolderOpen size={15} />打开文件夹</button>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="settings-cache-title">
        <h2 id="settings-cache-title">播放缓存</h2>
        <div className="settings-row">
          <div className="settings-label"><strong>临时音频缓存</strong><span>自动管理的缓存可清理；已下载歌曲和本地文件不会受影响</span></div>
          <div className="settings-cache-actions">
            <output aria-live="polite">{cacheSize}</output>
            <button className="icon-button" title="刷新缓存用量" aria-label="刷新缓存用量" disabled={cacheBusy} onClick={onRefreshCache}><RefreshCw size={15} /></button>
            <button className="command danger" disabled={!cache || cacheBusy || clearing} onClick={() => void clear()}>
              <Trash2 size={14} />{clearing ? '正在清理' : '清空缓存'}
            </button>
          </div>
        </div>
        {cache?.active && <p className="settings-cache-status"><HardDrive size={13} />后台缓存任务正在运行，清理时会一并停止。</p>}
      </section>
    </section>
  </main>;
}
