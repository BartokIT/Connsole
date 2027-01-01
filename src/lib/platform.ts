/**
 * Rilevamento piattaforma client (macOS vs Windows) e capacità supportate.
 * Usato per nascondere nell'interfaccia le funzioni disponibili solo su Windows
 * (Citrix ICA embedded, modalità RDSH, proxy di sistema WinHTTP/PAC, SSPI, WSL/CMD/PowerShell)
 * e adattare etichette, scorciatoie e shell locali.
 */

function detectMacOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform = navigator.platform || '';
  const ua = navigator.userAgent || '';
  return /Mac|iPhone|iPad|iPod/i.test(platform) || /Macintosh|Mac OS X/i.test(ua);
}

export const IS_MACOS: boolean = detectMacOS();
export const IS_WINDOWS: boolean = !IS_MACOS;

export const OS_NAME: string = IS_MACOS ? 'macOS' : 'Windows';

/** Embedding Citrix ICA in tab, modalità RDSH e associazione HKCU: solo Windows */
export const SUPPORTS_CITRIX_FEATURES: boolean = !IS_MACOS;

/** Proxy di sistema / script PAC tramite WinHTTP: solo Windows */
export const SUPPORTS_SYSTEM_PROXY: boolean = !IS_MACOS;

/** Autenticazione proxy trasparente Negotiate/NTLM (SSPI): solo Windows */
export const SUPPORTS_WINDOWS_PROXY_AUTH: boolean = !IS_MACOS;

export const KEYCHAIN_LABEL: string = IS_MACOS
  ? 'Portachiavi di macOS (Keychain)'
  : 'Windows Credential Manager (DPAPI)';

export const KEYCHAIN_SHORT_LABEL: string = IS_MACOS ? 'Keychain' : 'Windows DPAPI';

export const SSH_AGENT_LABEL: string = IS_MACOS
  ? 'SSH Agent (SSH_AUTH_SOCK)'
  : 'OpenSSH Agent / Pageant';

export const MOD_SHORTCUT_PREFIX: string = IS_MACOS ? '⌘⇧' : 'Ctrl+Shift+';
