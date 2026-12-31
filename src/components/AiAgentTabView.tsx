import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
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
  AiToolCallRecord,
  LocalMcpState,
  SessionProfile,
  WorkspaceTab,
} from '../types';
import { MarkdownContent } from './MarkdownContent';

function getToolCategoryIcon(tc: AiToolCallRecord) {
  if (tc.source === 'mcp-connsole') {
    return <Plug className="w-3 h-3 text-success shrink-0" />;
  }
  const lower = `${tc.toolName} ${tc.summary}`.toLowerCase();
  if (
    lower.includes('exec') ||
    lower.includes('bash') ||
    lower.includes('cmd') ||
    lower.includes('shell') ||
    lower.includes('command') ||
    lower.includes('powershell') ||
    lower.includes('terminal')
  ) {
    return <Terminal className="w-3 h-3 text-info shrink-0" />;
  }
  if (
    lower.includes('file') ||
    lower.includes('read') ||
    lower.includes('write') ||
    lower.includes('edit') ||
    lower.includes('patch')
  ) {
    return <FileText className="w-3 h-3 text-violet shrink-0" />;
  }
  return <Wrench className="w-3 h-3 text-muted shrink-0" />;
}

const FoldableToolCallRow: React.FC<{ tc: AiToolCallRecord }> = ({ tc }) => {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const hasDetail = Boolean(tc.outputPreview || (tc.summary && tc.summary !== tc.toolName));
  const primaryLabel =
    tc.summary && tc.summary.length > 0 && tc.toolName.toLowerCase() === 'execute'
      ? tc.summary
      : tc.toolName;
  const secondaryLabel =
    primaryLabel === tc.summary ? tc.toolName : tc.summary;

  return (
    <div className="rounded border border-hairline bg-canvas overflow-hidden">
      <button
        type="button"
        onClick={() => hasDetail && setExpanded((v) => !v)}
        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] transition-colors ${
          hasDetail ? 'hover:bg-elevated cursor-pointer' : 'cursor-default'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {hasDetail ? (
            expanded ? (
              <ChevronDown className="w-3 h-3 text-faint shrink-0" />
            ) : (
              <ChevronRight className="w-3 h-3 text-faint shrink-0" />
            )
          ) : (
            <span className="w-3 shrink-0" />
          )}
          {getToolCategoryIcon(tc)}
          <span className="font-mono text-fg truncate">{primaryLabel}</span>
          {secondaryLabel && secondaryLabel !== primaryLabel && (
            <span className="text-subtle truncate hidden sm:inline">
              · {secondaryLabel}
            </span>
          )}
        </div>
        <span className="flex items-center gap-1 shrink-0 font-mono text-[10px]">
          {tc.status === 'blocked' ? (
            <span className="text-warning">bloccato</span>
          ) : (
            <CheckCircle2 className="w-3 h-3 text-success" />
          )}
        </span>
      </button>

      {expanded && hasDetail && (
        <div className="px-3 py-2 border-t border-hairline bg-terminal space-y-1.5">
          {tc.summary && (
            <div className="font-mono text-[11px] text-muted break-all">
              {tc.summary}
            </div>
          )}
          {tc.outputPreview && (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(tc.outputPreview || '').catch(() => {});
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1400);
                }}
                title="Copia output"
                className="absolute top-1.5 right-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 bg-elevated hover:bg-selected border border-line rounded text-[10px] text-muted hover:text-strong cursor-pointer"
              >
                <Copy className="w-2.5 h-2.5" />
                <span>{copied ? 'Copiato' : 'Copia'}</span>
              </button>
              <pre className="p-2 pr-16 bg-terminal border border-hairline rounded font-mono text-[10.5px] text-soft max-h-64 overflow-auto whitespace-pre-wrap break-words">
                {tc.outputPreview}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const FoldablePermissionCard: React.FC<{
  messageId: string;
  permission: AiPermissionRequest;
  onRespondPermission: (
    messageId: string,
    permission: AiPermissionRequest,
    decision: 'approved' | 'rejected'
  ) => void;
}> = ({ messageId, permission, onRespondPermission }) => {
  const [expanded, setExpanded] = useState(permission.status === 'pending');

  // Quando è già risolta (approvata o rifiutata), collassa automaticamente in 1 riga stile Claude Code / Antigravity
  const isPending = permission.status === 'pending';
  const showBody = isPending || expanded;

  return (
    <div
      className={`rounded border overflow-hidden ${
        permission.status === 'approved'
          ? 'bg-success-soft border-success/35'
          : permission.status === 'rejected'
            ? 'bg-danger-soft border-danger/35'
            : 'bg-warning-soft border-warning/50'
      }`}
    >
      <button
        type="button"
        onClick={() => !isPending && setExpanded((v) => !v)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] ${
          isPending ? 'cursor-default' : 'hover:bg-white/5 cursor-pointer'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {!isPending &&
            (expanded ? (
              <ChevronDown className="w-3 h-3 text-subtle shrink-0" />
            ) : (
              <ChevronRight className="w-3 h-3 text-subtle shrink-0" />
            ))}
          <ShieldAlert
            className={`w-3.5 h-3.5 shrink-0 ${
              permission.status === 'approved'
                ? 'text-success'
                : permission.status === 'rejected'
                  ? 'text-danger'
                  : 'text-warning'
            }`}
          />
          <span className="font-medium text-strong truncate">{permission.title}</span>
        </div>
        <span
          className={`font-mono text-[10px] shrink-0 ${
            permission.status === 'approved'
              ? 'text-success'
              : permission.status === 'rejected'
                ? 'text-danger'
                : 'text-warning'
          }`}
        >
          {isPending
            ? 'Conferma richiesta'
            : permission.status === 'approved'
              ? 'Approvato'
              : 'Rifiutato'}
        </span>
      </button>

      {showBody && (
        <div className="px-3 pb-2.5 pt-1 space-y-2 border-t border-white/5">
          <p className="text-[11px] text-soft">{permission.detail}</p>

          {permission.command && (
            <div className="px-2.5 py-1.5 bg-terminal border border-line rounded font-mono text-[11px] text-accent overflow-x-auto">
              $ {permission.command}
            </div>
          )}

          {permission.diffPreview && (
            <pre className="p-2 bg-terminal border border-line rounded font-mono text-[10.5px] text-soft max-h-56 overflow-auto whitespace-pre-wrap">
              {permission.diffPreview}
            </pre>
          )}

          {isPending && (
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => onRespondPermission(messageId, permission, 'approved')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-success hover:bg-success-strong text-on-accent font-semibold rounded text-[11px] cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                {permission.kind === 'run-in-ssh-tab'
                  ? `Approva ed esegui in "${permission.targetTabTitle || 'SSH'}"`
                  : 'Approva'}
              </button>
              <button
                type="button"
                onClick={() => onRespondPermission(messageId, permission, 'rejected')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-hover hover:bg-selected border border-line text-strong rounded text-[11px] cursor-pointer"
              >
                <X className="w-3.5 h-3.5 text-danger" />
                Rifiuta
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const FoldableActivityGroup: React.FC<{
  messages: AiAgentMessage[];
  onRespondPermission: (
    messageId: string,
    permission: AiPermissionRequest,
    decision: 'approved' | 'rejected'
  ) => void;
}> = ({ messages, onRespondPermission }) => {
  const toolCalls = useMemo(
    () => messages.flatMap((m) => m.toolCalls || []),
    [messages]
  );
  const resolvedPermissions = useMemo(
    () =>
      messages
        .filter((m) => m.permissionRequest && m.permissionRequest.status !== 'pending')
        .map((m) => ({ messageId: m.id, permission: m.permissionRequest! })),
    [messages]
  );
  const pendingPermissions = useMemo(
    () =>
      messages
        .filter((m) => m.permissionRequest && m.permissionRequest.status === 'pending')
        .map((m) => ({ messageId: m.id, permission: m.permissionRequest! })),
    [messages]
  );

  const totalSteps = toolCalls.length + resolvedPermissions.length;
  const [groupOpen, setGroupOpen] = useState(totalSteps <= 1);

  return (
    <div className="max-w-[92%] space-y-1.5">
      {totalSteps > 1 && (
        <button
          type="button"
          onClick={() => setGroupOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-surface hover:bg-elevated border border-hairline text-[11px] text-muted hover:text-strong cursor-pointer transition-colors"
        >
          {groupOpen ? (
            <ChevronDown className="w-3 h-3 text-accent" />
          ) : (
            <ChevronRight className="w-3 h-3 text-accent" />
          )}
          <Wrench className="w-3 h-3 text-violet" />
          <span>
            {groupOpen
              ? `Nascondi ${totalSteps} azioni eseguite`
              : `${totalSteps} azioni eseguite · clicca per espandere`}
          </span>
        </button>
      )}

      {(groupOpen || totalSteps <= 1) && (
        <div className="pl-2.5 border-l-2 border-hairline space-y-1">
          {toolCalls.map((tc) => (
            <FoldableToolCallRow key={tc.id} tc={tc} />
          ))}
          {resolvedPermissions.map(({ messageId, permission }) => (
            <FoldablePermissionCard
              key={`${messageId}-${permission.id}`}
              messageId={messageId}
              permission={permission}
              onRespondPermission={onRespondPermission}
            />
          ))}
        </div>
      )}

      {pendingPermissions.map(({ messageId, permission }) => (
        <FoldablePermissionCard
          key={`${messageId}-${permission.id}`}
          messageId={messageId}
          permission={permission}
          onRespondPermission={onRespondPermission}
        />
      ))}
    </div>
  );
};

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

  // Auto-scroll fluido sui nuovi messaggi
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [agentState.messages.length]);

  // Raggruppa le azioni/comandi consecutivi senza testo in un unico blocco comprimibile stile Claude Code / Antigravity
  type StreamBlock =
    | { kind: 'message'; msg: AiAgentMessage }
    | { kind: 'activity'; id: string; messages: AiAgentMessage[] };

  const streamBlocks = useMemo<StreamBlock[]>(() => {
    const blocks: StreamBlock[] = [];
    const isActivityOnly = (m: AiAgentMessage) =>
      m.role === 'assistant' &&
      !m.text.trim() &&
      ((m.toolCalls && m.toolCalls.length > 0) || Boolean(m.permissionRequest));

    for (const msg of agentState.messages) {
      if (isActivityOnly(msg)) {
        const last = blocks[blocks.length - 1];
        if (last && last.kind === 'activity') {
          last.messages.push(msg);
        } else {
          blocks.push({ kind: 'activity', id: `act-${msg.id}`, messages: [msg] });
        }
      } else {
        blocks.push({ kind: 'message', msg });
      }
    }
    return blocks;
  }, [agentState.messages]);

  const renderMessage = (msg: AiAgentMessage) => {
    if (msg.role === 'system') {
      return (
        <div
          key={msg.id}
          className="px-2.5 py-1 bg-surface border border-hairline rounded text-[11px] font-mono text-subtle"
        >
          {msg.text}
        </div>
      );
    }

    if (msg.role === 'user') {
      return (
        <div key={msg.id} className="flex justify-end">
          <div className="max-w-[82%] px-3.5 py-2 bg-accent-soft border border-line rounded-lg text-xs text-strong leading-relaxed">
            <div className="flex items-center justify-between gap-4 mb-0.5 text-[10px] text-accent font-mono">
              <span>TU</span>
              <span>{msg.timestamp}</span>
            </div>
            <p className="whitespace-pre-wrap">{msg.text}</p>
          </div>
        </div>
      );
    }

    return (
      <div key={msg.id} className="max-w-[94%] space-y-2 text-xs text-strong">
        <div className="flex items-center gap-2 text-[11px]">
          <Bot className="w-3.5 h-3.5 text-violet shrink-0" />
          <span className="font-semibold text-violet">{activeProvider.name}</span>
          <span className="font-mono text-[10px] text-faint">{msg.timestamp}</span>
        </div>

        {/* Comandi e tool call ripiegati di default (espandibili al click) */}
        {msg.toolCalls && msg.toolCalls.length > 0 && (
          <div className="pl-2.5 border-l-2 border-hairline space-y-1">
            {msg.toolCalls.map((tc) => (
              <FoldableToolCallRow key={tc.id} tc={tc} />
            ))}
          </div>
        )}

        {msg.text && (
          <div className="pl-1">
            <MarkdownContent text={msg.text} />
          </div>
        )}

        {/* Richiesta di autorizzazione ACP (aperta se pending, ripiegata se già approvata/rifiutata) */}
        {msg.permissionRequest && (
          <FoldablePermissionCard
            messageId={msg.id}
            permission={msg.permissionRequest}
            onRespondPermission={onRespondPermission}
          />
        )}
      </div>
    );
  };

  return (
    <div className="h-full flex flex-col bg-canvas border border-line rounded-md overflow-hidden">
      {/* Agent Session Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-surface border-b border-hairline shrink-0 text-xs">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 px-2 py-1 bg-canvas border border-line rounded">
            <Bot className="w-3.5 h-3.5 text-violet shrink-0" />
            <span className="text-xs font-semibold text-strong">
              {activeProvider.name}
            </span>
            <span className="font-mono text-[10.5px] text-subtle">
              {activeProvider.command}
              {activeProvider.args.length ? ` ${activeProvider.args.join(' ')}` : ''}
            </span>
          </div>

          <span className="font-mono text-[11px] text-subtle">
            {activeProvider.protocolLabel} · Processo locale host
          </span>

          <div className="flex items-center gap-1.5">
            <FolderOpen className="w-3.5 h-3.5 text-accent shrink-0" />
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
                  className="w-60 px-2 py-0.5 bg-terminal border border-accent rounded font-mono text-[11px] text-strong outline-none"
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
                className="font-mono text-[11px] text-soft hover:text-strong underline decoration-dotted underline-offset-2 cursor-pointer truncate max-w-[260px]"
              >
                {agentState.hostCwd}
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center bg-canvas border border-line rounded p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onChangeMode('agent')}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                agentState.mode === 'agent'
                  ? 'bg-selected text-strong font-semibold'
                  : 'text-subtle hover:text-strong'
              }`}
            >
              Agent
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('plan')}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                agentState.mode === 'plan'
                  ? 'bg-selected text-strong font-semibold'
                  : 'text-subtle hover:text-strong'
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
                ? 'bg-success-soft border-success/55 text-success'
                : 'bg-elevated border-line text-muted hover:text-strong'
            }`}
          >
            <ShieldAlert className="w-3 h-3" />
            {agentState.autoApprove ? 'Auto-Approva: ON' : 'Conferma manuale'}
          </button>

          <span
            className={`font-mono text-[11px] ${
              mcpState.enabled ? 'text-success' : 'text-subtle'
            }`}
          >
            {mcpState.enabled ? `MCP: :${mcpState.port}` : 'MCP: Off'}
          </span>

          <button
            type="button"
            onClick={onRestartSession}
            title="Riavvia sottoprocesso ACP locale"
            className="inline-flex items-center gap-1 px-2 py-1 bg-elevated hover:bg-selected border border-line rounded text-[11px] text-soft cursor-pointer"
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
        {streamBlocks.map((block) =>
          block.kind === 'activity' ? (
            <FoldableActivityGroup
              key={block.id}
              messages={block.messages}
              onRespondPermission={onRespondPermission}
            />
          ) : (
            renderMessage(block.msg)
          )
        )}
      </div>

      {/* Slash Command & Model Picker + Input Composer */}
      <div className="relative px-4 py-3 bg-surface border-t border-hairline shrink-0 space-y-2">
        {/* Slash Commands Popup (triggered by typing '/') */}
        {slashOpen && filteredSlashCommands.length > 0 && (
          <div className="absolute left-4 right-4 bottom-full mb-1.5 z-30 max-h-60 overflow-y-auto bg-elevated border border-line rounded-md shadow-2xl py-1 text-xs">
            <div className="px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-subtle border-b border-hairline">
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
                    selected ? 'bg-selected text-strong' : 'text-fg hover:bg-hover'
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="font-mono font-semibold text-accent">/{cmd.name}</span>
                    {cmd.hint && (
                      <span className="font-mono text-[10.5px] text-subtle truncate">
                        {cmd.hint}
                      </span>
                    )}
                    <span className="text-[11px] text-muted truncate">{cmd.description}</span>
                  </div>
                  <span className="font-mono text-[10px] text-faint shrink-0">
                    {cmd.source === 'agent' ? 'ACP' : 'Locale'}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Model Selector Popup (triggered by /model or model pill) */}
        {modelPickerOpen && (
          <div className="absolute left-4 right-4 bottom-full mb-1.5 z-30 max-h-64 overflow-y-auto bg-elevated border border-line rounded-md shadow-2xl py-1 text-xs">
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-hairline">
              <span className="text-[11px] font-semibold text-strong">
                Seleziona modello per {activeProvider.name}
              </span>
              <button
                type="button"
                onClick={() => setModelPickerOpen(false)}
                className="p-0.5 text-subtle hover:text-strong cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {availableModels.length === 0 ? (
              <div className="px-3 py-3 text-[11px] text-subtle">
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
                        ? 'bg-selected text-strong'
                        : 'text-fg hover:bg-hover'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">{m.name}</div>
                      {m.description && (
                        <div className="text-[10.5px] text-subtle truncate">
                          {m.description}
                        </div>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-accent shrink-0">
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
                className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-elevated hover:bg-selected border border-line rounded font-mono text-[11px] text-violet cursor-pointer"
              >
                <span>Modello:</span>
                <span className="text-strong font-semibold">
                  {currentModelObj?.name || agentState.currentModelId || availableModels[0].name}
                </span>
              </button>
            ) : (
              <span />
            )}

            {mcpState.enabled && openTerminalTabs.length > 0 && (
              <div className="flex items-center gap-1.5 text-[11px] text-muted">
                <Terminal className="w-3.5 h-3.5 text-accent" />
                <span>Contesto MCP:</span>
                <select
                  value={effectiveContextTab?.tabId || ''}
                  onChange={(e) => setContextTabId(e.target.value)}
                  aria-label="Seleziona tab terminale esposto via MCP"
                  className="px-2 py-0.5 bg-canvas border border-line rounded text-[11px] text-strong"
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
            className="flex-1 px-3.5 py-2 bg-terminal border border-line focus:border-accent rounded text-xs text-strong placeholder-faint outline-none"
          />
          <button
            type="submit"
            disabled={!promptInput.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-accent hover:bg-accent-strong disabled:opacity-40 text-on-accent text-xs font-semibold rounded cursor-pointer shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            Invia
          </button>
        </form>
      </div>
    </div>
  );
};
