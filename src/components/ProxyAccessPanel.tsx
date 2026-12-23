import React, { useState } from 'react';
import { AppSettings, ProxyAuthMode } from '../types';
import { isTauriRuntime, ProxyStatus, ProxyTestResult, tauriBridge } from '../lib/tauriBridge';

interface ProxyAccessPanelProps {
  settings: AppSettings;
  status: ProxyStatus | null;
  onChangeSettings: (patch: Partial<AppSettings>) => void;
  onStatus: (status: ProxyStatus) => void;
}

const AUTH_OPTIONS: [ProxyAuthMode, string, string][] = [
  ['windows', 'Accesso Windows', 'Negotiate (Kerberos) o NTLM, senza password'],
  ['credentials', 'Utente e password', 'Negotiate, NTLM o Basic'],
  ['none', 'Nessuna', 'Il proxy non chiede l’accesso'],
];

const INPUT_CLASS =
  'w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono';
const BUTTON_CLASS =
  'px-3 py-2 bg-[#1C222E] hover:bg-[#252E40] border border-[#2D374B] rounded text-[#C9D4E3] cursor-pointer disabled:opacity-50 disabled:cursor-default';

/** Autenticazione verso il proxy e prova del collegamento. */
export const ProxyAccessPanel: React.FC<ProxyAccessPanelProps> = ({
  settings,
  status,
  onChangeSettings,
  onStatus,
}) => {
  const [username, setUsername] = useState(settings.proxyUsername);
  const [password, setPassword] = useState('');
  const [testUrl, setTestUrl] = useState('https://registry.npmjs.org');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ProxyTestResult | null>(null);

  const report = (error: unknown) => setResult({ ok: false, message: String(error) });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);
    try {
      if (password) onStatus(await tauriBridge.proxySetPassword(password));
      onChangeSettings({ proxyUsername: username.trim() });
      setPassword('');
    } catch (error) {
      report(error);
    }
  };

  const handleForget = async () => {
    setResult(null);
    try {
      onStatus(await tauriBridge.proxySetPassword(null));
      setUsername('');
      onChangeSettings({ proxyUsername: '' });
    } catch (error) {
      report(error);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await tauriBridge.proxyTest(testUrl));
    } catch (error) {
      report(error);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="p-3.5 bg-[#11151D] border border-[#262E3D] rounded space-y-3">
      <div>
        <div className="text-xs font-semibold text-white">Autenticazione del proxy</div>
        <p className="text-[11px] text-[#8B98AD] mt-0.5">
          Connsole si autentica al posto dei programmi nei terminali, che non vedono le credenziali.
          {status?.relay && (
            <>
              {' '}
              Proxy locale attivo su <span className="font-mono">{status.relay}</span>.
            </>
          )}
        </p>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {AUTH_OPTIONS.map(([mode, title, desc]) => (
          <button
            key={mode}
            type="button"
            aria-pressed={settings.proxyAuth === mode}
            onClick={() => onChangeSettings({ proxyAuth: mode })}
            className={`p-2.5 rounded border text-left cursor-pointer transition-colors ${
              settings.proxyAuth === mode
                ? 'bg-[#1A2436] border-[#4CC2FF] text-white'
                : 'bg-[#0D1016] border-[#262E3D] text-[#9AA7BC] hover:text-white'
            }`}
          >
            <div className="font-medium text-xs">{title}</div>
            <div className="text-[10.5px] text-[#7D8A9E] mt-0.5">{desc}</div>
          </button>
        ))}
      </div>

      {settings.proxyAuth === 'credentials' && (
        <form onSubmit={handleSave} className="space-y-2">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Utente</span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="DOMINIO\utente"
                autoComplete="off"
                className={INPUT_CLASS}
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Password</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={status?.hasPassword ? 'Salvata' : ''}
                autoComplete="off"
                className={INPUT_CLASS}
              />
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={!username.trim() || (!password && !status?.hasPassword)}
              className={BUTTON_CLASS}
            >
              Salva
            </button>
            {status?.hasPassword && (
              <button type="button" onClick={handleForget} className={BUTTON_CLASS}>
                Dimentica
              </button>
            )}
            <span className="text-[11px] text-[#8B98AD]">
              La password è conservata in Gestione credenziali di Windows.
            </span>
          </div>
        </form>
      )}

      <div className="space-y-1.5">
        <label htmlFor="proxy-test-url" className="text-[#9AA7BC] font-medium">
          Prova il collegamento a un sito
        </label>
        <div className="flex gap-2">
          <input
            id="proxy-test-url"
            type="text"
            value={testUrl}
            onChange={(e) => setTestUrl(e.target.value)}
            className={INPUT_CLASS}
          />
          <button
            type="button"
            onClick={handleTest}
            disabled={testing || !testUrl.trim() || !isTauriRuntime()}
            className={BUTTON_CLASS}
          >
            {testing ? 'Provo…' : 'Prova'}
          </button>
        </div>
        {result && (
          <div
            role="status"
            className={`text-[11px] break-words ${result.ok ? 'text-[#4ADE80]' : 'text-[#F87171]'}`}
          >
            {result.message}
          </div>
        )}
      </div>
    </div>
  );
};
