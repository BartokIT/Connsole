import React, { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauriRuntime } from '../lib/tauriBridge';
import { IS_MACOS } from '../lib/platform';

/**
 * Vero quando la finestra non ha la barra nativa (solo Windows locale).
 * Su macOS e nelle sessioni Citrix/RDSH la finestra mantiene le decorazioni native.
 */
export function useCustomTitlebar(): boolean {
  const [custom, setCustom] = useState(false);
  useEffect(() => {
    if (IS_MACOS || !isTauriRuntime()) return;
    getCurrentWindow()
      .isDecorated()
      .then((decorated) => setCustom(!decorated))
      .catch(() => {});
  }, []);
  return IS_MACOS ? false : custom;
}

const BUTTON =
  'w-[46px] h-full inline-flex items-center justify-center text-muted transition-colors';

/** Riduci, ingrandisci e chiudi: sopra anche alle finestre di dialogo. */
export const WindowControls: React.FC = () => {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    const refresh = () => {
      win.isMaximized().then(setMaximized).catch(() => {});
    };
    refresh();
    const unlisten = win.onResized(refresh);
    return () => {
      unlisten.then((stop) => stop()).catch(() => {});
    };
  }, []);

  const run = (action: 'minimize' | 'toggleMaximize' | 'close') => () => {
    getCurrentWindow()[action]().catch(() => {});
  };
  const maximizeLabel = maximized ? 'Ripristina' : 'Ingrandisci';

  return (
    <div className="fixed top-0 right-0 z-[200] h-[42px] flex bg-terminal">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Riduci a icona"
        title="Riduci a icona"
        onClick={run('minimize')}
        className={`${BUTTON} hover:bg-hover hover:text-strong`}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor">
          <path d="M0 5.5H10" />
        </svg>
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label={maximizeLabel}
        title={maximizeLabel}
        onClick={run('toggleMaximize')}
        className={`${BUTTON} hover:bg-hover hover:text-strong`}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor">
          {maximized ? (
            <path d="M2.5 2.5V0.5H9.5V7.5H7.5M0.5 2.5H7.5V9.5H0.5Z" />
          ) : (
            <rect x="0.5" y="0.5" width="9" height="9" rx="1" />
          )}
        </svg>
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label="Chiudi"
        title="Chiudi"
        onClick={run('close')}
        className={`${BUTTON} hover:bg-[#C42B1C] hover:text-white`}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor">
          <path d="M0.5 0.5L9.5 9.5M9.5 0.5L0.5 9.5" />
        </svg>
      </button>
    </div>
  );
};
