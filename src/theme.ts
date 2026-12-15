import type { Accent } from '../shared/accent.mjs';
import type { Theme } from './types';

export function applyTheme(theme: Theme, accent: Accent) {
  document.documentElement.dataset.accent = accent;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#1c1c1f' : getComputedStyle(document.documentElement).getPropertyValue('--pink').trim());
}
