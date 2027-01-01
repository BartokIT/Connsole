export type ProtocolType = 'ssh' | 'powershell' | 'wsl' | 'bash' | 'cmd' | 'zsh' | 'fish';

export type AuthMethod =
  | 'ssh-key'
  | 'password-prompt'
  | 'credential-manager'
  | 'portable-vault'
  | 'agent';

export type BuiltinTerminalColorSchemeId =
  | 'windows-auto'
  | 'windows-light'
  | 'windows-dark'
  | 'prod-crimson'
  | 'nord'
  | 'dracula'
  | 'solarized-dark'
  | 'monokai';

export type TerminalColorSchemeId = BuiltinTerminalColorSchemeId | (string & {});

export interface CustomTerminalTheme {
  id: string;
  name: string;
  description?: string;
  background: string;
  foreground: string;
  cursor: string;
  selectionBackground: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
}

export type ProxyMode = 'system' | 'manual' | 'none';
/** 'windows' = accesso dell'utente corrente (Negotiate/NTLM) */
export type ProxyAuthMode = 'windows' | 'credentials' | 'none';

/** `auto`: attiva quando Connsole rileva di girare in una sessione Citrix/RDSH */
export type CitrixMode = 'auto' | 'on' | 'off';

/** `auto`: come il tema di Windows */
export type AppThemeMode = 'auto' | 'light' | 'dark';

export interface AppSettings {
  appTheme: AppThemeMode;
  citrixMode: CitrixMode;
  proxyMode: ProxyMode;
  manualHttpProxy: string;
  manualHttpsProxy: string;
  manualNoProxy: string;
  proxyAuth: ProxyAuthMode;
  /** La password è in Gestione credenziali di Windows */
  proxyUsername: string;
  terminalFontFamily: string;
  terminalFontSize: number;
  terminalLineHeight: number;
}

export interface SessionFolder {
  id: string;
  name: string;
  parentId: string | null;
  /** null/undefined = eredita dalla cartella padre */
  colorScheme?: TerminalColorSchemeId | null;
  /** Deprecato: mantenuto per retrocompatibilità */
  autoTunnelId?: string | null;
  /** null/undefined = eredita; 'none' = disattiva esplicitamente; altrimenti ID sessione SSH Bastion */
  bastionSessionId?: string | null;
  /** Colore identificativo esadecimale (es. #EF4444) per pallino e scheda */
  accentColor?: string | null;
}

export interface SessionProfile {
  id: string;
  name: string;
  folderId: string | null;
  folder?: string;
  protocol: ProtocolType;
  host: string;
  port: number;
  username: string;
  authMethod: AuthMethod;
  keyPath?: string;
  defaultPath: string;
  termType: string;
  trueColor: boolean;
  osc52Clipboard: boolean;
  /** null/undefined = eredita dalla gerarchia cartelle */
  colorScheme?: TerminalColorSchemeId | null;
  /** Deprecato: mantenuto per retrocompatibilità */
  autoTunnelId?: string | null;
  /** null/undefined = eredita; 'none' = disattiva esplicitamente; altrimenti ID sessione SSH Bastion */
  bastionSessionId?: string | null;
  /** Colore identificativo esadecimale (es. #EF4444) per pallino e scheda */
  accentColor?: string | null;
}

export type TerminalLineTone =
  | 'default'
  | 'prompt'
  | 'info'
  | 'success'
  | 'warning'
  | 'error'
  | 'muted'
  | 'accent';

export interface TerminalLine {
  id: string;
  text: string;
  tone?: TerminalLineTone;
}

/** 'pending' = elenco SFTP richiesto, 'slow' = attesa abbastanza lunga da mostrare il loader */
export type SftpLoadState = 'idle' | 'pending' | 'slow';

export type ActiveTuiMode = null | 'tmux' | 'textual';

export interface TerminalPane {
  paneId: string;
  sessionId: string;
  cwd: string;
  history: string[];
  outputLines: TerminalLine[];
  activeTuiMode: ActiveTuiMode;
  connected: boolean;
  multiExecSelected: boolean;
  initialCommand?: string;
  reconnectSeq?: number;
}

export type SplitLayoutMode = 'single' | 'split-vertical' | 'split-horizontal';

export type WorkspaceTabKind = 'terminal' | 'ai-agent' | 'citrix-ica';

export type AiAgentId =
  | 'antigravity'
  | 'claude-code'
  | 'codex'
  | 'gemini-cli'
  | 'opencode'
  | 'goose';

export interface AiAgentProvider {
  id: AiAgentId;
  name: string;
  vendor: string;
  command: string;
  args: string[];
  installCommand: string;
  protocolLabel: string;
  nativeAcp: boolean;
  detectedOnHost: boolean;
  version?: string;
  description: string;
}

export interface McpPermissions {
  listOpenTabs: boolean;
  readTerminalBuffer: boolean;
  readSftpFile: boolean;
  proposeTerminalCommand: boolean;
}

export interface LocalMcpState {
  enabled: boolean;
  port: number;
  transport: 'loopback-http';
  authTokenPreview: string;
  permissions: McpPermissions;
  totalCalls: number;
}

export interface AiPermissionRequest {
  id: string;
  rpcId?: unknown;
  allowOptionId?: string;
  kind: 'run-in-ssh-tab' | 'apply-host-patch';
  title: string;
  detail: string;
  targetTabId?: string;
  targetTabTitle?: string;
  command?: string;
  filePath?: string;
  diffPreview?: string;
  status: 'pending' | 'approved' | 'rejected';
}

export interface AiToolCallRecord {
  id: string;
  toolName: string;
  source: 'acp' | 'mcp-connsole';
  summary: string;
  outputPreview?: string;
  status: 'done' | 'blocked';
}

export interface AiAgentMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: string;
  toolCalls?: AiToolCallRecord[];
  permissionRequest?: AiPermissionRequest;
}

export interface AcpSlashCommand {
  name: string;
  description: string;
  hint?: string;
  source?: 'agent' | 'connsole';
}

export interface AcpModelOption {
  id: string;
  name: string;
  description?: string;
}

export interface AiAgentTabState {
  agentId: AiAgentId;
  hostCwd: string;
  mode: 'agent' | 'plan';
  autoApprove?: boolean;
  mcpConnected: boolean;
  availableCommands?: AcpSlashCommand[];
  availableModels?: AcpModelOption[];
  currentModelId?: string;
  messages: AiAgentMessage[];
}

export interface CitrixIcaTabState {
  citrixSessionId?: string;
  fileName?: string;
  pendingIcaContent?: string;
  title?: string;
  address?: string;
  application?: string;
  embedInTab: boolean;
  embeddedReady?: boolean;
  ccmSdkUsed?: boolean;
  status?: string;
}

export interface WorkspaceTab {
  tabId: string;
  title: string;
  kind?: WorkspaceTabKind;
  layout: SplitLayoutMode;
  panes: TerminalPane[];
  activePaneId: string;
  agentState?: AiAgentTabState;
  citrixState?: CitrixIcaTabState;
}

export interface VirtualFileNode {
  name: string;
  type: 'dir' | 'file';
  permissions: string;
  size: number;
  modified: string;
  content?: string;
  children?: VirtualFileNode[];
}

export type HostFileSystems = Record<string, VirtualFileNode>;

export type TunnelType = 'local' | 'remote' | 'dynamic';

export interface SshTunnel {
  id: string;
  name: string;
  sessionId: string;
  type: TunnelType;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  autoStart?: boolean;
  active: boolean;
  ephemeralPort?: number;
  transferredKb: number;
  activeConnections?: number;
  dedicatedSsh?: boolean;
}

export interface MacroItem {
  id: string;
  name: string;
  description: string;
  commands: string[];
  createdAt: string;
}

export interface TransferJob {
  id: string;
  fileName: string;
  direction: 'upload' | 'download';
  targetLabel: string;
  sizeKb: number;
  progress: number;
  status: 'running' | 'completed';
}

export type SidebarTab = 'sessions' | 'sftp' | 'tunnels' | 'macros' | 'agents';

export type AppTopView = 'prototype' | 'blueprint';

export type BlueprintSectionId =
  | 'architecture'
  | 'tui-compat'
  | 'citrix-rdsh'
  | 'crates'
  | 'ipc'
  | 'security'
  | 'roadmap';

export interface EnvironmentProfile {
  citrixRdshMode: boolean;
  followTerminalFolder: boolean;
  sftpTransferTarget: 'local' | 'citrix-client-drive';
}
