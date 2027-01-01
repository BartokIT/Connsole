import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { ProxyAuthMode, ProxyMode } from '../types';

/**
 * Connsole — Bridge IPC tipizzato verso il backend Rust/Tauri v2 (`src-tauri/src/lib.rs`).
 *
 * Usa `invoke` e `Channel` ufficiali da `@tauri-apps/api/core` quando l'app gira
 * nel runtime desktop Tauri v2, mantenendo il fallback sicuro per la preview web.
 */

export interface RuntimeProfile {
  platform?: string;
  isRemoteSession: boolean;
  isCitrixIca: boolean;
  sessionName: string;
  windowsSessionId: number;
  gpuDisabled: boolean;
  useNativeTitlebar: boolean;
  webview2DataDir: string;
  ephemeralTunnelPortsRecommended: boolean;
}

export interface WorkspaceSnapshot {
  folders: unknown[];
  sessions: unknown[];
  tunnels: unknown[];
  macros: unknown[];
}

export interface VaultStatus {
  portableVaultExists: boolean;
  portableVaultUnlocked: boolean;
  allowPortableVault: boolean;
  vaultPath: string;
}

export interface EnterprisePolicy {
  allowPortForwarding: boolean;
  allowSftp: boolean;
  allowPortableVault: boolean;
  enforceEphemeralTunnelPorts: boolean;
  allowOsc52Clipboard: boolean;
  allowAiAgents: boolean;
  allowLocalMcpServer: boolean;
  allowedAgentIds: string[] | null;
  allowedSshHosts: string[] | null;
  policySource: string;
  policyError: string | null;
}

export interface ProxySettings {
  mode: ProxyMode;
  httpProxy: string;
  httpsProxy: string;
  noProxy: string;
  auth: ProxyAuthMode;
  username: string;
}

export interface ProxyStatus {
  active: boolean;
  source: string;
  pacUrl: string | null;
  httpProxy: string | null;
  httpsProxy: string | null;
  bypass: string | null;
  relay: string | null;
  hasPassword: boolean;
}

export interface ProxyTestResult {
  ok: boolean;
  message: string;
}

export interface LocalPtyRequest {
  shell: 'powershell' | 'wsl' | 'bash' | 'cmd' | 'zsh' | 'fish';
  cwd?: string;
  cols: number;
  rows: number;
  wslDistro?: string;
  proxy?: ProxySettings | null;
}

export interface PtyOpenResponse {
  ptyId: string;
  backend: string;
}

export interface BastionHopPayload {
  sessionId: string;
  host: string;
  port: number;
  username: string;
  authMethod: string;
  keyPath?: string;
  password?: string;
  passphrase?: string;
}

export interface SshOpenPayload {
  sessionId: string;
  host: string;
  port: number;
  username: string;
  authMethod: string;
  keyPath?: string;
  termType: string;
  cols: number;
  rows: number;
  autoTunnelId?: string | null;
  bastion?: BastionHopPayload | null;
  password?: string;
  passphrase?: string;
  trueColor?: boolean;
  acceptedHostKey?: string | null;
}

export interface SshOpenResponse {
  ptyId: string;
  negotiatedCipher: string;
  sftpReady: boolean;
}

export interface SftpEntry {
  name: string;
  entryType: 'dir' | 'file';
  permissions: string;
  size: number;
  modified: string;
}

export interface SftpTransferProgress {
  transferredBytes: number;
  totalBytes: number;
  percent: number;
  done: boolean;
}

export interface TunnelSshTarget {
  host: string;
  port: number;
  username: string;
  authMethod: string;
  keyPath?: string;
  password?: string;
  passphrase?: string;
  bastion?: BastionHopPayload | null;
  acceptedHostKey?: string | null;
}

export interface TunnelSpec {
  id: string;
  sessionId: string;
  tunnelType: 'local' | 'remote' | 'dynamic';
  localPort: number;
  remoteHost: string;
  remotePort: number;
  allowEphemeralFallback: boolean;
  sshTarget?: TunnelSshTarget;
}

export interface ActiveTunnelInfo {
  id: string;
  boundLocalPort: number;
  usedEphemeralFallback: boolean;
  dedicatedSsh: boolean;
}

export interface ActiveTunnelStatus {
  id: string;
  alive: boolean;
  boundLocalPort: number;
  usedEphemeralFallback: boolean;
  activeConnections: number;
  transferredKb: number;
  dedicatedSsh: boolean;
}

export interface HostAgentInfo {
  id: string;
  name: string;
  command: string;
  args: string[];
  nativeAcp: boolean;
  detectedOnHost: boolean;
}

export interface AcpStartRequest {
  agentId: string;
  hostCwd: string;
  mcpUrl?: string;
  mcpToken?: string;
}

export interface AcpStartResponse {
  acpSessionId: string;
  agentId: string;
  commandLine: string;
}

export interface AcpStreamEvent {
  acpSessionId: string;
  kind: 'rpc' | 'stderr' | 'exit';
  payload: unknown;
}

export interface BridgeMcpPermissions {
  listOpenTabs: boolean;
  readTerminalBuffer: boolean;
  readSftpFile: boolean;
  proposeTerminalCommand: boolean;
}

export interface McpServerStatus {
  enabled: boolean;
  endpoint: string;
  port: number | null;
  transport: string;
  authTokenPreview: string;
  permissions: BridgeMcpPermissions;
}

export interface CitrixWorkspaceInfo {
  installed: boolean;
  installDir: string | null;
  wficaPath: string | null;
  ccmSdkPath: string | null;
  ccmSdkAvailable: boolean;
  ccmExports: string[];
}

export interface CitrixBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PendingIcaFile {
  fileName: string;
  icaContent: string;
}

export interface CitrixOpenRequest {
  fileName: string;
  icaContent: string;
  embedInTab: boolean;
  bounds?: CitrixBounds;
}

export interface CitrixSessionInfo {
  id: string;
  title: string;
  address: string;
  application: string;
  isSeamless: boolean;
  embedInTab: boolean;
  embeddedReady: boolean;
  ccmSdkUsed: boolean;
  status: string;
  ended: boolean;
}

/** Ritorna `true` quando Connsole gira dentro la finestra desktop nativa Tauri v2. */
export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isTauri();
  } catch {
    return '__TAURI_INTERNALS__' in window;
  }
}

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error(`Comando Tauri "${cmd}" chiamato fuori dal runtime desktop.`);
  }
  return invoke<T>(cmd, args);
}

function createBinaryChannel(
  onChunk: (bytes: Uint8Array) => void,
): Channel<number[] | Uint8Array> {
  const channel = new Channel<number[] | Uint8Array>();
  channel.onmessage = (payload) => {
    if (payload instanceof Uint8Array) {
      onChunk(payload);
    } else if (Array.isArray(payload)) {
      onChunk(new Uint8Array(payload));
    }
  };
  return channel;
}

function createJsonChannel<T>(onEvent: (event: T) => void): Channel<T> {
  const channel = new Channel<T>();
  channel.onmessage = (payload) => {
    onEvent(payload);
  };
  return channel;
}

export const tauriBridge = {
  isTauriRuntime,

  getRuntimeProfile(): Promise<RuntimeProfile> {
    return invokeTauri<RuntimeProfile>('get_runtime_profile');
  },

  getEnterprisePolicy(): Promise<EnterprisePolicy> {
    return invokeTauri<EnterprisePolicy>('get_enterprise_policy');
  },

  proxyConfigure(settings: ProxySettings): Promise<ProxyStatus> {
    return invokeTauri<ProxyStatus>('proxy_configure', { settings });
  },

  proxySetPassword(password: string | null): Promise<ProxyStatus> {
    return invokeTauri<ProxyStatus>('proxy_set_password', { password });
  },

  proxyTest(url: string): Promise<ProxyTestResult> {
    return invokeTauri<ProxyTestResult>('proxy_test', { url });
  },

  getStoragePath(): Promise<string | null> {
    return invokeTauri<string | null>('get_storage_path');
  },

  storageLoadWorkspace(): Promise<WorkspaceSnapshot | null> {
    return invokeTauri<WorkspaceSnapshot | null>('storage_load_workspace');
  },

  storageSaveWorkspace(snapshot: WorkspaceSnapshot): Promise<void> {
    return invokeTauri<void>('storage_save_workspace', { snapshot });
  },

  vaultStatus(): Promise<VaultStatus> {
    return invokeTauri<VaultStatus>('vault_status');
  },

  vaultUnlockPortable(masterPassword: string): Promise<VaultStatus> {
    return invokeTauri<VaultStatus>('vault_unlock_portable', { masterPassword });
  },

  vaultLockPortable(): Promise<VaultStatus> {
    return invokeTauri<VaultStatus>('vault_lock_portable');
  },

  vaultStoreSecret(
    backend: 'credential-manager' | 'portable-vault',
    key: string,
    secret: string,
  ): Promise<void> {
    return invokeTauri<void>('vault_store_secret', { backend, key, secret });
  },

  vaultDeleteSecret(
    backend: 'credential-manager' | 'portable-vault',
    key: string,
  ): Promise<void> {
    return invokeTauri<void>('vault_delete_secret', { backend, key });
  },

  openLocalPty(
    request: LocalPtyRequest,
    onData: (chunk: Uint8Array) => void,
  ): Promise<PtyOpenResponse> {
    const onDataChannel = createBinaryChannel(onData);
    return invokeTauri<PtyOpenResponse>('open_local_pty', {
      request,
      onData: onDataChannel,
    });
  },

  openSshPty(
    payload: SshOpenPayload,
    onData: (chunk: Uint8Array) => void,
  ): Promise<SshOpenResponse> {
    const onDataChannel = createBinaryChannel(onData);
    return invokeTauri<SshOpenResponse>('open_ssh_pty', {
      payload,
      onData: onDataChannel,
    });
  },

  writePtyInput(ptyId: string, data: Uint8Array, isSsh: boolean): Promise<void> {
    return invokeTauri<void>('write_pty_input', {
      ptyId,
      data: Array.from(data),
      isSsh,
    });
  },

  resizePty(ptyId: string, cols: number, rows: number, isSsh: boolean): Promise<void> {
    return invokeTauri<void>('resize_pty', { ptyId, cols, rows, isSsh });
  },

  closePty(ptyId: string, isSsh: boolean): Promise<void> {
    return invokeTauri<void>('close_pty', { ptyId, isSsh });
  },

  broadcastMultiExec(ptyIds: string[], data: Uint8Array): Promise<number> {
    return invokeTauri<number>('broadcast_multi_exec', {
      ptyIds,
      data: Array.from(data),
    });
  },

  sftpCanonicalize(ptyId: string, remotePath: string): Promise<string> {
    return invokeTauri<string>('sftp_canonicalize', { ptyId, remotePath });
  },

  sftpListDir(ptyId: string, remotePath: string): Promise<SftpEntry[]> {
    return invokeTauri<SftpEntry[]>('sftp_list_dir', { ptyId, remotePath });
  },

  sftpReadFile(ptyId: string, remotePath: string): Promise<string> {
    return invokeTauri<string>('sftp_read_file', { ptyId, remotePath });
  },

  sftpWriteFile(ptyId: string, remotePath: string, content: string): Promise<void> {
    return invokeTauri<void>('sftp_write_file', { ptyId, remotePath, content });
  },

  sftpCreateDir(ptyId: string, remotePath: string): Promise<void> {
    return invokeTauri<void>('sftp_create_dir', { ptyId, remotePath });
  },

  sftpRemove(ptyId: string, remotePath: string, isDir: boolean): Promise<void> {
    return invokeTauri<void>('sftp_remove', { ptyId, remotePath, isDir });
  },

  sftpDownloadFile(
    ptyId: string,
    remotePath: string,
    localDir: string,
    onProgress: (progress: SftpTransferProgress) => void,
  ): Promise<string> {
    const onProgressChannel = createJsonChannel<SftpTransferProgress>(onProgress);
    return invokeTauri<string>('sftp_download_file', {
      ptyId,
      remotePath,
      localDir,
      onProgress: onProgressChannel,
    });
  },

  sftpUploadFile(
    ptyId: string,
    localPath: string,
    remotePath: string,
    onProgress: (progress: SftpTransferProgress) => void,
  ): Promise<number> {
    const onProgressChannel = createJsonChannel<SftpTransferProgress>(onProgress);
    return invokeTauri<number>('sftp_upload_file', {
      ptyId,
      localPath,
      remotePath,
      onProgress: onProgressChannel,
    });
  },

  startTunnel(spec: TunnelSpec): Promise<ActiveTunnelInfo> {
    return invokeTauri<ActiveTunnelInfo>('start_tunnel', { spec });
  },

  stopTunnel(tunnelId: string): Promise<void> {
    return invokeTauri<void>('stop_tunnel', { tunnelId });
  },

  getTunnelsStatus(): Promise<ActiveTunnelStatus[]> {
    return invokeTauri<ActiveTunnelStatus[]>('get_tunnels_status');
  },

  // --- AI Agents locali sull'host (ACP) ---

  discoverHostAgents(): Promise<HostAgentInfo[]> {
    return invokeTauri<HostAgentInfo[]>('discover_host_agents');
  },

  acpStartSession(
    request: AcpStartRequest,
    onEvent: (event: AcpStreamEvent) => void,
  ): Promise<AcpStartResponse> {
    const onEventChannel = createJsonChannel<AcpStreamEvent>(onEvent);
    return invokeTauri<AcpStartResponse>('acp_start_session', {
      request,
      onEvent: onEventChannel,
    });
  },

  acpSetModel(acpSessionId: string, modelId: string): Promise<void> {
    return invokeTauri<void>('acp_set_model', { acpSessionId, modelId });
  },

  acpSendPrompt(acpSessionId: string, text: string): Promise<void> {
    return invokeTauri<void>('acp_send_prompt', { acpSessionId, text });
  },

  acpRespondPermission(
    acpSessionId: string,
    rpcId: unknown,
    approved: boolean,
    optionId?: string,
  ): Promise<void> {
    return invokeTauri<void>('acp_respond_permission', {
      acpSessionId,
      rpcId,
      approved,
      optionId: optionId ?? null,
    });
  },

  acpCloseSession(acpSessionId: string): Promise<void> {
    return invokeTauri<void>('acp_close_session', { acpSessionId });
  },

  // --- Server MCP locale esposto da Connsole ---

  /** Con la modalità Citrix attiva il server MCP viene fermato e non può ripartire. */
  mcpSetCitrixMode(active: boolean): Promise<McpServerStatus> {
    return invokeTauri<McpServerStatus>('mcp_set_citrix_mode', { active });
  },

  mcpGetStatus(): Promise<McpServerStatus> {
    return invokeTauri<McpServerStatus>('mcp_get_status');
  },

  mcpStartServer(): Promise<McpServerStatus> {
    return invokeTauri<McpServerStatus>('mcp_start_server');
  },

  mcpStopServer(): Promise<McpServerStatus> {
    return invokeTauri<McpServerStatus>('mcp_stop_server');
  },

  mcpUpdatePermissions(permissions: BridgeMcpPermissions): Promise<McpServerStatus> {
    return invokeTauri<McpServerStatus>('mcp_update_permissions', { permissions });
  },

  // --- Citrix ICA / CCM SDK ---

  citrixDetectWorkspace(): Promise<CitrixWorkspaceInfo> {
    return invokeTauri<CitrixWorkspaceInfo>('citrix_detect_workspace');
  },

  citrixOpenIca(request: CitrixOpenRequest): Promise<CitrixSessionInfo> {
    return invokeTauri<CitrixSessionInfo>('citrix_open_ica', { request });
  },

  citrixUpdateBounds(
    sessionId: string,
    bounds: CitrixBounds,
    visible: boolean,
  ): Promise<CitrixSessionInfo | null> {
    return invokeTauri<CitrixSessionInfo | null>('citrix_update_bounds', {
      sessionId,
      bounds,
      visible,
    });
  },

  citrixFocusSession(sessionId: string): Promise<void> {
    return invokeTauri<void>('citrix_focus_session', { sessionId });
  },

  /** false: logoff non possibile, sessione solo disconnessa */
  citrixCloseSession(sessionId: string, logoff: boolean): Promise<boolean> {
    return invokeTauri<boolean>('citrix_close_session', { sessionId, logoff });
  },

  pickSshKeyFile(initialPath?: string): Promise<string | null> {
    return invokeTauri<string | null>('pick_ssh_key_file', {
      initialPath: initialPath ?? null,
    });
  },

  getDefaultDownloadsDir(): Promise<string> {
    return invokeTauri<string>('get_default_downloads_dir');
  },

  pickLocalFile(initialDir?: string): Promise<string | null> {
    return invokeTauri<string | null>('pick_local_file', {
      initialDir: initialDir ?? null,
    });
  },

  pickLocalFolder(initialDir?: string): Promise<string | null> {
    return invokeTauri<string | null>('pick_local_folder', {
      initialDir: initialDir ?? null,
    });
  },

  takePendingIcaFiles(): Promise<PendingIcaFile[]> {
    return invokeTauri<PendingIcaFile[]>('take_pending_ica_files');
  },

  registerIcaFileAssociation(): Promise<string> {
    return invokeTauri<string>('register_ica_file_association');
  },

  pickIcaFile(): Promise<PendingIcaFile | null> {
    return invokeTauri<PendingIcaFile | null>('pick_ica_file');
  },
};
