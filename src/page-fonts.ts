import type { CSSProperties } from 'react';
import { fontPages, fontStack, resolveFont, type FontPage } from '../shared/fonts.mjs';
import type { StartupSettings } from './types';

// The player, sidebar and overlays can coexist with a playlist. Each scope
// resolves against global settings, never against the page behind it.
const scopes: Record<FontPage, string> = {
  playlist: '[data-font-page="playlist"]', history: '[data-font-page="history"]',
  netease: '[data-font-page="netease"]', qqmusic: '[data-font-page="qqmusic"]',
  stats: '[data-font-page="stats"]', video: '[data-font-page="video"]',
  lyrics: '.lyrics-page:not([data-study="true"])', study: '.lyrics-page[data-study="true"], .study-word-popup',
  inspiration: '.inspiration-workspace', karaoke: '.sidebar, .video-workspace', recording: '.recording-workspace',
  sidebar: '.listen-sidebar', player: '.transport', queue: '.queue-panel', comments: '.comments-panel',
  settings: '.settings-workspace, .settings-tools', popup: '.taskbar-popup',
};

type Font = ReturnType<typeof resolveFont>;
export function fontVariables({ family, scale, weight }: Font) {
  return {
    '--app-font-family': fontStack(family),
    '--font-scale': String(scale),
    '--weight-shift': String(weight - 400),
    '--font-synthesis': weight === 400 ? 'none' : 'weight',
    // Give static fonts with few native weights a small intermediate step.
    '--font-stroke': weight <= 400 ? '0px' : `${(weight - 400) / 1600}px`,
  };
}
export function previewFontStyle(font: Font) {
  return { ...fontVariables(font), fontFamily: fontStack(font.family), fontWeight: font.weight } as CSSProperties;
}
function assignFont(style: CSSStyleDeclaration, font: Font) {
  for (const [key, value] of Object.entries(fontVariables(font))) style.setProperty(key, value);
}

let sheet: CSSStyleSheet | undefined;
export function applyFonts(settings: Pick<StartupSettings, 'fontFamily' | 'fontScale' | 'fontWeight' | 'pageFonts'>) {
  assignFont(document.documentElement.style, resolveFont(settings, 'global'));
  if (!sheet) {
    sheet = new CSSStyleSheet();
    for (const page of fontPages) {
      sheet.insertRule(`:where(${scopes[page]}) {font-family:var(--app-font-family);font-size:calc(16px * var(--font-scale));font-weight:calc(400 + var(--weight-shift));font-synthesis:var(--font-synthesis);-webkit-text-stroke-width:var(--font-stroke)}`, sheet.cssRules.length);
    }
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  fontPages.forEach((page, i) => assignFont((sheet!.cssRules[i] as CSSStyleRule).style, resolveFont(settings, page)));
}

export function applyPopupFont(font: Font) {
  assignFont(document.documentElement.style, font);
}
