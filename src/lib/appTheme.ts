import { useSyncExternalStore } from 'react';
import type { AppThemeMode } from '../types';

export type AppTheme = 'light' | 'dark';

/** WebView2 riporta qui la "modalità app" scelta in Windows, anche quando cambia. */
const lightQuery = window.matchMedia('(prefers-color-scheme: light)');
const listeners = new Set<() => void>();
let mode: AppThemeMode = 'auto';

export function currentAppTheme(): AppTheme {
  if (mode !== 'auto') return mode;
  return lightQuery.matches ? 'light' : 'dark';
}

/** I colori dell'interfaccia dipendono da `data-theme` (vedi index.css). */
function apply(): void {
  document.documentElement.dataset.theme = currentAppTheme();
  listeners.forEach((notify) => notify());
}

/** Va chiamata prima del primo disegno, con la scelta salvata nelle impostazioni. */
export function startAppTheme(initial: AppThemeMode): void {
  mode = initial;
  lightQuery.addEventListener('change', apply);
  apply();
}

export function setAppThemeMode(next: AppThemeMode): void {
  if (next === mode) return;
  mode = next;
  apply();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useAppTheme(): AppTheme {
  return useSyncExternalStore(subscribe, currentAppTheme);
}
