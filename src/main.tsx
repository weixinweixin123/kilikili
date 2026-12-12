import React from 'react';
import ReactDOM from 'react-dom/client';
import { applyTheme } from './theme';
import { fontStack } from '../shared/fonts.mjs';
import { loadStartupSettings } from './startup-settings';
import './styles.css';
import './album.css';

async function mount() {
  const root = ReactDOM.createRoot(document.getElementById('root')!);
  if (window.kilikiliTaskbar) {
    const { TaskbarPopup } = await import('./TaskbarPopup');
    root.render(<React.StrictMode><TaskbarPopup /></React.StrictMode>);
    return;
  }

  const [{ settings, notice }, { App }] = await Promise.all([loadStartupSettings(), import('./App')]);
  const documentRoot = document.documentElement;
  applyTheme(settings.theme);
  documentRoot.style.setProperty('--font-scale', String(settings.fontScale));
  documentRoot.style.setProperty('--app-font-family', fontStack(settings.fontFamily));
  if (!window.shengban) {
    documentRoot.style.zoom = String(settings.pageScale);
    documentRoot.style.setProperty('--page-scale', String(settings.pageScale));
  }
  root.render(<React.StrictMode><App initialSettings={settings} initialNotice={notice} /></React.StrictMode>);
  if (window.shengban?.saveStudyEdits) {
    void import('./useStudyPage').then(module => module.migrateStudyPages())
      .catch(() => { /* Opening the lyrics page retries migration and reports failures. */ });
  }
}

void mount();
