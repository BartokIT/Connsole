/**
 * Connsole — Bridge IPC tipizzato verso il backend Rust/Tauri v2 (`src-tauri/src/lib.rs`).
 *
 * Funziona in sicurezza anche nella preview web senza dipendere da `@tauri-apps/api`
 * preinstallato. In Milestone 1 su Windows (dopo `npm install @tauri-apps/api`),
 * Antigravity può sostituire `invokeTauri` e `createJsonChannel` con
 * `import { invoke, Channel } from '@tauri-apps/api/core'` per lo streaming reale.
 */

export interface RuntimeProfile {
  isRemoteSession: boolean;
  isCitrixIca: boolean;
  sessionName: string;
  windowsSessionId: number;
  gpuDisabled: boolean;
  webview2DataDir: string;
  ephemeralTunnelPortsRecommended: boolean;
}

export interface EnterprisePolicy {
  allowPortForwarding: boolean;
  allowSftp: boolean;
  allowPortableVault: boolean;
  enforceEphemeralTunnelPorts: boolean;
  allowAiAgents: boolean;
  allowLocalMcpServer: boolean;
  allowedAgentIds: string[] | null;
  allowedSshHosts: string[] | null;
  policySource: string;
}

export interface LocalPtyRequest {
  shell: 'powershell' | 'wsl' | 'cmd';
  cwd?: string;
  cols: number;
  rows: number;
  wslDistro?: string;
}

export interface PtyOpenResponse {
  ptyId: string;
  backend: string;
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

export interface TunnelSpec {
  id: string;
  sessionId: string;
  tunnelType: 'local' | 'remote' | 'dynamic';
  localPort: number;
  remoteHost: string;
  remotePort: number;
  allowEphemeralFallback: boolean;
}

export interface ActiveTunnelInfo {
  id: string;
  boundLocalPort: number;
  usedEphemeralFallback: boolean;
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

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  transformCallback?: (callback: (payload: unknown) => void, once?: boolean) => number;
}

function getTauriInternals(): TauriInternals | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
    .__TAURI_INTERNALS__;
  return candidate && typeof candidate.invoke === 'function' ? candidate : null;
}

/** Ritorna `true` quando Connsole gira dentro la finestra desktop nativa Tauri v2. */
export function isTauriRuntime(): boolean {
  return getTauriInternals() !== null;
}

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const internals = getTauriInternals();
  if (!internals) {
    throw new Error(`Comando Tauri "${cmd}" chiamato fuori dal runtime desktop.`);
  }
  return internals.invoke<T>(cmd, args);
}

function createBinaryChannel(onChunk: (bytes: Uint8Array) => void): string {
  const internals = getTauriInternals();
  if (!internals?.transformCallback) {
    throw new Error('Runtime Tauri Channel non disponibile.');
  }
  const id = internals.transformCallback((payload: unknown) => {
    if (Array.isArray(payload)) {
      onChunk(new Uint8Array(payload));
    } else if (payload instanceof Uint8Array) {
      onChunk(payload);
    }
  }, false);
  return `__CHANNEL__:${id}`;
}

function createJsonChannel<T>(onEvent: (event: T) => void): string {
  const internals = getTauriInternals();
  if (!internals?.transformCallback) {
    throw new Error('Runtime Tauri Channel non disponibile.');
  }
  const id = internals.transformCallback((payload: unknown) => {
    onEvent(payload as T);
  }, false);
  return `__CHANNEL__:${id}`;
}

export const tauriBridge = {
  isTauriRuntime,

  getRuntimeProfile(): Promise<RuntimeProfile> {
    return invokeTauri<RuntimeProfile>('get_runtime_profile');
  },

  getEnterprisePolicy(): Promise<EnterprisePolicy> {
    return invokeTauri<EnterprisePolicy>('get_enterprise_policy');
  },

  getStoragePath(): Promise<string | null> {
    return invokeTauri<string | null>('get_storage_path');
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

  sftpListDir(ptyId: string, remotePath: string): Promise<SftpEntry[]> {
    return invokeTauri<SftpEntry[]>('sftp_list_dir', { ptyId, remotePath });
  },

  sftpReadFile(ptyId: string, remotePath: string): Promise<string> {
    return invokeTauri<string>('sftp_read_file', { ptyId, remotePath });
  },

  sftpWriteFile(ptyId: string, remotePath: string, content: string): Promise<void> {
    return invokeTauri<void>('sftp_write_file', { ptyId, remotePath, content });
  },

  startTunnel(spec: TunnelSpec): Promise<ActiveTunnelInfo> {
    return invokeTauri<ActiveTunnelInfo>('start_tunnel', { spec });
  },

  stopTunnel(tunnelId: string): Promise<void> {
    return invokeTauri<void>('stop_tunnel', { tunnelId });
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

  acpSendPrompt(acpSessionId: string, text: string): Promise<void> {
    return invokeTauri<void>('acp_send_prompt', { acpSessionId, text });
  },

  acpRespondPermission(
    acpSessionId: string,
    rpcId: unknown,
    approved: boolean,
  ): Promise<void> {
    return invokeTauri<void>('acp_respond_permission', {
      acpSessionId,
      rpcId,
      approved,
    });
  },

  acpCloseSession(acpSessionId: string): Promise<void> {
    return invokeTauri<void>('acp_close_session', { acpSessionId });
  },

  // --- Server MCP locale esposto da Connsole ---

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
};
