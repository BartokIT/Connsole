import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileUp,
  LogOut,
  Monitor,
  Power,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { CitrixIcaTabState } from '../types';
import {
  CitrixBounds,
  CitrixWorkspaceInfo,
  isTauriRuntime,
  tauriBridge,
} from '../lib/tauriBridge';

interface CitrixIcaTabViewProps {
  tabId: string;
  citrixState: CitrixIcaTabState;
  isVisible: boolean;
  overlayActive: boolean;
  onUpdateState: (patch: Partial<CitrixIcaTabState>, nextTitle?: string) => void;
  onInstallCitrixWorkspace: () => void;
  onNotify: (msg: string) => void;
}

export const CitrixIcaTabView: React.FC<CitrixIcaTabViewProps> = ({
  citrixState,
  isVisible,
  overlayActive,
  onUpdateState,
  onInstallCitrixWorkspace,
  onNotify,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [wsInfo, setWsInfo] = useState<CitrixWorkspaceInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [launching, setLaunching] = useState(false);

  const refreshDetection = useCallback(() => {
    if (!isTauriRuntime()) {
      setWsInfo({
        installed: false,
        installDir: null,
        wficaPath: null,
        ccmSdkPath: null,
        ccmSdkAvailable: false,
        ccmExports: [],
      });
      return;
    }
    setChecking(true);
    tauriBridge
      .citrixDetectWorkspace()
      .then((info) => setWsInfo(info))
      .catch(() => {})
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    refreshDetection();
  }, [refreshDetection]);

  const computeBounds = useCallback((): CitrixBounds | undefined => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const rect = el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    return {
      x: Math.round(rect.left * dpr),
      y: Math.round(rect.top * dpr),
      width: Math.max(100, Math.round(rect.width * dpr)),
      height: Math.max(100, Math.round(rect.height * dpr)),
    };
  }, []);

  // Sincronizza bounds e visibilità dell'HWND Citrix embedded (nasconde se tab inattivo o modale aperta)
  useEffect(() => {
    const sessionId = citrixState.citrixSessionId;
    if (!isTauriRuntime() || !sessionId) return;

    const syncBounds = () => {
      const bounds = computeBounds();
      if (!bounds) return;
      const shouldShow = isVisible && !overlayActive;
      tauriBridge
        .citrixUpdateBounds(sessionId, bounds, shouldShow)
        .then((updated) => {
          if (updated?.ended) {
            tauriBridge.citrixCloseSession(sessionId, false).catch(() => {});
            onUpdateState({
              citrixSessionId: undefined,
              embeddedReady: false,
              status: updated.status,
            });
            onNotify(updated.status);
            return;
          }
          if (
            updated &&
            (updated.embeddedReady !== citrixState.embeddedReady ||
              updated.status !== citrixState.status)
          ) {
            onUpdateState({
              embeddedReady: updated.embeddedReady,
              status: updated.status,
            });
          }
        })
        .catch(() => {});
    };

    syncBounds();
    const el = viewportRef.current;
    const ro = el ? new ResizeObserver(syncBounds) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener('resize', syncBounds);

    // Frequente finché la finestra non è agganciata, poi solo per accorgersi della chiusura
    const pollTimer = window.setInterval(syncBounds, citrixState.embeddedReady ? 2000 : 600);

    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncBounds);
      window.clearInterval(pollTimer);
    };
  }, [
    citrixState.citrixSessionId,
    citrixState.embeddedReady,
    citrixState.status,
    isVisible,
    overlayActive,
    computeBounds,
    onUpdateState,
    onNotify,
  ]);

  const autoLaunchedRef = useRef(false);

  const launchIcaContent = useCallback(
    async (fileName: string, text: string) => {
      if (!isTauriRuntime()) {
        onNotify('L\'avvio di file Citrix .ica è disponibile nel runtime desktop Windows.');
        return;
      }
      if (!text.trim()) {
        onNotify('Il file .ica selezionato è vuoto.');
        return;
      }
      setLaunching(true);
      try {
        if (citrixState.citrixSessionId) {
          await tauriBridge.citrixCloseSession(citrixState.citrixSessionId, false).catch(() => {});
        }
        const bounds = computeBounds();
        const info = await tauriBridge.citrixOpenIca({
          fileName,
          icaContent: text,
          embedInTab: citrixState.embedInTab,
          bounds,
        });
        onUpdateState(
          {
            citrixSessionId: info.id,
            fileName,
            pendingIcaContent: undefined,
            title: info.title,
            address: info.address,
            application: info.application,
            embeddedReady: info.embeddedReady,
            ccmSdkUsed: info.ccmSdkUsed,
            status: info.status,
          },
          info.title,
        );
        onNotify(`Sessione Citrix '${info.title}' avviata (${info.address}).`);
      } catch (err: unknown) {
        onUpdateState({ pendingIcaContent: undefined });
        const msg = err instanceof Error ? err.message : String(err);
        onNotify(`Errore apertura file .ica: ${msg}`);
      } finally {
        setLaunching(false);
      }
    },
    [citrixState.citrixSessionId, citrixState.embedInTab, computeBounds, onNotify, onUpdateState]
  );

  // Auto-avvio quando il tab viene aperto da un file .ica passato via argomento CLI / doppio click
  useEffect(() => {
    if (
      autoLaunchedRef.current ||
      !citrixState.pendingIcaContent ||
      citrixState.citrixSessionId
    ) {
      return;
    }
    autoLaunchedRef.current = true;
    const fileName = citrixState.fileName || 'session.ica';
    const content = citrixState.pendingIcaContent;
    const raf = window.requestAnimationFrame(() => {
      void launchIcaContent(fileName, content);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [citrixState.pendingIcaContent, citrixState.fileName, citrixState.citrixSessionId, launchIcaContent]);

  const launchIcaFile = async (file: File) => {
    const text = await file.text();
    await launchIcaContent(file.name, text);
  };

  const handleCloseSession = async (logoff: boolean) => {
    const sid = citrixState.citrixSessionId;
    if (!sid || !isTauriRuntime()) return;
    try {
      const done = await tauriBridge.citrixCloseSession(sid, logoff);
      const status = !logoff
        ? 'Sessione Citrix disconnessa.'
        : done
          ? 'Logoff Citrix inviato.'
          : 'Logoff non disponibile: sessione solo disconnessa. Per uscire usa Disconnetti utente dentro la sessione.';
      onUpdateState({ citrixSessionId: undefined, embeddedReady: false, status });
      onNotify(status);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify(`Errore chiusura sessione Citrix: ${msg}`);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void launchIcaFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void launchIcaFile(file);
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-[#0A0D12] text-[#E6EDF3]">
      {/* Header Toolbar */}
      <div className="flex items-center justify-between gap-3 px-3.5 py-2 bg-[#121722] border-b border-[#262E3D] text-xs shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Monitor className="w-4 h-4 text-[#4CC2FF] shrink-0" />
          <span className="font-semibold text-white truncate">
            {citrixState.title || 'Citrix ICA Session'}
          </span>
          {citrixState.address && (
            <span className="font-mono text-[11px] text-[#8B98AD] truncate">
              · {citrixState.address}
            </span>
          )}
          {wsInfo && (
            <span
              title={
                wsInfo.ccmSdkAvailable
                  ? `CCMSDK64.dll caricato (${wsInfo.ccmExports.join(', ')})`
                  : wsInfo.installed
                    ? `wfica trovato in ${wsInfo.installDir}`
                    : 'Citrix Workspace App non rilevato su questo PC'
              }
              className={`px-2 py-0.5 rounded text-[10.5px] font-medium border whitespace-nowrap ${
                wsInfo.ccmSdkAvailable
                  ? 'bg-[#12261D] border-[#22C55E]/40 text-[#4ADE80]'
                  : wsInfo.installed
                    ? 'bg-[#162535] border-[#4CC2FF]/40 text-[#7DD3FC]'
                    : 'bg-[#2B1F12] border-[#F59E0B]/45 text-[#FBBF24]'
              }`}
            >
              {wsInfo.ccmSdkAvailable
                ? 'Workspace + CCMSDK64'
                : wsInfo.installed
                  ? 'Citrix Workspace (wfica)'
                  : 'Citrix Workspace non installato'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <label className="inline-flex items-center gap-1.5 px-2 py-1 bg-[#182030] border border-[#2C364A] rounded text-[11px] text-[#C9D4E3] cursor-pointer">
            <input
              type="checkbox"
              checked={citrixState.embedInTab}
              disabled={Boolean(citrixState.citrixSessionId)}
              onChange={(e) => onUpdateState({ embedInTab: e.target.checked })}
              className="accent-[#4CC2FF]"
            />
            <span>Integra nel tab</span>
          </label>

          <input
            ref={fileInputRef}
            type="file"
            accept=".ica"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            disabled={launching}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] font-semibold rounded text-[11px] cursor-pointer disabled:opacity-50"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>Apri .ica</span>
          </button>

          {citrixState.citrixSessionId && (
            <>
              <button
                type="button"
                onClick={() =>
                  tauriBridge.citrixFocusSession(citrixState.citrixSessionId!).catch(() => {})
                }
                title="Porta in primo piano la sessione Citrix"
                className="inline-flex items-center gap-1 px-2 py-1 bg-[#1C222E] hover:bg-[#262F40] border border-[#2D374B] rounded text-[11px] text-[#C9D4E3] cursor-pointer"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Focus</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCloseSession(false)}
                title="Disconnetti sessione Citrix"
                className="inline-flex items-center gap-1 px-2 py-1 bg-[#2A1D15] hover:bg-[#3A271B] border border-[#F59E0B]/40 rounded text-[11px] text-[#FBBF24] cursor-pointer"
              >
                <Power className="w-3 h-3" />
                <span>Disconnetti</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCloseSession(true)}
                title="Logoff sessione Citrix (via CCM SDK se disponibile)"
                className="inline-flex items-center gap-1 px-2 py-1 bg-[#2A1518] hover:bg-[#3A1C21] border border-[#EF4444]/40 rounded text-[11px] text-[#F87171] cursor-pointer"
              >
                <LogOut className="w-3 h-3" />
                <span>Logoff</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={refreshDetection}
            title="Ricontrolla installazione Citrix Workspace / CCMSDK64.dll"
            className="p-1.5 text-[#8B98AD] hover:text-white hover:bg-[#1C222E] rounded cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Main Viewport Area (target for embedded Win32 Citrix HWND) */}
      <div
        ref={viewportRef}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`flex-1 min-h-0 flex items-center justify-center p-6 transition-colors ${
          dragging ? 'bg-[#122234] border-2 border-dashed border-[#4CC2FF]' : 'bg-[#090C11]'
        }`}
      >
        {citrixState.citrixSessionId ? (
          <div className="max-w-md text-center space-y-2.5 text-xs text-[#9AA7BC]">
            <CheckCircle2 className="w-8 h-8 text-[#4ADE80] mx-auto" />
            <div className="text-sm font-semibold text-white">
              {citrixState.title || 'Sessione Citrix attiva'}
            </div>
            <p>{citrixState.status || 'Sessione Citrix in esecuzione.'}</p>
            {overlayActive && citrixState.embedInTab && (
              <p className="text-[11px] text-[#FBBF24]">
                Finestra Citrix temporaneamente nascosta mentre una modale/menu di Connsole è aperto.
              </p>
            )}
          </div>
        ) : (
          <div className="w-full max-w-lg p-6 bg-[#131823] border border-[#262E3D] rounded-lg space-y-4 text-xs">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-md bg-[#182436] text-[#4CC2FF] shrink-0">
                <Monitor className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-white">
                  Apri una sessione Citrix (.ica)
                </h3>
                <p className="text-[#9AA7BC] leading-relaxed">
                  Trascina qui un file <span className="font-mono text-[#E6EDF3]">.ica</span>{' '}
                  scaricato da StoreFront / NetScaler oppure selezionalo dal PC. Connsole
                  usa Citrix Workspace installato sul PC e aggancia la finestra dentro questo tab.
                </p>
              </div>
            </div>

            {wsInfo && !wsInfo.installed && (
              <div className="p-3 bg-[#241B10] border border-[#F59E0B]/45 rounded space-y-2">
                <div className="flex items-center gap-2 text-[#FDE68A] font-medium">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Citrix Workspace App non rilevato su questo PC</span>
                </div>
                <p className="text-[11px] text-[#CBD5E1] leading-relaxed">
                  Per aprire file <span className="font-mono">.ica</span> è necessario Citrix
                  Workspace App (che include <span className="font-mono">wfica32.exe</span> e{' '}
                  <span className="font-mono">CCMSDK64.dll</span>).
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onInstallCitrixWorkspace}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0D1016] font-semibold rounded text-[11px] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Installa Citrix Workspace (winget)</span>
                  </button>
                  <button
                    type="button"
                    onClick={refreshDetection}
                    className="px-2.5 py-1.5 bg-[#1C222E] hover:bg-[#262F40] border border-[#2D374B] text-[#E6EDF3] rounded text-[11px] cursor-pointer"
                  >
                    Ricontrolla
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#222A39]">
              <span className="text-[11px] text-[#7D8A9E]">
                Nota: i file .ica con LogonTicket scadono dopo ~60s dal download.
              </span>
              <button
                type="button"
                disabled={launching}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] font-semibold rounded cursor-pointer shrink-0 disabled:opacity-50"
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>Seleziona file .ica</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
