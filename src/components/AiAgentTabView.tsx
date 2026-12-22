import React, { useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  FolderOpen,
  Plug,
  RefreshCw,
  Send,
  ShieldAlert,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import {
  AcpSlashCommand,
  AiAgentMessage,
  AiAgentProvider,
  AiAgentTabState,
  AiPermissionRequest,
  LocalMcpState,
  SessionProfile,
  WorkspaceTab,
} from '../types';
import { MarkdownContent } from './MarkdownContent';

interface AiAgentTabViewProps {
  tabId: string;
  agentState: AiAgentTabState;
  providers: AiAgentProvider[];
  mcpState: LocalMcpState;
  citrixRdshMode: boolean;
  openTerminalTabs: WorkspaceTab[];
  sessions: SessionProfile[];
  onChangeHostCwd: (cwd: string) => void;
  onChangeMode: (mode: 'agent' | 'plan') => void;
  onToggleAutoApprove: () => void;
  onSelectModel: (modelId: string) => void;
  onRestartSession: () => void;
  onSendPrompt: (promptText: string, targetTerminalTabId?: string) => void;
  onRespondPermission: (
    messageId: string,
    permission: AiPermissionRequest,
    decision: 'approved' | 'rejected'
  ) => void;
}

const BUILTIN_SLASH_COMMANDS: AcpSlashCommand[] = [
  {
    name: 'model',
    description: 'Scegli o cambia il modello AI attivo in questa sessione',
    source: 'connsole',
  },
  {
    name: 'auto',
    description: 'Attiva/disattiva la modalità Auto-Approva per questo tab',
    source: 'connsole',
  },
  {
    name: 'mode',
    description: 'Alterna tra modalità Agent e Plan',
    source: 'connsole',
  },
  {
    name: 'clear',
    description: 'Avvia una nuova chat pulita con questo agente',
    source: 'connsole',
  },
];

export const AiAgentTabView: React.FC<AiAgentTabViewProps> = ({
  agentState,
  providers,
  mcpState,
  citrixRdshMode,
  openTerminalTabs,
  sessions,
  onChangeHostCwd,
  onChangeMode,
  onToggleAutoApprove,
  onSelectModel,
  onRestartSession,
  onSendPrompt,
  onRespondPermission,
}) => {
  const [promptInput, setPromptInput] = useState('');
  const [editingCwd, setEditingCwd] = useState(false);
  const [cwdDraft, setCwdDraft] = useState(agentState.hostCwd);
  const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [contextTabId, setContextTabId] = useState<string>(
    openTerminalTabs[0]?.tabId || ''
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === agentState.agentId) || providers[0],
    [providers, agentState.agentId]
  );

  const effectiveContextTab = useMemo(
    () =>
      openTerminalTabs.find((t) => t.tabId === contextTabId) ||
      openTerminalTabs[0] ||
      null,
    [openTerminalTabs, contextTabId]
  );

  const allSlashCommands = useMemo(() => {
    const agentCmds = (agentState.availableCommands || []).map((c) => ({
      ...c,
      source: 'agent' as const,
    }));
    const seen = new Set(agentCmds.map((c) => c.name.toLowerCase()));
    const merged: AcpSlashCommand[] = [...agentCmds];
    for (const builtin of BUILTIN_SLASH_COMMANDS) {
      if (!seen.has(builtin.name.toLowerCase())) {
        merged.push(builtin);
      }
    }
    return merged;
  }, [agentState.availableCommands]);

  const slashOpen = promptInput.startsWith('/') && !promptInput.includes(' ');
  const slashQuery = slashOpen ? promptInput.slice(1).toLowerCase() : '';
  const filteredSlashCommands = useMemo(() => {
    if (!slashOpen) return [];
    if (!slashQuery) return allSlashCommands;
    return allSlashCommands.filter(
      (c) =>
        c.name.toLowerCase().includes(slashQuery) ||
        c.description.toLowerCase().includes(slashQuery)
    );
  }, [slashOpen, slashQuery, allSlashCommands]);

  const availableModels = agentState.availableModels || [];
  const currentModelObj = useMemo(
    () => availableModels.find((m) => m.id === agentState.currentModelId) || null,
    [availableModels, agentState.currentModelId]
  );

  const executeSlashCommand = (cmd: AcpSlashCommand) => {
    const lower = cmd.name.toLowerCase();
    if (lower === 'model') {
      setPromptInput('');
      setModelPickerOpen(true);
      return;
    }
    if (lower === 'auto') {
      setPromptInput('');
      onToggleAutoApprove();
      return;
    }
    if (lower === 'mode') {
      setPromptInput('');
      onChangeMode(agentState.mode === 'agent' ? 'plan' : 'agent');
      return;
    }
    if (lower === 'clear') {
      setPromptInput('');
      onRestartSession();
      return;
    }
    if (cmd.hint) {
      setPromptInput(`/${cmd.name} `);
      inputRef.current?.focus();
    } else {
      setPromptInput('');
      onSendPrompt(`/${cmd.name}`, effectiveContextTab?.tabId);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = promptInput.trim();
    if (!trimmed) return;
    if (trimmed === '/model') {
      setPromptInput('');
      setModelPickerOpen(true);
      return;
    }
    if (trimmed === '/auto') {
      setPromptInput('');
      onToggleAutoApprove();
      return;
    }
    if (trimmed === '/mode') {
      setPromptInput('');
      onChangeMode(agentState.mode === 'agent' ? 'plan' : 'agent');
      return;
    }
    if (trimmed === '/clear') {
      setPromptInput('');
      onRestartSession();
      return;
    }
    onSendPrompt(trimmed, effectiveContextTab?.tabId);
    setPromptInput('');
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
  };

  const getSessionLabelForTab = (tab: WorkspaceTab) => {
    const pane = tab.panes.find((p) => p.paneId === tab.activePaneId) || tab.panes[0];
    const sess = sessions.find((s) => s.id === pane?.sessionId);
    return sess ? `${tab.title} (${sess.protocol.toUpperCase()})` : tab.title;
  };

  const renderMessage = (msg: AiAgentMessage) => {
    if (msg.role === 'system') {
      return (
        <div
          key={msg.id}
          className="px-3 py-2 bg-[#121722] border border-[#242D3F] rounded text-[11px] font-mono text-[#9AA7BC]"
        >
          {msg.text}
        </div>
      );
    }

    if (msg.role === 'user') {
      return (
        <div key={msg.id} className="flex justify-end">
          <div className="max-w-[82%] px-3.5 py-2.5 bg-[#1A2A3D] border border-[#35567A] rounded-md text-xs text-[#EEF5FC] leading-relaxed">
            <div className="flex items-center justify-between gap-4 mb-1 text-[10px] text-[#8EC5F5] font-mono">
              <span>TU · HOST LOCALE</span>
              <span>{msg.timestamp}</span>
            </div>
            <p className="whitespace-pre-wrap">{msg.text}</p>
          </div>
        </div>
      );
    }

    return (
      <div
        key={msg.id}
        className="max-w-[92%] space-y-2.5 px-3.5 py-3 bg-[#131823] border border-[#263044] rounded-md text-xs text-[#E6EDF3]"
      >
        <div className="flex items-center justify-between gap-3 text-[11px]">
          <div className="flex items-center gap-2 font-semibold text-[#C4B5FD]">
            <Bot className="w-3.5 h-3.5 text-[#A78BFA]" />
            <span>{activeProvider.name}</span>
            <span className="font-mono text-[10px] font-normal text-[#7D8FA8]">
              {activeProvider.command} {activeProvider.args.join(' ')}
            </span>
          </div>
          <span className="font-mono text-[10px] text-[#6E7C91]">{msg.timestamp}</span>
        </div>

        {/* Structured ACP / MCP Tool Calls */}
        {msg.toolCalls && msg.toolCalls.length > 0 && (
          <div className="space-y-1.5">
            {msg.toolCalls.map((tc) => (
              <div
                key={tc.id}
                className="px-2.5 py-2 bg-[#0D1119] border border-[#242F43] rounded font-mono text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[#7DD3FC]">
                    {tc.source === 'mcp-connsole' ? (
                      <Plug className="w-3 h-3 text-[#4ADE80]" />
                    ) : (
                      <Wrench className="w-3 h-3 text-[#A78BFA]" />
                    )}
                    <span>{tc.toolName}</span>
                  </span>
                  <span
                    className={
                      tc.status === 'blocked'
                        ? 'text-[#FBBF24] text-[10px]'
                        : 'text-[#4ADE80] text-[10px]'
                    }
                  >
                    {tc.status === 'blocked' ? 'BLOCCATO POLICY MCP' : 'OK'}
                  </span>
                </div>
                <p className="mt-1 text-[#A8B5C8] font-sans text-[11px]">{tc.summary}</p>
                {tc.outputPreview && (
                  <pre className="mt-1.5 p-2 bg-[#080B10] border border-[#1E2636] rounded text-[10.5px] text-[#9EB0C8] overflow-x-auto whitespace-pre-wrap">
                    {tc.outputPreview}
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}

        {msg.text && <MarkdownContent text={msg.text} />}

        {/* Interactive ACP session/request_permission Card */}
        {msg.permissionRequest && (
          <div
            className={`p-3 rounded border ${
              msg.permissionRequest.status === 'approved'
                ? 'bg-[#10241A] border-[#4ADE80]/40'
                : msg.permissionRequest.status === 'rejected'
                  ? 'bg-[#261619] border-[#F87171]/35'
                  : 'bg-[#1C1B14] border-[#F59E0B]/45'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#FDE68A]">
                <ShieldAlert className="w-3.5 h-3.5 text-[#FBBF24]" />
                <span>ACP session/request_permission · {msg.permissionRequest.title}</span>
              </div>
              <span className="font-mono text-[10px] text-[#A8B5C8]">
                {msg.permissionRequest.status === 'pending'
                  ? 'In attesa approvazione'
                  : msg.permissionRequest.status === 'approved'
                    ? 'Approvato'
                    : 'Rifiutato'}
              </span>
            </div>

            <p className="text-[11px] text-[#C9D4E3] mb-2">
              {msg.permissionRequest.detail}
            </p>

            {msg.permissionRequest.command && (
              <div className="mb-2 px-2.5 py-1.5 bg-[#0A0D13] border border-[#2B3548] rounded font-mono text-[11px] text-[#4CC2FF]">
                $ {msg.permissionRequest.command}
              </div>
            )}

            {msg.permissionRequest.diffPreview && (
              <pre className="mb-2 p-2 bg-[#0A0D13] border border-[#2B3548] rounded font-mono text-[10.5px] text-[#C9D4E3] overflow-x-auto whitespace-pre-wrap">
                {msg.permissionRequest.diffPreview}
              </pre>
            )}

            {msg.permissionRequest.status === 'pending' && (
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onRespondPermission(msg.id, msg.permissionRequest!, 'approved')
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#4ADE80] hover:bg-[#6EE7B7] text-[#0A0F0C] font-semibold rounded text-[11px] cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  {msg.permissionRequest.kind === 'run-in-ssh-tab'
                    ? `Approva ed esegui in "${msg.permissionRequest.targetTabTitle || 'SSH'}"`
                    : 'Approva modifica locale'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onRespondPermission(msg.id, msg.permissionRequest!, 'rejected')
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#232A38] hover:bg-[#2E384B] border border-[#3A465C] text-[#E6EDF3] rounded text-[11px] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5 text-[#F87171]" />
                  Rifiuta
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="h-full flex flex-col bg-[#0D1016] border border-[#2D384D] rounded-md overflow-hidden">
      {/* Agent Session Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-[#141925] border-b border-[#263044] shrink-0 text-xs">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 px-2 py-1 bg-[#0D1016] border border-[#2C374D] rounded">
            <Bot className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
            <span className="text-xs font-semibold text-[#E6EDF3]">
              {activeProvider.name}
            </span>
            <span className="font-mono text-[10.5px] text-[#7D8FA8]">
              {activeProvider.command}
              {activeProvider.args.length ? ` ${activeProvider.args.join(' ')}` : ''}
            </span>
          </div>

          <span className="font-mono text-[11px] text-[#8E9CB2]">
            {activeProvider.protocolLabel} · Processo locale host
          </span>

          <div className="flex items-center gap-1.5">
            <FolderOpen className="w-3.5 h-3.5 text-[#4CC2FF] shrink-0" />
            {editingCwd ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const next = cwdDraft.trim();
                  if (next) onChangeHostCwd(next);
                  setEditingCwd(false);
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  value={cwdDraft}
                  onChange={(e) => setCwdDraft(e.target.value)}
                  onBlur={() => {
                    const next = cwdDraft.trim();
                    if (next) onChangeHostCwd(next);
                    setEditingCwd(false);
                  }}
                  autoFocus
                  className="w-60 px-2 py-0.5 bg-[#0A0D13] border border-[#4CC2FF] rounded font-mono text-[11px] text-white outline-none"
                />
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setCwdDraft(agentState.hostCwd);
                  setEditingCwd(true);
                }}
                title="Cambia cartella di lavoro locale sull'host Windows"
                className="font-mono text-[11px] text-[#C9D4E3] hover:text-white underline decoration-dotted underline-offset-2 cursor-pointer truncate max-w-[260px]"
              >
                {agentState.hostCwd}
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center bg-[#0D1016] border border-[#2A3448] rounded p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onChangeMode('agent')}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                agentState.mode === 'agent'
                  ? 'bg-[#253048] text-white font-semibold'
                  : 'text-[#8B98AD] hover:text-white'
              }`}
            >
              Agent
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('plan')}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                agentState.mode === 'plan'
                  ? 'bg-[#253048] text-white font-semibold'
                  : 'text-[#8B98AD] hover:text-white'
              }`}
            >
              Plan
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleAutoApprove}
            title={
              agentState.autoApprove
                ? 'Modalità automatica attiva: le richieste ACP session/request_permission vengono approvate automaticamente'
                : 'Modalità manuale: chiedi conferma prima di ogni operazione ACP'
            }
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border cursor-pointer transition-colors ${
              agentState.autoApprove
                ? 'bg-[#12291E] border-[#4ADE80]/55 text-[#4ADE80]'
                : 'bg-[#1A202D] border-[#2D384D] text-[#9AA7BC] hover:text-white'
            }`}
          >
            <ShieldAlert className="w-3 h-3" />
            {agentState.autoApprove ? 'Auto-Approva: ON' : 'Conferma manuale'}
          </button>

          <span
            className={`font-mono text-[11px] ${
              mcpState.enabled ? 'text-[#4ADE80]' : 'text-[#8B98AD]'
            }`}
          >
            {mcpState.enabled
              ? citrixRdshMode
                ? 'MCP: Named Pipe'
                : `MCP: :${mcpState.port}`
              : 'MCP: Off'}
          </span>

          <button
            type="button"
            onClick={onRestartSession}
            title="Riavvia sottoprocesso ACP locale"
            className="inline-flex items-center gap-1 px-2 py-1 bg-[#1C222E] hover:bg-[#252E40] border border-[#2D384D] rounded text-[11px] text-[#C9D4E3] cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Nuova chat
          </button>
        </div>
      </div>

      {/* Main Structured ACP Conversation Stream */}
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3"
      >
        {agentState.messages.map(renderMessage)}
      </div>

      {/* Slash Command & Model Picker + Input Composer */}
      <div className="relative px-4 py-3 bg-[#12161F] border-t border-[#263044] shrink-0 space-y-2">
        {/* Slash Commands Popup (triggered by typing '/') */}
        {slashOpen && filteredSlashCommands.length > 0 && (
          <div className="absolute left-4 right-4 bottom-full mb-1.5 z-30 max-h-60 overflow-y-auto bg-[#161C28] border border-[#32405A] rounded-md shadow-2xl py-1 text-xs">
            <div className="px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-[#7D8FA8] border-b border-[#242F43]">
              Comandi ACP &amp; Connsole (↑/↓ · Invio)
            </div>
            {filteredSlashCommands.map((cmd, idx) => {
              const selected = idx === Math.min(slashSelectedIdx, filteredSlashCommands.length - 1);
              return (
                <button
                  key={cmd.name}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    executeSlashCommand(cmd);
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-1.5 text-left cursor-pointer ${
                    selected ? 'bg-[#223047] text-white' : 'text-[#D8E1EB] hover:bg-[#1C2536]'
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="font-mono font-semibold text-[#4CC2FF]">/{cmd.name}</span>
                    {cmd.hint && (
                      <span className="font-mono text-[10.5px] text-[#7D8FA8] truncate">
                        {cmd.hint}
                      </span>
                    )}
                    <span className="text-[11px] text-[#A8B5C8] truncate">{cmd.description}</span>
                  </div>
                  <span className="font-mono text-[10px] text-[#6E7C91] shrink-0">
                    {cmd.source === 'agent' ? 'ACP' : 'Locale'}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Model Selector Popup (triggered by /model or model pill) */}
        {modelPickerOpen && (
          <div className="absolute left-4 right-4 bottom-full mb-1.5 z-30 max-h-64 overflow-y-auto bg-[#161C28] border border-[#3B4B6B] rounded-md shadow-2xl py-1 text-xs">
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#242F43]">
              <span className="text-[11px] font-semibold text-[#E6EDF3]">
                Seleziona modello per {activeProvider.name}
              </span>
              <button
                type="button"
                onClick={() => setModelPickerOpen(false)}
                className="p-0.5 text-[#8B98AD] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {availableModels.length === 0 ? (
              <div className="px-3 py-3 text-[11px] text-[#8B98AD]">
                Questo agente non ha ancora esposto un elenco di modelli selezionabili via ACP.
              </div>
            ) : (
              availableModels.map((m) => {
                const isCurrent = m.id === agentState.currentModelId;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onSelectModel(m.id);
                      setModelPickerOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left cursor-pointer ${
                      isCurrent
                        ? 'bg-[#1D2D44] text-white'
                        : 'text-[#D8E1EB] hover:bg-[#1C2536]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">{m.name}</div>
                      {m.description && (
                        <div className="text-[10.5px] text-[#8B98AD] truncate">
                          {m.description}
                        </div>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-[#4CC2FF] shrink-0">
                      {isCurrent ? 'Attivo' : m.id}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        )}

        {(availableModels.length > 0 || (mcpState.enabled && openTerminalTabs.length > 0)) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            {availableModels.length > 0 ? (
              <button
                type="button"
                onClick={() => setModelPickerOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-[#182030] hover:bg-[#222D42] border border-[#2D384D] rounded font-mono text-[11px] text-[#C4B5FD] cursor-pointer"
              >
                <span>Modello:</span>
                <span className="text-white font-semibold">
                  {currentModelObj?.name || agentState.currentModelId || availableModels[0].name}
                </span>
              </button>
            ) : (
              <span />
            )}

            {mcpState.enabled && openTerminalTabs.length > 0 && (
              <div className="flex items-center gap-1.5 text-[11px] text-[#9AA7BC]">
                <Terminal className="w-3.5 h-3.5 text-[#4CC2FF]" />
                <span>Contesto MCP:</span>
                <select
                  value={effectiveContextTab?.tabId || ''}
                  onChange={(e) => setContextTabId(e.target.value)}
                  aria-label="Seleziona tab terminale esposto via MCP"
                  className="px-2 py-0.5 bg-[#0D1016] border border-[#2F3C52] rounded text-[11px] text-[#E6EDF3]"
                >
                  {openTerminalTabs.map((t) => (
                    <option key={t.tabId} value={t.tabId}>
                      {getSessionLabelForTab(t)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={promptInput}
            onChange={(e) => {
              setPromptInput(e.target.value);
              setSlashSelectedIdx(0);
              if (modelPickerOpen) setModelPickerOpen(false);
            }}
            onKeyDown={(e) => {
              if (slashOpen && filteredSlashCommands.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSlashSelectedIdx((i) => (i + 1) % filteredSlashCommands.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSlashSelectedIdx(
                    (i) => (i - 1 + filteredSlashCommands.length) % filteredSlashCommands.length
                  );
                  return;
                }
                if (e.key === 'Tab' || e.key === 'Enter') {
                  e.preventDefault();
                  const chosen =
                    filteredSlashCommands[
                      Math.min(slashSelectedIdx, filteredSlashCommands.length - 1)
                    ];
                  if (chosen) executeSlashCommand(chosen);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setPromptInput('');
                  return;
                }
              } else if (e.key === 'Escape' && modelPickerOpen) {
                e.preventDefault();
                setModelPickerOpen(false);
              }
            }}
            placeholder={`Chiedi a ${activeProvider.name} (digita / per comandi e /model)...`}
            className="flex-1 px-3.5 py-2 bg-[#0A0D13] border border-[#303D54] focus:border-[#4CC2FF] rounded text-xs text-[#E6EDF3] placeholder-[#6E7C91] outline-none"
          />
          <button
            type="submit"
            disabled={!promptInput.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#4CC2FF] hover:bg-[#70D0FF] disabled:opacity-40 text-[#0D1016] text-xs font-semibold rounded cursor-pointer shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            Invia
          </button>
        </form>
      </div>
    </div>
  );
};
