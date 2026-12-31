import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Globe,
  Monitor,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { AppSettings, CitrixMode, CustomTerminalTheme, ProxyMode } from '../types';
import {
  buildThemeSpecFromCustom,
  TERMINAL_FONT_PRESETS,
  TERMINAL_THEME_LIST,
} from '../data/terminalThemes';
import {
  CitrixWorkspaceInfo,
  isTauriRuntime,
  ProxyStatus,
  tauriBridge,
} from '../lib/tauriBridge';
import { ProxyAccessPanel } from './ProxyAccessPanel';

interface SettingsModalProps {
  open: boolean;
  /** Scheda mostrata all'apertura */
  initialTab: SettingsTab;
  /** Connsole gira in una sessione Citrix/RDSH */
  citrixDetected: boolean;
  settings: AppSettings;
  proxyStatus: ProxyStatus | null;
  customThemes: CustomTerminalTheme[];
  onClose: () => void;
  onChangeSettings: (patch: Partial<AppSettings>) => void;
  onRefreshProxyStatus: () => void;
  onProxyStatus: (status: ProxyStatus) => void;
  onSaveCustomTheme: (theme: CustomTerminalTheme) => void;
  onDeleteCustomTheme: (id: string) => void;
  onNotify?: (msg: string) => void;
}

export type SettingsTab = 'proxy' | 'font' | 'themes' | 'citrix';

const EMPTY_CUSTOM_THEME: Omit<CustomTerminalTheme, 'id'> = {
  name: '',
  description: 'Schema personalizzato',
  background: '#0F172A',
  foreground: '#E2E8F0',
  cursor: '#38BDF8',
  selectionBackground: '#1E3A5F',
  red: '#F87171',
  green: '#4ADE80',
  yellow: '#FBBF24',
  blue: '#60A5FA',
  magenta: '#C084FC',
  cyan: '#22D3EE',
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab,
  citrixDetected,
  settings,
  proxyStatus,
  customThemes,
  onClose,
  onChangeSettings,
  onRefreshProxyStatus,
  onProxyStatus,
  onSaveCustomTheme,
  onDeleteCustomTheme,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('proxy');
  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [themeDraft, setThemeDraft] = useState<Omit<CustomTerminalTheme, 'id'>>(
    EMPTY_CUSTOM_THEME
  );
  const [customFontInput, setCustomFontInput] = useState('');
  const [citrixInfo, setCitrixInfo] = useState<CitrixWorkspaceInfo | null>(null);
  const [checkingCitrix, setCheckingCitrix] = useState(false);
  const [icaRegisterResult, setIcaRegisterResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const refreshCitrixInfo = useCallback(() => {
    if (!isTauriRuntime()) return;
    setCheckingCitrix(true);
    tauriBridge
      .citrixDetectWorkspace()
      .then((info) => setCitrixInfo(info))
      .catch(() => {})
      .finally(() => setCheckingCitrix(false));
  }, []);

  useEffect(() => {
    if (open) setActiveTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (open && activeTab === 'citrix' && !citrixInfo) {
      refreshCitrixInfo();
    }
  }, [open, activeTab, citrixInfo, refreshCitrixInfo]);

  const matchedPreset = useMemo(
    () =>
      TERMINAL_FONT_PRESETS.find((f) => f.cssFamily === settings.terminalFontFamily) ||
      null,
    [settings.terminalFontFamily]
  );

  if (!open) return null;

  const handleStartNewTheme = () => {
    setEditingThemeId(null);
    setThemeDraft({ ...EMPTY_CUSTOM_THEME });
  };

  const handleStartEditTheme = (theme: CustomTerminalTheme) => {
    setEditingThemeId(theme.id);
    setThemeDraft({
      name: theme.name,
      description: theme.description || 'Schema personalizzato',
      background: theme.background,
      foreground: theme.foreground,
      cursor: theme.cursor,
      selectionBackground: theme.selectionBackground,
      red: theme.red,
      green: theme.green,
      yellow: theme.yellow,
      blue: theme.blue,
      magenta: theme.magenta,
      cyan: theme.cyan,
    });
  };

  const handleSaveThemeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!themeDraft.name.trim()) return;
    const saved: CustomTerminalTheme = {
      id: editingThemeId || `custom-${Date.now()}`,
      ...themeDraft,
      name: themeDraft.name.trim(),
    };
    onSaveCustomTheme(saved);
    setEditingThemeId(null);
    setThemeDraft({ ...EMPTY_CUSTOM_THEME });
  };

  const previewSpec = buildThemeSpecFromCustom({
    id: 'preview',
    ...themeDraft,
    name: themeDraft.name || 'Anteprima',
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88vh] flex flex-col bg-[#151922] border border-[#2D374B] rounded-lg shadow-2xl overflow-hidden text-xs text-[#E6EDF3]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-[#121722] border-b border-[#262E3D] shrink-0">
          <h2 className="text-base font-semibold text-white">Impostazioni Connsole</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi impostazioni"
            className="p-1 text-[#8B98AD] hover:text-white rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-5 py-2 bg-[#0F131C] border-b border-[#262E3D] shrink-0">
          {(
            [
              ['proxy', 'Proxy & Rete', Globe],
              ['font', 'Font & Terminale', Type],
              ['themes', 'Schemi Colori', Palette],
              ['citrix', 'Citrix', Monitor],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs cursor-pointer transition-colors ${
                activeTab === id
                  ? 'bg-[#1D2535] text-white font-semibold border border-[#4CC2FF]/55'
                  : 'text-[#9AA7BC] hover:text-white border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5 text-[#4CC2FF]" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {activeTab === 'proxy' && (
            <div className="space-y-4">
              <div className="p-3.5 bg-[#11151D] border border-[#262E3D] rounded space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Modalità Proxy per Terminali Locali &amp; Installazione Agenti AI
                    </div>
                    <p className="text-[11px] text-[#8B98AD] mt-0.5">
                      Propaga automaticamente <span className="font-mono">HTTP_PROXY</span>,{' '}
                      <span className="font-mono">HTTPS_PROXY</span>,{' '}
                      <span className="font-mono">NO_PROXY</span> e le variabili{' '}
                      <span className="font-mono">npm</span> a <span className="font-mono">curl.exe</span>,{' '}
                      <span className="font-mono">npm</span> e shell locali.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1">
                  {(
                    [
                      ['system', 'Proxy di sistema Windows', 'Indirizzo o script (PAC) di Windows'],
                      ['manual', 'Proxy manuale', 'Specifica URL personalizzato'],
                      ['none', 'Nessun proxy', 'Connessione diretta'],
                    ] as [ProxyMode, string, string][]
                  ).map(([mode, title, desc]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onChangeSettings({ proxyMode: mode })}
                      className={`p-2.5 rounded border text-left cursor-pointer transition-colors ${
                        settings.proxyMode === mode
                          ? 'bg-[#1A2436] border-[#4CC2FF] text-white'
                          : 'bg-[#0D1016] border-[#262E3D] text-[#9AA7BC] hover:text-white'
                      }`}
                    >
                      <div className="font-medium text-xs">{title}</div>
                      <div className="text-[10.5px] text-[#7D8A9E] mt-0.5">{desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {settings.proxyMode === 'system' && (
                <div className="p-3.5 bg-[#11151D] border border-[#262E3D] rounded space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#C9D4E3]">
                      Proxy di sistema rilevato
                    </span>
                    <button
                      type="button"
                      onClick={onRefreshProxyStatus}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-[#1C222E] hover:bg-[#252E40] border border-[#2D374B] rounded text-[11px] text-[#C9D4E3] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Ricontrolla</span>
                    </button>
                  </div>
                  {proxyStatus?.active ? (
                    <div className="p-2.5 bg-[#0A0D12] border border-[#22C55E]/35 rounded font-mono text-[11px] space-y-1 break-all">
                      <div className="text-[#4ADE80]">Attivo ({proxyStatus.source})</div>
                      {proxyStatus.pacUrl && <div>Script = {proxyStatus.pacUrl}</div>}
                      {proxyStatus.httpProxy && <div>HTTP   = {proxyStatus.httpProxy}</div>}
                      {proxyStatus.httpsProxy && <div>HTTPS  = {proxyStatus.httpsProxy}</div>}
                      {proxyStatus.bypass && <div>Eccezioni = {proxyStatus.bypass}</div>}
                    </div>
                  ) : (
                    <div className="p-2.5 bg-[#0A0D12] border border-[#262E3D] rounded text-[11px] text-[#8B98AD]">
                      Nessun proxy di sistema attivo rilevato.
                    </div>
                  )}
                </div>
              )}

              {settings.proxyMode === 'manual' && (
                <div className="p-3.5 bg-[#11151D] border border-[#262E3D] rounded space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1.5">
                      <span className="text-[#9AA7BC] font-medium">HTTP Proxy</span>
                      <input
                        type="text"
                        value={settings.manualHttpProxy}
                        onChange={(e) =>
                          onChangeSettings({ manualHttpProxy: e.target.value })
                        }
                        placeholder="http://proxy.azienda.local:8080"
                        className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono"
                      />
                    </label>
                    <label className="space-y-1.5">
                      <span className="text-[#9AA7BC] font-medium">HTTPS Proxy</span>
                      <input
                        type="text"
                        value={settings.manualHttpsProxy}
                        onChange={(e) =>
                          onChangeSettings({ manualHttpsProxy: e.target.value })
                        }
                        placeholder="http://proxy.azienda.local:8080"
                        className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1.5">
                    <span className="text-[#9AA7BC] font-medium">
                      Eccezioni (NO_PROXY, separati da virgola)
                    </span>
                    <input
                      type="text"
                      value={settings.manualNoProxy}
                      onChange={(e) =>
                        onChangeSettings({ manualNoProxy: e.target.value })
                      }
                      placeholder="localhost,127.0.0.1,.azienda.local"
                      className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono"
                    />
                  </label>
                </div>
              )}

              {settings.proxyMode !== 'none' && (
                <ProxyAccessPanel
                  settings={settings}
                  status={proxyStatus}
                  onChangeSettings={onChangeSettings}
                  onStatus={onProxyStatus}
                />
              )}
            </div>
          )}

          {activeTab === 'font' && (
            <div className="space-y-4">
              <div className="p-3.5 bg-[#11151D] border border-[#262E3D] rounded space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1.5">
                    <span className="text-[#9AA7BC] font-medium">Famiglia font terminale</span>
                    <select
                      value={matchedPreset ? matchedPreset.cssFamily : '__custom__'}
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') {
                          onChangeSettings({ terminalFontFamily: e.target.value });
                        }
                      }}
                      className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
                    >
                      {TERMINAL_FONT_PRESETS.map((f) => (
                        <option key={f.id} value={f.cssFamily}>
                          {f.label}
                        </option>
                      ))}
                      {!matchedPreset && (
                        <option value="__custom__">
                          Personalizzato ({settings.terminalFontFamily})
                        </option>
                      )}
                    </select>
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1.5">
                      <span className="text-[#9AA7BC] font-medium">
                        Dimensione ({settings.terminalFontSize}px)
                      </span>
                      <input
                        type="range"
                        min={11}
                        max={20}
                        step={1}
                        value={settings.terminalFontSize}
                        onChange={(e) =>
                          onChangeSettings({ terminalFontSize: Number(e.target.value) })
                        }
                        className="w-full accent-[#4CC2FF] mt-2"
                      />
                    </label>
                    <label className="space-y-1.5">
                      <span className="text-[#9AA7BC] font-medium">
                        Interlinea ({settings.terminalLineHeight.toFixed(2)})
                      </span>
                      <input
                        type="range"
                        min={1.15}
                        max={1.6}
                        step={0.05}
                        value={settings.terminalLineHeight}
                        onChange={(e) =>
                          onChangeSettings({ terminalLineHeight: Number(e.target.value) })
                        }
                        className="w-full accent-[#4CC2FF] mt-2"
                      />
                    </label>
                  </div>
                </div>

                <div className="flex items-end gap-2">
                  <label className="flex-1 space-y-1.5">
                    <span className="text-[#9AA7BC] font-medium">
                      Oppure inserisci un font installato su Windows
                    </span>
                    <input
                      type="text"
                      value={customFontInput}
                      onChange={(e) => setCustomFontInput(e.target.value)}
                      placeholder='es. "MesloLGS NF", "Source Code Pro", "IBM Plex Mono"'
                      className="w-full px-3 py-1.5 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = customFontInput.trim();
                      if (!trimmed) return;
                      const normalized = trimmed.includes(',')
                        ? trimmed
                        : `"${trimmed.replace(/"/g, '')}", Consolas, monospace`;
                      onChangeSettings({ terminalFontFamily: normalized });
                      setCustomFontInput('');
                    }}
                    className="px-3 py-1.5 bg-[#1C222E] hover:bg-[#262F40] border border-[#2D374B] text-[#E6EDF3] rounded cursor-pointer"
                  >
                    Applica font
                  </button>
                </div>
              </div>

              {/* Live Font Preview */}
              <div className="p-4 bg-[#0A0D12] border border-[#262E3D] rounded space-y-1">
                <div className="text-[10.5px] text-[#7D8A9E] mb-2">
                  Anteprima live ({settings.terminalFontFamily})
                </div>
                <div
                  style={{
                    fontFamily: settings.terminalFontFamily,
                    fontSize: `${settings.terminalFontSize}px`,
                    lineHeight: settings.terminalLineHeight,
                  }}
                >
                  <div>
                    <span className="text-[#4CC2FF]">deploy@prod-api-01</span>:
                    <span className="text-[#4ADE80]">/etc/nginx</span>$ ls -la
                  </div>
                  <div className="text-[#D8E1EB]">
                    -rw-r--r-- 1 root root 4096 Dec 23 11:42 nginx.conf
                  </div>
                  <div className="text-[#FBBF24]">
                    0O 1lI | =&gt; != === -&gt; [0..9] &#123;truecolor&#125;
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'themes' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Left: Existing built-in + custom themes */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">
                    Schemi personalizzati ({customThemes.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleStartNewTheme}
                    className="inline-flex items-center gap-1 text-[#4CC2FF] hover:text-[#70D0FF] font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Nuovo schema</span>
                  </button>
                </div>

                {customThemes.length === 0 ? (
                  <div className="p-3 bg-[#11151D] border border-[#262E3D] rounded text-[11px] text-[#8B98AD]">
                    Nessuno schema personalizzato creato. Usa il modulo a destra per crearne uno: apparirà subito nelle impostazioni di cartelle e sessioni.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {customThemes.map((ct) => (
                      <div
                        key={ct.id}
                        className="flex items-center justify-between gap-2 p-2.5 bg-[#11151D] border border-[#262E3D] rounded"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="flex items-center gap-0.5 shrink-0">
                            {[ct.background, ct.cursor, ct.green].map((hex, i) => (
                              <span
                                key={i}
                                className="w-3 h-3 rounded-xs border border-white/15"
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                          </span>
                          <span className="font-medium text-[#E6EDF3] truncate">
                            {ct.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleStartEditTheme(ct)}
                            title="Modifica schema"
                            className="p-1 text-[#8B98AD] hover:text-white cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteCustomTheme(ct.id)}
                            title="Elimina schema"
                            className="p-1 text-[#8B98AD] hover:text-[#F87171] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-2 border-t border-[#222A39] space-y-1.5">
                  <span className="text-[11px] font-medium text-[#8B98AD]">
                    Schemi predefiniti ({TERMINAL_THEME_LIST.length})
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {TERMINAL_THEME_LIST.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center gap-1.5 px-2 py-1.5 bg-[#0D1016] border border-[#232B3A] rounded text-[11px] text-[#C9D4E3]"
                      >
                        <span className="flex items-center gap-0.5 shrink-0">
                          {t.swatchClasses.map((cls, i) => (
                            <span
                              key={i}
                              className={`w-2.5 h-2.5 rounded-xs ${cls}`}
                            />
                          ))}
                        </span>
                        <span className="truncate">{t.name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right: Create / Edit custom color scheme */}
              <form
                onSubmit={handleSaveThemeSubmit}
                className="p-3.5 bg-[#11151D] border border-[#262E3D] rounded space-y-3"
              >
                <div className="font-semibold text-white">
                  {editingThemeId ? 'Modifica schema colori' : 'Crea nuovo schema colori'}
                </div>

                <label className="block space-y-1">
                  <span className="text-[#9AA7BC] font-medium">Nome schema</span>
                  <input
                    type="text"
                    required
                    value={themeDraft.name}
                    onChange={(e) =>
                      setThemeDraft((prev) => ({ ...prev, name: e.target.value }))
                    }
                    placeholder="es. Matrix Verde, Azienda Prod..."
                    className="w-full px-2.5 py-1.5 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['background', 'Sfondo'],
                      ['foreground', 'Testo'],
                      ['cursor', 'Cursore'],
                      ['selectionBackground', 'Selezione'],
                      ['green', 'Verde (OK)'],
                      ['cyan', 'Ciano (Info)'],
                      ['yellow', 'Giallo (Warn)'],
                      ['red', 'Rosso (Err)'],
                      ['blue', 'Blu'],
                      ['magenta', 'Magenta'],
                    ] as [keyof Omit<CustomTerminalTheme, 'id' | 'name' | 'description'>, string][]
                  ).map(([field, label]) => (
                    <label
                      key={field}
                      className="flex items-center justify-between gap-2 px-2 py-1 bg-[#0D1016] border border-[#262E3D] rounded"
                    >
                      <span className="text-[11px] text-[#C9D4E3]">{label}</span>
                      <span className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-[#7D8A9E]">
                          {themeDraft[field]}
                        </span>
                        <input
                          type="color"
                          value={themeDraft[field]}
                          onChange={(e) =>
                            setThemeDraft((prev) => ({
                              ...prev,
                              [field]: e.target.value,
                            }))
                          }
                          className="w-5 h-5 bg-transparent border-0 p-0 cursor-pointer"
                        />
                      </span>
                    </label>
                  ))}
                </div>

                {/* Live Terminal Theme Preview */}
                <div
                  className="p-2.5 rounded border border-white/10 font-mono text-[11px] space-y-0.5"
                  style={{
                    backgroundColor: previewSpec.xtermTheme.background,
                    color: previewSpec.xtermTheme.foreground,
                  }}
                >
                  <div>
                    <span style={{ color: previewSpec.xtermTheme.cursor }}>user@host</span>:
                    <span style={{ color: previewSpec.xtermTheme.green }}>~/app</span>$ git status
                  </div>
                  <div style={{ color: previewSpec.xtermTheme.cyan }}>
                    On branch main (up to date)
                  </div>
                  <div style={{ color: previewSpec.xtermTheme.yellow }}>
                    WARN: 1 file modified
                  </div>
                  <div style={{ color: previewSpec.xtermTheme.red }}>
                    ERR: sample error output
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  {editingThemeId && (
                    <button
                      type="button"
                      onClick={handleStartNewTheme}
                      className="px-3 py-1.5 text-[#9AA7BC] hover:text-white rounded cursor-pointer"
                    >
                      Annulla
                    </button>
                  )}
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] font-semibold rounded cursor-pointer"
                  >
                    {editingThemeId ? 'Salva modifiche' : 'Salva schema'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {activeTab === 'citrix' && (
            <div className="space-y-4">
              <div className="p-3.5 bg-[#11151D] border border-[#262E3D] rounded space-y-2.5">
                <div>
                  <div className="text-xs font-semibold text-white">Modalità Citrix / RDSH</div>
                  <p className="text-[11px] text-[#8B98AD] mt-0.5 leading-relaxed">
                    Vale per tutta l&apos;app: disegno del terminale senza GPU, niente animazioni,
                    porte dei tunnel alternative se occupate da altri utenti, download SFTP sul
                    disco del client Citrix. Il server MCP locale viene spento.
                  </p>
                </div>
                <div role="radiogroup" aria-label="Modalità Citrix" className="grid grid-cols-3 gap-2 pt-1">
                  {(
                    [
                      ['auto', 'Automatica', 'Attiva solo nelle sessioni Citrix/RDSH'],
                      ['on', 'Sempre attiva', 'Anche su un PC normale'],
                      ['off', 'Disattivata', 'Anche in sessione Citrix/RDSH'],
                    ] as [CitrixMode, string, string][]
                  ).map(([mode, title, desc]) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={settings.citrixMode === mode}
                      onClick={() => onChangeSettings({ citrixMode: mode })}
                      className={`p-2.5 rounded border text-left cursor-pointer transition-colors ${
                        settings.citrixMode === mode
                          ? 'bg-[#1A2436] border-[#4CC2FF] text-white'
                          : 'bg-[#0D1016] border-[#262E3D] text-[#9AA7BC] hover:text-white'
                      }`}
                    >
                      <div className="font-medium text-xs">{title}</div>
                      <div className="text-[10.5px] text-[#7D8A9E] mt-0.5">{desc}</div>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#8B98AD]">
                  {citrixDetected
                    ? 'Questa è una sessione Citrix/RDSH: il server MCP resta spento anche con la modalità disattivata.'
                    : 'Questa non è una sessione Citrix/RDSH.'}
                </p>
              </div>

              <div className="p-4 bg-[#11151D] border border-[#262E3D] rounded space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Associazione file .ica in Esplora File di Windows
                    </div>
                    <p className="text-[11px] text-[#8B98AD] mt-0.5 leading-relaxed">
                      Registra Connsole nel menu <span className="font-mono text-[#E6EDF3]">&quot;Apri con&quot;</span> di
                      Esplora File per i file <span className="font-mono text-[#E6EDF3]">.ica</span>.
                      La registrazione avviene solo nel profilo utente corrente (
                      <span className="font-mono">HKCU\Software\Classes</span>), senza diritti di
                      amministratore.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isTauriRuntime()) {
                        setIcaRegisterResult({
                          ok: false,
                          message: 'Disponibile solo nella build desktop Windows.',
                        });
                        return;
                      }
                      tauriBridge
                        .registerIcaFileAssociation()
                        .then((exePath) => {
                          const msg = `Connsole registrata in Esplora File ("Apri con" .ica): ${exePath}`;
                          setIcaRegisterResult({ ok: true, message: msg });
                          onNotify?.(
                            'Connsole registrata in Esplora File ("Apri con") per i file .ica.'
                          );
                        })
                        .catch((err: unknown) => {
                          const msg = err instanceof Error ? err.message : String(err);
                          setIcaRegisterResult({ ok: false, message: msg });
                          onNotify?.(`Errore registrazione .ica: ${msg}`);
                        });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] font-semibold rounded text-xs cursor-pointer"
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span>Registra in Esplora File (&quot;Apri con&quot; .ica)</span>
                  </button>
                </div>

                {icaRegisterResult && (
                  <div
                    className={`flex items-start gap-2 p-2.5 rounded border text-[11px] ${
                      icaRegisterResult.ok
                        ? 'bg-[#10241A] border-[#22C55E]/40 text-[#86EFAC]'
                        : 'bg-[#261619] border-[#EF4444]/40 text-[#FCA5A5]'
                    }`}
                  >
                    {icaRegisterResult.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    ) : (
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    )}
                    <span className="break-all">{icaRegisterResult.message}</span>
                  </div>
                )}
              </div>

              <div className="p-4 bg-[#11151D] border border-[#262E3D] rounded space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">
                    Stato Citrix Workspace App
                  </span>
                  <button
                    type="button"
                    onClick={refreshCitrixInfo}
                    className="inline-flex items-center gap-1 px-2 py-1 bg-[#1C222E] hover:bg-[#252E40] border border-[#2D374B] rounded text-[11px] text-[#C9D4E3] cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${checkingCitrix ? 'animate-spin' : ''}`} />
                    <span>Ricontrolla</span>
                  </button>
                </div>

                {!isTauriRuntime() ? (
                  <div className="text-[11px] text-[#8B98AD]">
                    Rilevamento disponibile nella build desktop Windows.
                  </div>
                ) : citrixInfo ? (
                  <div className="p-2.5 bg-[#0A0D12] border border-[#262E3D] rounded font-mono text-[11px] space-y-1">
                    <div
                      className={
                        citrixInfo.installed ? 'text-[#4ADE80]' : 'text-[#FBBF24]'
                      }
                    >
                      {citrixInfo.installed
                        ? `Rilevato (${citrixInfo.installDir || 'OK'})`
                        : 'Citrix Workspace App non rilevato su questo PC'}
                    </div>
                    {citrixInfo.wficaPath && (
                      <div className="text-[#CBD5E1] break-all">
                        Engine: {citrixInfo.wficaPath}
                      </div>
                    )}
                    {citrixInfo.ccmSdkPath && (
                      <div className="text-[#CBD5E1] break-all">
                        CCM SDK: {citrixInfo.ccmSdkPath} (
                        {citrixInfo.ccmSdkAvailable ? 'attivo' : 'non disponibile'})
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-[11px] text-[#8B98AD]">Controllo in corso…</div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-5 py-3 bg-[#121722] border-t border-[#262E3D] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-[#1C222E] hover:bg-[#262F40] border border-[#2D374B] text-[#E6EDF3] font-medium rounded cursor-pointer"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
};
