import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {startAppTheme} from './lib/appTheme';
import type {AppThemeMode} from './types';

/** Letto qui, prima di React, per non mostrare un istante il tema sbagliato */
function savedAppTheme(): AppThemeMode {
  try {
    const saved = JSON.parse(localStorage.getItem('connsole_settings_v1') || '{}').appTheme;
    return saved === 'light' || saved === 'dark' ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

startAppTheme(savedAppTheme());

createRoot(document.getElementById('root')!).render(<App />);
