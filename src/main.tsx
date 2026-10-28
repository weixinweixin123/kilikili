import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { applyTheme } from './theme';
import './styles.css';

async function mount() {
  let initialNotice = '';
  if (window.shengban) {
    try { applyTheme(await window.shengban.loadTheme()); }
    catch { initialNotice = '外观设置加载失败，请重试切换主题'; }
  } else {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode><App initialNotice={initialNotice} /></React.StrictMode>,
  );
}

void mount();
