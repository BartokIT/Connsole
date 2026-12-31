import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  RotateCw,
  Search,
  Square,
} from 'lucide-react';
import {
  SessionProfile,
  SshTunnel,
  TerminalPane,
  VirtualFileNode,
} from '../types';
import {
  TERMINAL_THEMES,
  TerminalThemeSpec,
} from '../data/terminalThemes';
import { isTauriRuntime, ProxySettings } from '../lib/tauriBridge';
import { findNodeByPath } from '../utils/shellEngine';
import { XtermCanvas, XtermCanvasHandle } from './XtermCanvas';

interface TerminalPaneViewProps {
  pane: TerminalPane;
  session: SessionProfile;
  bastionSession?: SessionProfile | null;
  bastionSourceLabel?: string;
  themeSpec?: TerminalThemeSpec;
  /** Colore identificativo della sessione, usato per il bordo del pannello attivo */
  accentColor: string;
  /** Il pannello tocca la barra dei tab: il bordo superiore è la linea della barra stessa */
  joinedToTab?: boolean;
  themeSourceLabel?: string;
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  proxySettings?: ProxySettings | null;
  autoTunnel?: SshTunnel | null;
  autoTunnelSourceLabel?: string;
  hostFs?: VirtualFileNode;
  isActive: boolean;
  multiExecEnabled: boolean;
  citrixRdshMode: boolean;
  allowOsc52Clipboard?: boolean;
  onFocus: () => void;
  onRunCommand: (command: string) => void;
  onCwdChange?: (newCwd: string) => void;
  onPtyReady?: (ptyId: string | null) => void;
  onExitTui: () => void;
  onToggleMultiExecTarget: () => void;
  onNotify: (msg: string) => void;
}

const QUICK_COMMANDS = [
  'help',
  'ls -la',
  'cd /etc/nginx',
  'cat nginx.conf',
  'docker ps',
  'tmux',
  'textual-demo',
  'clear',
];

function TmuxInteractiveScreen({
  session,
  citrixRdshMode,
  onDetach,
  onNotify,
}: {
  session: SessionProfile;
  citrixRdshMode: boolean;
  onDetach: () => void;
  onNotify: (msg: string) => void;
}) {
  const [activeWin, setActiveWin] = useState<0 | 1 | 2>(0);
  const [activeSubPane, setActiveSubPane] = useState<0 | 1>(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onDetach();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDetach]);

  return (
    <div className="flex flex-col h-full bg-terminal font-mono text-xs text-fg select-text">
      <div className="flex items-center justify-between px-3 py-1.5 bg-surface border-b border-hairline text-[11px] text-muted">
        <div className="flex items-center gap-2 truncate">
          <span className="text-success font-semibold">tmux 3.4</span>
          <span aria-hidden="true">·</span>
          <span>Alternate Screen (1049h)</span>
          <span aria-hidden="true">·</span>
          <span>Mouse SGR 1006</span>
          <span aria-hidden="true">·</span>
          <span>{citrixRdshMode ? 'Canvas 30fps (HDX)' : 'WebGL 60fps'}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(`tmux attach -t ops@${session.name}`).catch(() => {});
              onNotify('Testo copiato via sequenza OSC 52 negli appunti Windows.');
            }}
            className="px-2 py-0.5 text-[11px] text-soft hover:text-strong bg-elevated border border-line rounded whitespace-nowrap"
          >
            Test OSC 52
          </button>
          <button
            type="button"
            onClick={onDetach}
            className="px-2 py-0.5 text-[11px] text-on-accent bg-accent hover:bg-accent-strong font-semibold rounded whitespace-nowrap"
          >
            Detach (Esc)
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden">
        {activeWin === 0 && (
          <div className="grid grid-cols-2 h-full divide-x divide-line">
            <div
              onClick={() => setActiveSubPane(0)}
              className={`p-3 overflow-auto cursor-pointer ${
                activeSubPane === 0 ? 'bg-terminal' : 'bg-terminal'
              }`}
            >
              <div className="text-accent mb-1">
                {session.username}@{session.name}:~$ git status
              </div>
              <div className="text-success">On branch main</div>
              <div className="text-muted mb-3">
                Your branch is up to date with &apos;origin/main&apos;.
              </div>
              <div className="text-accent mb-1">
                {session.username}@{session.name}:~$ echo $TERM &amp;&amp; echo $COLORTERM
              </div>
              <div>tmux-256color</div>
              <div className="text-success mb-3">truecolor</div>
              <div className="text-subtle">
                # Click su un pannello o sulla barra tmux in basso per testare il mouse SGR 1006.
              </div>
            </div>

            <div
              onClick={() => setActiveSubPane(1)}
              className={`p-3 overflow-auto cursor-pointer ${
                activeSubPane === 1 ? 'bg-terminal' : 'bg-terminal'
              }`}
            >
              <div className="text-accent mb-1">
                {session.username}@{session.name}:~$ tail -f /var/log/nginx-error.log
              </div>
              <div className="text-muted">
                2026/12/21 05:12:08 [notice] worker process 1482 ready
              </div>
              <div className="text-warning">
                2026/12/21 05:18:44 [warn] upstream response buffered to temp file
              </div>
              <div className="text-success">
                2026/12/21 05:24:11 [notice] TLS 1.3 handshake 4.2ms p95
              </div>
              <div className="text-muted">
                2026/12/21 05:31:02 [notice] healthcheck /healthz 200 OK
              </div>
            </div>
          </div>
        )}

        {activeWin === 1 && (
          <div className="p-3 h-full overflow-auto space-y-1">
            <div className="text-accent">journalctl -u core-api.service -n 8 --no-pager</div>
            <div className="text-muted">Dec 21 05:14:02 {session.name} core-api[2904]: listening on 127.0.0.1:8080</div>
            <div className="text-success">Dec 21 05:16:19 {session.name} core-api[2904]: postgres pool warm (16/32 conns)</div>
            <div className="text-fg">Dec 21 05:22:41 {session.name} core-api[2904]: GET /v2/deployments 200 11ms</div>
            <div className="text-fg">Dec 21 05:29:03 {session.name} core-api[2904]: POST /v2/sync-keys 201 19ms</div>
          </div>
        )}

        {activeWin === 2 && (
          <div className="p-3 h-full overflow-auto space-y-2">
            <div className="text-success">
              CPU [||||||||          28.4%]    Mem [|||||||||||       4.82G/16.0G]    Tasks: 94, 1 running
            </div>
            <div className="grid grid-cols-5 text-muted border-b border-hairline pb-1">
              <span>PID</span>
              <span>USER</span>
              <span className="text-right">CPU%</span>
              <span className="text-right">MEM%</span>
              <span className="pl-4">COMMAND</span>
            </div>
            {[
              ['2904', 'deploy', '1.4', '2.1', '/usr/local/bin/core-api'],
              ['3110', 'postgres', '0.6', '4.8', 'postgres: main writer'],
              ['1482', 'root', '0.2', '0.4', 'nginx: worker process'],
              ['8841', session.username, '0.1', '0.2', 'tmux attach -t ops'],
            ].map((row) => (
              <div key={row[0]} className="grid grid-cols-5 tabular-nums">
                <span className="text-accent">{row[0]}</span>
                <span>{row[1]}</span>
                <span className="text-right">{row[2]}</span>
                <span className="text-right">{row[3]}</span>
                <span className="pl-4 truncate">{row[4]}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Authentic tmux bottom green status bar (clickable windows!) */}
      <div className="flex items-center justify-between px-2 py-1 bg-[#16A34A] text-on-accent font-semibold text-[11px] shrink-0">
        <div className="flex items-center gap-1">
          <span className="px-1.5 bg-success-soft text-success rounded-xs">[ops]</span>
          {([
            [0, '0:zsh*'],
            [1, '1:logs-'],
            [2, '2:htop'],
          ] as const).map(([idx, label]) => (
            <button
              key={idx}
              type="button"
              onClick={() => setActiveWin(idx)}
              className={`px-2 py-0.5 rounded-xs cursor-pointer ${
                activeWin === idx
                  ? 'bg-success-soft text-strong'
                  : 'hover:bg-[#15803D] text-on-accent'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="hidden sm:flex items-center gap-3 tabular-nums">
          <span>&quot;{session.name}&quot;</span>
          <span>05:32 21-Dec-26</span>
        </div>
      </div>
    </div>
  );
}

function TextualInteractiveScreen({
  session,
  citrixRdshMode,
  onQuit,
  onNotify,
}: {
  session: SessionProfile;
  citrixRdshMode: boolean;
  onQuit: () => void;
  onNotify: (msg: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<'services' | 'logs' | 'pty'>('services');
  const [filterText, setFilterText] = useState('');
  const [services, setServices] = useState([
    { id: 'svc-api', name: 'core-api', port: 8080, state: 'Attivo', latency: '4.1 ms', restarts: 0 },
    { id: 'svc-pg', name: 'postgresql-16', port: 5432, state: 'Attivo', latency: '1.8 ms', restarts: 0 },
    { id: 'svc-redis', name: 'redis-cache', port: 6379, state: 'Attivo', latency: '0.6 ms', restarts: 1 },
    { id: 'svc-worker', name: 'queue-worker', port: 9091, state: 'Avviso', latency: '18.4 ms', restarts: 3 },
  ]);
  const [selectedId, setSelectedId] = useState('svc-api');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onQuit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onQuit]);

  const filteredServices = services.filter((s) =>
    s.name.toLowerCase().includes(filterText.toLowerCase())
  );

  const handleRestartSelected = () => {
    setServices((prev) =>
      prev.map((svc) =>
        svc.id === selectedId
          ? { ...svc, state: 'Attivo', latency: '2.3 ms', restarts: svc.restarts + 1 }
          : svc
      )
    );
    const target = services.find((s) => s.id === selectedId);
    if (target) {
      onNotify(`Textual TUI: servizio '${target.name}' riavviato su ${session.name}.`);
    }
  };

  return (
    <div className="flex flex-col h-full bg-canvas font-mono text-xs text-fg">
      {/* Textual Header Widget */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#1D4ED8] text-white shrink-0">
        <div className="flex items-center gap-2 truncate">
          <span className="font-semibold">Cluster Inspector</span>
          <span className="text-accent">· Python Textual 1.0 · {session.name}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0 text-[11px]">
          <span className="text-accent">TrueColor 24-bit</span>
          <button
            type="button"
            onClick={onQuit}
            className="px-2 py-0.5 bg-surface hover:bg-hover text-strong rounded-xs cursor-pointer"
          >
            Esci (Esc)
          </button>
        </div>
      </div>

      {/* Textual TabbedContent Bar */}
      <div className="flex items-center gap-1 px-3 pt-2 bg-elevated border-b border-line shrink-0">
        {([
          ['services', '1. Servizi (DataTable)'],
          ['logs', '2. Stream Log'],
          ['pty', '3. Diagnostica PTY/SGR'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`px-3 py-1.5 text-[11px] border-t border-x rounded-t-xs cursor-pointer whitespace-nowrap ${
              activeTab === key
                ? 'bg-canvas border-accent text-info font-semibold'
                : 'bg-hover border-line text-muted hover:text-strong'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Textual Main Body */}
      <div className="flex-1 min-h-0 overflow-auto p-3">
        {activeTab === 'services' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filtra DataTable Textual (es. api, worker)..."
                className="w-64 px-2.5 py-1 bg-elevated border border-line text-fg placeholder-faint rounded-xs text-xs"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRestartSelected}
                  className="px-3 py-1 bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold rounded-xs cursor-pointer whitespace-nowrap"
                >
                  Riavvia selezionato
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const selected = services.find((s) => s.id === selectedId);
                    navigator.clipboard
                      ?.writeText(JSON.stringify(selected, null, 2))
                      .catch(() => {});
                    onNotify('Stato servizio copiato negli appunti via OSC 52.');
                  }}
                  className="px-3 py-1 bg-hover hover:bg-selected border border-line text-fg rounded-xs cursor-pointer whitespace-nowrap"
                >
                  Copia OSC 52
                </button>
              </div>
            </div>

            <div className="border border-line bg-surface">
              <div className="grid grid-cols-5 px-3 py-1.5 bg-hover text-accent border-b border-line">
                <span>Servizio</span>
                <span className="text-right">Porta</span>
                <span className="pl-4">Stato</span>
                <span className="text-right">Latenza</span>
                <span className="text-right">Riavvii</span>
              </div>
              {filteredServices.map((svc) => (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => setSelectedId(svc.id)}
                  className={`w-full grid grid-cols-5 px-3 py-1.5 text-left tabular-nums cursor-pointer border-b border-hairline last:border-b-0 ${
                    selectedId === svc.id
                      ? 'bg-selected text-strong'
                      : 'hover:bg-elevated text-soft'
                  }`}
                >
                  <span className="font-medium">{svc.name}</span>
                  <span className="text-right text-info">{svc.port}</span>
                  <span
                    className={`pl-4 ${
                      svc.state === 'Attivo' ? 'text-success' : 'text-warning'
                    }`}
                  >
                    {svc.state}
                  </span>
                  <span className="text-right">{svc.latency}</span>
                  <span className="text-right">{svc.restarts}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'logs' && (
          <div className="border border-line bg-canvas p-3 space-y-1">
            <div className="text-info">[Textual RichLog Widget · DEC Mode 2026 Synchronized Output]</div>
            <div className="text-success">05:30:11 INFO  core-api      HTTP/2 connection pool ready</div>
            <div className="text-soft">05:30:14 INFO  postgresql-16 checkpoint complete (0.14s)</div>
            <div className="text-warning">05:30:22 WARN  queue-worker  retry batch #412 (backoff 200ms)</div>
            <div className="text-success">05:30:25 INFO  queue-worker  batch #412 processed in 18.4ms</div>
          </div>
        )}

        {activeTab === 'pty' && (
          <div className="border border-line bg-surface p-3 space-y-1.5">
            <div className="text-info font-semibold">Parametri negoziati da Connsole (russh)</div>
            <div>TERM = {session.termType}</div>
            <div>COLORTERM = {session.trueColor ? 'truecolor (24-bit RGB)' : '256color'}</div>
            <div>Mouse Tracking = SGR 1006 + Any-Event 1003 + Focus 1004</div>
            <div>Renderer attivo = {citrixRdshMode ? 'Canvas/DOM 30fps (Profilo Citrix/RDSH)' : 'xterm-addon-webgl 60fps'}</div>
            <div>SFTP Follow Folder = In pausa automatica (Alternate Screen 1049h attivo)</div>
          </div>
        )}
      </div>

      {/* Textual Footer Keybindings Bar */}
      <div className="flex items-center justify-between px-3 py-1 bg-hover border-t border-line text-[11px] text-muted shrink-0">
        <div className="flex items-center gap-4">
          <span><strong className="text-info">Click</strong> Seleziona widget</span>
          <span><strong className="text-info">Esc</strong> Esci da Textual</span>
          <span><strong className="text-info">Shift+Drag</strong> Selezione testo locale</span>
        </div>
        <span>DEC 2026</span>
      </div>
    </div>
  );
}

export const TerminalPaneView: React.FC<TerminalPaneViewProps> = ({
  pane,
  session,
  bastionSession,
  bastionSourceLabel,
  themeSpec = TERMINAL_THEMES['windows-dark'],
  accentColor,
  joinedToTab = false,
  themeSourceLabel,
  fontFamily,
  fontSize,
  lineHeight,
  proxySettings,
  autoTunnel,
  autoTunnelSourceLabel,
  hostFs,
  isActive,
  multiExecEnabled,
  citrixRdshMode,
  allowOsc52Clipboard = true,
  onFocus,
  onRunCommand,
  onCwdChange,
  onPtyReady,
  onExitTui,
  onToggleMultiExecTarget,
  onNotify,
}) => {
  const [inputVal, setInputVal] = useState('');
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [nativeBackendLabel, setNativeBackendLabel] = useState<string | null>(null);
  const [inAlternateBuffer, setInAlternateBuffer] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const xtermRef = useRef<XtermCanvasHandle>(null);

  const useNativeConpty = isTauriRuntime();

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [pane.outputLines, pane.activeTuiMode]);

  const promptPrefix = useMemo(() => {
    if (session.protocol === 'powershell') {
      return `PS ${pane.cwd}>`;
    }
    if (session.protocol === 'cmd') {
      return `${pane.cwd || 'C:\\'}>`;
    }
    return `${session.username}@${session.name}:${pane.cwd}$`;
  }, [session.protocol, session.username, session.name, pane.cwd]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = inputVal;
    setInputVal('');
    setHistoryIdx(-1);
    onRunCommand(cmd);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (pane.history.length === 0) return;
      const nextIdx =
        historyIdx === -1 ? pane.history.length - 1 : Math.max(0, historyIdx - 1);
      setHistoryIdx(nextIdx);
      setInputVal(pane.history[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx === -1) return;
      const nextIdx = historyIdx + 1;
      if (nextIdx >= pane.history.length) {
        setHistoryIdx(-1);
        setInputVal('');
      } else {
        setHistoryIdx(nextIdx);
        setInputVal(pane.history[nextIdx]);
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const parts = inputVal.split(' ');
      if (parts.length === 1) {
        const match = QUICK_COMMANDS.find((c) => c.startsWith(parts[0]) && c !== parts[0]);
        if (match) setInputVal(match);
      } else if (hostFs) {
        const lastToken = parts[parts.length - 1];
        const dir = findNodeByPath(hostFs, pane.cwd);
        const child = dir?.children?.find((c) => c.name.startsWith(lastToken));
        if (child) {
          parts[parts.length - 1] = child.name;
          setInputVal(parts.join(' '));
        }
      }
    }
  };

  const visibleLines = useMemo(() => {
    if (!searchOpen || !searchQuery.trim()) return pane.outputLines;
    const q = searchQuery.toLowerCase();
    return pane.outputLines.filter((l) => l.text.toLowerCase().includes(q));
  }, [pane.outputLines, searchOpen, searchQuery]);

  return (
    <div
      data-theme={themeSpec.isLight ? 'light' : 'dark'}
      onMouseDown={onFocus}
      className={`flex flex-col h-full min-h-0 ${themeSpec.bgClass} border border-hairline overflow-hidden ${
        joinedToTab ? 'border-t-0 rounded-b-md' : 'rounded-md'
      }`}
      style={isActive ? { borderColor: accentColor } : undefined}
    >
      {/* Clean single-line Pane Header */}
      <div
        className={`flex items-center justify-between gap-2 px-3 py-1.5 ${themeSpec.headerBgClass} border-b border-hairline shrink-0`}
      >
        <div className="flex items-center gap-2 min-w-0 text-xs">
          {multiExecEnabled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleMultiExecTarget();
              }}
              title="Includi pannello in Multi-Exec"
              className="text-accent hover:text-accent-strong shrink-0 cursor-pointer"
            >
              {pane.multiExecSelected ? (
                <CheckSquare className="w-3.5 h-3.5" />
              ) : (
                <Square className="w-3.5 h-3.5 text-faint" />
              )}
            </button>
          )}
          <span
            title={`Tema: ${themeSpec.name}${themeSourceLabel ? ` (${themeSourceLabel})` : ''}`}
            className={`w-2 h-2 rounded-xs shrink-0 ${themeSpec.swatchClasses[1]}`}
          />
          <span className="font-medium text-strong truncate">{session.name}</span>
          <span className="text-faint" aria-hidden="true">·</span>
          <span className="text-subtle font-mono text-[11px] truncate">
            {session.protocol.toUpperCase()} {session.host}
            {session.port > 0 ? `:${session.port}` : ''}
          </span>
          {bastionSession && (
            <>
              <span className="text-faint" aria-hidden="true">·</span>
              <span
                title={
                  bastionSourceLabel
                    ? `Bastion / Jump Host (${bastionSourceLabel}): ${bastionSession.username}@${bastionSession.host}`
                    : `Bastion / Jump Host: ${bastionSession.username}@${bastionSession.host}`
                }
                className="text-warning font-mono text-[11px] truncate"
              >
                via {bastionSession.name}
              </span>
            </>
          )}
          {!bastionSession && autoTunnel && (
            <>
              <span className="text-faint" aria-hidden="true">·</span>
              <span
                title={
                  autoTunnelSourceLabel
                    ? `Tunnel automatico (${autoTunnelSourceLabel})`
                    : 'Tunnel automatico'
                }
                className="text-warning font-mono text-[11px] truncate"
              >
                via {autoTunnel.name}
              </span>
            </>
          )}
          {useNativeConpty && (
            <>
              <span className="text-faint" aria-hidden="true">·</span>
              <span
                title={
                  citrixRdshMode
                    ? 'Renderer adattivo Citrix/RDSH (Canvas/DOM 30fps)'
                    : 'Renderer hardware WebGL (60fps)'
                }
                className="text-accent font-mono text-[11px] whitespace-nowrap"
              >
                {nativeBackendLabel ||
                  (session.protocol === 'ssh' ? 'ssh:russh' : `conpty:${session.protocol}`)}{' '}
                · {citrixRdshMode ? 'Canvas 30fps' : 'WebGL'}
              </span>
              {inAlternateBuffer && (
                <>
                  <span className="text-faint" aria-hidden="true">·</span>
                  <span
                    title="Alternate Screen (CSI ?1049h) attivo: sincronizzazione SFTP OSC 7 in pausa automatica"
                    className="text-success text-[11px] font-medium whitespace-nowrap"
                  >
                    TUI · SFTP in pausa
                  </span>
                </>
              )}
            </>
          )}
          {!useNativeConpty && pane.activeTuiMode && (
            <>
              <span className="text-faint" aria-hidden="true">·</span>
              <span className="text-success text-[11px] font-medium whitespace-nowrap">
                {pane.activeTuiMode === 'tmux' ? 'tmux attivo' : 'Textual TUI'}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {useNativeConpty && session.protocol === 'ssh' && (
            <button
              type="button"
              onClick={() => xtermRef.current?.reconnect()}
              title="Riconnetti sessione SSH"
              className="p-1 rounded text-subtle hover:text-accent hover:bg-hover cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setSearchOpen((prev) => !prev);
              setSearchQuery('');
            }}
            title="Cerca nel buffer terminale"
            className={`p-1 rounded hover:bg-hover cursor-pointer ${
              searchOpen ? 'text-accent bg-elevated' : 'text-subtle hover:text-strong'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Inline Search Bar */}
      {searchOpen && (useNativeConpty || !pane.activeTuiMode) && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-surface border-b border-hairline shrink-0">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              const next = e.target.value;
              setSearchQuery(next);
              if (useNativeConpty) {
                if (next.trim()) {
                  xtermRef.current?.findNext(next);
                } else {
                  xtermRef.current?.clearSearch();
                }
              }
            }}
            onKeyDown={(e) => {
              if (!useNativeConpty) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                if (e.shiftKey) {
                  xtermRef.current?.findPrevious(searchQuery);
                } else {
                  xtermRef.current?.findNext(searchQuery);
                }
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setSearchOpen(false);
                setSearchQuery('');
                xtermRef.current?.clearSearch();
                xtermRef.current?.focus();
              }
            }}
            placeholder={
              useNativeConpty
                ? 'Cerca nel terminale xterm.js (Invio / Shift+Invio)...'
                : 'Filtra righe nel buffer...'
            }
            className="flex-1 bg-terminal border border-hairline rounded px-2.5 py-1 text-xs text-strong placeholder-faint"
            autoFocus
          />
          {useNativeConpty ? (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => xtermRef.current?.findPrevious(searchQuery)}
                className="px-2 py-0.5 text-[11px] text-soft hover:text-strong bg-elevated border border-line rounded cursor-pointer"
              >
                Prec
              </button>
              <button
                type="button"
                onClick={() => xtermRef.current?.findNext(searchQuery)}
                className="px-2 py-0.5 text-[11px] text-soft hover:text-strong bg-elevated border border-line rounded cursor-pointer"
              >
                Succ
              </button>
            </div>
          ) : (
            <span className="text-[11px] font-mono text-subtle tabular-nums whitespace-nowrap">
              {visibleLines.length} righe
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
              if (useNativeConpty) {
                xtermRef.current?.clearSearch();
                xtermRef.current?.focus();
              }
            }}
            className="text-xs text-subtle hover:text-strong cursor-pointer"
          >
            Chiudi
          </button>
        </div>
      )}

      {/* Main Viewport: Native ConPTY xterm.js OR Alternate Screen TUI OR Standard Interactive Shell */}
      {useNativeConpty ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <XtermCanvas
            ref={xtermRef}
            session={session}
            bastionSession={bastionSession}
            themeSpec={themeSpec}
            fontFamily={fontFamily}
            fontSize={fontSize}
            lineHeight={lineHeight}
            proxySettings={proxySettings}
            reconnectSeq={pane.reconnectSeq}
            citrixRdshMode={citrixRdshMode}
            allowOsc52Clipboard={allowOsc52Clipboard}
            initialCommand={pane.initialCommand}
            isActive={isActive}
            onFocus={onFocus}
            onNotify={onNotify}
            onBackendChange={setNativeBackendLabel}
            onPtyReady={onPtyReady}
            onOsc7CwdChange={onCwdChange}
            onAlternateBufferChange={setInAlternateBuffer}
          />
        </div>
      ) : pane.activeTuiMode === 'tmux' ? (
        <div className="flex-1 min-h-0">
          <TmuxInteractiveScreen
            session={session}
            citrixRdshMode={citrixRdshMode}
            onDetach={onExitTui}
            onNotify={onNotify}
          />
        </div>
      ) : pane.activeTuiMode === 'textual' ? (
        <div className="flex-1 min-h-0">
          <TextualInteractiveScreen
            session={session}
            citrixRdshMode={citrixRdshMode}
            onQuit={onExitTui}
            onNotify={onNotify}
          />
        </div>
      ) : (
        <div
          ref={scrollRef}
          onClick={() => inputRef.current?.focus()}
          className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 font-mono text-[13px] leading-[1.55] cursor-text"
        >
          {visibleLines.map((line) => (
            <div
              key={line.id}
              className={`whitespace-pre-wrap break-all ${
                themeSpec.toneClasses[line.tone || 'default']
              }`}
            >
              {line.text}
            </div>
          ))}

          {/* Interactive Prompt Line */}
          <form onSubmit={handleSubmit} className="flex items-center gap-2 mt-1">
            <span className={`${themeSpec.promptClass} font-medium shrink-0 select-none`}>
              {promptPrefix}
            </span>
            <input
              ref={inputRef}
              type="text"
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
              onKeyDown={handleKeyDown}
              spellCheck={false}
              autoComplete="off"
              aria-label={`Comando terminale per ${session.name}`}
              placeholder="Digita un comando (es. help, ls -la, cd /etc/nginx, tmux, textual-demo)"
              className="flex-1 bg-transparent border-none outline-none focus:outline-none text-strong placeholder-faint font-mono text-[13px]"
            />
          </form>
        </div>
      )}
    </div>
  );
};
