import React, { useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bot,
  ChevronDown,
  ChevronRight,
  Circle,
  Columns2,
  Copy,
  Download,
  FolderOpen,
  FolderPlus,
  Link2,
  LoaderCircle,
  Pencil,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  FolderClosedGlyph,
  FolderOpenGlyph,
  FolderUpGlyph,
  ProtocolHostGlyph,
  SftpFileGlyph,
} from './SidebarIcons';
import {
  AiAgentId,
  AiAgentProvider,
  EnvironmentProfile,
  HostFileSystems,
  LocalMcpState,
  MacroItem,
  McpPermissions,
  SessionFolder,
  SessionProfile,
  SidebarTab,
  SshTunnel,
  TerminalPane,
  TransferJob,
  SftpLoadState,
  VirtualFileNode,
} from '../types';
import { TERMINAL_THEMES } from '../data/terminalThemes';
import { getFolderPath, resolveSessionSettings } from '../utils/folderTree';
import { findNodeByPath } from '../utils/shellEngine';

interface SidebarPanelProps {
  activeTab: SidebarTab;
  onSelectTab: (tab: SidebarTab) => void;
  sessions: SessionProfile[];
  folders: SessionFolder[];
  onOpenCreateFolderModal: (parentId: string | null) => void;
  onEditFolder: (folder: SessionFolder) => void;
  onDeleteFolder: (id: string) => void;
  activePane?: TerminalPane;
  activeSession?: SessionProfile;
  hostFsMap: HostFileSystems;
  liveSftpChildren?: VirtualFileNode[] | null;
  sftpLoadState: SftpLoadState;
  sftpPath: string;
  sftpLocalDir: string;
  onChangeSftpLocalDir: (dir: string) => void;
  onBrowseSftpLocalDir: () => void;
  onChangeSftpPath: (newPath: string, syncTerminal: boolean) => void;
  onOpenSftpFile: (sessionId: string, fullPath: string, node: VirtualFileNode) => void;
  onCreateSftpFolder: (sessionId: string, dirPath: string, name: string) => void;
  onUploadSimulatedFile: (sessionId: string, dirPath: string, name: string) => void;
  onDownloadSimulatedFile: (fileName: string, sizeBytes: number) => void;
  onDeleteSftpNode: (sessionId: string, dirPath: string, name: string) => void;
  transferJobs: TransferJob[];
  tunnels: SshTunnel[];
  onToggleTunnel: (id: string) => void;
  onEditTunnel: (tunnel: SshTunnel) => void;
  onDeleteTunnel: (id: string) => void;
  onOpenNewTunnelModal: () => void;
  macros: MacroItem[];
  isRecordingMacro: boolean;
  recordedCommands: string[];
  onStartRecordingMacro: () => void;
  onStopAndSaveMacro: (name: string, description: string) => void;
  onCancelRecordingMacro: () => void;
  onRunMacro: (macro: MacroItem) => void;
  onDeleteMacro: (id: string) => void;
  onOpenSessionTab: (session: SessionProfile) => void;
  onOpenSessionNewTab: (session: SessionProfile) => void;
  onOpenSessionSplit: (session: SessionProfile) => void;
  onEditSession: (session: SessionProfile) => void;
  onDeleteSession: (id: string) => void;
  onOpenNewSessionModal: (defaultFolderId?: string | null) => void;
  onOpenYamlModal: (initialTab: 'export' | 'import') => void;
  envProfile: EnvironmentProfile;
  onChangeEnvProfile: (patch: Partial<EnvironmentProfile>) => void;
  aiAgents: AiAgentProvider[];
  localMcp: LocalMcpState;
  onOpenAiAgentTab: (agentId: AiAgentId) => void;
  onInstallAiAgent: (agent: AiAgentProvider) => void;
  onRefreshAiAgents?: () => void;
  onToggleMcpEnabled: () => void;
  onToggleMcpPermission: (key: keyof McpPermissions) => void;
  onCopyMcpConfig: () => void;
  onNotify: (msg: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const SidebarPanel: React.FC<SidebarPanelProps> = ({
  activeTab,
  onSelectTab,
  sessions,
  folders,
  onOpenCreateFolderModal,
  onEditFolder,
  onDeleteFolder,
  activePane,
  activeSession,
  hostFsMap,
  liveSftpChildren,
  sftpLoadState,
  sftpPath,
  sftpLocalDir,
  onChangeSftpLocalDir,
  onBrowseSftpLocalDir,
  onChangeSftpPath,
  onOpenSftpFile,
  onCreateSftpFolder,
  onUploadSimulatedFile,
  onDownloadSimulatedFile,
  onDeleteSftpNode,
  transferJobs,
  tunnels,
  onToggleTunnel,
  onEditTunnel,
  onDeleteTunnel,
  onOpenNewTunnelModal,
  macros,
  isRecordingMacro,
  recordedCommands,
  onStartRecordingMacro,
  onStopAndSaveMacro,
  onCancelRecordingMacro,
  onRunMacro,
  onDeleteMacro,
  onOpenSessionTab,
  onOpenSessionNewTab,
  onOpenSessionSplit,
  onEditSession,
  onDeleteSession,
  onOpenNewSessionModal,
  onOpenYamlModal,
  envProfile,
  onChangeEnvProfile,
  aiAgents,
  localMcp,
  onOpenAiAgentTab,
  onInstallAiAgent,
  onRefreshAiAgents,
  onToggleMcpEnabled,
  onToggleMcpPermission,
  onCopyMcpConfig,
  onNotify,
}) => {
  const [sessionSearch, setSessionSearch] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [savingMacroName, setSavingMacroName] = useState('');
  const [savingMacroDesc, setSavingMacroDesc] = useState('');

  const searchLower = sessionSearch.trim().toLowerCase();

  // Compute matching sessions and visible folders (including ancestors) when searching
  const { matchingSessionIds, visibleFolderIds } = useMemo(() => {
    if (!searchLower) {
      return {
        matchingSessionIds: new Set(sessions.map((s) => s.id)),
        visibleFolderIds: new Set(folders.map((f) => f.id)),
      };
    }

    const folderMap = new Map(folders.map((f) => [f.id, f]));
    const matchedSessions = new Set<string>();
    const visibleFolders = new Set<string>();

    const addWithAncestors = (folderId: string | null) => {
      let cur = folderId;
      const guard = new Set<string>();
      while (cur && !guard.has(cur)) {
        guard.add(cur);
        visibleFolders.add(cur);
        cur = folderMap.get(cur)?.parentId ?? null;
      }
    };

    for (const f of folders) {
      if (f.name.toLowerCase().includes(searchLower)) {
        addWithAncestors(f.id);
      }
    }

    for (const s of sessions) {
      const pathStr = getFolderPath(s.folderId, folders).toLowerCase();
      if (
        s.name.toLowerCase().includes(searchLower) ||
        s.host.toLowerCase().includes(searchLower) ||
        pathStr.includes(searchLower)
      ) {
        matchedSessions.add(s.id);
        addWithAncestors(s.folderId);
      }
    }

    return {
      matchingSessionIds: matchedSessions,
      visibleFolderIds: visibleFolders,
    };
  }, [sessions, folders, searchLower]);

  const countRecursiveSessions = (folderId: string): number => {
    const direct = sessions.filter(
      (s) => s.folderId === folderId && matchingSessionIds.has(s.id)
    ).length;
    const childFolders = folders.filter((f) => f.parentId === folderId);
    return (
      direct +
      childFolders.reduce((acc, child) => acc + countRecursiveSessions(child.id), 0)
    );
  };

  const renderSessionRow = (sess: SessionProfile, depth: number) => {
    const isCurrent = activeSession?.id === sess.id;
    const resolved = resolveSessionSettings(sess, folders);
    const themeSpec = TERMINAL_THEMES[resolved.colorScheme];
    const resolvedBastion = resolved.bastionSessionId
      ? sessions.find((s) => s.id === resolved.bastionSessionId) || null
      : null;

    const hostLabel =
      sess.protocol === 'ssh'
        ? sess.host
        : sess.protocol === 'wsl'
          ? 'WSL2'
          : sess.protocol === 'bash'
            ? 'Bash'
            : sess.protocol === 'cmd'
              ? 'CMD'
              : 'ConPTY';

    const rowTooltip = `${sess.name} · ${sess.protocol.toUpperCase()} ${
      sess.username ? `${sess.username}@` : ''
    }${sess.host}${sess.port > 0 ? `:${sess.port}` : ''} · Tema: ${themeSpec.name}${
      resolvedBastion ? ` · Bastion: ${resolvedBastion.name}` : ''
    }`;

    return (
      <div
        key={sess.id}
        className={`group flex items-center justify-between gap-1 pl-1.5 pr-1 h-[26px] rounded-xs border-l-2 transition-colors ${
          isCurrent
            ? 'bg-[#1B2537] border-l-[#4CC2FF] text-white'
            : 'border-l-transparent hover:bg-[#19202E] text-[#D8E1EE]'
        } ${depth === 0 ? 'mt-px' : ''}`}
      >
        <button
          type="button"
          onClick={() => onOpenSessionTab(sess)}
          title={rowTooltip}
          className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
        >
          <ProtocolHostGlyph protocol={sess.protocol} className="w-[15px] h-[15px] shrink-0" />
          <span
            className={`text-[11.5px] truncate ${
              isCurrent ? 'font-semibold text-white' : 'font-normal text-[#E2E8F0]'
            }`}
          >
            {sess.name}
          </span>
          {resolved.accentColor && (
            <span
              title={`Colore identificativo: ${resolved.accentColor}`}
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: resolved.accentColor }}
            />
          )}
          {resolvedBastion && (
            <span title={`Bastion Host: ${resolvedBastion.name}`} className="shrink-0">
              <Link2 className="w-2.5 h-2.5 text-[#FBBF24]" />
            </span>
          )}
        </button>

        {/* Compact inline host metadata, swapped on hover for quick actions */}
        <span className="font-mono text-[10px] text-[#66758C] truncate max-w-[82px] pr-1 group-hover:hidden shrink-0">
          {hostLabel}
        </span>

        <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onOpenSessionNewTab(sess)}
            title="Apri nuova scheda per questa sessione"
            className="p-0.5 text-[#8B98AD] hover:text-[#4ADE80] rounded hover:bg-[#252E40] cursor-pointer"
          >
            <Plus className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onOpenSessionSplit(sess)}
            title="Apri in pannello split"
            className="p-0.5 text-[#8B98AD] hover:text-[#4CC2FF] rounded hover:bg-[#252E40] cursor-pointer"
          >
            <Columns2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onEditSession(sess)}
            title="Modifica sessione"
            className="p-0.5 text-[#8B98AD] hover:text-[#E6EDF3] rounded hover:bg-[#252E40] cursor-pointer"
          >
            <Pencil className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onDeleteSession(sess.id)}
            title="Elimina sessione"
            className="p-0.5 text-[#8B98AD] hover:text-[#F87171] rounded hover:bg-[#252E40] cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  };

  const renderFolderBranch = (parentId: string | null, depth: number): React.ReactNode => {
    const childFolders = folders
      .filter((f) => f.parentId === parentId && visibleFolderIds.has(f.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'it'));

    const childSessions = sessions
      .filter((s) => s.folderId === parentId && matchingSessionIds.has(s.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'it'));

    return (
      <>
        {childFolders.map((folder) => {
          const isCollapsed = !searchLower && !!collapsedFolders[folder.id];
          const totalSessions = countRecursiveSessions(folder.id);
          const hasAnyChildFolders = folders.some((f) => f.parentId === folder.id);
          const hasAnyDirectSessions = sessions.some((s) => s.folderId === folder.id);
          const explicitTheme = folder.colorScheme
            ? TERMINAL_THEMES[folder.colorScheme]
            : null;
          const explicitBastion =
            folder.bastionSessionId && folder.bastionSessionId !== 'none'
              ? sessions.find((s) => s.id === folder.bastionSessionId) || null
              : null;

          return (
            <div key={folder.id} className={depth === 0 ? 'mt-0.5' : ''}>
              <div
                className={`group flex items-center justify-between gap-1 px-1 h-[25px] rounded-xs transition-colors ${
                  depth === 0
                    ? 'bg-[#181E2A]/80 hover:bg-[#1E2636]'
                    : 'hover:bg-[#1B2231]'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedFolders((prev) => ({
                      ...prev,
                      [folder.id]: !prev[folder.id],
                    }))
                  }
                  className="flex-1 min-w-0 flex items-center gap-1 text-left cursor-pointer"
                >
                  {isCollapsed ? (
                    <ChevronRight className="w-3 h-3 shrink-0 text-[#6E7D95]" />
                  ) : (
                    <ChevronDown className="w-3 h-3 shrink-0 text-[#8B9BB3]" />
                  )}
                  {isCollapsed ? (
                    <FolderClosedGlyph className="w-[15px] h-[15px] shrink-0" />
                  ) : (
                    <FolderOpenGlyph className="w-[15px] h-[15px] shrink-0" />
                  )}
                  <span
                    className={`truncate pl-0.5 ${
                      depth === 0
                        ? 'text-[11.5px] font-semibold text-[#D9E2EF]'
                        : 'text-[11.5px] font-medium text-[#C5D1E3]'
                    }`}
                  >
                    {folder.name}
                  </span>
                  {folder.accentColor && folder.accentColor !== 'none' && (
                    <span
                      title={`Colore identificativo cartella: ${folder.accentColor}`}
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: folder.accentColor }}
                    />
                  )}
                  {explicitBastion && (
                    <span
                      title={`Bastion Host cartella: ${explicitBastion.name}`}
                      className="shrink-0"
                    >
                      <Link2 className="w-2.5 h-2.5 text-[#FBBF24]" />
                    </span>
                  )}
                </button>

                <div className="flex items-center gap-0.5 shrink-0">
                  <span className="font-mono text-[10px] text-[#64738A] tabular-nums pr-1 group-hover:hidden">
                    {totalSessions}
                  </span>
                  <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCollapsedFolders((prev) => ({ ...prev, [folder.id]: false }));
                        onOpenCreateFolderModal(folder.id);
                      }}
                      title="Nuova sottocartella"
                      className="p-0.5 text-[#8B98AD] hover:text-[#F5B942] rounded hover:bg-[#252E40] cursor-pointer"
                    >
                      <FolderPlus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenNewSessionModal(folder.id)}
                      title="Nuova sessione in questa cartella"
                      className="p-0.5 text-[#8B98AD] hover:text-[#4CC2FF] rounded hover:bg-[#252E40] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditFolder(folder)}
                      title="Impostazioni cartella (tema, tunnel, posizione)"
                      className="p-0.5 text-[#8B98AD] hover:text-[#E6EDF3] rounded hover:bg-[#252E40] cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteFolder(folder.id)}
                      title="Elimina cartella"
                      className="p-0.5 text-[#8B98AD] hover:text-[#F87171] rounded hover:bg-[#252E40] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>

              {!isCollapsed && (
                <div className="ml-2.5 pl-2 border-l border-[#253044] space-y-px py-0.5">
                  {renderFolderBranch(folder.id, depth + 1)}
                  {!hasAnyChildFolders && !hasAnyDirectSessions && !searchLower && (
                    <div className="py-0.5 pl-1.5 text-[10.5px] text-[#58657A] italic">
                      Vuota
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {childSessions.map((sess) => renderSessionRow(sess, depth))}
      </>
    );
  };

  const hasAnyVisibleTreeItems =
    visibleFolderIds.size > 0 ||
    sessions.some((s) => s.folderId === null && matchingSessionIds.has(s.id));

  const activeSftpSession = useMemo(() => {
    if (activeSession?.protocol === 'ssh') return activeSession;
    return sessions.find((s) => s.protocol === 'ssh');
  }, [activeSession, sessions]);

  const currentSftpNode = useMemo(() => {
    if (!activeSftpSession) return null;
    if (liveSftpChildren !== null && liveSftpChildren !== undefined) {
      return {
        name: sftpPath,
        type: 'dir' as const,
        permissions: 'drwxr-xr-x',
        size: 0,
        modified: '',
        children: liveSftpChildren,
      };
    }
    const root = hostFsMap[activeSftpSession.id];
    return findNodeByPath(root, sftpPath) || root || null;
  }, [activeSftpSession, hostFsMap, liveSftpChildren, sftpPath]);

  const sftpBreadcrumbs = useMemo(() => {
    const parts = sftpPath.split('/').filter(Boolean);
    const crumbs: { label: string; path: string }[] = [{ label: '/', path: '/' }];
    let acc = '';
    for (const p of parts) {
      acc += `/${p}`;
      crumbs.push({ label: p, path: acc });
    }
    return crumbs;
  }, [sftpPath]);

  const handleCopyTunnelCli = (t: SshTunnel) => {
    const sess = sessions.find((s) => s.id === t.sessionId);
    const portToUse = envProfile.citrixRdshMode && t.ephemeralPort ? t.ephemeralPort : t.localPort;
    let flag = `-L 127.0.0.1:${portToUse}:${t.remoteHost}:${t.remotePort}`;
    if (t.type === 'remote') {
      flag = `-R ${t.remotePort}:127.0.0.1:${portToUse}`;
    } else if (t.type === 'dynamic') {
      flag = `-D 127.0.0.1:${portToUse}`;
    }
    const cli = `ssh -N ${flag} ${sess ? `${sess.username}@${sess.host} -p ${sess.port}` : 'user@bastion'}`;
    navigator.clipboard?.writeText(cli).catch(() => {});
    onNotify(`Comando copiato: ${cli}`);
  };

  return (
    <aside className="w-[292px] shrink-0 flex flex-col bg-[#151922] border-r border-[#262E3D] min-h-0">
      {/* Segmented Sidebar Mode Bar */}
      <div className="grid grid-cols-5 gap-1 p-1.5 bg-[#0A0D13] border-b border-[#2D384D] shrink-0">
        {([
          ['sessions', 'Sessioni'],
          ['sftp', 'SFTP'],
          ['tunnels', 'Tunnel'],
          ['macros', 'Macro'],
          ['agents', 'AI'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onSelectTab(key)}
            className={`py-2 text-[11px] rounded transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === key
                ? 'bg-[#1D2535] text-white font-semibold border border-[#4CC2FF]/55 shadow-xs'
                : 'text-[#A8B5C8] hover:text-white hover:bg-[#151B28] border border-transparent font-medium'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* PANEL 1: HIERARCHICAL SESSION MANAGER TREE */}
      {activeTab === 'sessions' && (
        <div className="flex flex-col flex-1 min-h-0">
          <div className="px-2 py-2 border-b border-[#262E3D] space-y-1.5 shrink-0">
            <div className="relative">
              <Search className="w-3 h-3 text-[#6E7C91] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={sessionSearch}
                onChange={(e) => setSessionSearch(e.target.value)}
                placeholder="Filtra sessioni, host o cartelle..."
                className="w-full pl-7 pr-2.5 py-1 bg-[#0D1016] border border-[#262E3D] focus:border-[#4CC2FF] rounded-xs text-[11.5px] text-[#E6EDF3] placeholder-[#64738A] outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-[10.5px]">
              <span className="font-mono text-[#7D8BA1] tabular-nums truncate pl-0.5">
                {folders.length} cartelle · {sessions.length} sessioni
              </span>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenNewSessionModal(null)}
                  title="Nuova sessione"
                  aria-label="Nuova sessione"
                  className="p-1 text-[#4CC2FF] hover:text-white hover:bg-[#1E2636] rounded cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenCreateFolderModal(null)}
                  title="Nuova cartella"
                  aria-label="Nuova cartella"
                  className="p-1 text-[#C9D4E3] hover:text-[#F5B942] hover:bg-[#1E2636] rounded cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
                <span className="w-px h-3 bg-[#262E3D] mx-0.5" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => onOpenYamlModal('import')}
                  title="Importa sessioni YAML"
                  aria-label="Importa sessioni YAML"
                  className="p-1 text-[#C9D4E3] hover:text-[#4CC2FF] hover:bg-[#1E2636] rounded cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenYamlModal('export')}
                  title="Esporta sessioni YAML"
                  aria-label="Esporta sessioni YAML"
                  className="p-1 text-[#C9D4E3] hover:text-[#4CC2FF] hover:bg-[#1E2636] rounded cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-1.5 py-1.5 space-y-px">
            {!hasAnyVisibleTreeItems ? (
              <div className="p-4 text-center space-y-2.5">
                {sessionSearch.trim() ? (
                  <>
                    <p className="text-xs text-[#8B98AD]">
                      Nessuna cartella o sessione corrisponde alla ricerca.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSessionSearch('')}
                      className="text-xs text-[#4CC2FF] hover:underline cursor-pointer"
                    >
                      Ripristina filtro
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-[#8B98AD]">
                      Nessuna sessione salvata.
                    </p>
                    <button
                      type="button"
                      onClick={() => onOpenNewSessionModal(null)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] text-xs font-semibold rounded cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Nuova sessione</span>
                    </button>
                  </>
                )}
              </div>
            ) : (
              renderFolderBranch(null, 0)
            )}
          </div>
        </div>
      )}

      {/* PANEL 2: SFTP INTEGRATED BROWSER (HIGH-DENSITY COMMANDER) */}
      {activeTab === 'sftp' && (
        <div className="flex flex-col flex-1 min-h-0">
          {!activeSftpSession ? (
            <div className="p-4 text-xs text-[#8B98AD] space-y-2">
              <p>Nessuna sessione SSH configurata per il browser SFTP.</p>
              <button
                type="button"
                onClick={() => onOpenNewSessionModal(null)}
                className="px-3 py-1.5 bg-[#4CC2FF] text-[#0D1016] font-semibold rounded cursor-pointer"
              >
                Crea sessione SSH
              </button>
            </div>
          ) : (
            <>
              <div className="px-2 py-2 border-b border-[#262E3D] space-y-1.5 shrink-0">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ProtocolHostGlyph protocol="ssh" className="w-3.5 h-3.5 shrink-0" />
                    <div className="min-w-0 leading-tight">
                      <div className="text-[11.5px] font-semibold text-[#E6EDF3] truncate">
                        {activeSftpSession.name}
                      </div>
                      <div className="text-[10px] font-mono text-[#7D8A9E] truncate">
                        {activeSftpSession.username}@{activeSftpSession.host}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setNewFolderOpen((v) => !v)}
                      title="Nuova cartella remota"
                      className="p-1 bg-[#1C222E] hover:bg-[#252E40] border border-[#262E3D] rounded text-[#F5B942] cursor-pointer"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUploadSimulatedFile(
                          activeSftpSession.id,
                          sftpPath,
                          `config-patch-${Math.floor(Math.random() * 90 + 10)}.yml`
                        )
                      }
                      title="Carica file via SFTP"
                      className="p-1 bg-[#1C222E] hover:bg-[#252E40] border border-[#262E3D] rounded text-[#4CC2FF] cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Clickable Remote Breadcrumb Path */}
                <div className="space-y-1">
                  <div className="text-[10px] font-medium text-[#7D8A9E] px-0.5">
                    Percorso remoto
                  </div>
                  <div className="flex flex-wrap items-center gap-0.5 text-[10.5px] font-mono text-[#8B98AD] bg-[#0D1016] border border-[#262E3D] rounded-xs px-1.5 py-0.5">
                    {sftpBreadcrumbs.map((c, idx) => (
                      <React.Fragment key={c.path}>
                        {idx > 1 && <span className="text-[#4B586E]">/</span>}
                        <button
                          type="button"
                          onClick={() =>
                            onChangeSftpPath(c.path, envProfile.followTerminalFolder)
                          }
                          className="hover:text-[#4CC2FF] cursor-pointer"
                        >
                          {c.label}
                        </button>
                      </React.Fragment>
                    ))}
                  </div>
                </div>

                {/* Local Host Folder for SFTP Download / Upload */}
                <div className="space-y-1">
                  <div className="text-[10px] font-medium text-[#7D8A9E] px-0.5">
                    Cartella locale (Download / Upload)
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={sftpLocalDir}
                      onChange={(e) => onChangeSftpLocalDir(e.target.value)}
                      placeholder="C:\Users\...\Downloads"
                      title={sftpLocalDir}
                      className="flex-1 min-w-0 bg-[#0D1016] border border-[#262E3D] focus:border-[#4CC2FF] rounded-xs px-1.5 py-1 text-[10.5px] font-mono text-[#E6EDF3] placeholder-[#64748B] outline-none"
                    />
                    <button
                      type="button"
                      onClick={onBrowseSftpLocalDir}
                      title="Scegli cartella locale sul PC"
                      className="p-1 bg-[#1C222E] hover:bg-[#252E40] border border-[#262E3D] rounded-xs text-[#4CC2FF] cursor-pointer shrink-0"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Compact Follow Terminal Folder (OSC 7) Toggle */}
                <label className="flex items-center justify-between gap-2 text-[10.5px] text-[#8E9CB2] cursor-pointer select-none px-0.5">
                  <span>Segui cartella terminale (OSC 7)</span>
                  <input
                    type="checkbox"
                    checked={envProfile.followTerminalFolder}
                    onChange={(e) =>
                      onChangeEnvProfile({ followTerminalFolder: e.target.checked })
                    }
                    className="accent-[#4CC2FF] cursor-pointer"
                  />
                </label>

                {activePane?.activeTuiMode && (
                  <div className="px-2 py-1 bg-[#1C222E] border border-[#262E3D] rounded-xs text-[10.5px] text-[#FBBF24]">
                    Sync OSC 7 in pausa: TUI ({activePane.activeTuiMode}) attiva.
                  </div>
                )}

                {envProfile.citrixRdshMode && (
                  <div className="flex items-center justify-between gap-1.5 text-[10.5px] text-[#9AA7BC]">
                    <span>Target:</span>
                    <select
                      value={envProfile.sftpTransferTarget}
                      onChange={(e) =>
                        onChangeEnvProfile({
                          sftpTransferTarget: e.target.value as 'local' | 'citrix-client-drive',
                        })
                      }
                      className="bg-[#0D1016] border border-[#262E3D] rounded-xs px-1.5 py-0.5 text-[10.5px] font-mono text-[#E6EDF3]"
                    >
                      <option value="citrix-client-drive">\\Client\C$\Downloads (ICA)</option>
                      <option value="local">C:\Users\claudio\Downloads</option>
                    </select>
                  </div>
                )}

                {newFolderOpen && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newFolderName.trim()) return;
                      onCreateSftpFolder(activeSftpSession.id, sftpPath, newFolderName.trim());
                      setNewFolderName('');
                      setNewFolderOpen(false);
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="Nome cartella..."
                      className="flex-1 bg-[#0D1016] border border-[#262E3D] rounded-xs px-2 py-0.5 text-[11.5px] text-[#E6EDF3]"
                      autoFocus
                    />
                    <button
                      type="submit"
                      className="px-2 py-0.5 bg-[#4CC2FF] text-[#0D1016] font-semibold text-[11px] rounded-xs cursor-pointer"
                    >
                      Crea
                    </button>
                  </form>
                )}
              </div>

              {/* High-Density Column Header */}
              <div className="flex items-center justify-between px-2.5 py-1 bg-[#11151E] border-b border-[#222A3A] text-[10px] font-mono uppercase tracking-wider text-[#66758C] shrink-0">
                <span>Nome</span>
                <span>Dim.</span>
              </div>

              {/* Remote File List (Compact Single-Line Rows, Directories First) */}
              <div
                className="flex-1 overflow-y-auto px-1 py-1 space-y-px"
                aria-busy={sftpLoadState !== 'idle'}
              >
                {sftpPath !== '/' && (
                  <button
                    type="button"
                    onClick={() => {
                      const parent =
                        sftpPath.split('/').slice(0, -1).join('/') || '/';
                      onChangeSftpPath(parent, envProfile.followTerminalFolder);
                    }}
                    className="w-full h-[24px] flex items-center gap-1.5 px-1.5 text-[11.5px] font-mono text-[#8B98AD] hover:text-white hover:bg-[#1C2333] rounded-xs cursor-pointer"
                  >
                    <FolderUpGlyph className="w-[15px] h-[15px] shrink-0" />
                    <span>..</span>
                  </button>
                )}

                {sftpLoadState === 'slow' ? (
                  <div
                    role="status"
                    className="flex flex-col items-center gap-2 p-5 text-xs text-[#8B98AD] text-center"
                  >
                    <LoaderCircle className="w-5 h-5 text-[#4CC2FF] animate-spin" />
                    <span className="max-w-full break-words">
                      Apertura di{' '}
                      <span className="font-mono text-[#CBD5E1]">
                        {sftpPath.split('/').filter(Boolean).pop() || '/'}
                      </span>
                      …
                    </span>
                  </div>
                ) : (currentSftpNode?.children || []).length === 0 ? (
                  <div className="p-4 text-xs text-[#7D8A9E] text-center">
                    Cartella remota vuota.
                  </div>
                ) : (
                  [...(currentSftpNode?.children || [])]
                    .sort((a, b) => {
                      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
                      return a.name.localeCompare(b.name, 'it');
                    })
                    .map((item) => {
                      const fullPath =
                        sftpPath === '/' ? `/${item.name}` : `${sftpPath}/${item.name}`;
                      const itemTitle = `${item.name} · ${item.permissions} · ${
                        item.type === 'dir' ? 'Cartella' : formatBytes(item.size)
                      } · ${item.modified}`;
                      return (
                        <div
                          key={item.name}
                          // In caricamento l'elenco è ancora quello della cartella precedente: niente clic
                          className={`group h-[25px] flex items-center justify-between gap-1 px-1.5 rounded-xs hover:bg-[#1A2130] ${
                            sftpLoadState === 'idle' ? '' : 'pointer-events-none'
                          }`}
                        >
                          <button
                            type="button"
                            title={itemTitle}
                            onClick={() => {
                              if (item.type === 'dir') {
                                onChangeSftpPath(fullPath, envProfile.followTerminalFolder);
                              } else {
                                onOpenSftpFile(activeSftpSession.id, fullPath, item);
                              }
                            }}
                            className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                          >
                            {item.type === 'dir' ? (
                              <FolderClosedGlyph className="w-[15px] h-[15px] shrink-0" />
                            ) : (
                              <SftpFileGlyph
                                fileName={item.name}
                                className="w-[15px] h-[15px] shrink-0"
                              />
                            )}
                            <span
                              className={`text-[11.5px] truncate font-mono ${
                                item.type === 'dir'
                                  ? 'text-[#E6EDF3] font-medium'
                                  : 'text-[#CBD5E1]'
                              }`}
                            >
                              {item.name}
                            </span>
                          </button>

                          <span className="font-mono text-[10px] text-[#66758C] tabular-nums shrink-0 group-hover:hidden">
                            {item.type === 'dir' ? 'dir' : formatBytes(item.size)}
                          </span>

                          <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
                            {item.type === 'file' && (
                              <button
                                type="button"
                                onClick={() =>
                                  onDownloadSimulatedFile(item.name, item.size)
                                }
                                title="Scarica file"
                                className="p-0.5 text-[#8B98AD] hover:text-[#4CC2FF] rounded hover:bg-[#252E40] cursor-pointer"
                              >
                                <ArrowDownToLine className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onDeleteSftpNode(activeSftpSession.id, sftpPath, item.name)
                              }
                              title="Elimina"
                              className="p-0.5 text-[#8B98AD] hover:text-[#F87171] rounded hover:bg-[#252E40] cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                )}
              </div>

              {/* Async SFTP Transfer Queue */}
              {transferJobs.length > 0 && (
                <div className="p-2.5 border-t border-[#262E3D] bg-[#11151D] space-y-2 shrink-0">
                  <div className="text-[11px] font-medium text-[#9AA7BC]">
                    Coda trasferimenti asincroni
                  </div>
                  {transferJobs.slice(0, 3).map((job) => (
                    <div key={job.id} className="space-y-1 text-[11px]">
                      <div className="flex items-center justify-between gap-2 font-mono">
                        <span className="flex items-center gap-1 truncate text-[#E6EDF3]">
                          {job.direction === 'upload' ? (
                            <ArrowUpFromLine className="w-3 h-3 text-[#4CC2FF] shrink-0" />
                          ) : (
                            <ArrowDownToLine className="w-3 h-3 text-[#4ADE80] shrink-0" />
                          )}
                          <span className="truncate">{job.fileName}</span>
                        </span>
                        <span className="text-[#8B98AD] tabular-nums shrink-0">
                          {job.progress}%
                        </span>
                      </div>
                      <div className="h-1 bg-[#1C222E] rounded overflow-hidden">
                        <div
                          className={`h-full ${
                            job.status === 'completed' ? 'bg-[#22C55E]' : 'bg-[#4CC2FF]'
                          }`}
                          style={{ width: `${job.progress}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* PANEL 3: SSH TUNNELS (PORT FORWARDING) */}
      {activeTab === 'tunnels' && (
        <div className="flex flex-col flex-1 min-h-0">
          <div className="p-3 border-b border-[#262E3D] space-y-2 shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#E6EDF3]">
                Port Forwarding SSH
              </span>
              <button
                type="button"
                onClick={onOpenNewTunnelModal}
                className="inline-flex items-center gap-1 text-xs text-[#4CC2FF] hover:text-[#70D0FF] font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Nuovo Tunnel
              </button>
            </div>
            {envProfile.citrixRdshMode && (
              <div className="p-2 bg-[#1C222E] border border-[#F59E0B]/40 rounded text-[11px] text-[#FBBF24] leading-relaxed">
                Guardia RDSH attiva: su Citrix 127.0.0.1 è condiviso tra utenti. Le porte locali vengono rimappate su porte effimere isolate.
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {tunnels.length === 0 ? (
              <div className="p-4 text-center space-y-2">
                <p className="text-xs text-[#8B98AD]">Nessun tunnel SSH configurato.</p>
                <button
                  type="button"
                  onClick={onOpenNewTunnelModal}
                  className="px-3 py-1.5 bg-[#4CC2FF] text-[#0D1016] text-xs font-semibold rounded cursor-pointer"
                >
                  Configura primo tunnel
                </button>
              </div>
            ) : (
              tunnels.map((t) => {
                const bastion = sessions.find((s) => s.id === t.sessionId);
                const shownLocalPort =
                  envProfile.citrixRdshMode && t.ephemeralPort
                    ? t.ephemeralPort
                    : t.localPort;
                return (
                  <div
                    key={t.id}
                    className="p-2.5 bg-[#11151D] border border-[#262E3D] rounded space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-medium text-[#E6EDF3] truncate">
                            {t.name}
                          </span>
                          {t.autoStart && (
                            <span
                              title="Avvio automatico all'apertura della sessione SSH"
                              className="px-1 py-px text-[9.5px] font-semibold uppercase tracking-wide rounded bg-[#162736] text-[#4CC2FF] border border-[#4CC2FF]/35 shrink-0"
                            >
                              Auto
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#7D8A9E] truncate">
                          {t.type === 'local'
                            ? 'Local (-L)'
                            : t.type === 'remote'
                              ? 'Remote (-R)'
                              : 'SOCKS5 (-D)'}{' '}
                          · {bastion?.name || 'SSH'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onToggleTunnel(t.id)}
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium rounded border cursor-pointer shrink-0 ${
                          t.active
                            ? 'bg-[#14291E] border-[#22C55E]/50 text-[#4ADE80]'
                            : 'bg-[#1C222E] border-[#2D374B] text-[#9AA7BC] hover:text-white'
                        }`}
                      >
                        {t.active && (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] shrink-0"
                            title="Keepalive SSH attivo ogni 15s"
                          />
                        )}
                        {t.active ? 'Attivo' : 'Avvia'}
                      </button>
                    </div>

                    <div className="px-2 py-1.5 bg-[#0A0D12] border border-[#1E2533] rounded font-mono text-[11px] text-[#C9D4E3] tabular-nums">
                      {t.type === 'dynamic' ? (
                        <span>127.0.0.1:{shownLocalPort} -&gt; SOCKS5</span>
                      ) : (
                        <span>
                          :{shownLocalPort} -&gt; {t.remoteHost}:{t.remotePort}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-[#7D8A9E]">
                      <span className="font-mono tabular-nums truncate">
                        {t.active ? (
                          <>
                            {t.activeConnections ?? 0} conn · {t.transferredKb} KB
                            {t.dedicatedSsh ? ' · SSH ad-hoc' : ''}
                          </>
                        ) : envProfile.citrixRdshMode && t.ephemeralPort ? (
                          `Effimera (orig. ${t.localPort})`
                        ) : (
                          `${t.transferredKb} KB`
                        )}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onEditTunnel(t)}
                          title="Modifica tunnel"
                          className="p-1 text-[#8B98AD] hover:text-[#E6EDF3] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyTunnelCli(t)}
                          title="Copia comando ssh"
                          className="p-1 text-[#8B98AD] hover:text-[#4CC2FF] cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTunnel(t.id)}
                          title="Elimina tunnel"
                          className="p-1 text-[#8B98AD] hover:text-[#F87171] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* PANEL 4: MACROS & LIVE RECORDER */}
      {activeTab === 'macros' && (
        <div className="flex flex-col flex-1 min-h-0">
          <div className="p-3 border-b border-[#262E3D] space-y-2.5 shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#E6EDF3]">
                Macro &amp; Automazione
              </span>
              {!isRecordingMacro ? (
                <button
                  type="button"
                  onClick={onStartRecordingMacro}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#1C222E] hover:bg-[#262F40] border border-[#2D374B] rounded text-xs text-[#FBBF24] cursor-pointer"
                >
                  <Circle className="w-3 h-3 fill-[#F59E0B] text-[#F59E0B]" />
                  Registra
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onCancelRecordingMacro}
                  className="inline-flex items-center gap-1 px-2 py-1 bg-[#2A181B] border border-[#EF4444]/40 rounded text-xs text-[#F87171] cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Annulla
                </button>
              )}
            </div>

            {isRecordingMacro && (
              <div className="p-2.5 bg-[#1C222E] border border-[#F59E0B]/40 rounded space-y-2">
                <div className="text-[11px] font-medium text-[#FBBF24]">
                  Registrazione attiva ({recordedCommands.length} comandi catturati)
                </div>
                <p className="text-[11px] text-[#9AA7BC]">
                  Esegui i comandi nel terminale attivo, poi salva la sequenza.
                </p>
                {recordedCommands.length > 0 && (
                  <div className="p-1.5 bg-[#0A0D12] rounded font-mono text-[11px] text-[#C9D4E3] max-h-20 overflow-y-auto space-y-0.5">
                    {recordedCommands.map((c, idx) => (
                      <div key={idx} className="truncate">
                        {idx + 1}. {c}
                      </div>
                    ))}
                  </div>
                )}
                <input
                  type="text"
                  value={savingMacroName}
                  onChange={(e) => setSavingMacroName(e.target.value)}
                  placeholder="Nome macro..."
                  className="w-full px-2 py-1 bg-[#0D1016] border border-[#262E3D] rounded text-xs text-[#E6EDF3]"
                />
                <input
                  type="text"
                  value={savingMacroDesc}
                  onChange={(e) => setSavingMacroDesc(e.target.value)}
                  placeholder="Descrizione breve (opzionale)"
                  className="w-full px-2 py-1 bg-[#0D1016] border border-[#262E3D] rounded text-xs text-[#E6EDF3]"
                />
                <button
                  type="button"
                  disabled={recordedCommands.length === 0 || !savingMacroName.trim()}
                  onClick={() => {
                    onStopAndSaveMacro(
                      savingMacroName.trim(),
                      savingMacroDesc.trim() || 'Sequenza registrata dal terminale'
                    );
                    setSavingMacroName('');
                    setSavingMacroDesc('');
                  }}
                  className="w-full py-1.5 bg-[#4CC2FF] disabled:opacity-40 text-[#0D1016] font-semibold text-xs rounded cursor-pointer"
                >
                  Salva Macro
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {macros.length === 0 ? (
              <div className="p-4 text-center text-xs text-[#8B98AD]">
                Nessuna macro salvata. Premi &quot;Registra&quot; per catturare i comandi dal terminale.
              </div>
            ) : (
              macros.map((m) => (
                <div
                  key={m.id}
                  className="p-2.5 bg-[#11151D] border border-[#262E3D] rounded space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#E6EDF3] truncate">
                        {m.name}
                      </div>
                      <div className="text-[11px] text-[#7D8A9E] line-clamp-2">
                        {m.description}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteMacro(m.id)}
                      title="Elimina macro"
                      className="p-1 text-[#7D8A9E] hover:text-[#F87171] cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="p-1.5 bg-[#0A0D12] border border-[#1E2533] rounded font-mono text-[11px] text-[#9AA7BC] space-y-0.5">
                    {m.commands.map((cmd, idx) => (
                      <div key={idx} className="truncate">
                        $ {cmd}
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => onRunMacro(m)}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 bg-[#1C222E] hover:bg-[#252E40] border border-[#2D374B] text-xs font-medium text-[#4CC2FF] rounded cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    Esegui ({m.commands.length} comandi)
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 5: AI AGENTS (ACP) + LOCAL MCP SERVER */}
      {activeTab === 'agents' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-2.5 space-y-3">
          {/* Local Host ACP Agents */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]">
                <Bot className="w-3.5 h-3.5 text-[#A78BFA]" />
                <span>Agenti Host (ACP)</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] text-[#7D8FA8]">JSON-RPC stdio</span>
                {onRefreshAiAgents && (
                  <button
                    type="button"
                    onClick={onRefreshAiAgents}
                    title="Riscansiona CLI installati nel PATH"
                    className="p-0.5 text-[#8B98AD] hover:text-[#4CC2FF] rounded hover:bg-[#1C222E] cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-[#8B98AD] px-0.5 leading-snug">
              Girano direttamente sull&apos;host Windows in un tab dedicato, separati dalle sessioni SSH/WSL.
            </p>

            <div className="space-y-1.5 pt-0.5">
              {aiAgents.map((agent) => (
                <div
                  key={agent.id}
                  className="p-2.5 bg-[#11151D] border border-[#262E3D] rounded space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#E6EDF3] truncate">
                        {agent.name}
                      </div>
                      <div className="font-mono text-[10.5px] text-[#7D8FA8] truncate">
                        {agent.command}
                        {agent.args.length ? ` ${agent.args.join(' ')}` : ''}
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-mono shrink-0 ${
                        agent.detectedOnHost ? 'text-[#4ADE80]' : 'text-[#8B98AD]'
                      }`}
                    >
                      {agent.detectedOnHost ? 'Rilevato' : 'Non installato'}
                    </span>
                  </div>

                  <div className="text-[10.5px] text-[#8B98AD] leading-snug">
                    {agent.protocolLabel}
                  </div>

                  {agent.detectedOnHost ? (
                    <button
                      type="button"
                      onClick={() => onOpenAiAgentTab(agent.id)}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 bg-[#1C222E] hover:bg-[#252E40] border border-[#2D374B] text-[11px] font-medium text-[#C4B5FD] hover:text-white rounded cursor-pointer"
                    >
                      <Bot className="w-3 h-3" />
                      Apri in nuovo tab
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onInstallAiAgent(agent)}
                      title={agent.installCommand}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 bg-[#162332] hover:bg-[#1E3147] border border-[#2D4A6A] text-[11px] font-medium text-[#7DD3FC] hover:text-white rounded cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      Installa CLI
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Local Connsole MCP Server */}
          <div className="pt-2 border-t border-[#262E3D] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]">
                <Plug className="w-3.5 h-3.5 text-[#4ADE80]" />
                <span>Server MCP Locale</span>
              </div>
              <button
                type="button"
                onClick={onToggleMcpEnabled}
                disabled={envProfile.citrixRdshMode && !localMcp.enabled}
                className={`px-2 py-0.5 rounded text-[10.5px] font-semibold border cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  localMcp.enabled
                    ? 'bg-[#12291E] border-[#4ADE80]/50 text-[#4ADE80]'
                    : 'bg-[#1C222E] border-[#2E384B] text-[#8B98AD]'
                }`}
              >
                {localMcp.enabled ? 'Attivo' : 'Spento'}
              </button>
            </div>

            <div className="p-2.5 bg-[#11151D] border border-[#262E3D] rounded space-y-2 text-[11px]">
              <div className="font-mono text-[10.5px] text-[#9AA7BC] space-y-0.5">
                <div className="truncate">
                  Endpoint:{' '}
                  <span className="text-[#4CC2FF]">
                    {envProfile.citrixRdshMode
                      ? 'non disponibile in modalità Citrix'
                      : `http://127.0.0.1:${localMcp.port}/mcp`}
                  </span>
                </div>
                <div className="truncate">
                  Auth Bearer: <span className="text-[#C9D4E3]">{localMcp.authTokenPreview}</span>
                </div>
              </div>

              <div className="space-y-1.5 pt-1 border-t border-[#1E2636]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7D8A9E]">
                  Tool MCP esposti agli agenti
                </div>
                {(
                  [
                    ['listOpenTabs', 'list_open_tabs (elenco schede)'],
                    ['readTerminalBuffer', 'read_terminal_buffer (ultime righe)'],
                    ['readSftpFile', 'read_sftp_file (sola lettura)'],
                    ['proposeTerminalCommand', 'propose_command (con conferma)'],
                  ] as const
                ).map(([permKey, permLabel]) => (
                  <label
                    key={permKey}
                    className="flex items-center gap-2 text-[11px] text-[#C9D4E3] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={localMcp.permissions[permKey]}
                      disabled={!localMcp.enabled}
                      onChange={() => onToggleMcpPermission(permKey)}
                      className="accent-[#4CC2FF]"
                    />
                    <span className="truncate">{permLabel}</span>
                  </label>
                ))}
              </div>

              <button
                type="button"
                onClick={onCopyMcpConfig}
                className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 bg-[#1C222E] hover:bg-[#252E40] border border-[#2D374B] text-[11px] text-[#C9D4E3] rounded cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                Copia configurazione mcp.json
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
