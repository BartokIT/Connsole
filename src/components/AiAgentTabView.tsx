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
  AiAgentId,
  AiAgentMessage,
  AiAgentProvider,
  AiAgentTabState,
  AiPermissionRequest,
  LocalMcpState,
  SessionProfile,
  WorkspaceTab,
} from '../types';

interface AiAgentTabViewProps {
  tabId: string;
  agentState: AiAgentTabState;
  providers: AiAgentProvider[];
  mcpState: LocalMcpState;
  citrixRdshMode: boolean;
  openTerminalTabs: WorkspaceTab[];
  sessions: SessionProfile[];
  onChangeAgent: (agentId: AiAgentId) => void;
  onChangeHostCwd: (cwd: string) => void;
  onChangeMode: (mode: 'agent' | 'plan') => void;
  onRestartSession: () => void;
  onSendPrompt: (promptText: string, targetTerminalTabId?: string) => void;
  onRespondPermission: (
    messageId: string,
    permission: AiPermissionRequest,
    decision: 'approved' | 'rejected'
  ) => void;
}

export const AiAgentTabView: React.FC<AiAgentTabViewProps> = ({
  agentState,
  providers,
  mcpState,
  citrixRdshMode,
  openTerminalTabs,
  sessions,
  onChangeAgent,
  onChangeHostCwd,
  onChangeMode,
  onRestartSession,
  onSendPrompt,
  onRespondPermission,
}) => {
  const [promptInput, setPromptInput] = useState('');
  const [editingCwd, setEditingCwd] = useState(false);
  const [cwdDraft, setCwdDraft] = useState(agentState.hostCwd);
  const [contextTabId, setContextTabId] = useState<string>(
    openTerminalTabs[0]?.tabId || ''
  );
  const scrollRef = useRef<HTMLDivElement>(null);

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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = promptInput.trim();
    if (!trimmed) return;
    onSendPrompt(trimmed, effectiveContextTab?.tabId);
    setPromptInput('');
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
  };

  const quickPrompts = [
    {
      label: 'Analizza output tab SSH via MCP',
      text: `Controlla l'output recente del tab "${
        effectiveContextTab?.title || 'prod-api-01'
      }" tramite MCP e proponi un comando di diagnostica.`,
    },
    {
      label: 'Genera patch hardening nginx',
      text: 'Prepara una patch locale per nginx.conf con header TLS sicuri e rate-limit prima del deploy SFTP.',
    },
    {
      label: 'Verifica stato host & tunnel',
      text: 'Elenca le sessioni aperte in Connsole via MCP e riassumi lo stato operativo.',
    },
  ];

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

        <p className="whitespace-pre-wrap leading-relaxed text-[#DCE5F0]">{msg.text}</p>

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
          <div className="flex items-center gap-1.5">
            <Bot className="w-4 h-4 text-[#A78BFA] shrink-0" />
            <select
              value={agentState.agentId}
              onChange={(e) => onChangeAgent(e.target.value as AiAgentId)}
              aria-label="Seleziona agente AI locale ACP"
              className="px-2 py-1 bg-[#0D1016] border border-[#323F56] rounded text-xs font-semibold text-[#E6EDF3] cursor-pointer"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.command}
                  {p.args.length ? ` ${p.args.join(' ')}` : ''})
                </option>
              ))}
            </select>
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

      {/* Quick Prompts + MCP Context Selector + Input Composer */}
      <div className="px-4 py-3 bg-[#12161F] border-t border-[#263044] shrink-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {quickPrompts.map((qp) => (
              <button
                key={qp.label}
                type="button"
                onClick={() => onSendPrompt(qp.text, effectiveContextTab?.tabId)}
                className="px-2.5 py-1 bg-[#1A202E] hover:bg-[#232C40] border border-[#2D384D] rounded text-[11px] text-[#C9D4E3] hover:text-white cursor-pointer"
              >
                {qp.label}
              </button>
            ))}
          </div>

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

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder={`Chiedi a ${activeProvider.name} (esecuzione locale su ${agentState.hostCwd})...`}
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
