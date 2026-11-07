import React from 'react';
import ReactDOM from 'react-dom/client';
import { applyTheme } from './theme';
import type { WebTheme } from './types';
import './styles.css';

async function mount() {
  if (window.kilikiliTaskbar) {
    const { TaskbarPopup } = await import('./TaskbarPopup');
    ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><TaskbarPopup /></React.StrictMode>);
    return;
  }
  const appModule = import('./App');
  let initialNotice = '';
  let initialFontScale = 1;
  let initialPageScale = 1;
  let initialWebTheme: WebTheme = 'app';
  if (window.shengban) {
    try { applyTheme(await window.shengban.loadTheme()); }
    catch { initialNotice = '外观设置加载失败，请重试切换主题'; }
    try { initialFontScale = await window.shengban.loadFontScale(); }
    catch { initialNotice ||= '字体大小设置加载失败，将使用默认大小'; }
    try { initialPageScale = await window.shengban.loadPageScale(); }
    catch { initialNotice ||= '页面缩放设置加载失败，将使用默认比例'; }
    try { initialWebTheme = await window.shengban.loadWebTheme(); }
    catch { initialNotice ||= 'B站网页外观加载失败，将跟随应用'; }
  } else {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
    try {
      const value = Number(localStorage.getItem('kilikili:font-scale'));
      if (Number.isFinite(value) && value >= 0.8 && value <= 1.3) initialFontScale = value;
      const pageScale = Number(localStorage.getItem('kilikili:page-scale'));
      if (Number.isFinite(pageScale) && pageScale >= 0.75 && pageScale <= 1.5) initialPageScale = pageScale;
      const webTheme = localStorage.getItem('kilikili:web-theme');
      if (webTheme === 'light' || webTheme === 'dark') initialWebTheme = webTheme;
    } catch { /* Browser preview settings are optional. */ }
  }
  document.documentElement.style.setProperty('--font-scale', String(initialFontScale));
  if (!window.shengban) {
    document.documentElement.style.zoom = String(initialPageScale);
    document.documentElement.style.setProperty('--page-scale', String(initialPageScale));
  }
  const { App } = await appModule;
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode><App initialNotice={initialNotice} initialFontScale={initialFontScale} initialPageScale={initialPageScale} initialWebTheme={initialWebTheme} /></React.StrictMode>,
  );
}

void mount();
