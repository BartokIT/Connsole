import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  Bot,
  Columns2,
  CopyPlus,
  Monitor,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Plus,
  Radio,
  RotateCw,
  Rows2,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Terminal,
  X,
} from 'lucide-react';
import { AiAgentTabView } from './components/AiAgentTabView';
import { BlueprintView } from './components/BlueprintView';
import { HostKeyDialog, HostKeyQuestion, parseHostKeyError } from './components/HostKeyDialog';
import { VaultUnlockDialog } from './components/VaultUnlockDialog';
import { ensureVaultUnlocked } from './lib/vaultUnlock';
import { CitrixIcaTabView } from './components/CitrixIcaTabView';
import {
  FolderModal,
  SessionModal,
  SftpEditorModal,
  TunnelModal,
} from './components/Modals';
import { ResizableSplitPanes } from './components/ResizableSplitPanes';
import { SessionsYamlModal } from './components/SessionsYamlModal';
import { WindowControls, useCustomTitlebar } from './components/WindowControls';
import { setAppThemeMode, useAppTheme } from './lib/appTheme';
import {
  IS_MACOS,
  KEYCHAIN_LABEL,
  OS_NAME,
  SUPPORTS_CITRIX_FEATURES,
  SUPPORTS_SYSTEM_PROXY,
  SUPPORTS_WINDOWS_PROXY_AUTH,
} from './lib/platform';
import { ConnsoleLogo } from './components/ConnsoleLogo';
import { SettingsModal, SettingsTab } from './components/SettingsModal';
import { SidebarPanel } from './components/SidebarPanel';
import { SplitSessionModal } from './components/SplitSessionModal';
import { TerminalPaneView } from './components/TerminalPaneView';
import {
  createInitialAgentMessages,
  DEFAULT_AI_AGENTS,
  INITIAL_LOCAL_MCP_STATE,
} from './data/aiAgentsData';
import { INITIAL_HOST_FS } from './data/initialData';
import {
  DEFAULT_APP_SETTINGS,
  resolveTerminalTheme,
} from './data/terminalThemes';
import {
  AiAgentId,
  AiAgentMessage,
  AiAgentProvider,
  AiPermissionRequest,
  AiToolCallRecord,
  AppSettings,
  AppTopView,
  BlueprintSectionId,
  CustomTerminalTheme,
  EnvironmentProfile,
  HostFileSystems,
  LocalMcpState,
  MacroItem,
  McpPermissions,
  SessionFolder,
  SessionProfile,
  SidebarTab,
  SshTunnel,
  TerminalColorSchemeId,
  TerminalLine,
  TerminalPane,
  TransferJob,
  SftpLoadState,
  VirtualFileNode,
  WorkspaceTab,
} from './types';
import {
  getFolderPath,
  DEFAULT_SESSION_ACCENT,
  resolveSessionSettings,
  SettingSource,
} from './utils/folderTree';
import {
  cloneNode,
  executeShellCommand,
  findNodeByPath,
  mutateFileSystem,
} from './utils/shellEngine';
import { mergeImportedData } from './utils/sessionYaml';
import {
  AcpStreamEvent,
  isTauriRuntime,
  ProxySettings,
  ProxyStatus,
  tauriBridge,
} from './lib/tauriBridge';

/** Attesa prima di mostrare il loader SFTP: evita sfarfallii sulle cartelle veloci */
const SFTP_LOADER_DELAY_MS = 200;

const STORAGE_KEYS = {
  sessions: 'micaterm_sessions_v2',
  folders: 'micaterm_folders_v3',
  tunnels: 'micaterm_tunnels_v1',
  macros: 'micaterm_macros_v1',
  env: 'micaterm_env_v1',
  // v2: la lettura di file remoti parte disattivata
  mcp: 'connsole_mcp_v2',
  settings: 'connsole_settings_v1',
  customThemes: 'connsole_custom_themes_v1',
  sftpLocalDir: 'connsole_sftp_local_dir_v1',
};

const CMD_INSTALLER_SESSION: SessionProfile = {
  id: '__connsole_cmd_installer__',
  name: IS_MACOS ? 'Zsh (macOS)' : 'Prompt dei comandi (CMD)',
  folderId: null,
  protocol: IS_MACOS ? 'zsh' : 'cmd',
  host: 'localhost',
  port: 0,
  username: 'local',
  authMethod: 'agent',
  defaultPath: '',
  termType: 'xterm-256color',
  trueColor: true,
  osc52Clipboard: false,
};

interface McpCommandProposal {
  proposalId: string;
  ptyId: string;
  command: string;
  reason: string;
}

/** Rende visibili gli "a capo" e gli altri caratteri di controllo di un comando da approvare. */
function showControlChars(command: string): string {
  return command
    .replace(/\r\n|\r|\n/g, '↵\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, (c) =>
      c === '\u007f' ? '␡' : String.fromCharCode(0x2400 + c.charCodeAt(0)),
    );
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatSourceLabel(source: SettingSource): string {
  if (source.kind === 'folder') return `ereditato da "${source.label}"`;
  if (source.kind === 'session') return 'impostato su sessione';
  return 'predefinito';
}

function buildWelcomeLines(
  session: SessionProfile,
  autoTunnel?: SshTunnel | null,
  autoTunnelSourceLabel?: string
): TerminalLine[] {
  const tunnelLine: TerminalLine[] = autoTunnel
    ? [
        {
          id: makeId('ln'),
          text: `Tunnel automatico attivo: ${autoTunnel.name} (:${autoTunnel.localPort} -> ${
            autoTunnel.type === 'dynamic'
              ? 'SOCKS5'
              : `${autoTunnel.remoteHost}:${autoTunnel.remotePort}`
          })${autoTunnelSourceLabel ? ` · ${autoTunnelSourceLabel}` : ''}`,
          tone: 'warning',
        },
      ]
    : [];

  if (session.protocol === 'powershell') {
    return [
      { id: makeId('ln'), text: 'PowerShell 7.4.6 · Windows ConPTY (portable-pty)', tone: 'accent' },
      ...tunnelLine,
      { id: makeId('ln'), text: `Ambiente: ${session.termType} · TrueColor 24-bit attivo`, tone: 'muted' },
      { id: makeId('ln'), text: "Digita 'help', 'Get-Process', 'Get-Service' oppure 'textual-demo'.", tone: 'info' },
    ];
  }
  if (session.protocol === 'zsh' || session.protocol === 'fish') {
    return [
      { id: makeId('ln'), text: `${session.protocol.toUpperCase()} · PTY nativo (${OS_NAME})`, tone: 'accent' },
      ...tunnelLine,
      { id: makeId('ln'), text: `Ambiente: ${session.termType} · TrueColor 24-bit attivo`, tone: 'muted' },
    ];
  }
  if (session.protocol === 'bash') {
    return [
      {
        id: makeId('ln'),
        text: IS_MACOS ? 'Bash · PTY nativo (macOS)' : 'Bash incorporata (Windows ConPTY)',
        tone: 'accent',
      },
      ...tunnelLine,
      { id: makeId('ln'), text: "Digita 'help' per i comandi della demo.", tone: 'info' },
    ];
  }
  if (session.protocol === 'wsl') {
    return [
      { id: makeId('ln'), text: 'Ubuntu 24.04.1 LTS (WSL2 su Windows ConPTY)', tone: 'accent' },
      ...tunnelLine,
      { id: makeId('ln'), text: `TERM=${session.termType} · COLORTERM=truecolor · OSC 52 attivo`, tone: 'muted' },
      { id: makeId('ln'), text: "Digita 'help', 'tmux' oppure 'textual-demo' per testare le TUI.", tone: 'info' },
    ];
  }
  return [
    {
      id: makeId('ln'),
      text: `Connesso via russh SSHv2 a ${session.username}@${session.host}:${session.port} (${session.name})`,
      tone: 'success',
    },
    ...tunnelLine,
    {
      id: makeId('ln'),
      text: `PTY negoziato: TERM=${session.termType} · COLORTERM=${session.trueColor ? 'truecolor' : '256color'} · SFTP multiplexed pronto`,
      tone: 'muted',
    },
    {
      id: makeId('ln'),
      text: "Suggerimento: prova 'ls -la', 'cd /etc/nginx', 'tmux' o 'textual-demo'.",
      tone: 'info',
    },
  ];
}

function createPaneFromSession(
  session: SessionProfile,
  autoTunnel?: SshTunnel | null,
  autoTunnelSourceLabel?: string
): TerminalPane {
  return {
    paneId: makeId('pane'),
    sessionId: session.id,
    cwd: session.defaultPath,
    history: [],
    outputLines: buildWelcomeLines(session, autoTunnel, autoTunnelSourceLabel),
    activeTuiMode: null,
    connected: true,
    multiExecSelected: true,
  };
}

function loadStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  // Ridisegna l'app, terminali compresi, quando cambia il tema
  useAppTheme();
  const customTitlebar = useCustomTitlebar();
  const [topView, setTopView] = useState<AppTopView>('prototype');
  const [blueprintSection, setBlueprintSection] =
    useState<BlueprintSectionId>('architecture');

  const [folders, setFolders] = useState<SessionFolder[]>(() =>
    loadStored<SessionFolder[]>(STORAGE_KEYS.folders, [])
  );
  const [sessions, setSessions] = useState<SessionProfile[]>(() =>
    loadStored<SessionProfile[]>(STORAGE_KEYS.sessions, [])
  );
  const [tunnels, setTunnels] = useState<SshTunnel[]>(() =>
    loadStored<SshTunnel[]>(STORAGE_KEYS.tunnels, [])
  );
  const [macros, setMacros] = useState<MacroItem[]>(() =>
    loadStored<MacroItem[]>(STORAGE_KEYS.macros, [])
  );
  const [storedEnvProfile, setEnvProfile] = useState<EnvironmentProfile>(() =>
    loadStored(STORAGE_KEYS.env, {
      citrixRdshMode: false,
      followTerminalFolder: true,
      sftpTransferTarget: 'citrix-client-drive',
    })
  );
  const [localMcp, setLocalMcp] = useState<LocalMcpState>(() =>
    loadStored(STORAGE_KEYS.mcp, INITIAL_LOCAL_MCP_STATE)
  );
  const [aiAgents, setAiAgents] = useState<AiAgentProvider[]>(DEFAULT_AI_AGENTS);
  const acpSessionMapRef = useRef<Record<string, string>>({});
  const tabAutoApproveRef = useRef<Record<string, boolean>>({});
  const tabElementRefs = useRef<Record<string, HTMLDivElement | null>>({});
  // Le proposte restano in coda: una nuova non prende il posto di quella che si sta leggendo
  const [mcpProposals, setMcpProposals] = useState<McpCommandProposal[]>([]);
  const mcpProposal = mcpProposals[0] ?? null;
  const dismissMcpProposal = () => setMcpProposals((prev) => prev.slice(1));
  const [vaultDialogOpen, setVaultDialogOpen] = useState(false);
  const [tunnelHostKey, setTunnelHostKey] = useState<{
    question: HostKeyQuestion;
    answer: (accept: boolean) => void;
  } | null>(null);
  const sessionNameOfPty = (ptyId: string): string => {
    const pane = tabs.flatMap((tab) => tab.panes).find((p) => panePtyMap[p.paneId] === ptyId);
    const session = pane && sessions.find((sess) => sess.id === pane.sessionId);
    return session ? `${session.name} (${session.host || session.protocol})` : `terminale ${ptyId}`;
  };

  const [hostFsMap, setHostFsMap] = useState<HostFileSystems>(INITIAL_HOST_FS);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('sessions');
  const [sftpPath, setSftpPath] = useState('/home/deploy');
  const [sftpLocalDir, setSftpLocalDir] = useState<string>(() =>
    loadStored<string>(
      STORAGE_KEYS.sftpLocalDir,
      IS_MACOS ? '~/Downloads' : 'C:\\Users\\Public\\Downloads'
    )
  );
  const [transferJobs, setTransferJobs] = useState<TransferJob[]>([]);

  // Workspace tabs & split panes (parte vuoto all'avvio)
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>('');

  // Multi-Exec & Macro Recorder
  const [multiExecEnabled, setMultiExecEnabled] = useState(false);
  const [multiExecInput, setMultiExecInput] = useState('');
  const [isRecordingMacro, setIsRecordingMacro] = useState(false);
  const [recordedCommands, setRecordedCommands] = useState<string[]>([]);

  // Modals & Toast
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<SessionProfile | null>(null);
  const [defaultSessionFolderId, setDefaultSessionFolderId] = useState<string | null>(
    null
  );
  const [folderModalState, setFolderModalState] = useState<{
    open: boolean;
    editingFolder: SessionFolder | null;
    defaultParentId: string | null;
  }>({ open: false, editingFolder: null, defaultParentId: null });
  const [tunnelModalOpen, setTunnelModalOpen] = useState(false);
  const [editingTunnel, setEditingTunnel] = useState<SshTunnel | null>(null);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('proxy');
  const openSettings = (tab: SettingsTab = 'proxy') => {
    setSettingsInitialTab(tab);
    setSettingsModalOpen(true);
  };
  const [appSettings, setAppSettings] = useState<AppSettings>(() => {
    const merged: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      ...loadStored<Partial<AppSettings>>(STORAGE_KEYS.settings, {}),
    };
    if (!SUPPORTS_SYSTEM_PROXY && merged.proxyMode === 'system') {
      merged.proxyMode = 'none';
    }
    if (!SUPPORTS_WINDOWS_PROXY_AUTH && merged.proxyAuth === 'windows') {
      merged.proxyAuth = 'none';
    }
    if (!SUPPORTS_CITRIX_FEATURES) {
      merged.citrixMode = 'off';
    }
    return merged;
  });
  const [customThemes, setCustomThemes] = useState<CustomTerminalTheme[]>(() =>
    loadStored<CustomTerminalTheme[]>(STORAGE_KEYS.customThemes, [])
  );
  const [proxyStatus, setProxyStatus] = useState<ProxyStatus | null>(null);
  const [tunnelPasswordPrompt, setTunnelPasswordPrompt] = useState<{
    tunnel: SshTunnel;
    sourceNote?: string;
    targetLabel: string;
    needsTargetPassword: boolean;
    bastionLabel?: string;
    needsBastionPassword: boolean;
    targetPassword: string;
    bastionPassword: string;
  } | null>(null);
  const [yamlModalState, setYamlModalState] = useState<{
    open: boolean;
    initialTab: 'export' | 'import';
  }>({ open: false, initialTab: 'export' });
  const [sftpEditorState, setSftpEditorState] = useState<{
    sessionId: string;
    sessionName: string;
    fullPath: string;
    fileName: string;
    content: string;
  } | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);
  const [newTabMenu, setNewTabMenu] = useState<{
    x: number;
    y: number;
    mode: 'session' | 'agent';
    search: string;
  } | null>(null);
  const [splitPickerState, setSplitPickerState] = useState<{
    open: boolean;
    tabId: string;
    direction: 'split-vertical' | 'split-horizontal';
    currentSession: SessionProfile;
  } | null>(null);
  useEffect(() => {
    setAppThemeMode(appSettings.appTheme);
  }, [appSettings.appTheme]);

  // Sessione Citrix/RDSH rilevata all'avvio; conta solo con l'impostazione "Automatica" (solo Windows)
  const [citrixDetected, setCitrixDetected] = useState(false);
  const citrixModeActive =
    SUPPORTS_CITRIX_FEATURES &&
    (appSettings.citrixMode === 'auto' ? citrixDetected : appSettings.citrixMode === 'on');
  const envProfile = useMemo<EnvironmentProfile>(
    () => ({ ...storedEnvProfile, citrixRdshMode: citrixModeActive }),
    [storedEnvProfile, citrixModeActive]
  );
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renamingTabValue, setRenamingTabValue] = useState('');
  const [allowOsc52Policy, setAllowOsc52Policy] = useState(true);
  const [sqliteHydrated, setSqliteHydrated] = useState(!isTauriRuntime());
  const [panePtyMap, setPanePtyMap] = useState<Record<string, string>>({});
  const [liveSftpChildren, setLiveSftpChildren] = useState<VirtualFileNode[] | null>(null);
  const [sftpRefreshTick, setSftpRefreshTick] = useState(0);
  const [sftpLoadState, setSftpLoadState] = useState<SftpLoadState>('idle');
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'session'; id: string; name: string }
    | { kind: 'folder'; id: string; name: string }
    | null
  >(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!tabContextMenu && !newTabMenu) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTabContextMenu(null);
        setNewTabMenu(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [tabContextMenu, newTabMenu]);

  const notify = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  // Il server MCP locale non è disponibile in modalità Citrix
  useEffect(() => {
    if (!isTauriRuntime()) return;
    tauriBridge
      .mcpSetCitrixMode(citrixModeActive)
      .then((status) => setLocalMcp((prev) => ({ ...prev, enabled: status.enabled })))
      .catch(() => {});
  }, [citrixModeActive]);

  // All'avvio nel runtime desktop Tauri v2, rileva il profilo Windows/Citrix/RDSH
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    tauriBridge
      .getRuntimeProfile()
      .then((profile) => {
        if (cancelled) return;
        if (profile.isRemoteSession || profile.isCitrixIca) {
          setCitrixDetected(true);
          if (appSettings.citrixMode === 'auto') {
            notify(
              `Modalità Citrix/RDSH attivata automaticamente (${profile.sessionName}, Session ID ${profile.windowsSessionId}).`
            );
          }
        }
      })
      .catch(() => {
        // Ignora errori se il profilo runtime non è disponibile
      });
    tauriBridge
      .getEnterprisePolicy()
      .then((policy) => {
        if (cancelled) return;
        setAllowOsc52Policy(policy.allowOsc52Clipboard ?? true);
        if (policy.policyError) {
          notify(
            `Policy aziendale non valida (${policy.policySource}): ${policy.policyError}. Le funzioni soggette a policy sono bloccate.`,
          );
        }
      })
      .catch(() => {
        // Ignora errori se la policy non è disponibile
      });

    // Scopri gli agenti AI ACP realmente installati nel PATH dell'host Windows
    tauriBridge
      .discoverHostAgents()
      .then((detected) => {
        if (cancelled || !Array.isArray(detected)) return;
        const detectedMap = new Map(detected.map((a) => [a.id, a.detectedOnHost]));
        setAiAgents((prev) =>
          prev.map((provider) => ({
            ...provider,
            detectedOnHost: detectedMap.get(provider.id) ?? false,
          }))
        );
      })
      .catch(() => {});

    // Applica al server MCP locale i permessi scelti dall'utente e ne legge lo stato
    tauriBridge
      .mcpUpdatePermissions(localMcp.permissions)
      .then((status) => {
        if (cancelled) return;
        setLocalMcp((prev) => ({
          ...prev,
          enabled: status.enabled,
          port: status.port ?? prev.port,
          authTokenPreview: status.authTokenPreview || prev.authTokenPreview,
          permissions: status.permissions,
        }));
      })
      .catch(() => {});

    // Ascolta file .ica inoltrati da una seconda istanza o aperti all'avvio (doppio click / "Apri con Connsole")
    let unlistenIca: (() => void) | null = null;
    const openIncomingIca = (fileName: string, icaContent: string) => {
      const tabId = makeId('tab-citrix');
      const title = fileName.replace(/\.ica$/i, '') || 'Citrix ICA';
      const newTab: WorkspaceTab = {
        tabId,
        title,
        kind: 'citrix-ica',
        layout: 'single',
        panes: [],
        activePaneId: '',
        citrixState: {
          fileName,
          pendingIcaContent: icaContent,
          embedInTab: true,
        },
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(tabId);
      setTopView('prototype');
    };

    tauriBridge
      .takePendingIcaFiles()
      .then((files) => {
        if (cancelled || !Array.isArray(files)) return;
        for (const f of files) {
          openIncomingIca(f.fileName, f.icaContent);
        }
      })
      .catch(() => {});

    listen<{ fileName: string; icaContent: string }>('open-ica-file', (event) => {
      if (!cancelled && event.payload?.icaContent) {
        openIncomingIca(
          event.payload.fileName || 'session.ica',
          event.payload.icaContent
        );
      }
    })
      .then((unlisten) => {
        if (cancelled) {
          unlisten();
        } else {
          unlistenIca = unlisten;
        }
      })
      .catch(() => {});

    // Ascolta proposte comandi MCP (richiedono sempre approvazione esplicita UI)
    let unlistenProposal: (() => void) | null = null;
    listen<McpCommandProposal>(
      'mcp-command-proposal',
      (event) => {
        if (!cancelled && event.payload) {
          setMcpProposals((prev) => [...prev, event.payload]);
          setLocalMcp((prev) => ({ ...prev, totalCalls: prev.totalCalls + 1 }));
        }
      }
    )
      .then((unlisten) => {
        if (cancelled) {
          unlisten();
        } else {
          unlistenProposal = unlisten;
        }
      })
      .catch(() => {});

    // Carica cartelle, sessioni, tunnel e macro da SQLite (%APPDATA%\Connsole\connsole.db)
    tauriBridge
      .storageLoadWorkspace()
      .then((snapshot) => {
        if (cancelled) return;
        if (snapshot) {
          setFolders(snapshot.folders as SessionFolder[]);
          setSessions(snapshot.sessions as SessionProfile[]);
          setTunnels(snapshot.tunnels as SshTunnel[]);
          setMacros(snapshot.macros as MacroItem[]);
        }
        setSqliteHydrated(true);
      })
      .catch(() => {
        if (!cancelled) setSqliteHydrated(true);
      });

    return () => {
      cancelled = true;
      if (unlistenProposal) unlistenProposal();
      if (unlistenIca) unlistenIca();
    };
  }, [notify]);

  // Persistenza SQLite atomica (journal_mode = DELETE) quando in runtime Tauri
  useEffect(() => {
    if (!isTauriRuntime() || !sqliteHydrated) return;
    const timer = window.setTimeout(() => {
      tauriBridge
        .storageSaveWorkspace({
          folders,
          sessions,
          tunnels,
          macros,
        })
        .catch(() => {
          // Ignora errori transitori di scrittura
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [folders, sessions, tunnels, macros, sqliteHydrated]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.folders, JSON.stringify(folders));
    } catch {
      // Ignore storage error
    }
  }, [folders]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(appSettings));
    } catch {
      // Ignore storage quota errors
    }
  }, [appSettings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.customThemes, JSON.stringify(customThemes));
    } catch {
      // Ignore storage quota errors
    }
  }, [customThemes]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.sftpLocalDir, JSON.stringify(sftpLocalDir));
    } catch {
      // Ignore storage quota errors
    }
  }, [sftpLocalDir]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const saved = localStorage.getItem(STORAGE_KEYS.sftpLocalDir);
    if (!saved || saved === '""') {
      tauriBridge
        .getDefaultDownloadsDir()
        .then((dir) => {
          if (dir) setSftpLocalDir(dir);
        })
        .catch(() => {});
    }
  }, []);

  const {
    proxyMode,
    manualHttpProxy,
    manualHttpsProxy,
    manualNoProxy,
    proxyAuth,
    proxyUsername,
  } = appSettings;
  const proxySettings = useMemo<ProxySettings>(
    () => ({
      mode: proxyMode,
      httpProxy: manualHttpProxy,
      httpsProxy: manualHttpsProxy,
      noProxy: manualNoProxy,
      auth: proxyAuth,
      username: proxyUsername,
    }),
    [proxyMode, manualHttpProxy, manualHttpsProxy, manualNoProxy, proxyAuth, proxyUsername]
  );

  const refreshProxyStatus = useCallback(() => {
    if (!isTauriRuntime()) return;
    tauriBridge
      .proxyConfigure(proxySettings)
      .then(setProxyStatus)
      .catch(() => {});
  }, [proxySettings]);

  // Attende la fine della digitazione prima di applicare le modifiche ai terminali aperti
  useEffect(() => {
    const timer = window.setTimeout(refreshProxyStatus, 400);
    return () => window.clearTimeout(timer);
  }, [refreshProxyStatus]);

  const handleReconnectPane = (tabId: string, paneId: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.tabId === tabId
          ? {
              ...t,
              panes: t.panes.map((p) =>
                p.paneId === paneId
                  ? { ...p, reconnectSeq: (p.reconnectSeq ?? 0) + 1 }
                  : p
              ),
            }
          : t
      )
    );
    notify('Riconnessione sessione avviata...');
  };

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.sessions, JSON.stringify(sessions));
    } catch {
      // Ignore storage error
    }
  }, [sessions]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.tunnels, JSON.stringify(tunnels));
    } catch {
      // Ignore storage error
    }
  }, [tunnels]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.macros, JSON.stringify(macros));
    } catch {
      // Ignore storage error
    }
  }, [macros]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.env, JSON.stringify(storedEnvProfile));
    } catch {
      // Ignore storage error
    }
  }, [envProfile]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.mcp, JSON.stringify(localMcp));
    } catch {
      // Ignore storage error
    }
  }, [localMcp]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.tabId === activeTabId) || tabs[0],
    [tabs, activeTabId]
  );

  const openTerminalTabs = useMemo(
    () => tabs.filter((t) => t.kind !== 'ai-agent' && t.panes.length > 0),
    [tabs]
  );

  const activePane = useMemo(() => {
    if (!activeTab) return undefined;
    return (
      activeTab.panes.find((p) => p.paneId === activeTab.activePaneId) ||
      activeTab.panes[0]
    );
  }, [activeTab]);

  const activeSession = useMemo(() => {
    if (!activePane) return sessions[0];
    return sessions.find((s) => s.id === activePane.sessionId) || sessions[0];
  }, [activePane, sessions]);

  // Cornice unica tab + terminale: il colore è quello della sessione nel pannello attivo
  const isTerminalTabActive =
    Boolean(activeTab) && activeTab?.kind !== 'ai-agent' && activeTab?.kind !== 'citrix-ica';
  const activeFrameColor = useMemo(() => {
    if (!isTerminalTabActive) return null;
    const session = sessions.find((s) => s.id === activePane?.sessionId);
    return (
      (session && resolveSessionSettings(session, folders).accentColor) || DEFAULT_SESSION_ACCENT
    );
  }, [isTerminalTabActive, activePane?.sessionId, sessions, folders]);
  // Con la barra Multi-Exec aperta il terminale non tocca la barra dei tab
  const isTerminalJoinedToTab = isTerminalTabActive && !multiExecEnabled;

  const activeSshPtyId = useMemo(() => {
    if (!activePane || activeSession?.protocol !== 'ssh') return null;
    return panePtyMap[activePane.paneId] || null;
  }, [activePane, activeSession?.protocol, panePtyMap]);

  // Carica elenco SFTP reale dal sottosistema russh-sftp multiplexato quando in Tauri runtime
  useEffect(() => {
    if (!isTauriRuntime() || !activeSshPtyId) {
      setLiveSftpChildren(null);
      setSftpLoadState('idle');
      return;
    }
    let cancelled = false;
    setSftpLoadState('pending');
    const slowTimer = window.setTimeout(() => setSftpLoadState('slow'), SFTP_LOADER_DELAY_MS);
    const finishLoading = (children: VirtualFileNode[]) => {
      window.clearTimeout(slowTimer);
      setLiveSftpChildren(children);
      setSftpLoadState('idle');
    };
    const mapEntries = (entries: { name: string; entryType: 'dir' | 'file'; permissions: string; size: number; modified: string }[]) =>
      entries.map((entry) => ({
        name: entry.name,
        type: entry.entryType,
        permissions: entry.permissions,
        size: entry.size,
        modified: entry.modified,
      }));

    tauriBridge
      .sftpListDir(activeSshPtyId, sftpPath)
      .then((entries) => {
        if (cancelled) return;
        finishLoading(mapEntries(entries));
      })
      .catch(() => {
        if (cancelled) return;
        // Se il percorso corrente (es. /home/deploy iniziale) non esiste sull'host, risolvi la home reale
        tauriBridge
          .sftpCanonicalize(activeSshPtyId, '.')
          .then((homePath) => {
            if (cancelled) return;
            if (homePath && homePath !== sftpPath) {
              setSftpPath(homePath);
            }
            return tauriBridge.sftpListDir(activeSshPtyId, homePath || '.');
          })
          .then((entries) => {
            if (cancelled || !entries) return;
            finishLoading(mapEntries(entries));
          })
          .catch(() => {
            if (!cancelled) {
              finishLoading([]);
            }
          });
      });
    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
    };
  }, [activeSshPtyId, sftpPath, sftpRefreshTick]);

  // Keep SFTP folder synced when switching active SSH pane (only if followTerminalFolder and not in TUI)
  useEffect(() => {
    if (
      activeSession?.protocol === 'ssh' &&
      activePane &&
      !activePane.activeTuiMode &&
      envProfile.followTerminalFolder
    ) {
      setSftpPath(activePane.cwd);
    }
  }, [
    activePane?.paneId,
    activePane?.cwd,
    activePane?.activeTuiMode,
    activeSession?.protocol,
    envProfile.followTerminalFolder,
  ]);

  const runCommandInPane = useCallback(
    (tabId: string, paneId: string, rawCommand: string, recordMacro = true) => {
      const trimmed = rawCommand.trim();
      if (recordMacro && isRecordingMacro && trimmed) {
        setRecordedCommands((prev) => [...prev, trimmed]);
      }

      setTabs((prevTabs) =>
        prevTabs.map((tab) => {
          if (tab.tabId !== tabId) return tab;
          return {
            ...tab,
            panes: tab.panes.map((pane) => {
              if (pane.paneId !== paneId) return pane;
              const sess =
                sessions.find((s) => s.id === pane.sessionId) || sessions[0];
              const promptPrefix =
                sess.protocol === 'powershell'
                  ? `PS ${pane.cwd}>`
                  : `${sess.username}@${sess.name}:${pane.cwd}$`;

              const currentFs = hostFsMap[sess.id];
              const result = executeShellCommand(trimmed, sess, pane.cwd, currentFs);

              if (result.updatedFs) {
                setHostFsMap((prevFs) => ({
                  ...prevFs,
                  [sess.id]: result.updatedFs!,
                }));
              }

              if (
                result.newCwd &&
                sess.protocol === 'ssh' &&
                envProfile.followTerminalFolder &&
                !pane.activeTuiMode &&
                pane.paneId === tab.activePaneId
              ) {
                setSftpPath(result.newCwd);
              }

              if (result.clear) {
                return {
                  ...pane,
                  history: trimmed ? [...pane.history, trimmed] : pane.history,
                  outputLines: [],
                };
              }

              const nextLines: TerminalLine[] = [
                ...pane.outputLines,
                { id: makeId('cmd'), text: `${promptPrefix} ${trimmed}`, tone: 'prompt' },
                ...result.lines.map((l) => ({ ...l, id: makeId('out') })),
              ];

              return {
                ...pane,
                cwd: result.newCwd || pane.cwd,
                history: trimmed ? [...pane.history, trimmed] : pane.history,
                outputLines: nextLines,
                activeTuiMode: result.enterTui ?? pane.activeTuiMode,
              };
            }),
          };
        })
      );
    },
    [sessions, hostFsMap, envProfile.followTerminalFolder, isRecordingMacro]
  );

  const resolveAndActivateAutoTunnel = (session: SessionProfile) => {
    const resolved = resolveSessionSettings(session, folders);
    const autoTunnel = resolved.autoTunnelId
      ? tunnels.find((t) => t.id === resolved.autoTunnelId) || null
      : null;
    const autoTunnelSourceLabel = autoTunnel
      ? formatSourceLabel(resolved.autoTunnelSource)
      : undefined;

    if (autoTunnel && !autoTunnel.active) {
      setTunnels((prev) =>
        prev.map((t) =>
          t.id === autoTunnel.id
            ? { ...t, active: true, transferredKb: t.transferredKb + 48 }
            : t
        )
      );
      notify(
        `Tunnel automatico '${autoTunnel.name}' avviato per '${session.name}' (${autoTunnelSourceLabel}).`
      );
    }

    return { autoTunnel, autoTunnelSourceLabel };
  };

  const handleOpenSessionTab = (session: SessionProfile) => {
    const { autoTunnel, autoTunnelSourceLabel } = resolveAndActivateAutoTunnel(session);
    const newPane = createPaneFromSession(session, autoTunnel, autoTunnelSourceLabel);
    const newTab: WorkspaceTab = {
      tabId: makeId('tab'),
      title: session.name,
      layout: 'single',
      panes: [newPane],
      activePaneId: newPane.paneId,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.tabId);
    setTopView('prototype');
    if (session.protocol === 'ssh' && !hostFsMap[session.id]) {
      setHostFsMap((prev) => ({
        ...prev,
        [session.id]: cloneNode(INITIAL_HOST_FS['sess-prod-api']),
      }));
    }
  };

  const handleFocusOrOpenSessionTab = (session: SessionProfile) => {
    const existingTab = tabs.find(
      (t) =>
        t.kind !== 'ai-agent' &&
        t.panes.some((p) => p.sessionId === session.id)
    );
    if (existingTab) {
      const matchingPane = existingTab.panes.find((p) => p.sessionId === session.id);
      if (matchingPane && existingTab.activePaneId !== matchingPane.paneId) {
        setTabs((prev) =>
          prev.map((t) =>
            t.tabId === existingTab.tabId
              ? { ...t, activePaneId: matchingPane.paneId }
              : t
          )
        );
      }
      setActiveTabId(existingTab.tabId);
      setTopView('prototype');
      return;
    }
    handleOpenSessionTab(session);
  };

  const handleAcpStreamEvent = useCallback((tabId: string, event: AcpStreamEvent) => {
    const now = new Date().toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });

    if (event.kind === 'stderr') {
      const line = (event.payload as { line?: string })?.line || '';
      const trimmed = line.trim();
      if (
        !trimmed ||
        trimmed.startsWith('[session/') ||
        trimmed.startsWith('[authStatus]')
      ) {
        return;
      }
      setTabs((prev) =>
        prev.map((tab) =>
          tab.tabId === tabId && tab.agentState
            ? {
                ...tab,
                agentState: {
                  ...tab.agentState,
                  messages: [
                    ...tab.agentState.messages,
                    {
                      id: makeId('ai-err'),
                      role: 'system',
                      timestamp: now,
                      text: `[acp-stderr] ${line}`,
                    },
                  ],
                },
              }
            : tab
        )
      );
      return;
    }

    if (event.kind === 'exit') {
      delete acpSessionMapRef.current[tabId];
      setTabs((prev) =>
        prev.map((tab) =>
          tab.tabId === tabId && tab.agentState
            ? {
                ...tab,
                agentState: {
                  ...tab.agentState,
                  messages: [
                    ...tab.agentState.messages,
                    {
                      id: makeId('ai-exit'),
                      role: 'system',
                      timestamp: now,
                      text: 'Processo agente ACP terminato.',
                    },
                  ],
                },
              }
            : tab
        )
      );
      return;
    }

    // event.kind === 'rpc' (JSON-RPC 2.0 ACP)
    const rpc = event.payload as Record<string, unknown>;
    const resultObj = rpc?.result as Record<string, unknown> | undefined;
    if (resultObj && (resultObj.models || resultObj.configOptions)) {
      const modelsBlock = resultObj.models as Record<string, unknown> | undefined;
      let parsedModels: { id: string; name: string; description?: string }[] = [];
      let currentModelId: string | undefined;

      if (modelsBlock && Array.isArray(modelsBlock.availableModels)) {
        parsedModels = (modelsBlock.availableModels as Array<Record<string, unknown>>)
          .map((m) => ({
            id: String(m.modelId || m.id || ''),
            name: String(m.name || m.modelId || m.id || ''),
            description: typeof m.description === 'string' ? m.description : undefined,
          }))
          .filter((m) => m.id.length > 0);
        if (typeof modelsBlock.currentModelId === 'string') {
          currentModelId = modelsBlock.currentModelId;
        }
      } else if (Array.isArray(resultObj.configOptions)) {
        const modelOpt = (resultObj.configOptions as Array<Record<string, unknown>>).find(
          (opt) => opt.category === 'model' || opt.id === 'model'
        );
        if (modelOpt && Array.isArray(modelOpt.options)) {
          parsedModels = (modelOpt.options as Array<Record<string, unknown>>)
            .map((o) => ({
              id: String(o.value || o.id || ''),
              name: String(o.name || o.value || o.id || ''),
              description: typeof o.description === 'string' ? o.description : undefined,
            }))
            .filter((m) => m.id.length > 0);
          if (typeof modelOpt.currentValue === 'string') {
            currentModelId = modelOpt.currentValue;
          }
        }
      }

      if (parsedModels.length > 0 || currentModelId) {
        setTabs((prev) =>
          prev.map((tab) =>
            tab.tabId === tabId && tab.agentState
              ? {
                  ...tab,
                  agentState: {
                    ...tab.agentState,
                    availableModels:
                      parsedModels.length > 0
                        ? parsedModels
                        : tab.agentState.availableModels,
                    currentModelId: currentModelId || tab.agentState.currentModelId,
                  },
                }
              : tab
          )
        );
      }
    }

    const method = typeof rpc?.method === 'string' ? rpc.method : '';
    const params = (rpc?.params as Record<string, unknown>) || {};

    if (method === 'session/request_permission') {
      const toolCall = (params.toolCall as Record<string, unknown>) || {};
      const title =
        (typeof toolCall.title === 'string' && toolCall.title) ||
        (typeof params.title === 'string' && params.title) ||
        'Richiesta approvazione ACP';
      const detail =
        (typeof params.description === 'string' && params.description) ||
        'L\'agente locale richiede conferma prima di procedere.';
      const cmd =
        typeof toolCall.command === 'string'
          ? toolCall.command
          : typeof (toolCall.rawInput as Record<string, unknown>)?.command === 'string'
            ? String((toolCall.rawInput as Record<string, unknown>).command)
            : undefined;

      const options = Array.isArray(params.options)
        ? (params.options as Array<Record<string, unknown>>)
        : [];
      const allowOpt =
        options.find((o) => String(o.kind || '') === 'allow_once') ||
        options.find((o) => String(o.kind || '').startsWith('allow')) ||
        options.find((o) => {
          const oid = String(o.optionId || '').toLowerCase();
          return oid.includes('allow') || oid.includes('approve') || oid.includes('yes');
        }) ||
        options[0];
      const allowOptionId =
        typeof allowOpt?.optionId === 'string' ? allowOpt.optionId : undefined;

      const autoApprove = Boolean(tabAutoApproveRef.current[tabId]);
      const nativeAcpId = acpSessionMapRef.current[tabId];
      if (autoApprove && nativeAcpId && isTauriRuntime()) {
        tauriBridge
          .acpRespondPermission(nativeAcpId, rpc.id, true, allowOptionId)
          .catch(() => {});
      }

      const permMsg: AiAgentMessage = {
        id: makeId('ai-perm'),
        role: 'assistant',
        timestamp: now,
        text: autoApprove
          ? 'Autorizzazione approvata automaticamente (modalità Auto-Approva attiva).'
          : 'Richiesta di autorizzazione ricevuta dall\'agente ACP.',
        permissionRequest: {
          id: makeId('perm'),
          rpcId: rpc.id,
          allowOptionId,
          kind: cmd ? 'run-in-ssh-tab' : 'apply-host-patch',
          title,
          detail,
          command: cmd,
          status: autoApprove ? 'approved' : 'pending',
        },
      };
      setTabs((prev) =>
        prev.map((tab) =>
          tab.tabId === tabId && tab.agentState
            ? {
                ...tab,
                agentState: {
                  ...tab.agentState,
                  messages: [...tab.agentState.messages, permMsg],
                },
              }
            : tab
        )
      );
      return;
    }

    if (method === 'session/update') {
      const update = (params.update as Record<string, unknown>) || params;
      const updateKind = String(update.sessionUpdate || update.type || '');

      if (updateKind === 'available_commands_update' && Array.isArray(update.availableCommands)) {
        const parsedCmds = (update.availableCommands as Array<Record<string, unknown>>)
          .map((c) => ({
            name: String(c.name || '').replace(/^\//, ''),
            description: String(c.description || ''),
            hint:
              typeof (c.input as Record<string, unknown>)?.hint === 'string'
                ? String((c.input as Record<string, unknown>).hint)
                : undefined,
            source: 'agent' as const,
          }))
          .filter((c) => c.name.length > 0);

        setTabs((prev) =>
          prev.map((tab) =>
            tab.tabId === tabId && tab.agentState
              ? {
                  ...tab,
                  agentState: { ...tab.agentState, availableCommands: parsedCmds },
                }
              : tab
          )
        );
        return;
      }

      if (updateKind === 'current_model_update' && typeof update.modelId === 'string') {
        const nextModelId = update.modelId;
        setTabs((prev) =>
          prev.map((tab) =>
            tab.tabId === tabId && tab.agentState
              ? {
                  ...tab,
                  agentState: { ...tab.agentState, currentModelId: nextModelId },
                }
              : tab
          )
        );
        return;
      }

      const contentObj = (update.content as Record<string, unknown>) || {};
      const deltaText =
        (typeof contentObj.text === 'string' && contentObj.text) ||
        (typeof update.text === 'string' && update.text) ||
        '';

      if (
        (updateKind === 'agent_message_chunk' || updateKind === 'message_chunk' || deltaText) &&
        deltaText
      ) {
        setTabs((prev) =>
          prev.map((tab) => {
            if (tab.tabId !== tabId || !tab.agentState) return tab;
            const msgs = [...tab.agentState.messages];
            const last = msgs[msgs.length - 1];
            if (last && last.role === 'assistant' && !last.permissionRequest) {
              msgs[msgs.length - 1] = { ...last, text: last.text + deltaText };
            } else {
              msgs.push({
                id: makeId('ai-ast'),
                role: 'assistant',
                timestamp: now,
                text: deltaText,
              });
            }
            return { ...tab, agentState: { ...tab.agentState, messages: msgs } };
          })
        );
        return;
      }

      if (updateKind === 'tool_call' || updateKind === 'tool_call_update') {
        const toolName = String(update.title || update.name || update.toolCallId || 'acp/tool');
        const statusStr = String(update.status || 'done');
        const tcRecord: AiToolCallRecord = {
          id: String(update.toolCallId || makeId('tc')),
          toolName,
          source: toolName.toLowerCase().includes('connsole') ? 'mcp-connsole' : 'acp',
          summary: String(update.kind || statusStr),
          outputPreview:
            typeof update.rawOutput === 'string'
              ? update.rawOutput
              : update.rawOutput
                ? JSON.stringify(update.rawOutput, null, 2)
                : undefined,
          status: statusStr === 'failed' ? 'blocked' : 'done',
        };
        setTabs((prev) =>
          prev.map((tab) => {
            if (tab.tabId !== tabId || !tab.agentState) return tab;
            const msgs = [...tab.agentState.messages];
            const last = msgs[msgs.length - 1];
            if (last && last.role === 'assistant' && !last.permissionRequest) {
              const existing = last.toolCalls || [];
              const idx = existing.findIndex((t) => t.id === tcRecord.id);
              const nextTools =
                idx >= 0
                  ? existing.map((t, i) => (i === idx ? tcRecord : t))
                  : [...existing, tcRecord];
              msgs[msgs.length - 1] = { ...last, toolCalls: nextTools };
            } else {
              msgs.push({
                id: makeId('ai-ast'),
                role: 'assistant',
                timestamp: now,
                text: '',
                toolCalls: [tcRecord],
              });
            }
            return { ...tab, agentState: { ...tab.agentState, messages: msgs } };
          })
        );
      }
    }
  }, []);

  const startNativeAcpSession = useCallback(
    (tabId: string, agentId: AiAgentId, hostCwd: string) => {
      if (!isTauriRuntime()) return;
      const existing = acpSessionMapRef.current[tabId];
      if (existing) {
        delete acpSessionMapRef.current[tabId];
        tauriBridge.acpCloseSession(existing).catch(() => {});
      }
      tauriBridge
        .acpStartSession({ agentId, hostCwd }, (ev) => handleAcpStreamEvent(tabId, ev))
        .then((res) => {
          acpSessionMapRef.current[tabId] = res.acpSessionId;
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          const now = new Date().toLocaleTimeString('it-IT', {
            hour: '2-digit',
            minute: '2-digit',
          });
          setTabs((prev) =>
            prev.map((tab) =>
              tab.tabId === tabId && tab.agentState
                ? {
                    ...tab,
                    agentState: {
                      ...tab.agentState,
                      messages: [
                        ...tab.agentState.messages,
                        {
                          id: makeId('ai-err'),
                          role: 'system',
                          timestamp: now,
                          text: `[ACP host] ${msg}`,
                        },
                      ],
                    },
                  }
                : tab
            )
          );
        });
    },
    [handleAcpStreamEvent]
  );

  const handleRefreshAiAgents = useCallback(() => {
    if (!isTauriRuntime()) {
      notify('Scansione PATH host disponibile nel runtime desktop Windows.');
      return;
    }
    tauriBridge
      .discoverHostAgents()
      .then((detected) => {
        const detectedMap = new Map(detected.map((a) => [a.id, a.detectedOnHost]));
        setAiAgents((prev) =>
          prev.map((provider) => ({
            ...provider,
            detectedOnHost: detectedMap.get(provider.id) ?? false,
          }))
        );
        const count = detected.filter((a) => a.detectedOnHost).length;
        notify(`Scansione PATH completata: ${count} agenti ACP rilevati sull'host.`);
      })
      .catch(() => {});
  }, [notify]);

  const handleInstallAiAgent = useCallback(
    (agent: AiAgentProvider) => {
      const pane: TerminalPane = {
        ...createPaneFromSession(CMD_INSTALLER_SESSION),
        outputLines: [
          {
            id: makeId('ln'),
            text: IS_MACOS
              ? `Installazione ${agent.name} (${agent.command}) — Shell Zsh (macOS)`
              : `Installazione ${agent.name} (${agent.command}) — Prompt dei comandi (cmd.exe)`,
            tone: 'accent',
          },
          {
            id: makeId('ln'),
            text: `Comando: ${agent.installCommand}`,
            tone: 'info',
          },
        ],
        initialCommand: agent.installCommand,
      };
      const tabId = makeId('tab-install');
      const newTab: WorkspaceTab = {
        tabId,
        title: `Installa ${agent.name}`,
        layout: 'single',
        panes: [pane],
        activePaneId: pane.paneId,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(tabId);
      setTopView('prototype');
      notify(
        IS_MACOS
          ? `Avviata installazione di '${agent.name}' nel terminale Zsh.`
          : `Avviata installazione di '${agent.name}' nel Prompt dei comandi (CMD).`
      );
    },
    [notify]
  );

  const handleOpenCitrixTab = () => {
    if (!isTauriRuntime()) {
      notify('L\'apertura di file Citrix .ica è disponibile nel runtime desktop Windows.');
      return;
    }
    tauriBridge
      .pickIcaFile()
      .then((picked) => {
        if (!picked) return;
        const tabId = makeId('tab-citrix');
        const title = picked.fileName.replace(/\.ica$/i, '') || 'Citrix ICA';
        const newTab: WorkspaceTab = {
          tabId,
          title,
          kind: 'citrix-ica',
          layout: 'single',
          panes: [],
          activePaneId: '',
          citrixState: {
            fileName: picked.fileName,
            pendingIcaContent: picked.icaContent,
            embedInTab: true,
          },
        };
        setTabs((prev) => [...prev, newTab]);
        setActiveTabId(tabId);
        setTopView('prototype');
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        notify(`Errore selezione file .ica: ${msg}`);
      });
  };

  const handleInstallCitrixWorkspace = () => {
    const installCmd =
      'winget install --id Citrix.Workspace -e --accept-source-agreements --accept-package-agreements';
    const pane: TerminalPane = {
      ...createPaneFromSession(CMD_INSTALLER_SESSION),
      outputLines: [
        {
          id: makeId('ln'),
          text: 'Installazione Citrix Workspace App (include wfica32.exe e CCMSDK64.dll)',
          tone: 'accent',
        },
        {
          id: makeId('ln'),
          text: `Comando: ${installCmd}`,
          tone: 'info',
        },
      ],
      initialCommand: installCmd,
    };
    const tabId = makeId('tab-install-citrix');
    const newTab: WorkspaceTab = {
      tabId,
      title: 'Installa Citrix Workspace',
      layout: 'single',
      panes: [pane],
      activePaneId: pane.paneId,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(tabId);
    setTopView('prototype');
    notify('Avviata installazione di Citrix Workspace App nel Prompt dei comandi (CMD).');
  };

  const handleOpenAiAgentTab = (agentId: AiAgentId = 'antigravity') => {
    const provider = aiAgents.find((a) => a.id === agentId) || aiAgents[0];
    const defaultHostCwd = 'C:\\Users\\Public';
    const tabId = makeId('tab-ai');
    const newTab: WorkspaceTab = {
      tabId,
      title: provider.name,
      kind: 'ai-agent',
      layout: 'single',
      panes: [],
      activePaneId: '',
      agentState: {
        agentId: provider.id,
        hostCwd: defaultHostCwd,
        mode: 'agent',
        mcpConnected: localMcp.enabled,
        messages: createInitialAgentMessages(provider, defaultHostCwd, localMcp.enabled),
      },
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(tabId);
    setTopView('prototype');
    if (isTauriRuntime()) {
      startNativeAcpSession(tabId, provider.id, defaultHostCwd);
    }
    notify(
      `Tab agente locale '${provider.name}' avviato sull'host (${provider.command}${
        provider.args.length ? ` ${provider.args.join(' ')}` : ''
      }).`
    );
  };

  const handleSendAgentPrompt = (
    tabId: string,
    promptText: string,
    targetTerminalTabId?: string
  ) => {
    const now = new Date().toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const userMsg: AiAgentMessage = {
      id: makeId('ai-usr'),
      role: 'user',
      text: promptText,
      timestamp: now,
    };

    const nativeAcpId = acpSessionMapRef.current[tabId];
    if (isTauriRuntime() && nativeAcpId) {
      setTabs((prev) =>
        prev.map((tab) =>
          tab.tabId === tabId && tab.agentState
            ? {
                ...tab,
                agentState: {
                  ...tab.agentState,
                  mcpConnected: localMcp.enabled,
                  messages: [...tab.agentState.messages, userMsg],
                },
              }
            : tab
        )
      );
      tauriBridge.acpSendPrompt(nativeAcpId, promptText).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        notify(`Errore invio prompt ACP: ${msg}`);
      });
      return;
    }

    const lower = promptText.toLowerCase();
    const wantsMcpContext =
      lower.includes('mcp') ||
      lower.includes('ssh') ||
      lower.includes('tab') ||
      lower.includes('output') ||
      lower.includes('stato') ||
      lower.includes('session') ||
      lower.includes('diagnost');

    const targetTab =
      openTerminalTabs.find((t) => t.tabId === targetTerminalTabId) ||
      openTerminalTabs[0];
    const targetPane = targetTab
      ? targetTab.panes.find((p) => p.paneId === targetTab.activePaneId) ||
        targetTab.panes[0]
      : undefined;

    const toolCalls: AiToolCallRecord[] = [];
    let permissionRequest: AiPermissionRequest | undefined;
    let assistantText = '';

    if (wantsMcpContext) {
      if (!localMcp.enabled) {
        toolCalls.push({
          id: makeId('tc'),
          toolName: 'connsole/read_terminal_buffer',
          source: 'mcp-connsole',
          summary: 'Server MCP locale spento: impossibile ispezionare i tab aperti.',
          status: 'blocked',
        });
        assistantText =
          'Il server MCP locale di Connsole è attualmente spento. Attivalo dal pannello laterale "AI" per permettermi di leggere il contesto dei tab SSH o proporre comandi con tua approvazione.';
      } else {
        let callsUsed = 0;
        if (localMcp.permissions.listOpenTabs) {
          callsUsed += 1;
          toolCalls.push({
            id: makeId('tc'),
            toolName: 'connsole/list_open_tabs',
            source: 'mcp-connsole',
            summary: `Rilevati ${openTerminalTabs.length} tab terminale aperti nel workspace.`,
            outputPreview: openTerminalTabs
              .map((t) => `- ${t.title} (${t.panes.length} pannelli)`)
              .join('\n'),
            status: 'done',
          });
        }

        if (targetTab && targetPane && localMcp.permissions.readTerminalBuffer) {
          callsUsed += 1;
          const tailLines = targetPane.outputLines
            .slice(-5)
            .map((l) => l.text)
            .join('\n');
          toolCalls.push({
            id: makeId('tc'),
            toolName: 'connsole/read_terminal_buffer',
            source: 'mcp-connsole',
            summary: `Lette le ultime ${Math.min(5, targetPane.outputLines.length)} righe da "${targetTab.title}" (cwd: ${targetPane.cwd}).`,
            outputPreview: tailLines || '(buffer vuoto)',
            status: 'done',
          });
        } else if (!localMcp.permissions.readTerminalBuffer) {
          toolCalls.push({
            id: makeId('tc'),
            toolName: 'connsole/read_terminal_buffer',
            source: 'mcp-connsole',
            summary: 'Permesso read_terminal_buffer disattivato nelle impostazioni MCP.',
            status: 'blocked',
          });
        }

        if (callsUsed > 0) {
          setLocalMcp((prev) => ({ ...prev, totalCalls: prev.totalCalls + callsUsed }));
        }

        if (targetTab && localMcp.permissions.proposeTerminalCommand) {
          const suggestedCmd = lower.includes('nginx')
            ? 'ls -la /etc/nginx && uptime'
            : 'uptime && df -h';
          permissionRequest = {
            id: makeId('perm'),
            kind: 'run-in-ssh-tab',
            title: 'Esecuzione comando proposta via MCP',
            detail: `L'agente locale chiede il permesso di inviare questo comando diagnostico al tab "${targetTab.title}". Nessun comando viene eseguito senza tua approvazione esplicita.`,
            targetTabId: targetTab.tabId,
            targetTabTitle: targetTab.title,
            command: suggestedCmd,
            status: 'pending',
          };
          assistantText = `Ho ispezionato il tab "${targetTab.title}" tramite il server MCP locale di Connsole. Per verificare carico e stato attuale senza toccare configurazioni, ho preparato una richiesta di esecuzione controllata qui sotto.`;
        } else {
          assistantText =
            'Ho recuperato lo stato delle sessioni tramite il server MCP locale. Per abilitare anche le proposte di comandi approvabili, attiva il permesso "propose_command" nel pannello laterale AI.';
        }
      }
    } else {
      toolCalls.push({
        id: makeId('tc'),
        toolName: 'fs/read_file',
        source: 'acp',
        summary: 'Analizzato file locale sul workspace host Windows (nginx.conf).',
        status: 'done',
      });
      permissionRequest = {
        id: makeId('perm'),
        kind: 'apply-host-patch',
        title: 'Modifica file locale sull\'host',
        detail:
          'Richiesta di approvazione ACP per applicare la patch di hardening sulla copia locale prima del caricamento SFTP.',
        filePath: 'configs/nginx-hardening.conf',
        diffPreview:
          '@@ -14,3 +14,6 @@ server {\n   ssl_protocols TLSv1.3;\n+  add_header Strict-Transport-Security "max-age=63072000" always;\n+  limit_req_zone $binary_remote_addr zone=api:10m rate=20r/s;\n }',
        status: 'pending',
      };
      assistantText =
        'Ho preparato la patch locale di hardening sull\'host Windows senza modificare alcuna sessione remota. Revisiona il diff e scegli se applicarlo.';
    }

    const assistantMsg: AiAgentMessage = {
      id: makeId('ai-ast'),
      role: 'assistant',
      text: assistantText,
      timestamp: now,
      toolCalls,
      permissionRequest,
    };

    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.tabId !== tabId || !tab.agentState) return tab;
        return {
          ...tab,
          agentState: {
            ...tab.agentState,
            mcpConnected: localMcp.enabled,
            messages: [...tab.agentState.messages, userMsg, assistantMsg],
          },
        };
      })
    );
  };

  const handleRespondAgentPermission = (
    tabId: string,
    messageId: string,
    permission: AiPermissionRequest,
    decision: 'approved' | 'rejected'
  ) => {
    const now = new Date().toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });

    const nativeAcpId = acpSessionMapRef.current[tabId];
    if (isTauriRuntime() && nativeAcpId && permission.rpcId !== undefined) {
      tauriBridge
        .acpRespondPermission(
          nativeAcpId,
          permission.rpcId,
          decision === 'approved',
          permission.allowOptionId
        )
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          notify(`Errore invio risposta permesso ACP: ${msg}`);
        });
    }

    if (
      decision === 'approved' &&
      permission.kind === 'run-in-ssh-tab' &&
      permission.targetTabId &&
      permission.command
    ) {
      const targetTab = tabs.find((t) => t.tabId === permission.targetTabId);
      const targetPane = targetTab
        ? targetTab.panes.find((p) => p.paneId === targetTab.activePaneId) ||
          targetTab.panes[0]
        : undefined;
      if (targetTab && targetPane) {
        runCommandInPane(targetTab.tabId, targetPane.paneId, permission.command, false);
        setLocalMcp((prev) => ({ ...prev, totalCalls: prev.totalCalls + 1 }));
        notify(
          `Comando MCP eseguito nel tab '${targetTab.title}': ${permission.command}`
        );
      }
    } else if (decision === 'approved' && permission.kind === 'apply-host-patch') {
      notify(`Patch applicata in locale su ${permission.filePath || 'workspace host'}.`);
    } else if (decision === 'rejected') {
      notify('Richiesta ACP rifiutata: nessuna azione eseguita.');
    }

    const followUp: AiAgentMessage = {
      id: makeId('ai-sys'),
      role: 'system',
      timestamp: now,
      text:
        decision === 'approved'
          ? permission.kind === 'run-in-ssh-tab' && permission.targetTabTitle
            ? `Permesso approvato: comando "${permission.command}" inviato al tab "${permission.targetTabTitle}" via MCP.`
            : `Permesso approvato per "${permission.filePath || permission.title}".`
          : `Permesso rifiutato dall'utente per "${permission.title}".`,
    };

    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.tabId !== tabId || !tab.agentState) return tab;
        return {
          ...tab,
          agentState: {
            ...tab.agentState,
            messages: [
              ...tab.agentState.messages.map((m) =>
                m.id === messageId && m.permissionRequest
                  ? {
                      ...m,
                      permissionRequest: { ...m.permissionRequest, status: decision },
                    }
                  : m
              ),
              followUp,
            ],
          },
        };
      })
    );
  };

  const handleCopyMcpConfig = () => {
    const endpoint = `http://127.0.0.1:${localMcp.port}/mcp`;
    const snippet = JSON.stringify(
      {
        mcpServers: {
          connsole: {
            transport: 'streamable-http',
            url: endpoint,
            headers: {
              Authorization: 'Bearer ${CONNSOLE_MCP_TOKEN}',
            },
          },
        },
      },
      null,
      2
    );
    navigator.clipboard?.writeText(snippet).catch(() => {});
    notify('Configurazione mcp.json copiata negli appunti.');
  };

  const handleClosePane = (tabId: string, paneId: string) => {
    setTabs((prev) =>
      prev
        .map((tab) => {
          if (tab.tabId !== tabId) return tab;
          const remaining = tab.panes.filter((p) => p.paneId !== paneId);
          if (remaining.length === 0) return null;
          return {
            ...tab,
            layout: remaining.length === 1 ? 'single' : tab.layout,
            panes: remaining,
            activePaneId:
              tab.activePaneId === paneId ? remaining[0].paneId : tab.activePaneId,
          };
        })
        .filter((t): t is WorkspaceTab => t !== null)
    );
  };

  const openSplitPicker = (
    tabId: string,
    direction: 'split-vertical' | 'split-horizontal',
    currentSessionOverride?: SessionProfile
  ) => {
    const targetTab = tabs.find((t) => t.tabId === tabId);
    if (!targetTab) return;
    if (targetTab.panes.length >= 4) {
      notify('Limite di 4 pannelli split per scheda raggiunto nel prototipo.');
      return;
    }
    const tabPane =
      targetTab.panes.find((p) => p.paneId === targetTab.activePaneId) ||
      targetTab.panes[0];
    const baseSess =
      currentSessionOverride ||
      sessions.find((s) => s.id === tabPane?.sessionId) ||
      sessions[0];
    setSplitPickerState({
      open: true,
      tabId,
      direction,
      currentSession: baseSess,
    });
  };

  const handleSplitTabById = (
    tabId: string,
    direction: 'split-vertical' | 'split-horizontal',
    sessionOverride?: SessionProfile
  ) => {
    const targetTab = tabs.find((t) => t.tabId === tabId);
    if (!targetTab) return;
    if (targetTab.panes.length >= 4) {
      notify('Limite di 4 pannelli split per scheda raggiunto nel prototipo.');
      return;
    }
    const tabPane =
      targetTab.panes.find((p) => p.paneId === targetTab.activePaneId) ||
      targetTab.panes[0];
    const targetSess =
      sessionOverride ||
      sessions.find((s) => s.id === tabPane?.sessionId) ||
      sessions[0];
    const { autoTunnel, autoTunnelSourceLabel } = resolveAndActivateAutoTunnel(targetSess);
    const newPane = createPaneFromSession(targetSess, autoTunnel, autoTunnelSourceLabel);
    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.tabId !== tabId) return tab;
        const nextTitle =
          tab.panes.length === 1 && targetSess.name !== tab.title
            ? `${tab.title} + ${targetSess.name}`
            : tab.title;
        return {
          ...tab,
          title: nextTitle,
          layout: direction,
          panes: [...tab.panes, newPane],
          activePaneId: newPane.paneId,
        };
      })
    );
    setActiveTabId(tabId);
    setTopView('prototype');
    if (targetSess.protocol === 'ssh' && !hostFsMap[targetSess.id]) {
      setHostFsMap((prev) => ({
        ...prev,
        [targetSess.id]: cloneNode(INITIAL_HOST_FS['sess-prod-api']),
      }));
    }
  };

  const handleCloseTab = (tabId: string) => {
    const closingTab = tabs.find((t) => t.tabId === tabId);
    if (closingTab?.kind === 'citrix-ica' && closingTab.citrixState?.citrixSessionId && isTauriRuntime()) {
      tauriBridge
        .citrixCloseSession(closingTab.citrixState.citrixSessionId, false)
        .catch(() => {});
    }
    const acpId = acpSessionMapRef.current[tabId];
    if (acpId && isTauriRuntime()) {
      delete acpSessionMapRef.current[tabId];
      tauriBridge.acpCloseSession(acpId).catch(() => {});
    }
    const remaining = tabs.filter((t) => t.tabId !== tabId);
    setTabs(remaining);
    if (activeTabId === tabId) {
      setActiveTabId(remaining[0]?.tabId || '');
    }
  };

  const handleCloseOtherTabs = (keepTabId: string) => {
    if (tabs.length <= 1) return;
    setTabs((prev) => prev.filter((t) => t.tabId === keepTabId));
    setActiveTabId(keepTabId);
  };

  const handleCloseTabsToRight = (tabId: string) => {
    const idx = tabs.findIndex((t) => t.tabId === tabId);
    if (idx === -1 || idx >= tabs.length - 1) return;
    const remaining = tabs.slice(0, idx + 1);
    setTabs(remaining);
    if (!remaining.some((t) => t.tabId === activeTabId)) {
      setActiveTabId(remaining[remaining.length - 1].tabId);
    }
  };

  const openTabMenuAt = (tabId: string, clientX: number, clientY: number) => {
    const menuWidth = 228;
    const menuHeight = 290;
    const clampedX = Math.max(8, Math.min(clientX, window.innerWidth - menuWidth - 8));
    const clampedY = Math.max(8, Math.min(clientY, window.innerHeight - menuHeight - 8));
    setTabContextMenu({ tabId, x: clampedX, y: clampedY });
  };

  const startNativeTunnel = useCallback(
    (
      tunnel: SshTunnel,
      sourceNote?: string,
      credentials?: { password?: string; bastionPassword?: string },
      acceptedHostKey?: string
    ) => {
      if (!isTauriRuntime()) return;
      const tunnelSession = sessions.find((s) => s.id === tunnel.sessionId);
      if (!tunnelSession || tunnelSession.protocol !== 'ssh') {
        notify(`Sessione SSH associata al tunnel '${tunnel.name}' non trovata.`);
        return;
      }

      const resolved = resolveSessionSettings(tunnelSession, folders);
      const bastionSession = resolved.bastionSessionId
        ? sessions.find((s) => s.id === resolved.bastionSessionId) || null
        : null;

      const needsTargetPassword =
        tunnelSession.authMethod === 'password-prompt' &&
        credentials?.password === undefined;
      const needsBastionPassword =
        bastionSession?.authMethod === 'password-prompt' &&
        credentials?.bastionPassword === undefined;

      if (needsTargetPassword || needsBastionPassword) {
        setTunnelPasswordPrompt({
          tunnel,
          sourceNote,
          targetLabel: `${tunnelSession.username}@${tunnelSession.host}:${tunnelSession.port || 22}`,
          needsTargetPassword,
          bastionLabel: bastionSession
            ? `${bastionSession.username}@${bastionSession.host}:${bastionSession.port || 22}`
            : undefined,
          needsBastionPassword,
          targetPassword: '',
          bastionPassword: '',
        });
        return;
      }

      const usesVault =
        tunnelSession.authMethod === 'portable-vault' ||
        bastionSession?.authMethod === 'portable-vault';
      const ready = usesVault ? ensureVaultUnlocked({ create: false }) : Promise.resolve(true);
      ready
        .then((unlocked) => {
          if (!unlocked) throw new Error('vault cifrato non sbloccato.');
          return tauriBridge.startTunnel({
            id: tunnel.id,
            sessionId: tunnel.sessionId,
            tunnelType: tunnel.type,
            localPort: tunnel.localPort,
            remoteHost: tunnel.remoteHost,
            remotePort: tunnel.remotePort,
            allowEphemeralFallback: envProfile.citrixRdshMode,
            sshTarget: {
              host: tunnelSession.host,
              port: tunnelSession.port || 22,
              username: tunnelSession.username,
              authMethod: tunnelSession.authMethod,
              keyPath: tunnelSession.keyPath,
              password: credentials?.password,
              acceptedHostKey,
              bastion: bastionSession
                ? {
                    sessionId: bastionSession.id,
                    host: bastionSession.host,
                    port: bastionSession.port || 22,
                    username: bastionSession.username,
                    authMethod: bastionSession.authMethod,
                    keyPath: bastionSession.keyPath,
                    password: credentials?.bastionPassword,
                  }
                : null,
            },
          });
        })
        .then((info) => {
          setTunnels((prev) =>
            prev.map((t) =>
              t.id === tunnel.id
                ? {
                    ...t,
                    active: true,
                    dedicatedSsh: info.dedicatedSsh,
                    activeConnections: 0,
                    ephemeralPort: info.usedEphemeralFallback
                      ? info.boundLocalPort
                      : undefined,
                  }
                : t
            )
          );
          notify(
            `Tunnel '${tunnel.name}' attivo su 127.0.0.1:${info.boundLocalPort}${
              info.usedEphemeralFallback ? ' (porta effimera RDSH)' : ''
            }${info.dedicatedSsh ? ' · SSH ad-hoc' : ''}${
              sourceNote ? ` · ${sourceNote}` : ''
            }.`
          );
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          const question = parseHostKeyError(msg);
          if (question && question.fingerprint !== acceptedHostKey) {
            // Chiave host nuova o cambiata: si riprova solo se l'utente accetta l'impronta
            setTunnelHostKey({
              question,
              answer: (accept) => {
                setTunnelHostKey(null);
                if (accept) {
                  startNativeTunnel(tunnel, sourceNote, credentials, question.fingerprint);
                } else {
                  notify(`Tunnel '${tunnel.name}' non avviato: chiave host non accettata.`);
                }
              },
            });
            return;
          }
          notify(`Errore avvio tunnel '${tunnel.name}': ${msg}`);
        });
    },
    [sessions, folders, envProfile.citrixRdshMode, notify]
  );

  // Monitoraggio periodico (ogni 4s) dello stato reale dei tunnel attivi (keepalive SSH + traffico live)
  const hasActiveTunnels = useMemo(() => tunnels.some((t) => t.active), [tunnels]);
  useEffect(() => {
    if (!isTauriRuntime() || !hasActiveTunnels) return;
    let cancelled = false;
    const poll = () => {
      tauriBridge
        .getTunnelsStatus()
        .then((statuses) => {
          if (cancelled) return;
          const byId = new Map(statuses.map((s) => [s.id, s]));
          const droppedNames: string[] = [];
          setTunnels((prev) =>
            prev.map((t) => {
              if (!t.active) return t;
              const st = byId.get(t.id);
              if (!st || !st.alive) {
                droppedNames.push(t.name);
                return {
                  ...t,
                  active: false,
                  activeConnections: 0,
                  ephemeralPort: undefined,
                };
              }
              return {
                ...t,
                activeConnections: st.activeConnections,
                transferredKb: st.transferredKb,
                dedicatedSsh: st.dedicatedSsh,
                ephemeralPort: st.usedEphemeralFallback ? st.boundLocalPort : undefined,
              };
            })
          );
          for (const name of droppedNames) {
            notify(`Tunnel '${name}' disconnesso: connessione SSH interrotta (keepalive scaduto).`);
          }
        })
        .catch(() => {});
    };
    const timer = window.setInterval(poll, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hasActiveTunnels, notify]);

  const handleToggleTunnel = useCallback(
    (id: string) => {
      const target = tunnels.find((t) => t.id === id);
      if (!target) return;
      if (!isTauriRuntime()) {
        setTunnels((prev) =>
          prev.map((t) =>
            t.id === id
              ? {
                  ...t,
                  active: !t.active,
                  transferredKb: !t.active ? t.transferredKb + 64 : t.transferredKb,
                }
              : t
          )
        );
        return;
      }
      if (target.active) {
        tauriBridge
          .stopTunnel(id)
          .then(() => {
            setTunnels((prev) =>
              prev.map((t) =>
                t.id === id ? { ...t, active: false, ephemeralPort: undefined } : t
              )
            );
            notify(`Tunnel '${target.name}' arrestato.`);
          })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            notify(`Errore arresto tunnel '${target.name}': ${msg}`);
          });
      } else {
        startNativeTunnel(target);
      }
    },
    [tunnels, notify, startNativeTunnel]
  );

  const handlePanePtyReady = useCallback(
    (paneId: string, session: SessionProfile, ptyId: string | null) => {
      setPanePtyMap((prev) => {
        const next = { ...prev };
        if (ptyId) {
          next[paneId] = ptyId;
        } else {
          delete next[paneId];
        }
        return next;
      });
      if (ptyId && session.protocol === 'ssh' && isTauriRuntime()) {
        // Avvia automaticamente tutti i tunnel con autoStart abilitato associati a questa sessione SSH
        const autoStartTunnels = tunnels.filter(
          (t) => t.sessionId === session.id && t.autoStart && !t.active
        );
        for (const tun of autoStartTunnels) {
          startNativeTunnel(tun, 'Autostart');
        }
      }
    },
    [tunnels, startNativeTunnel]
  );

  const handleBroadcastMultiExec = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTab || !multiExecInput.trim()) return;
    const targets = activeTab.panes.filter(
      (p) => p.multiExecSelected && !p.activeTuiMode
    );
    if (targets.length === 0) {
      notify('Seleziona almeno un pannello (non in TUI) per Multi-Exec.');
      return;
    }
    const cmd = multiExecInput.trim();
    if (isTauriRuntime()) {
      const ptyIds = targets
        .map((p) => panePtyMap[p.paneId])
        .filter((id): id is string => Boolean(id));
      if (ptyIds.length === 0) {
        notify('Nessuna sessione PTY/SSH attiva pronta per Multi-Exec.');
        return;
      }
      const bytes = new TextEncoder().encode(`${cmd}\r`);
      tauriBridge
        .broadcastMultiExec(ptyIds, bytes)
        .then((delivered) => {
          notify(`Multi-Exec inviato a ${delivered} terminali.`);
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          notify(`Errore Multi-Exec: ${msg}`);
        });
      setMultiExecInput('');
      return;
    }
    targets.forEach((p, idx) => {
      runCommandInPane(activeTab.tabId, p.paneId, cmd, idx === 0);
    });
    setMultiExecInput('');
    notify(`Multi-Exec inviato a ${targets.length} terminali.`);
  };

  const handleSaveSession = (saved: SessionProfile, vaultSecret?: string) => {
    const isNew = !editingSession;
    setSessions((prev) => {
      const exists = prev.some((s) => s.id === saved.id);
      return exists
        ? prev.map((s) => (s.id === saved.id ? saved : s))
        : [...prev, saved];
    });
    if (saved.protocol === 'ssh' && !hostFsMap[saved.id]) {
      setHostFsMap((prev) => ({
        ...prev,
        [saved.id]: cloneNode(INITIAL_HOST_FS['sess-prod-api']),
      }));
    }

    const finalizeSave = () => {
      if (isNew) {
        handleOpenSessionTab(saved);
        notify(`Sessione '${saved.name}' creata e aperta.`);
      } else {
        notify(`Profilo '${saved.name}' aggiornato.`);
      }
    };

    if (
      vaultSecret &&
      isTauriRuntime() &&
      (saved.authMethod === 'credential-manager' || saved.authMethod === 'portable-vault')
    ) {
      const secretKey = `ssh:${saved.id}:${saved.username}`;
      const backend = saved.authMethod;
      const ready =
        backend === 'portable-vault' ? ensureVaultUnlocked({ create: true }) : Promise.resolve(true);
      ready
        .then(async (unlocked) => {
          if (!unlocked) {
            notify(`Profilo '${saved.name}' salvato senza password: vault non sbloccato.`);
            return;
          }
          await tauriBridge.vaultStoreSecret(backend, secretKey, vaultSecret);
          finalizeSave();
          notify(
            `Credenziale per '${saved.name}' salvata in ${
              saved.authMethod === 'credential-manager'
                ? KEYCHAIN_LABEL
                : 'Portable Encrypted Vault'
            }.`
          );
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          notify(`Errore salvataggio credenziale nel Vault: ${msg}`);
        });
    } else {
      finalizeSave();
    }
    setEditingSession(null);
  };

  const requestDeleteSession = (id: string) => {
    const target = sessions.find((s) => s.id === id);
    if (!target) return;
    setPendingDelete({ kind: 'session', id, name: target.name });
  };

  const handleDeleteSession = (id: string) => {
    setSessions((prev) => prev.filter((s) => s.id !== id));
    notify('Profilo sessione eliminato.');
  };

  const handleSaveFolder = (payload: {
    id?: string;
    name: string;
    parentId: string | null;
    colorScheme: TerminalColorSchemeId | null;
    bastionSessionId: string | null;
    accentColor: string | null;
  }) => {
    if (payload.id) {
      setFolders((prev) =>
        prev.map((f) =>
          f.id === payload.id
            ? {
                ...f,
                name: payload.name,
                parentId: payload.parentId,
                colorScheme: payload.colorScheme,
                bastionSessionId: payload.bastionSessionId,
                accentColor: payload.accentColor,
              }
            : f
        )
      );
      notify(`Cartella '${payload.name}' aggiornata.`);
    } else {
      const newFolder: SessionFolder = {
        id: makeId('fld'),
        name: payload.name,
        parentId: payload.parentId,
        colorScheme: payload.colorScheme,
        bastionSessionId: payload.bastionSessionId,
        accentColor: payload.accentColor,
      };
      setFolders((prev) => [...prev, newFolder]);
      notify(`Cartella '${payload.name}' creata.`);
    }
  };

  const requestDeleteFolder = (id: string) => {
    const target = folders.find((f) => f.id === id);
    if (!target) return;
    setPendingDelete({ kind: 'folder', id, name: target.name });
  };

  const handleDeleteFolder = (id: string) => {
    const target = folders.find((f) => f.id === id);
    if (!target) return;
    const promotedParent = target.parentId;
    setFolders((prev) =>
      prev
        .filter((f) => f.id !== id)
        .map((f) =>
          f.parentId === id ? { ...f, parentId: promotedParent } : f
        )
    );
    setSessions((prev) =>
      prev.map((s) =>
        s.folderId === id ? { ...s, folderId: promotedParent } : s
      )
    );
    notify(`Cartella '${target.name}' eliminata (contenuto spostato al livello superiore).`);
  };

  const handleImportYaml = (
    importedFolders: SessionFolder[],
    importedSessions: SessionProfile[],
    mode: 'merge' | 'replace'
  ) => {
    const merged = mergeImportedData(
      folders,
      sessions,
      importedFolders,
      importedSessions,
      mode
    );
    setFolders(merged.folders);
    setSessions(merged.sessions);

    // Ensure every imported SSH host has a ready simulated filesystem for SFTP
    setHostFsMap((prev) => {
      const next = { ...prev };
      for (const s of merged.sessions) {
        if (s.protocol === 'ssh' && !next[s.id]) {
          next[s.id] = cloneNode(INITIAL_HOST_FS['sess-prod-api']);
        }
      }
      return next;
    });

    notify(
      mode === 'replace'
        ? `Import YAML completato: sostituite con ${importedFolders.length} cartelle e ${importedSessions.length} sessioni.`
        : `Import YAML completato: unite ${importedFolders.length} cartelle e ${importedSessions.length} sessioni.`
    );
  };

  // SFTP actions
  const handleChangeSftpPath = (newPath: string, syncTerminal: boolean) => {
    setSftpPath(newPath);
    if (
      syncTerminal &&
      activeTab &&
      activePane &&
      activeSession?.protocol === 'ssh' &&
      !activePane.activeTuiMode
    ) {
      if (isTauriRuntime() && activeSshPtyId) {
        const escaped = newPath.replace(/"/g, '\\"');
        const bytes = new TextEncoder().encode(`cd "${escaped}"\r`);
        tauriBridge.writePtyInput(activeSshPtyId, bytes, true).catch(() => {});
        setTabs((prev) =>
          prev.map((t) =>
            t.tabId === activeTab.tabId
              ? {
                  ...t,
                  panes: t.panes.map((p) =>
                    p.paneId === activePane.paneId ? { ...p, cwd: newPath } : p
                  ),
                }
              : t
          )
        );
      } else {
        runCommandInPane(activeTab.tabId, activePane.paneId, `cd ${newPath}`, false);
      }
    }
  };

  const handleOpenSftpFile = (
    sessionId: string,
    fullPath: string,
    node: VirtualFileNode
  ) => {
    const sess = sessions.find((s) => s.id === sessionId);
    if (isTauriRuntime() && activeSshPtyId) {
      tauriBridge
        .sftpReadFile(activeSshPtyId, fullPath)
        .then((content) => {
          setSftpEditorState({
            sessionId,
            sessionName: sess?.name || 'SSH',
            fullPath,
            fileName: node.name,
            content,
          });
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          notify(`Errore apertura file SFTP: ${msg}`);
        });
      return;
    }
    setSftpEditorState({
      sessionId,
      sessionName: sess?.name || 'SSH',
      fullPath,
      fileName: node.name,
      content: node.content || '',
    });
  };

  const handleSaveSftpFile = (
    sessionId: string,
    fullPath: string,
    newContent: string
  ) => {
    if (isTauriRuntime() && activeSshPtyId) {
      tauriBridge
        .sftpWriteFile(activeSshPtyId, fullPath, newContent)
        .then(() => {
          setSftpRefreshTick((v) => v + 1);
          notify(`File ${fullPath} salvato sul server via SFTP.`);
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          notify(`Errore salvataggio SFTP: ${msg}`);
        });
      return;
    }
    const root = hostFsMap[sessionId];
    if (!root) return;
    const cloned = cloneNode(root);
    const node = findNodeByPath(cloned, fullPath);
    if (node && node.type === 'file') {
      node.content = newContent;
      node.size = new Blob([newContent]).size;
      node.modified = '2026-12-21 05:35';
      setHostFsMap((prev) => ({ ...prev, [sessionId]: cloned }));
      notify(`File ${fullPath} salvato sul server via SFTP.`);
    }
  };

  const enqueueSimulatedTransfer = (
    fileName: string,
    direction: 'upload' | 'download',
    sizeKb: number
  ) => {
    const id = makeId('xfer');
    const targetLabel =
      envProfile.citrixRdshMode && envProfile.sftpTransferTarget === 'citrix-client-drive'
        ? '\\\\Client\\C$\\Downloads'
        : 'C:\\Users\\claudio\\Downloads';
    const job: TransferJob = {
      id,
      fileName,
      direction,
      targetLabel,
      sizeKb,
      progress: 25,
      status: 'running',
    };
    setTransferJobs((prev) => [job, ...prev]);

    setTimeout(() => {
      setTransferJobs((prev) =>
        prev.map((j) => (j.id === id ? { ...j, progress: 72 } : j))
      );
    }, 350);

    setTimeout(() => {
      setTransferJobs((prev) =>
        prev.map((j) =>
          j.id === id ? { ...j, progress: 100, status: 'completed' } : j
        )
      );
      notify(
        direction === 'upload'
          ? `Upload SFTP completato: ${fileName}`
          : `Download SFTP completato in ${targetLabel}: ${fileName}`
      );
    }, 850);
  };

  const handleCreateSftpFolder = (
    sessionId: string,
    dirPath: string,
    name: string
  ) => {
    if (isTauriRuntime() && activeSshPtyId) {
      const targetPath = dirPath === '/' ? `/${name}` : `${dirPath}/${name}`;
      tauriBridge
        .sftpCreateDir(activeSshPtyId, targetPath)
        .then(() => {
          setSftpRefreshTick((v) => v + 1);
          notify(`Cartella SFTP '${name}' creata.`);
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          notify(`Errore creazione cartella SFTP: ${msg}`);
        });
      return;
    }
    const root = hostFsMap[sessionId];
    if (!root) return;
    const res = mutateFileSystem(root, dirPath, (dir) => {
      if (dir.children?.some((c) => c.name === name)) return false;
      dir.children?.push({
        name,
        type: 'dir',
        permissions: 'drwxr-xr-x',
        size: 4096,
        modified: '2026-12-21 05:35',
        children: [],
      });
      return true;
    });
    if (res.ok) {
      setHostFsMap((prev) => ({ ...prev, [sessionId]: res.updated }));
      notify(`Cartella SFTP '${name}' creata.`);
    } else {
      notify(`La cartella '${name}' esiste già.`);
    }
  };

  const handleUploadSimulatedFile = (
    sessionId: string,
    dirPath: string,
    name: string
  ) => {
    if (isTauriRuntime() && activeSshPtyId) {
      tauriBridge
        .pickLocalFile(sftpLocalDir || undefined)
        .then((localPath) => {
          if (!localPath) return;
          const fileName = localPath.split(/[\\/]/).pop() || 'upload.bin';
          const remotePath = dirPath === '/' ? `/${fileName}` : `${dirPath}/${fileName}`;
          const jobId = makeId('xfer');
          setTransferJobs((prev) => [
            {
              id: jobId,
              fileName,
              direction: 'upload',
              targetLabel: remotePath,
              sizeKb: 0,
              progress: 0,
              status: 'running',
            },
            ...prev,
          ]);
          return tauriBridge
            .sftpUploadFile(activeSshPtyId, localPath, remotePath, (prog) => {
              setTransferJobs((prev) =>
                prev.map((j) =>
                  j.id === jobId
                    ? {
                        ...j,
                        sizeKb: Math.max(0.1, (prog.totalBytes || prog.transferredBytes) / 1024),
                        progress: prog.percent,
                        status: prog.done ? 'completed' : 'running',
                      }
                    : j
                )
              );
            })
            .then(() => {
              setSftpRefreshTick((v) => v + 1);
              notify(`Upload SFTP completato: ${remotePath}`);
            })
            .catch((err: unknown) => {
              const msg = err instanceof Error ? err.message : String(err);
              setTransferJobs((prev) => prev.filter((j) => j.id !== jobId));
              notify(`Errore upload SFTP: ${msg}`);
            });
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          notify(`Errore selezione file locale: ${msg}`);
        });
      return;
    }
    const root = hostFsMap[sessionId];
    if (!root) return;
    const res = mutateFileSystem(root, dirPath, (dir) => {
      dir.children?.push({
        name,
        type: 'file',
        permissions: '-rw-r--r--',
        size: 1240,
        modified: '2026-12-21 05:36',
        content: `# File caricato via SFTP (russh-sftp chunked)\nservice: core-api\nreplicas: 3\n`,
      });
      return true;
    });
    if (res.ok) {
      setHostFsMap((prev) => ({ ...prev, [sessionId]: res.updated }));
      enqueueSimulatedTransfer(name, 'upload', 1.2);
    }
  };

  const handleDeleteSftpNode = (
    sessionId: string,
    dirPath: string,
    name: string
  ) => {
    if (isTauriRuntime() && activeSshPtyId) {
      const targetPath = dirPath === '/' ? `/${name}` : `${dirPath}/${name}`;
      const match = liveSftpChildren?.find((c) => c.name === name);
      const isDir = match?.type === 'dir';
      tauriBridge
        .sftpRemove(activeSshPtyId, targetPath, isDir)
        .then(() => {
          setSftpRefreshTick((v) => v + 1);
          notify(`Rimosso '${name}' via SFTP.`);
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          notify(`Errore rimozione SFTP: ${msg}`);
        });
      return;
    }
    const root = hostFsMap[sessionId];
    if (!root) return;
    const res = mutateFileSystem(root, dirPath, (dir) => {
      const idx = dir.children?.findIndex((c) => c.name === name) ?? -1;
      if (idx === -1) return false;
      dir.children?.splice(idx, 1);
      return true;
    });
    if (res.ok) {
      setHostFsMap((prev) => ({ ...prev, [sessionId]: res.updated }));
      notify(`Rimosso '${name}' via SFTP.`);
    }
  };

  const handleDownloadSftpFile = (fileName: string, sizeBytes: number) => {
    if (!isTauriRuntime() || !activeSshPtyId) {
      enqueueSimulatedTransfer(fileName, 'download', Math.max(0.4, sizeBytes / 1024));
      return;
    }
    const remotePath = sftpPath === '/' ? `/${fileName}` : `${sftpPath}/${fileName}`;
    const trimmedLocal = sftpLocalDir.trim().replace(/[\\/]+$/, '');
    const targetDir =
      trimmedLocal ||
      (envProfile.citrixRdshMode && envProfile.sftpTransferTarget === 'citrix-client-drive'
        ? '\\\\Client\\C$\\Downloads'
        : 'C:\\Users\\Public\\Downloads');
    const jobId = makeId('xfer');
    setTransferJobs((prev) => [
      {
        id: jobId,
        fileName,
        direction: 'download',
        targetLabel: targetDir,
        sizeKb: Math.max(0.1, sizeBytes / 1024),
        progress: 0,
        status: 'running',
      },
      ...prev,
    ]);
    tauriBridge
      .sftpDownloadFile(activeSshPtyId, remotePath, targetDir, (prog) => {
        setTransferJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  progress: prog.percent,
                  status: prog.done ? 'completed' : 'running',
                }
              : j
          )
        );
      })
      .then((savedPath) => {
        notify(`Download SFTP completato in ${savedPath}`);
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        setTransferJobs((prev) => prev.filter((j) => j.id !== jobId));
        notify(`Errore download SFTP: ${msg}`);
      });
  };

  // Macro actions
  const handleRunMacro = (macro: MacroItem) => {
    if (!activeTab || !activePane) return;
    const targetPanes = multiExecEnabled
      ? activeTab.panes.filter((p) => p.multiExecSelected && !p.activeTuiMode)
      : [activePane];
    if (targetPanes.length === 0) return;

    if (isTauriRuntime()) {
      const ptyIds = targetPanes
        .map((p) => panePtyMap[p.paneId])
        .filter((id): id is string => Boolean(id));
      if (ptyIds.length === 0) {
        notify('Nessuna sessione PTY/SSH attiva pronta per eseguire la macro.');
        return;
      }
      const encoder = new TextEncoder();
      macro.commands.forEach((cmd, idx) => {
        window.setTimeout(() => {
          tauriBridge
            .broadcastMultiExec(ptyIds, encoder.encode(`${cmd}\r`))
            .catch(() => {});
        }, idx * 180);
      });
      notify(
        `Macro '${macro.name}' avviata (${macro.commands.length} comandi sequenziali su ${ptyIds.length} ${
          ptyIds.length === 1 ? 'terminale' : 'terminali'
        }).`
      );
      return;
    }

    macro.commands.forEach((cmd) => {
      targetPanes.forEach((p) => {
        runCommandInPane(activeTab.tabId, p.paneId, cmd, false);
      });
    });
    notify(
      `Macro '${macro.name}' eseguita su ${targetPanes.length} ${
        targetPanes.length === 1 ? 'terminale' : 'terminali'
      }.`
    );
  };

  const handleJumpToPrototypeDemo = (mode: 'tmux' | 'textual' | 'citrix') => {
    setTopView('prototype');
    if (mode === 'citrix') {
      setAppSettings((prev) => ({ ...prev, citrixMode: 'on' }));
      setSidebarOpen(true);
      setSidebarTab('tunnels');
      notify('Modalità Citrix / RDSH attivata: rendering solido 30fps e guardia loopback.');
      return;
    }
    if (activeTab && activePane) {
      runCommandInPane(
        activeTab.tabId,
        activePane.paneId,
        mode === 'tmux' ? 'tmux' : 'textual-demo',
        false
      );
    }
  };

  const selectedMultiExecCount = useMemo(
    () => activeTab?.panes.filter((p) => p.multiExecSelected).length || 0,
    [activeTab]
  );

  // Rendi sempre visibile nello scroll orizzontale la scheda attiva quando cambia
  useEffect(() => {
    if (!activeTabId) return;
    const raf = window.requestAnimationFrame(() => {
      const el = tabElementRefs.current[activeTabId];
      if (el) {
        el.scrollIntoView({
          behavior: envProfile.citrixRdshMode ? 'auto' : 'smooth',
          block: 'nearest',
          inline: 'nearest',
        });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeTabId, tabs.length, envProfile.citrixRdshMode]);

  // Scorciatoie applicative riservate a Cmd+Shift+* (macOS) o Ctrl+Shift+* (Windows)
  // (lascia passare Ctrl+B, Tab, Esc, Alt+Frecce, F1–F12 al terminale/TUI)
  useEffect(() => {
    const handleAppShortcuts = (e: KeyboardEvent) => {
      const hasPrimaryMod = IS_MACOS
        ? e.metaKey && !e.ctrlKey
        : e.ctrlKey && !e.metaKey;
      if (!hasPrimaryMod || !e.shiftKey || e.altKey) return;
      const key = e.key.toUpperCase();
      switch (key) {
        case 'B':
          e.preventDefault();
          setSidebarOpen((prev) => !prev);
          break;
        case 'T':
          e.preventDefault();
          if (activeSession) {
            handleOpenSessionTab(activeSession);
          }
          break;
        case 'W':
          if (activeTab) {
            e.preventDefault();
            handleCloseTab(activeTab.tabId);
          }
          break;
        case 'D':
          if (activeTab && activeTab.kind !== 'ai-agent') {
            e.preventDefault();
            openSplitPicker(activeTab.tabId, 'split-vertical', activeSession);
          }
          break;
        case 'E':
          if (activeTab && activeTab.kind !== 'ai-agent') {
            e.preventDefault();
            openSplitPicker(activeTab.tabId, 'split-horizontal', activeSession);
          }
          break;
        case 'M':
          if (activeTab && activeTab.kind !== 'ai-agent') {
            e.preventDefault();
            setMultiExecEnabled((prev) => !prev);
          }
          break;
        case 'A':
          e.preventDefault();
          handleOpenAiAgentTab();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleAppShortcuts);
    return () => window.removeEventListener('keydown', handleAppShortcuts);
  });

  return (
    <div
      className={`h-screen flex flex-col bg-canvas text-strong overflow-hidden ${
        envProfile.citrixRdshMode ? 'citrix-mode' : ''
      }`}
    >
      {customTitlebar && <WindowControls />}
      {/* MAIN WORKSPACE */}
      {topView === 'blueprint' && (
        <BlueprintView
          activeSection={blueprintSection}
          onSelectSection={setBlueprintSection}
          onJumpToPrototypeDemo={handleJumpToPrototypeDemo}
          onNotify={notify}
        />
      )}
      <div className={topView === 'prototype' ? 'flex flex-1 min-h-0' : 'hidden'}>
          {sidebarOpen && (
            <SidebarPanel
              activeTab={sidebarTab}
              onSelectTab={setSidebarTab}
              sessions={sessions}
              folders={folders}
              onOpenCreateFolderModal={(parentId) =>
                setFolderModalState({
                  open: true,
                  editingFolder: null,
                  defaultParentId: parentId,
                })
              }
              onEditFolder={(folder) =>
                setFolderModalState({
                  open: true,
                  editingFolder: folder,
                  defaultParentId: folder.parentId,
                })
              }
              onDeleteFolder={requestDeleteFolder}
              activePane={activePane}
              activeSession={activeSession}
              hostFsMap={hostFsMap}
              liveSftpChildren={liveSftpChildren}
              sftpLoadState={sftpLoadState}
              sftpPath={sftpPath}
              sftpLocalDir={sftpLocalDir}
              onChangeSftpLocalDir={setSftpLocalDir}
              onBrowseSftpLocalDir={() => {
                if (!isTauriRuntime()) return;
                tauriBridge
                  .pickLocalFolder(sftpLocalDir || undefined)
                  .then((chosen) => {
                    if (chosen) setSftpLocalDir(chosen);
                  })
                  .catch(() => {});
              }}
              onChangeSftpPath={handleChangeSftpPath}
              onOpenSftpFile={handleOpenSftpFile}
              onCreateSftpFolder={handleCreateSftpFolder}
              onUploadSimulatedFile={handleUploadSimulatedFile}
              onDownloadSimulatedFile={handleDownloadSftpFile}
              onDeleteSftpNode={handleDeleteSftpNode}
              transferJobs={transferJobs}
              tunnels={tunnels}
              onToggleTunnel={handleToggleTunnel}
              onEditTunnel={(tunnel) => {
                setEditingTunnel(tunnel);
                setTunnelModalOpen(true);
              }}
              onDeleteTunnel={(id) => {
                if (isTauriRuntime()) {
                  tauriBridge.stopTunnel(id).catch(() => {});
                }
                setTunnels((prev) => prev.filter((t) => t.id !== id));
                notify('Tunnel SSH rimosso.');
              }}
              onOpenNewTunnelModal={() => {
                setEditingTunnel(null);
                setTunnelModalOpen(true);
              }}
              macros={macros}
              isRecordingMacro={isRecordingMacro}
              recordedCommands={recordedCommands}
              onStartRecordingMacro={() => {
                setIsRecordingMacro(true);
                setRecordedCommands([]);
                notify('Registrazione macro avviata: digita i comandi nel terminale.');
              }}
              onStopAndSaveMacro={(name, description) => {
                const newMacro: MacroItem = {
                  id: makeId('mac'),
                  name,
                  description,
                  commands: recordedCommands,
                  createdAt: '2026-12-21',
                };
                setMacros((prev) => [newMacro, ...prev]);
                setIsRecordingMacro(false);
                setRecordedCommands([]);
                notify(`Macro '${name}' salvata.`);
              }}
              onCancelRecordingMacro={() => {
                setIsRecordingMacro(false);
                setRecordedCommands([]);
              }}
              onRunMacro={handleRunMacro}
              onDeleteMacro={(id) => {
                setMacros((prev) => prev.filter((m) => m.id !== id));
                notify('Macro eliminata.');
              }}
              onOpenSessionTab={handleFocusOrOpenSessionTab}
              onOpenSessionNewTab={handleOpenSessionTab}
              onOpenSessionSplit={(sess) => {
                if (activeTab) {
                  handleSplitTabById(activeTab.tabId, 'split-vertical', sess);
                }
              }}
              onEditSession={(sess) => {
                setEditingSession(sess);
                setSessionModalOpen(true);
              }}
              onDeleteSession={requestDeleteSession}
              onOpenNewSessionModal={(folderId = null) => {
                setEditingSession(null);
                setDefaultSessionFolderId(folderId);
                setSessionModalOpen(true);
              }}
              onOpenYamlModal={(initialTab) =>
                setYamlModalState({ open: true, initialTab })
              }
              envProfile={envProfile}
              onChangeEnvProfile={(patch) =>
                setEnvProfile((prev) => ({ ...prev, ...patch }))
              }
              aiAgents={aiAgents}
              localMcp={localMcp}
              onOpenAiAgentTab={handleOpenAiAgentTab}
              onInstallAiAgent={handleInstallAiAgent}
              onRefreshAiAgents={handleRefreshAiAgents}
              onToggleMcpEnabled={() => {
                if (isTauriRuntime()) {
                  const action = localMcp.enabled
                    ? tauriBridge.mcpStopServer()
                    : tauriBridge.mcpStartServer();
                  action
                    .then((status) => {
                      setLocalMcp((prev) => ({
                        ...prev,
                        enabled: status.enabled,
                        port: status.port ?? prev.port,
                        authTokenPreview: status.authTokenPreview || prev.authTokenPreview,
                        permissions: status.permissions,
                      }));

                      // Collega/scollega subito il server MCP a tutte le sessioni agente AI già aperte
                      const openAgentTabs = tabs.filter(
                        (t) => t.kind === 'ai-agent' && t.agentState
                      );
                      if (openAgentTabs.length > 0) {
                        const now = new Date().toLocaleTimeString('it-IT', {
                          hour: '2-digit',
                          minute: '2-digit',
                        });
                        setTabs((prev) =>
                          prev.map((t) =>
                            t.kind === 'ai-agent' && t.agentState
                              ? {
                                  ...t,
                                  agentState: {
                                    ...t.agentState,
                                    mcpConnected: status.enabled,
                                    messages: [
                                      ...t.agentState.messages,
                                      {
                                        id: makeId('ai-mcp'),
                                        role: 'system',
                                        timestamp: now,
                                        text: status.enabled
                                          ? `Bridge MCP Connsole collegato (${status.endpoint}) · sessione ACP riconnessa con i tool MCP.`
                                          : 'Bridge MCP Connsole scollegato · sessione ACP aggiornata.',
                                      },
                                    ],
                                  },
                                }
                              : t
                          )
                        );
                        for (const agentTab of openAgentTabs) {
                          if (agentTab.agentState) {
                            startNativeAcpSession(
                              agentTab.tabId,
                              agentTab.agentState.agentId,
                              agentTab.agentState.hostCwd
                            );
                          }
                        }
                      }

                      notify(
                        status.enabled
                          ? `Server MCP locale avviato (${status.endpoint})${
                              openAgentTabs.length > 0
                                ? ` e collegato a ${openAgentTabs.length} session${
                                    openAgentTabs.length === 1 ? 'e' : 'i'
                                  } AI.`
                                : '.'
                            }`
                          : 'Server MCP locale arrestato.'
                      );
                    })
                    .catch((err: unknown) => {
                      const msg = err instanceof Error ? err.message : String(err);
                      notify(`Errore server MCP locale: ${msg}`);
                    });
                  return;
                }
                setLocalMcp((prev) => {
                  const next = !prev.enabled;
                  setTabs((prevTabs) =>
                    prevTabs.map((t) =>
                      t.kind === 'ai-agent' && t.agentState
                        ? { ...t, agentState: { ...t.agentState, mcpConnected: next } }
                        : t
                    )
                  );
                  notify(
                    next
                      ? `Server MCP locale avviato su 127.0.0.1:${prev.port}.`
                      : 'Server MCP locale arrestato.'
                  );
                  return { ...prev, enabled: next };
                });
              }}
              onToggleMcpPermission={(key: keyof McpPermissions) => {
                const nextPerms: McpPermissions = {
                  ...localMcp.permissions,
                  [key]: !localMcp.permissions[key],
                };
                if (isTauriRuntime()) {
                  tauriBridge
                    .mcpUpdatePermissions(nextPerms)
                    .then((status) => {
                      setLocalMcp((prev) => ({
                        ...prev,
                        permissions: status.permissions,
                      }));
                    })
                    .catch(() => {});
                }
                setLocalMcp((prev) => ({
                  ...prev,
                  permissions: nextPerms,
                }));
              }}
              onCopyMcpConfig={handleCopyMcpConfig}
              onNotify={notify}
            />
          )}

          {/* RIGHT WORKSPACE: WINDOWS 11 TABS + TOOLBAR + SPLIT TERMINALS */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-canvas">
            {/* Windows 11 Terminal Tab Strip */}
            <div
              data-tauri-drag-region
              className={`relative flex items-end justify-between gap-1.5 pl-2.5 ${
                customTitlebar ? 'pr-[164px]' : 'pr-2.5'
              } pt-1 bg-terminal border-b border-line shrink-0`}
              style={
                activeFrameColor
                  ? { borderBottomColor: isTerminalJoinedToTab ? 'transparent' : activeFrameColor }
                  : undefined
              }
            >
              {/* Bordo superiore del terminale: largo quanto il riquadro (stesso rientro px-2.5) e coperto dal tab attivo */}
              {isTerminalJoinedToTab && activeFrameColor && (
                <div
                  aria-hidden="true"
                  className="absolute inset-x-2.5 -bottom-px h-px pointer-events-none"
                  style={{ backgroundColor: activeFrameColor }}
                />
              )}
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                title={sidebarOpen ? 'Nascondi pannello laterale' : 'Mostra pannello laterale'}
                className="p-2 mb-1.5 text-muted hover:text-strong hover:bg-hover rounded cursor-pointer shrink-0"
              >
                <PanelLeft className="w-4 h-4" />
              </button>

              <div
                data-tauri-drag-region
                className="tab-strip-scroll flex-1 min-w-0 -mb-px overflow-x-auto overflow-y-hidden"
                onWheel={(e) => {
                  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                    e.currentTarget.scrollLeft += e.deltaY;
                  }
                }}
              >
                <div className="tab-strip-scroll-inner flex items-end gap-1.5 w-max pt-1">
                {tabs.map((tab) => {
                  const isCurrent = tab.tabId === activeTab?.tabId;
                  const isMenuOpen = tabContextMenu?.tabId === tab.tabId;
                  const isRenaming = renamingTabId === tab.tabId;
                  const primaryPane =
                    tab.panes.find((p) => p.paneId === tab.activePaneId) || tab.panes[0];
                  const primarySession =
                    tab.kind !== 'ai-agent' && primaryPane
                      ? sessions.find((s) => s.id === primaryPane.sessionId)
                      : undefined;
                  const tabAccent = primarySession
                    ? resolveSessionSettings(primarySession, folders).accentColor
                    : null;
                  const currentFrameColor = isCurrent ? activeFrameColor : null;
                  const tabCustomStyle: React.CSSProperties | undefined = currentFrameColor
                    ? {
                        borderTopWidth: '3px',
                        borderTopColor: currentFrameColor,
                        borderLeftColor: currentFrameColor,
                        borderRightColor: currentFrameColor,
                        // Sfondo opaco: il tab copre la linea sottostante e si fonde col terminale
                        backgroundColor: 'var(--color-terminal)',
                        backgroundImage: `linear-gradient(${currentFrameColor}42, ${currentFrameColor}42)`,
                      }
                    : tabAccent
                      ? {
                          borderTopWidth: '2px',
                          borderTopColor: tabAccent,
                          borderLeftColor: `${tabAccent}75`,
                          borderRightColor: `${tabAccent}75`,
                          borderBottomColor: `${tabAccent}75`,
                          backgroundColor: `${tabAccent}26`,
                        }
                      : undefined;
                  return (
                    <div
                      key={tab.tabId}
                      ref={(node) => {
                        if (node) {
                          tabElementRefs.current[tab.tabId] = node;
                        } else {
                          delete tabElementRefs.current[tab.tabId];
                        }
                      }}
                      style={tabCustomStyle}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        openTabMenuAt(tab.tabId, e.clientX, e.clientY);
                      }}
                      className={`group flex items-center gap-1.5 px-3 text-xs max-w-[270px] shrink-0 transition-colors ${
                        isCurrent
                          ? 'bg-hover border-t-2 border-t-accent border-x border-x-line text-strong font-semibold rounded-t-md pt-2 pb-2.5'
                          : 'bg-surface hover:bg-elevated border border-hairline text-muted hover:text-strong rounded-md py-1.5 mb-1.5'
                      }`}
                    >
                      {isRenaming ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const trimmed = renamingTabValue.trim();
                            if (trimmed) {
                              setTabs((prev) =>
                                prev.map((t) =>
                                  t.tabId === tab.tabId ? { ...t, title: trimmed } : t
                                )
                              );
                            }
                            setRenamingTabId(null);
                          }}
                          className="flex items-center gap-1.5 min-w-0"
                        >
                          <Terminal className="w-3.5 h-3.5 shrink-0 text-accent" />
                          <input
                            type="text"
                            value={renamingTabValue}
                            onChange={(e) => setRenamingTabValue(e.target.value)}
                            onBlur={() => {
                              const trimmed = renamingTabValue.trim();
                              if (trimmed) {
                                setTabs((prev) =>
                                  prev.map((t) =>
                                    t.tabId === tab.tabId ? { ...t, title: trimmed } : t
                                  )
                                );
                              }
                              setRenamingTabId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setRenamingTabId(null);
                              }
                            }}
                            autoFocus
                            className="w-32 px-1.5 py-0.5 bg-canvas border border-accent rounded text-xs text-strong font-medium outline-none"
                          />
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setActiveTabId(tab.tabId)}
                          className="flex items-center gap-2 truncate cursor-pointer pr-1"
                        >
                          {tab.kind === 'ai-agent' ? (
                            <Bot
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isCurrent
                                  ? 'text-violet'
                                  : 'text-subtle group-hover:text-violet'
                              }`}
                            />
                          ) : tab.kind === 'citrix-ica' ? (
                            <Monitor
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isCurrent
                                  ? 'text-accent'
                                  : 'text-subtle group-hover:text-accent'
                              }`}
                            />
                          ) : (
                            <Terminal
                              style={tabAccent ? { color: tabAccent } : undefined}
                              className={`w-3.5 h-3.5 shrink-0 ${
                                tabAccent
                                  ? ''
                                  : isCurrent
                                    ? 'text-accent'
                                    : 'text-subtle group-hover:text-accent'
                              }`}
                            />
                          )}
                          <span className="truncate">{tab.title}</span>
                          {tab.kind !== 'ai-agent' && tab.panes.length > 1 && (
                            <span
                              className={`font-mono text-[11px] tabular-nums ${
                                isCurrent ? 'text-accent' : 'text-subtle'
                              }`}
                            >
                              ({tab.panes.length})
                            </span>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isMenuOpen) {
                            setTabContextMenu(null);
                            return;
                          }
                          const rect = e.currentTarget.getBoundingClientRect();
                          openTabMenuAt(tab.tabId, rect.left, rect.bottom + 6);
                        }}
                        title="Azioni scheda (o tasto destro sul tab)"
                        aria-label="Azioni scheda"
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        className={`p-0.5 rounded cursor-pointer shrink-0 transition-opacity ${
                          isMenuOpen
                            ? 'bg-selected text-accent opacity-100'
                            : isCurrent
                              ? 'text-muted hover:text-accent hover:bg-selected'
                              : 'opacity-0 group-hover:opacity-100 focus:opacity-100 text-subtle hover:text-accent hover:bg-selected'
                        }`}
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCloseTab(tab.tabId)}
                        title="Chiudi scheda"
                        aria-label="Chiudi scheda"
                        className={`p-0.5 rounded cursor-pointer shrink-0 ${
                          isCurrent
                            ? 'text-muted hover:text-strong hover:bg-selected'
                            : 'text-subtle hover:text-danger hover:bg-selected'
                        }`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
                </div>
              </div>

              {/* + Button pinned outside the scroll container so it is ALWAYS visible */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (newTabMenu) {
                    setNewTabMenu(null);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  const menuWidth = 316;
                  const menuHeight = 400;
                  const x = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8));
                  const y = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - menuHeight - 8));
                  setTabContextMenu(null);
                  setNewTabMenu({ x, y, mode: 'session', search: '' });
                }}
                title="Nuovo tab: scegli Sessione o Agente AI (ACP)"
                aria-label="Nuovo tab"
                aria-haspopup="menu"
                aria-expanded={Boolean(newTabMenu)}
                className={`p-1.5 mb-1.5 rounded cursor-pointer shrink-0 transition-colors ${
                  newTabMenu
                    ? 'bg-selected text-accent'
                    : 'text-muted hover:text-strong hover:bg-hover'
                }`}
              >
                <Plus className="w-4 h-4" />
              </button>

              {/* Compact right-side controls (Multi-Exec + Citrix/Win11 runtime toggle) */}
              <div data-tauri-drag-region className="flex items-center gap-2 pr-2 pb-1.5 shrink-0">
                {activeTab?.kind !== 'ai-agent' && (
                  <button
                    type="button"
                    onClick={() => setMultiExecEnabled((v) => !v)}
                    title={multiExecEnabled ? 'Disattiva Multi-Exec' : 'Attiva Multi-Exec'}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border cursor-pointer whitespace-nowrap transition-colors ${
                      multiExecEnabled
                        ? 'bg-accent-soft border-accent/60 text-accent font-medium'
                        : 'bg-transparent border-transparent text-subtle hover:text-strong hover:bg-elevated'
                    }`}
                  >
                    <Radio className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">Multi-Exec</span>
                  </button>
                )}

                {SUPPORTS_CITRIX_FEATURES && (
                  <button
                    type="button"
                    onClick={() => openSettings('citrix')}
                    title="Apri le impostazioni della modalità Citrix"
                    className={`hidden xl:inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-mono cursor-pointer whitespace-nowrap transition-colors ${
                      envProfile.citrixRdshMode
                        ? 'bg-warning-soft text-warning border border-warning/45'
                        : 'text-subtle hover:text-strong hover:bg-elevated border border-transparent'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span>
                      {envProfile.citrixRdshMode
                        ? 'Citrix RDSH · 30fps'
                        : 'Windows 11 · WebGL'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openSettings()}
                  title="Impostazioni (Proxy, Font, Schemi colori personalizzati)"
                  aria-label="Impostazioni"
                  className="p-1.5 rounded text-subtle hover:text-strong hover:bg-elevated cursor-pointer transition-colors"
                >
                  <Settings className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* MULTI-EXEC BROADCAST BAR */}
            {multiExecEnabled && activeTab && activeTab.kind !== 'ai-agent' && (
              <form
                onSubmit={handleBroadcastMultiExec}
                className="flex flex-wrap items-center gap-2.5 px-3 py-2 bg-accent-soft border-b border-accent/35 shrink-0 text-xs"
              >
                <span className="font-semibold text-accent whitespace-nowrap">
                  Multi-Exec ({selectedMultiExecCount}/{activeTab.panes.length} pannelli)
                </span>
                <input
                  type="text"
                  value={multiExecInput}
                  onChange={(e) => setMultiExecInput(e.target.value)}
                  placeholder="Digita un comando da eseguire simultaneamente su tutti i pannelli selezionati (es. uptime, df -h, docker ps)..."
                  className="flex-1 min-w-[240px] px-3 py-1.5 bg-terminal border border-line rounded font-mono text-xs text-strong placeholder-faint"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-accent hover:bg-accent-strong text-on-accent font-semibold rounded cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  Invia a tutti
                </button>
              </form>
            )}

            {/* SPLIT TERMINAL PANES OR NATIVE AI AGENT ACP TAB (ALL TABS KEPT MOUNTED) */}
            <div
              className={`flex-1 min-h-0 overflow-hidden relative ${
                isTerminalJoinedToTab ? 'px-2.5 pb-2.5' : 'p-2.5'
              }`}
            >
              {tabs.length === 0 ? (
                <div className="h-full w-full flex flex-col items-center justify-center text-center gap-4 border border-dashed border-hairline rounded-md bg-terminal/60 p-6">
                  <ConnsoleLogo className="w-20 h-20" />
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-strong">
                      Nessuna scheda aperta
                    </h2>
                    <p className="text-xs text-subtle max-w-sm">
                      Apri una sessione dalla sidebar, clicca sul pulsante <span className="font-mono text-strong">+</span> oppure avvia una nuova connessione.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSession(null);
                        setDefaultSessionFolderId(null);
                        setSessionModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-accent hover:bg-accent-strong text-on-accent text-xs font-semibold rounded cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Nuova Sessione
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenAiAgentTab()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-elevated hover:bg-selected border border-line text-strong text-xs font-medium rounded cursor-pointer"
                    >
                      <Bot className="w-3.5 h-3.5 text-violet" />
                      Agente AI (ACP)
                    </button>
                  </div>
                </div>
              ) : (
                tabs.map((tab) => {
                  const isTabVisible = tab.tabId === activeTab?.tabId;
                  return (
                    <div
                      key={tab.tabId}
                      className={isTabVisible ? 'h-full w-full' : 'hidden'}
                    >
                      {tab.kind === 'citrix-ica' && tab.citrixState ? (
                        <CitrixIcaTabView
                          tabId={tab.tabId}
                          citrixState={tab.citrixState}
                          isVisible={isTabVisible && topView === 'prototype'}
                          overlayActive={Boolean(
                            sessionModalOpen ||
                              folderModalState.open ||
                              tunnelModalOpen ||
                              settingsModalOpen ||
                              yamlModalState.open ||
                              sftpEditorState ||
                              splitPickerState?.open ||
                              tabContextMenu ||
                              newTabMenu ||
                              mcpProposal ||
                              tunnelHostKey ||
                              vaultDialogOpen ||
                              pendingDelete ||
                              tunnelPasswordPrompt
                          )}
                          onUpdateState={(patch, nextTitle) =>
                            setTabs((prev) =>
                              prev.map((t) =>
                                t.tabId === tab.tabId && t.citrixState
                                  ? {
                                      ...t,
                                      title: nextTitle || t.title,
                                      citrixState: { ...t.citrixState, ...patch },
                                    }
                                  : t
                              )
                            )
                          }
                          onInstallCitrixWorkspace={handleInstallCitrixWorkspace}
                          onNotify={notify}
                        />
                      ) : tab.kind === 'ai-agent' && tab.agentState ? (
                        <AiAgentTabView
                          tabId={tab.tabId}
                          agentState={tab.agentState}
                          providers={aiAgents}
                          mcpState={localMcp}
                          citrixRdshMode={envProfile.citrixRdshMode}
                          openTerminalTabs={openTerminalTabs}
                          sessions={sessions}
                          onChangeHostCwd={(nextCwd) =>
                            setTabs((prev) =>
                              prev.map((t) =>
                                t.tabId === tab.tabId && t.agentState
                                  ? { ...t, agentState: { ...t.agentState, hostCwd: nextCwd } }
                                  : t
                              )
                            )
                          }
                          onChangeMode={(nextMode) =>
                            setTabs((prev) =>
                              prev.map((t) =>
                                t.tabId === tab.tabId && t.agentState
                                  ? { ...t, agentState: { ...t.agentState, mode: nextMode } }
                                  : t
                              )
                            )
                          }
                          onToggleAutoApprove={() => {
                            const nextVal = !Boolean(tab.agentState?.autoApprove);
                            tabAutoApproveRef.current[tab.tabId] = nextVal;
                            setTabs((prev) =>
                              prev.map((t) =>
                                t.tabId === tab.tabId && t.agentState
                                  ? {
                                      ...t,
                                      agentState: { ...t.agentState, autoApprove: nextVal },
                                    }
                                  : t
                              )
                            );
                            notify(
                              nextVal
                                ? 'Modalità Auto-Approva attivata per questo tab agente.'
                                : 'Modalità conferma manuale ripristinata.'
                            );
                          }}
                          onSelectModel={(modelId) => {
                            const acpId = acpSessionMapRef.current[tab.tabId];
                            if (isTauriRuntime() && acpId) {
                              tauriBridge
                                .acpSetModel(acpId, modelId)
                                .then(() => {
                                  setTabs((prev) =>
                                    prev.map((t) =>
                                      t.tabId === tab.tabId && t.agentState
                                        ? {
                                            ...t,
                                            agentState: {
                                              ...t.agentState,
                                              currentModelId: modelId,
                                            },
                                          }
                                        : t
                                    )
                                  );
                                  notify(`Modello agente cambiato in '${modelId}'.`);
                                })
                                .catch((err: unknown) => {
                                  const msg = err instanceof Error ? err.message : String(err);
                                  notify(`Errore cambio modello ACP: ${msg}`);
                                });
                            } else {
                              setTabs((prev) =>
                                prev.map((t) =>
                                  t.tabId === tab.tabId && t.agentState
                                    ? {
                                        ...t,
                                        agentState: {
                                          ...t.agentState,
                                          currentModelId: modelId,
                                        },
                                      }
                                    : t
                                )
                              );
                            }
                          }}
                          onRestartSession={() => {
                            const provider =
                              aiAgents.find((a) => a.id === tab.agentState?.agentId) ||
                              aiAgents[0];
                            setTabs((prev) =>
                              prev.map((t) =>
                                t.tabId === tab.tabId && t.agentState
                                  ? {
                                      ...t,
                                      agentState: {
                                        ...t.agentState,
                                        messages: createInitialAgentMessages(
                                          provider,
                                          t.agentState.hostCwd,
                                          localMcp.enabled
                                        ),
                                      },
                                    }
                                  : t
                              )
                            );
                            if (isTauriRuntime() && tab.agentState) {
                              startNativeAcpSession(tab.tabId, provider.id, tab.agentState.hostCwd);
                            }
                            notify(`Sessione ACP '${provider.name}' riavviata.`);
                          }}
                          onSendPrompt={(promptText, targetTerminalTabId) =>
                            handleSendAgentPrompt(tab.tabId, promptText, targetTerminalTabId)
                          }
                          onRespondPermission={(messageId, permission, decision) =>
                            handleRespondAgentPermission(
                              tab.tabId,
                              messageId,
                              permission,
                              decision
                            )
                          }
                        />
                      ) : (
                        <ResizableSplitPanes
                          tabId={tab.tabId}
                          layout={tab.layout}
                          items={tab.panes.map((pane, paneIdx) => {
                            const paneSession =
                              pane.sessionId === CMD_INSTALLER_SESSION.id
                                ? CMD_INSTALLER_SESSION
                                : sessions.find((s) => s.id === pane.sessionId) || sessions[0];
                            const resolved = resolveSessionSettings(paneSession, folders);
                            const themeSpec = resolveTerminalTheme(
                              resolved.colorScheme,
                              customThemes
                            );
                            const bastionSession = resolved.bastionSessionId
                              ? sessions.find((s) => s.id === resolved.bastionSessionId) || null
                              : null;
                            const autoTunnel = resolved.autoTunnelId
                              ? tunnels.find((t) => t.id === resolved.autoTunnelId) || null
                              : null;
                            return {
                              id: pane.paneId,
                              node: (
                                <TerminalPaneView
                                  pane={pane}
                                  session={paneSession}
                                  bastionSession={bastionSession}
                                  bastionSourceLabel={
                                    bastionSession
                                      ? formatSourceLabel(resolved.bastionSource)
                                      : undefined
                                  }
                                  themeSpec={themeSpec}
                                  accentColor={resolved.accentColor || DEFAULT_SESSION_ACCENT}
                                  joinedToTab={
                                    isTerminalJoinedToTab &&
                                    paneIdx < (tab.layout === 'split-horizontal' ? 1 : 2)
                                  }
                                  themeSourceLabel={formatSourceLabel(resolved.colorSchemeSource)}
                                  fontFamily={appSettings.terminalFontFamily}
                                  fontSize={appSettings.terminalFontSize}
                                  lineHeight={appSettings.terminalLineHeight}
                                  proxySettings={proxySettings}
                                  autoTunnel={autoTunnel}
                                  autoTunnelSourceLabel={
                                    autoTunnel
                                      ? formatSourceLabel(resolved.autoTunnelSource)
                                      : undefined
                                  }
                                  hostFs={hostFsMap[paneSession.id]}
                                  isActive={isTabVisible && tab.activePaneId === pane.paneId}
                                  multiExecEnabled={multiExecEnabled}
                                  citrixRdshMode={envProfile.citrixRdshMode}
                                  allowOsc52Clipboard={allowOsc52Policy}
                                  onFocus={() =>
                                    setTabs((prev) =>
                                      prev.map((t) =>
                                        t.tabId === tab.tabId
                                          ? { ...t, activePaneId: pane.paneId }
                                          : t
                                      )
                                    )
                                  }
                                  onRunCommand={(cmd) =>
                                    runCommandInPane(tab.tabId, pane.paneId, cmd)
                                  }
                                  onPtyReady={(ptyId) =>
                                    handlePanePtyReady(pane.paneId, paneSession, ptyId)
                                  }
                                  onCwdChange={(rawCwd) => {
                                    const applyCwd = (resolvedCwd: string) => {
                                      setTabs((prev) =>
                                        prev.map((t) =>
                                          t.tabId === tab.tabId
                                            ? {
                                                ...t,
                                                panes: t.panes.map((p) =>
                                                  p.paneId === pane.paneId
                                                    ? { ...p, cwd: resolvedCwd }
                                                    : p
                                                ),
                                              }
                                            : t
                                        )
                                      );
                                      if (
                                        paneSession.protocol === 'ssh' &&
                                        envProfile.followTerminalFolder &&
                                        isTabVisible &&
                                        tab.activePaneId === pane.paneId
                                      ) {
                                        setSftpPath(resolvedCwd);
                                      }
                                    };

                                    const ptyId = panePtyMap[pane.paneId];
                                    if (
                                      isTauriRuntime() &&
                                      paneSession.protocol === 'ssh' &&
                                      ptyId &&
                                      rawCwd.startsWith('~')
                                    ) {
                                      tauriBridge
                                        .sftpCanonicalize(ptyId, '.')
                                        .then((home) => {
                                          const suffix = rawCwd.slice(1);
                                          applyCwd(suffix ? `${home}${suffix}` : home);
                                        })
                                        .catch(() => applyCwd(rawCwd));
                                    } else {
                                      applyCwd(rawCwd);
                                    }
                                  }}
                                  onExitTui={() =>
                                    setTabs((prev) =>
                                      prev.map((t) =>
                                        t.tabId === tab.tabId
                                          ? {
                                              ...t,
                                              panes: t.panes.map((p) =>
                                                p.paneId === pane.paneId
                                                  ? {
                                                      ...p,
                                                      activeTuiMode: null,
                                                      outputLines: [
                                                        ...p.outputLines,
                                                        {
                                                          id: makeId('exit'),
                                                          text: '[connsole-pty] Ritorno al buffer principale (CSI ?1049l). Sync SFTP OSC 7 riattivato.',
                                                          tone: 'muted',
                                                        },
                                                      ],
                                                    }
                                                  : p
                                              ),
                                            }
                                          : t
                                      )
                                    )
                                  }
                                  onToggleMultiExecTarget={() =>
                                    setTabs((prev) =>
                                      prev.map((t) =>
                                        t.tabId === tab.tabId
                                          ? {
                                              ...t,
                                              panes: t.panes.map((p) =>
                                                p.paneId === pane.paneId
                                                  ? { ...p, multiExecSelected: !p.multiExecSelected }
                                                  : p
                                              ),
                                            }
                                          : t
                                      )
                                    )
                                  }
                                  onNotify={notify}
                                />
                              ),
                            };
                          })}
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

      {/* MODALS */}
      <SessionModal
        open={sessionModalOpen}
        editingSession={editingSession}
        folders={folders}
        sessions={sessions}
        tunnels={tunnels}
        customThemes={customThemes}
        defaultFolderId={defaultSessionFolderId}
        onClose={() => {
          setSessionModalOpen(false);
          setEditingSession(null);
          setDefaultSessionFolderId(null);
        }}
        onSave={handleSaveSession}
      />

      <FolderModal
        open={folderModalState.open}
        editingFolder={folderModalState.editingFolder}
        defaultParentId={folderModalState.defaultParentId}
        folders={folders}
        sessions={sessions}
        tunnels={tunnels}
        customThemes={customThemes}
        onClose={() =>
          setFolderModalState((prev) => ({ ...prev, open: false, editingFolder: null }))
        }
        onSave={handleSaveFolder}
      />

      <SettingsModal
        open={settingsModalOpen}
        initialTab={settingsInitialTab}
        citrixDetected={citrixDetected}
        settings={appSettings}
        proxyStatus={proxyStatus}
        customThemes={customThemes}
        onClose={() => setSettingsModalOpen(false)}
        onChangeSettings={(patch) =>
          setAppSettings((prev) => ({ ...prev, ...patch }))
        }
        onRefreshProxyStatus={refreshProxyStatus}
        onProxyStatus={setProxyStatus}
        onSaveCustomTheme={(theme) => {
          setCustomThemes((prev) => {
            const exists = prev.some((t) => t.id === theme.id);
            return exists
              ? prev.map((t) => (t.id === theme.id ? theme : t))
              : [...prev, theme];
          });
          notify(`Schema colori '${theme.name}' salvato.`);
        }}
        onDeleteCustomTheme={(id) => {
          setCustomThemes((prev) => prev.filter((t) => t.id !== id));
          notify('Schema colori personalizzato eliminato.');
        }}
        onNotify={notify}
      />

      <SftpEditorModal
        fileState={sftpEditorState}
        onClose={() => setSftpEditorState(null)}
        onSaveFile={handleSaveSftpFile}
      />

      <TunnelModal
        open={tunnelModalOpen}
        editingTunnel={editingTunnel}
        sshSessions={sessions.filter((s) => s.protocol === 'ssh')}
        citrixRdshMode={envProfile.citrixRdshMode}
        onClose={() => {
          setTunnelModalOpen(false);
          setEditingTunnel(null);
        }}
        onSave={(tunnel) => {
          const isEditing = Boolean(editingTunnel);
          setTunnels((prev) => {
            const exists = prev.some((t) => t.id === tunnel.id);
            return exists
              ? prev.map((t) => (t.id === tunnel.id ? tunnel : t))
              : [tunnel, ...prev];
          });
          if (isEditing && tunnel.active && isTauriRuntime()) {
            tauriBridge
              .stopTunnel(tunnel.id)
              .catch(() => {})
              .finally(() => {
                startNativeTunnel(tunnel, 'Riavviato');
              });
          }
          notify(
            isEditing
              ? `Tunnel '${tunnel.name}' aggiornato.`
              : `Tunnel '${tunnel.name}' salvato${tunnel.autoStart ? ' (autostart attivo)' : ''}.`
          );
          setEditingTunnel(null);
        }}
      />

      <SessionsYamlModal
        open={yamlModalState.open}
        initialTab={yamlModalState.initialTab}
        folders={folders}
        sessions={sessions}
        onClose={() => setYamlModalState((prev) => ({ ...prev, open: false }))}
        onImportConfirm={handleImportYaml}
        onNotify={notify}
      />

      {/* VS CODE-STYLE TAB CONTEXT MENU */}
      {tabContextMenu && (() => {
        const menuTabIndex = tabs.findIndex((t) => t.tabId === tabContextMenu.tabId);
        const menuTab = menuTabIndex >= 0 ? tabs[menuTabIndex] : null;
        if (!menuTab) return null;
        const isAiMenuTab = menuTab.kind === 'ai-agent';
        const menuPane =
          menuTab.panes.find((p) => p.paneId === menuTab.activePaneId) || menuTab.panes[0];
        const menuSession =
          sessions.find((s) => s.id === menuPane?.sessionId) || sessions[0];
        const canCloseThis = true;
        const canCloseOthers = tabs.length > 1;
        const canCloseRight = menuTabIndex < tabs.length - 1;
        const canSplit = !isAiMenuTab && menuTab.panes.length < 4;

        return (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setTabContextMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setTabContextMenu(null);
              }}
            />
            <div
              role="menu"
              style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
              className="fixed z-50 w-56 py-1 bg-elevated border border-line rounded-md shadow-xl text-xs text-strong"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  if (isAiMenuTab && menuTab.agentState) {
                    handleOpenAiAgentTab(menuTab.agentState.agentId);
                  } else {
                    handleOpenSessionTab(menuSession);
                  }
                  setTabContextMenu(null);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-selected cursor-pointer"
              >
                <CopyPlus className="w-3.5 h-3.5 text-accent shrink-0" />
                <span>{isAiMenuTab ? 'Duplica tab agente' : 'Duplica scheda'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setRenamingTabId(menuTab.tabId);
                  setRenamingTabValue(menuTab.title);
                  setTabContextMenu(null);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-selected cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-muted shrink-0" />
                <span>Rinomina scheda</span>
              </button>

              {!isAiMenuTab && menuTab.kind !== 'citrix-ica' && (
                <>
                  {menuPane && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        handleReconnectPane(menuTab.tabId, menuPane.paneId);
                        setTabContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-selected cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5 text-success shrink-0" />
                      <span>Riconnetti sessione</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canSplit}
                    onClick={() => {
                      openSplitPicker(menuTab.tabId, 'split-vertical', menuSession);
                      setTabContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-selected disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <Columns2 className="w-3.5 h-3.5 text-accent shrink-0" />
                    <span>Split a destra...</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canSplit}
                    onClick={() => {
                      openSplitPicker(menuTab.tabId, 'split-horizontal', menuSession);
                      setTabContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-selected disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <Rows2 className="w-3.5 h-3.5 text-accent shrink-0" />
                    <span>Split sotto...</span>
                  </button>

                  <div className="my-1 border-t border-line" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setEditingSession(menuSession);
                      setSessionModalOpen(true);
                      setTabContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-selected cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-muted shrink-0" />
                    <span>Modifica profilo sessione</span>
                  </button>
                </>
              )}

              <div className="my-1 border-t border-line" />

              {!isAiMenuTab && menuTab.panes.length > 1 && menuPane && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    handleClosePane(menuTab.tabId, menuPane.paneId);
                    setTabContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-selected cursor-pointer"
                >
                  <X className="w-3.5 h-3.5 text-warning shrink-0" />
                  <span>Chiudi pannello attivo ({menuSession.name})</span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                disabled={!canCloseThis}
                onClick={() => {
                  handleCloseTab(menuTab.tabId);
                  setTabContextMenu(null);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-selected disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                <X className="w-3.5 h-3.5 text-danger shrink-0" />
                <span>Chiudi scheda</span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!canCloseOthers}
                onClick={() => {
                  handleCloseOtherTabs(menuTab.tabId);
                  setTabContextMenu(null);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-selected disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                <span className="w-3.5 shrink-0" aria-hidden="true" />
                <span>Chiudi altre schede</span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!canCloseRight}
                onClick={() => {
                  handleCloseTabsToRight(menuTab.tabId);
                  setTabContextMenu(null);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-selected disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                <span className="w-3.5 shrink-0" aria-hidden="true" />
                <span>Chiudi schede a destra</span>
              </button>
            </div>
          </>
        );
      })()}

      {splitPickerState && (
        <SplitSessionModal
          open={splitPickerState.open}
          direction={splitPickerState.direction}
          currentSession={splitPickerState.currentSession}
          folders={folders}
          sessions={sessions}
          tunnels={tunnels}
          onClose={() => setSplitPickerState(null)}
          onSelectSession={(chosenSession) =>
            handleSplitTabById(
              splitPickerState.tabId,
              splitPickerState.direction,
              chosenSession
            )
          }
        />
      )}

      {/* + NEW TAB CHOOSER MENU (SESSION vs HOST AI AGENT) */}
      {newTabMenu && (() => {
        const q = newTabMenu.search.trim().toLowerCase();
        const filteredSessions = q
          ? sessions.filter((sess) => {
              const folderPath = getFolderPath(sess.folderId, folders).toLowerCase();
              return (
                sess.name.toLowerCase().includes(q) ||
                sess.host.toLowerCase().includes(q) ||
                sess.username.toLowerCase().includes(q) ||
                sess.protocol.toLowerCase().includes(q) ||
                folderPath.includes(q)
              );
            })
          : sessions;

        return (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setNewTabMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setNewTabMenu(null);
              }}
            />
            <div
              role="menu"
              style={{ left: newTabMenu.x, top: newTabMenu.y }}
              className="fixed z-50 w-[316px] bg-elevated border border-line rounded-md shadow-2xl overflow-hidden text-xs text-strong"
            >
              {/* 2-tab chooser: Sessione vs Agente AI */}
              <div className="grid grid-cols-2 gap-1 p-1.5 bg-canvas border-b border-hairline">
                <button
                  type="button"
                  onClick={() =>
                    setNewTabMenu((prev) => (prev ? { ...prev, mode: 'session' } : null))
                  }
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded text-xs cursor-pointer transition-colors ${
                    newTabMenu.mode === 'session'
                      ? 'bg-hover text-strong font-semibold border border-accent/50'
                      : 'text-muted hover:text-strong border border-transparent'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5 text-accent" />
                  Sessione
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setNewTabMenu((prev) => (prev ? { ...prev, mode: 'agent' } : null))
                  }
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded text-xs cursor-pointer transition-colors ${
                    newTabMenu.mode === 'agent'
                      ? 'bg-violet-soft text-strong font-semibold border border-violet/55'
                      : 'text-muted hover:text-strong border border-transparent'
                  }`}
                >
                  <Bot className="w-3.5 h-3.5 text-violet" />
                  Agente AI (ACP)
                </button>
              </div>

              {newTabMenu.mode === 'session' ? (
                <div>
                  {/* Live search input for sessions */}
                  <div className="p-2 border-b border-hairline bg-surface">
                    <div className="relative flex items-center">
                      <Search className="w-3.5 h-3.5 text-subtle absolute left-2.5 pointer-events-none" />
                      <input
                        type="text"
                        value={newTabMenu.search}
                        onChange={(e) =>
                          setNewTabMenu((prev) =>
                            prev ? { ...prev, search: e.target.value } : null
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && filteredSessions.length > 0) {
                            e.preventDefault();
                            handleOpenSessionTab(filteredSessions[0]);
                            setNewTabMenu(null);
                          }
                        }}
                        autoFocus
                        placeholder="Cerca sessione, host o cartella..."
                        className="w-full pl-8 pr-7 py-1.5 bg-terminal border border-line focus:border-accent rounded text-xs text-strong placeholder-faint outline-none"
                      />
                      {newTabMenu.search && (
                        <button
                          type="button"
                          onClick={() =>
                            setNewTabMenu((prev) => (prev ? { ...prev, search: '' } : null))
                          }
                          aria-label="Pulisci ricerca"
                          className="absolute right-2 text-subtle hover:text-strong cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-64 overflow-y-auto py-1">
                    {filteredSessions.length === 0 ? (
                      <div className="px-3 py-4 text-center text-[11px] text-subtle">
                        Nessuna sessione trovata per &quot;{newTabMenu.search}&quot;
                      </div>
                    ) : (
                      filteredSessions.map((sess) => {
                        const folderPath = getFolderPath(sess.folderId, folders);
                        return (
                          <button
                            key={sess.id}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              handleOpenSessionTab(sess);
                              setNewTabMenu(null);
                            }}
                            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-selected cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Terminal className="w-3.5 h-3.5 text-accent shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-strong truncate">
                                  {sess.name}
                                </div>
                                <div className="font-mono text-[10px] text-subtle truncate">
                                  {sess.protocol === 'ssh'
                                    ? `${sess.username}@${sess.host}:${sess.port}`
                                    : sess.protocol.toUpperCase()}
                                  {folderPath ? ` · ${folderPath}` : ''}
                                </div>
                              </div>
                            </div>
                            <span className="font-mono text-[10px] uppercase text-subtle shrink-0">
                              {sess.protocol}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="border-t border-hairline p-1 space-y-0.5">
                    {SUPPORTS_CITRIX_FEATURES && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setNewTabMenu(null);
                          handleOpenCitrixTab();
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-left text-info hover:bg-selected font-medium cursor-pointer"
                      >
                        <Monitor className="w-3.5 h-3.5 shrink-0" />
                        <span>Apri sessione Citrix (.ica)...</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setNewTabMenu(null);
                        setEditingSession(null);
                        setDefaultSessionFolderId(null);
                        setSessionModalOpen(true);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-left text-accent hover:bg-selected font-medium cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Crea nuova sessione...</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto py-1">
                  <div className="px-3 py-1.5 text-[10.5px] text-subtle border-b border-hairline">
                    Esecuzione locale sull&apos;host {OS_NAME} · Bridge MCP:{' '}
                    <span className={localMcp.enabled ? 'text-success' : 'text-subtle'}>
                      {localMcp.enabled ? 'attivo' : 'spento'}
                    </span>
                  </div>
                  {aiAgents.map((agent) => (
                    <button
                      key={agent.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        if (agent.detectedOnHost) {
                          handleOpenAiAgentTab(agent.id);
                        } else {
                          handleInstallAiAgent(agent);
                        }
                        setNewTabMenu(null);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-violet-soft cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Bot className="w-3.5 h-3.5 text-violet shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-strong truncate">
                            {agent.name}
                          </div>
                          <div className="font-mono text-[10px] text-subtle truncate">
                            {agent.command}
                            {agent.args.length ? ` ${agent.args.join(' ')}` : ''}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`font-mono text-[10px] shrink-0 ${
                          agent.detectedOnHost ? 'text-success' : 'text-info'
                        }`}
                      >
                        {agent.detectedOnHost ? 'Host' : 'Installa'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        );
      })()}

      <VaultUnlockDialog onOpenChange={setVaultDialogOpen} />

      {tunnelHostKey && (
        <HostKeyDialog question={tunnelHostKey.question} onAnswer={tunnelHostKey.answer} />
      )}

      {/* MCP COMMAND PROPOSAL CONFIRMATION MODAL (NEVER AUTO-EXECUTES) */}
      {mcpProposal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
          onClick={dismissMcpProposal}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-elevated border border-warning/50 rounded-md shadow-2xl overflow-hidden text-xs text-strong"
          >
            <div className="flex items-center justify-between px-4 py-3 bg-warning-soft border-b border-warning-line">
              <h3 className="text-sm font-semibold text-warning">
                Proposta comando MCP — Conferma richiesta
                {mcpProposals.length > 1 && ` (1 di ${mcpProposals.length})`}
              </h3>
              <button
                type="button"
                onClick={dismissMcpProposal}
                className="p-1 text-muted hover:text-strong rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="px-4 py-3.5 space-y-2.5 text-soft">
              <p>{mcpProposal.reason}</p>
              <div className="px-3 py-2 max-h-60 overflow-auto bg-terminal border border-line rounded font-mono text-[11.5px] text-accent whitespace-pre-wrap break-all">
                $ {showControlChars(mcpProposal.command)}
              </div>
              {/[\r\n]/.test(mcpProposal.command) && (
                <p className="text-[11px] text-danger">
                  Il comando contiene più righe (↵): ognuna viene eseguita appena inviata.
                </p>
              )}
              <p className="text-[11px] text-subtle">
                Sessione: <span className="font-mono text-strong">{sessionNameOfPty(mcpProposal.ptyId)}</span>. Nessun comando viene eseguito senza tua approvazione esplicita.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 px-4 py-3 bg-surface border-t border-hairline">
              <button
                type="button"
                onClick={() => {
                  dismissMcpProposal();
                  notify('Proposta comando MCP rifiutata.');
                }}
                className="px-3 py-1.5 bg-elevated hover:bg-selected border border-line text-strong rounded cursor-pointer"
              >
                Rifiuta
              </button>
              <button
                type="button"
                onClick={() => {
                  const payload = new TextEncoder().encode(`${mcpProposal.command}\r`);
                  tauriBridge
                    .broadcastMultiExec([mcpProposal.ptyId], payload)
                    .then(() => {
                      notify(`Comando MCP approvato ed eseguito: ${mcpProposal.command}`);
                    })
                    .catch((err: unknown) => {
                      const msg = err instanceof Error ? err.message : String(err);
                      notify(`Errore esecuzione comando MCP: ${msg}`);
                    });
                  dismissMcpProposal();
                }}
                className="px-3 py-1.5 bg-success hover:bg-success-strong text-on-accent font-semibold rounded cursor-pointer"
              >
                Approva ed esegui
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TUNNEL PASSWORD PROMPT MODAL (per tunnel ad-hoc su sessioni password-prompt) */}
      {tunnelPasswordPrompt && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setTunnelPasswordPrompt(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const prompt = tunnelPasswordPrompt;
              setTunnelPasswordPrompt(null);
              startNativeTunnel(prompt.tunnel, prompt.sourceNote, {
                password: prompt.needsTargetPassword ? prompt.targetPassword : undefined,
                bastionPassword: prompt.needsBastionPassword
                  ? prompt.bastionPassword
                  : undefined,
              });
            }}
            className="w-full max-w-md bg-elevated border border-line rounded-md shadow-2xl overflow-hidden text-xs text-strong"
          >
            <div className="flex items-center justify-between px-4 py-3 bg-surface border-b border-hairline">
              <h3 className="text-sm font-semibold text-strong">
                Autenticazione Tunnel · {tunnelPasswordPrompt.tunnel.name}
              </h3>
              <button
                type="button"
                onClick={() => setTunnelPasswordPrompt(null)}
                className="p-1 text-subtle hover:text-strong rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              {tunnelPasswordPrompt.needsBastionPassword && (
                <label className="block space-y-1.5">
                  <span className="text-muted font-medium">
                    Password Bastion ({tunnelPasswordPrompt.bastionLabel})
                  </span>
                  <input
                    type="password"
                    required
                    autoFocus
                    value={tunnelPasswordPrompt.bastionPassword}
                    onChange={(e) =>
                      setTunnelPasswordPrompt((prev) =>
                        prev ? { ...prev, bastionPassword: e.target.value } : null
                      )
                    }
                    className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong"
                  />
                </label>
              )}
              {tunnelPasswordPrompt.needsTargetPassword && (
                <label className="block space-y-1.5">
                  <span className="text-muted font-medium">
                    Password SSH ({tunnelPasswordPrompt.targetLabel})
                  </span>
                  <input
                    type="password"
                    required
                    autoFocus={!tunnelPasswordPrompt.needsBastionPassword}
                    value={tunnelPasswordPrompt.targetPassword}
                    onChange={(e) =>
                      setTunnelPasswordPrompt((prev) =>
                        prev ? { ...prev, targetPassword: e.target.value } : null
                      )
                    }
                    className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong"
                  />
                </label>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 px-4 py-3 bg-surface border-t border-hairline">
              <button
                type="button"
                onClick={() => setTunnelPasswordPrompt(null)}
                className="px-3 py-1.5 bg-elevated hover:bg-selected border border-line text-strong rounded cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 bg-accent hover:bg-accent-strong text-on-accent font-semibold rounded cursor-pointer"
              >
                Avvia tunnel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {pendingDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
          onClick={() => setPendingDelete(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setPendingDelete(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-elevated border border-line rounded-md shadow-2xl overflow-hidden text-xs text-strong"
          >
            <div className="flex items-center justify-between px-4 py-3 bg-surface border-b border-hairline">
              <h3 id="confirm-delete-title" className="text-sm font-semibold text-strong">
                {pendingDelete.kind === 'folder' ? 'Elimina cartella' : 'Elimina sessione'}
              </h3>
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                aria-label="Chiudi"
                className="p-1 text-subtle hover:text-strong rounded hover:bg-hover cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="px-4 py-3.5 space-y-2 text-soft leading-relaxed">
              <p>
                Confermi l&apos;eliminazione {pendingDelete.kind === 'folder' ? 'della cartella' : 'della sessione'}{' '}
                <span className="font-semibold text-strong">&quot;{pendingDelete.name}&quot;</span>?
              </p>
              {pendingDelete.kind === 'folder' && (
                <p className="text-[11px] text-subtle">
                  Le sessioni e sottocartelle contenute verranno spostate al livello superiore.
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 px-4 py-3 bg-surface border-t border-hairline">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="px-3 py-1.5 bg-elevated hover:bg-selected border border-line text-strong rounded cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  if (pendingDelete.kind === 'folder') {
                    handleDeleteFolder(pendingDelete.id);
                  } else {
                    handleDeleteSession(pendingDelete.id);
                  }
                  setPendingDelete(null);
                }}
                className="px-3 py-1.5 bg-danger-solid hover:bg-danger-solid-strong text-white font-semibold rounded cursor-pointer"
              >
                Elimina
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NON-INTRUSIVE TOAST */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 px-4 py-2.5 bg-elevated border border-accent/50 text-xs text-strong rounded-md shadow-lg max-w-md"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
