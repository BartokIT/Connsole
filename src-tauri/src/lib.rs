pub mod agents;
pub mod mcp;
pub mod platform;
pub mod pty;
pub mod ssh;
pub mod storage;

use agents::acp::{AcpManager, AcpStartRequest, AcpStartResponse, AcpStreamEvent, HostAgentInfo};
use mcp::{LocalMcpManager, McpPermissions, McpServerStatus};
use platform::citrix::{
    acquire_per_session_mutex, detect_runtime_profile, load_enterprise_policy, EnterprisePolicy,
    RuntimeProfile,
};
use pty::{LocalPtyRequest, PtyManager, PtyOpenResponse};
use serde_json::Value;
use ssh::{
    ActiveTunnelInfo, SftpEntry, SshManager, SshOpenPayload, SshOpenResponse, TunnelSpec,
};
use storage::StorageManager;
use tauri::ipc::Channel;
use tauri::State;

pub struct AppState {
    pub runtime_profile: RuntimeProfile,
    pub enterprise_policy: EnterprisePolicy,
    pub pty: PtyManager,
    pub ssh: SshManager,
    pub storage: Option<StorageManager>,
    pub acp: AcpManager,
    pub mcp: LocalMcpManager,
}

#[tauri::command]
fn get_runtime_profile(state: State<'_, AppState>) -> RuntimeProfile {
    state.runtime_profile.clone()
}

#[tauri::command]
fn get_enterprise_policy(state: State<'_, AppState>) -> EnterprisePolicy {
    state.enterprise_policy.clone()
}

#[tauri::command]
fn get_storage_path(state: State<'_, AppState>) -> Option<String> {
    state
        .storage
        .as_ref()
        .map(|s| s.db_path().to_string_lossy().to_string())
}

#[tauri::command]
fn open_local_pty(
    state: State<'_, AppState>,
    request: LocalPtyRequest,
    on_data: Channel<Vec<u8>>,
) -> Result<PtyOpenResponse, String> {
    state
        .pty
        .open_local(request, on_data)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_ssh_pty(
    state: State<'_, AppState>,
    payload: SshOpenPayload,
    on_data: Channel<Vec<u8>>,
) -> Result<SshOpenResponse, String> {
    state
        .ssh
        .open_ssh_pty(payload, on_data)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn write_pty_input(
    state: State<'_, AppState>,
    pty_id: String,
    data: Vec<u8>,
    is_ssh: bool,
) -> Result<(), String> {
    if is_ssh {
        state
            .ssh
            .write_ssh_input(&pty_id, &data)
            .await
            .map_err(|e| e.to_string())
    } else {
        state
            .pty
            .write_input(&pty_id, &data)
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
async fn resize_pty(
    state: State<'_, AppState>,
    pty_id: String,
    cols: u16,
    rows: u16,
    is_ssh: bool,
) -> Result<(), String> {
    if is_ssh {
        state
            .ssh
            .resize_ssh(&pty_id, cols, rows)
            .await
            .map_err(|e| e.to_string())
    } else {
        state
            .pty
            .resize(&pty_id, cols, rows)
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
async fn close_pty(
    state: State<'_, AppState>,
    pty_id: String,
    is_ssh: bool,
) -> Result<(), String> {
    if is_ssh {
        state.ssh.close_ssh(&pty_id).await.map_err(|e| e.to_string())
    } else {
        state.pty.close(&pty_id).map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn broadcast_multi_exec(
    state: State<'_, AppState>,
    pty_ids: Vec<String>,
    data: Vec<u8>,
) -> usize {
    state.pty.broadcast_input(&pty_ids, &data)
}

#[tauri::command]
async fn sftp_list_dir(
    state: State<'_, AppState>,
    pty_id: String,
    remote_path: String,
) -> Result<Vec<SftpEntry>, String> {
    if !state.enterprise_policy.allow_sftp {
        return Err("SFTP disabilitato dalla policy aziendale".to_string());
    }
    state
        .ssh
        .sftp_list_dir(&pty_id, &remote_path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn sftp_read_file(
    state: State<'_, AppState>,
    pty_id: String,
    remote_path: String,
) -> Result<String, String> {
    if !state.enterprise_policy.allow_sftp {
        return Err("SFTP disabilitato dalla policy aziendale".to_string());
    }
    state
        .ssh
        .sftp_read_file(&pty_id, &remote_path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn sftp_write_file(
    state: State<'_, AppState>,
    pty_id: String,
    remote_path: String,
    content: String,
) -> Result<(), String> {
    if !state.enterprise_policy.allow_sftp {
        return Err("SFTP disabilitato dalla policy aziendale".to_string());
    }
    state
        .ssh
        .sftp_write_file(&pty_id, &remote_path, &content)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn start_tunnel(
    state: State<'_, AppState>,
    mut spec: TunnelSpec,
) -> Result<ActiveTunnelInfo, String> {
    if !state.enterprise_policy.allow_port_forwarding {
        return Err("Port forwarding disabilitato dalla policy aziendale".to_string());
    }
    if state.enterprise_policy.enforce_ephemeral_tunnel_ports
        || state.runtime_profile.ephemeral_tunnel_ports_recommended
    {
        spec.allow_ephemeral_fallback = true;
    }
    state
        .ssh
        .start_tunnel(spec)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn stop_tunnel(state: State<'_, AppState>, tunnel_id: String) -> Result<(), String> {
    state
        .ssh
        .stop_tunnel(&tunnel_id)
        .await
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// AI Agents locali sull'host (ACP — JSON-RPC 2.0 su stdio)
// ---------------------------------------------------------------------------

#[tauri::command]
fn discover_host_agents(state: State<'_, AppState>) -> Vec<HostAgentInfo> {
    state.acp.discover_host_agents()
}

#[tauri::command]
async fn acp_start_session(
    state: State<'_, AppState>,
    mut request: AcpStartRequest,
    on_event: Channel<AcpStreamEvent>,
) -> Result<AcpStartResponse, String> {
    if !state.enterprise_policy.allow_ai_agents {
        return Err("Agenti AI locali disabilitati dalla policy aziendale".to_string());
    }
    if let Some(ref allowed) = state.enterprise_policy.allowed_agent_ids {
        if !allowed.iter().any(|id| id == &request.agent_id) {
            return Err(format!(
                "L'agente '{}' non è autorizzato dalla policy aziendale",
                request.agent_id
            ));
        }
    }

    // Inietta automaticamente le credenziali del server MCP locale se attivo
    if request.mcp_url.is_none() {
        if let Some((url, token)) = state.mcp.active_credentials().await {
            request.mcp_url = Some(url);
            request.mcp_token = Some(token);
        }
    }

    state
        .acp
        .start_session(request, on_event)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn acp_send_prompt(
    state: State<'_, AppState>,
    acp_session_id: String,
    text: String,
) -> Result<(), String> {
    state
        .acp
        .send_prompt(&acp_session_id, &text)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn acp_respond_permission(
    state: State<'_, AppState>,
    acp_session_id: String,
    rpc_id: Value,
    approved: bool,
) -> Result<(), String> {
    state
        .acp
        .respond_permission(&acp_session_id, rpc_id, approved)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn acp_close_session(
    state: State<'_, AppState>,
    acp_session_id: String,
) -> Result<(), String> {
    state
        .acp
        .close_session(&acp_session_id)
        .await
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Server MCP locale esposto da Connsole (loopback + Bearer token)
// ---------------------------------------------------------------------------

#[tauri::command]
async fn mcp_get_status(state: State<'_, AppState>) -> McpServerStatus {
    state.mcp.status().await
}

#[tauri::command]
async fn mcp_start_server(state: State<'_, AppState>) -> Result<McpServerStatus, String> {
    if !state.enterprise_policy.allow_local_mcp_server {
        return Err("Server MCP locale disabilitato dalla policy aziendale".to_string());
    }
    state.mcp.start().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn mcp_stop_server(state: State<'_, AppState>) -> McpServerStatus {
    state.mcp.stop().await
}

#[tauri::command]
async fn mcp_update_permissions(
    state: State<'_, AppState>,
    permissions: McpPermissions,
) -> McpServerStatus {
    state.mcp.update_permissions(permissions).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let runtime_profile = detect_runtime_profile();
    let _is_primary_in_session = acquire_per_session_mutex(runtime_profile.windows_session_id);
    let enterprise_policy = load_enterprise_policy();
    let storage = StorageManager::open_default().ok();

    let app_state = AppState {
        runtime_profile,
        enterprise_policy,
        pty: PtyManager::new(),
        ssh: SshManager::new(),
        storage,
        acp: AcpManager::new(),
        mcp: LocalMcpManager::new(),
    };

    tauri::Builder::default()
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            get_runtime_profile,
            get_enterprise_policy,
            get_storage_path,
            open_local_pty,
            open_ssh_pty,
            write_pty_input,
            resize_pty,
            close_pty,
            broadcast_multi_exec,
            sftp_list_dir,
            sftp_read_file,
            sftp_write_file,
            start_tunnel,
            stop_tunnel,
            discover_host_agents,
            acp_start_session,
            acp_send_prompt,
            acp_respond_permission,
            acp_close_session,
            mcp_get_status,
            mcp_start_server,
            mcp_stop_server,
            mcp_update_permissions,
        ])
        .run(tauri::generate_context!())
        .expect("Errore critico durante l'avvio dell'applicazione Connsole");
}
