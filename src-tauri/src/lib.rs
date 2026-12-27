pub mod agents;
pub mod citrix_ica;
pub mod mcp;
pub mod platform;
pub mod proxy;
pub mod pty;
pub mod ssh;
pub mod storage;

use agents::acp::{AcpManager, AcpStartRequest, AcpStartResponse, AcpStreamEvent, HostAgentInfo};
use citrix_ica::{
    CitrixBounds, CitrixIcaManager, CitrixOpenRequest, CitrixSessionInfo, CitrixWorkspaceInfo,
};
use mcp::{LocalMcpManager, McpPermissions, McpServerStatus, TerminalBufferRegistry};
use platform::citrix::{
    acquire_per_session_mutex, detect_runtime_profile, load_enterprise_policy, EnterprisePolicy,
    RuntimeProfile, SessionMutexGuard,
};
use proxy::{ProxyManager, ProxySettings, ProxyStatus, ProxyTestResult};
use pty::{LocalPtyRequest, PtyManager, PtyOpenResponse};
use serde_json::Value;
use ssh::{
    ActiveTunnelInfo, ActiveTunnelStatus, SftpEntry, SftpTransferProgress, SshManager,
    SshOpenPayload, SshOpenResponse, TunnelSpec,
};
use storage::{
    PortableEncryptedVault, StorageManager, VaultBackend, VaultStatus, WindowsCredentialManager,
    WorkspaceSnapshot,
};
use tauri::ipc::Channel;
use tauri::{Manager, State};

pub struct AppState {
    pub runtime_profile: RuntimeProfile,
    pub enterprise_policy: EnterprisePolicy,
    pub proxy: ProxyManager,
    pub pty: PtyManager,
    pub ssh: SshManager,
    pub storage: Option<StorageManager>,
    pub portable_vault: PortableEncryptedVault,
    pub acp: AcpManager,
    pub mcp: LocalMcpManager,
    pub citrix_ica: CitrixIcaManager,
    _session_mutex: SessionMutexGuard,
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
async fn proxy_configure(
    state: State<'_, AppState>,
    settings: ProxySettings,
) -> Result<ProxyStatus, String> {
    state.proxy.configure(settings).await;
    // Avvia già ora il proxy locale, se serve, così lo stato ne mostra l'indirizzo
    state.proxy.env().await.map_err(|e| format!("{e:#}"))?;
    Ok(state.proxy.status())
}

/// Salva la password del proxy in Gestione credenziali, o la elimina se assente.
#[tauri::command]
async fn proxy_set_password(
    state: State<'_, AppState>,
    password: Option<String>,
) -> Result<ProxyStatus, String> {
    let vault = WindowsCredentialManager::default();
    match password {
        Some(password) => vault.store_secret(proxy::PASSWORD_KEY, &password),
        None => vault.delete_secret(proxy::PASSWORD_KEY),
    }
    .map_err(|e| e.to_string())?;
    state.proxy.reset().await;
    Ok(state.proxy.status())
}

#[tauri::command]
async fn proxy_test(state: State<'_, AppState>, url: String) -> Result<ProxyTestResult, String> {
    Ok(state.proxy.test(&url).await)
}

#[tauri::command]
fn get_storage_path(state: State<'_, AppState>) -> Option<String> {
    state
        .storage
        .as_ref()
        .map(|s| s.db_path().to_string_lossy().to_string())
}

#[tauri::command]
fn storage_load_workspace(state: State<'_, AppState>) -> Result<Option<WorkspaceSnapshot>, String> {
    let Some(ref storage) = state.storage else {
        return Ok(None);
    };
    storage.load_workspace().map_err(|e| e.to_string())
}

#[tauri::command]
fn storage_save_workspace(
    state: State<'_, AppState>,
    snapshot: WorkspaceSnapshot,
) -> Result<(), String> {
    let Some(ref storage) = state.storage else {
        return Err("Storage SQLite non inizializzato".to_string());
    };
    storage.save_workspace(&snapshot).map_err(|e| e.to_string())
}

fn build_vault_status(state: &AppState) -> VaultStatus {
    VaultStatus {
        portable_vault_exists: state.portable_vault.exists(),
        portable_vault_unlocked: state.portable_vault.is_unlocked(),
        allow_portable_vault: state.enterprise_policy.allow_portable_vault,
        vault_path: state.portable_vault.vault_path().to_string_lossy().to_string(),
    }
}

#[tauri::command]
fn vault_status(state: State<'_, AppState>) -> VaultStatus {
    build_vault_status(&state)
}

#[tauri::command]
fn vault_unlock_portable(
    state: State<'_, AppState>,
    master_password: String,
) -> Result<VaultStatus, String> {
    if !state.enterprise_policy.allow_portable_vault {
        return Err("Portable Vault disabilitato dalla policy aziendale".to_string());
    }
    state
        .portable_vault
        .unlock(&master_password)
        .map_err(|e| e.to_string())?;
    Ok(build_vault_status(&state))
}

#[tauri::command]
fn vault_lock_portable(state: State<'_, AppState>) -> VaultStatus {
    state.portable_vault.lock();
    build_vault_status(&state)
}

#[tauri::command]
fn vault_store_secret(
    state: State<'_, AppState>,
    backend: String,
    key: String,
    secret: String,
) -> Result<(), String> {
    if backend == "portable-vault" {
        if !state.enterprise_policy.allow_portable_vault {
            return Err("Portable Vault disabilitato dalla policy aziendale".to_string());
        }
        state
            .portable_vault
            .store_secret(&key, &secret)
            .map_err(|e| e.to_string())
    } else {
        WindowsCredentialManager::default()
            .store_secret(&key, &secret)
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn vault_delete_secret(
    state: State<'_, AppState>,
    backend: String,
    key: String,
) -> Result<(), String> {
    if backend == "portable-vault" {
        state
            .portable_vault
            .delete_secret(&key)
            .map_err(|e| e.to_string())
    } else {
        WindowsCredentialManager::default()
            .delete_secret(&key)
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
async fn open_local_pty(
    state: State<'_, AppState>,
    request: LocalPtyRequest,
    on_data: Channel<Vec<u8>>,
) -> Result<PtyOpenResponse, String> {
    let proxy_env = match request.proxy.clone() {
        Some(settings) => {
            state.proxy.configure(settings).await;
            state.proxy.env().await.map_err(|e| format!("{e:#}"))?
        }
        None => None,
    };
    // Fuori dal thread UI: il primo avvio della bash incorporata la estrae su disco
    let pty = state.pty.clone();
    tauri::async_runtime::spawn_blocking(move || pty.open_local(request, proxy_env, on_data))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn open_ssh_pty(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    payload: SshOpenPayload,
    on_data: Channel<Vec<u8>>,
) -> Result<SshOpenResponse, String> {
    state
        .ssh
        .open_ssh_pty(payload, on_data, Some(app))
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
async fn broadcast_multi_exec(
    state: State<'_, AppState>,
    pty_ids: Vec<String>,
    data: Vec<u8>,
) -> Result<usize, String> {
    let mut delivered = 0usize;
    for id in &pty_ids {
        if state.pty.write_input(id, &data).is_ok() {
            delivered += 1;
        } else if state.ssh.write_ssh_input(id, &data).await.is_ok() {
            delivered += 1;
        }
    }
    Ok(delivered)
}

#[tauri::command]
async fn sftp_canonicalize(
    state: State<'_, AppState>,
    pty_id: String,
    remote_path: String,
) -> Result<String, String> {
    if !state.enterprise_policy.allow_sftp {
        return Err("SFTP disabilitato dalla policy aziendale".to_string());
    }
    state
        .ssh
        .sftp_canonicalize(&pty_id, &remote_path)
        .await
        .map_err(|e| e.to_string())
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
async fn sftp_create_dir(
    state: State<'_, AppState>,
    pty_id: String,
    remote_path: String,
) -> Result<(), String> {
    if !state.enterprise_policy.allow_sftp {
        return Err("SFTP disabilitato dalla policy aziendale".to_string());
    }
    state
        .ssh
        .sftp_create_dir(&pty_id, &remote_path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn sftp_remove(
    state: State<'_, AppState>,
    pty_id: String,
    remote_path: String,
    is_dir: bool,
) -> Result<(), String> {
    if !state.enterprise_policy.allow_sftp {
        return Err("SFTP disabilitato dalla policy aziendale".to_string());
    }
    state
        .ssh
        .sftp_remove(&pty_id, &remote_path, is_dir)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn sftp_download_file(
    state: State<'_, AppState>,
    pty_id: String,
    remote_path: String,
    local_path: String,
    on_progress: Channel<SftpTransferProgress>,
) -> Result<u64, String> {
    if !state.enterprise_policy.allow_sftp {
        return Err("SFTP disabilitato dalla policy aziendale".to_string());
    }
    state
        .ssh
        .sftp_download_file(&pty_id, &remote_path, &local_path, on_progress)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn sftp_upload_file(
    state: State<'_, AppState>,
    pty_id: String,
    local_path: String,
    remote_path: String,
    on_progress: Channel<SftpTransferProgress>,
) -> Result<u64, String> {
    if !state.enterprise_policy.allow_sftp {
        return Err("SFTP disabilitato dalla policy aziendale".to_string());
    }
    state
        .ssh
        .sftp_upload_file(&pty_id, &local_path, &remote_path, on_progress)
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

#[tauri::command]
async fn get_tunnels_status(state: State<'_, AppState>) -> Result<Vec<ActiveTunnelStatus>, String> {
    Ok(state.ssh.get_tunnels_status().await)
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

    let proxy_env = state.proxy.env().await.map_err(|e| format!("{e:#}"))?;
    state
        .acp
        .start_session(request, proxy_env, on_event)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn acp_set_model(
    state: State<'_, AppState>,
    acp_session_id: String,
    model_id: String,
) -> Result<(), String> {
    state
        .acp
        .set_model(&acp_session_id, &model_id)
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
    option_id: Option<String>,
) -> Result<(), String> {
    state
        .acp
        .respond_permission(&acp_session_id, rpc_id, approved, option_id)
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
async fn mcp_get_status(state: State<'_, AppState>) -> Result<McpServerStatus, String> {
    Ok(state.mcp.status().await)
}

#[tauri::command]
async fn mcp_start_server(state: State<'_, AppState>) -> Result<McpServerStatus, String> {
    if !state.enterprise_policy.allow_local_mcp_server {
        return Err("Server MCP locale disabilitato dalla policy aziendale".to_string());
    }
    state.mcp.start().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn mcp_stop_server(state: State<'_, AppState>) -> Result<McpServerStatus, String> {
    Ok(state.mcp.stop().await)
}

#[tauri::command]
async fn mcp_update_permissions(
    state: State<'_, AppState>,
    permissions: McpPermissions,
) -> Result<McpServerStatus, String> {
    Ok(state.mcp.update_permissions(permissions).await)
}

#[tauri::command]
fn citrix_detect_workspace(state: State<'_, AppState>) -> CitrixWorkspaceInfo {
    state.citrix_ica.detect_workspace()
}

#[tauri::command]
fn citrix_open_ica(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    request: CitrixOpenRequest,
) -> Result<CitrixSessionInfo, String> {
    #[cfg(windows)]
    let parent_hwnd: isize = window
        .hwnd()
        .map(|h| h.0 as isize)
        .unwrap_or(0);
    #[cfg(not(windows))]
    let parent_hwnd: isize = {
        let _ = &window;
        0
    };

    state
        .citrix_ica
        .open_ica(parent_hwnd, request)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn citrix_update_bounds(
    state: State<'_, AppState>,
    session_id: String,
    bounds: CitrixBounds,
    visible: bool,
) -> Result<Option<CitrixSessionInfo>, String> {
    state
        .citrix_ica
        .update_bounds(&session_id, bounds, visible)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn citrix_focus_session(state: State<'_, AppState>, session_id: String) -> Result<(), String> {
    state
        .citrix_ica
        .focus_session(&session_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn citrix_close_session(
    state: State<'_, AppState>,
    session_id: String,
    logoff: bool,
) -> Result<bool, String> {
    state
        .citrix_ica
        .close_session(&session_id, logoff)
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let runtime_profile = detect_runtime_profile();
    let session_mutex = acquire_per_session_mutex(runtime_profile.windows_session_id);
    let enterprise_policy = load_enterprise_policy();
    let storage = StorageManager::open_default().ok();
    let portable_vault = PortableEncryptedVault::default_instance();
    let use_native_titlebar = runtime_profile.use_native_titlebar;
    let buffers = TerminalBufferRegistry::new();
    let pty = PtyManager::new(buffers.clone());
    let ssh = SshManager::new(portable_vault.clone(), buffers.clone());
    let mcp = LocalMcpManager::new(
        buffers,
        ssh.clone(),
        enterprise_policy.allow_sftp,
        runtime_profile.is_remote_session || runtime_profile.is_citrix_ica,
        runtime_profile.windows_session_id,
    );
    let mcp_for_setup = mcp.clone();

    let proxy = ProxyManager::new(std::sync::Arc::new(|| {
        WindowsCredentialManager::default().load_secret(proxy::PASSWORD_KEY).ok().flatten()
    }));

    let app_state = AppState {
        runtime_profile,
        enterprise_policy,
        proxy,
        pty,
        ssh,
        storage,
        portable_vault,
        acp: AcpManager::new(),
        mcp,
        citrix_ica: CitrixIcaManager::new(),
        _session_mutex: session_mutex,
    };

    tauri::Builder::default()
        .manage(app_state)
        .setup(move |app| {
            mcp_for_setup.attach_app_handle(app.handle().clone());
            if use_native_titlebar {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.set_decorations(true);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_runtime_profile,
            get_enterprise_policy,
            proxy_configure,
            proxy_set_password,
            proxy_test,
            get_storage_path,
            storage_load_workspace,
            storage_save_workspace,
            vault_status,
            vault_unlock_portable,
            vault_lock_portable,
            vault_store_secret,
            vault_delete_secret,
            open_local_pty,
            open_ssh_pty,
            write_pty_input,
            resize_pty,
            close_pty,
            broadcast_multi_exec,
            sftp_canonicalize,
            sftp_list_dir,
            sftp_read_file,
            sftp_write_file,
            sftp_create_dir,
            sftp_remove,
            sftp_download_file,
            sftp_upload_file,
            start_tunnel,
            stop_tunnel,
            get_tunnels_status,
            discover_host_agents,
            acp_start_session,
            acp_set_model,
            acp_send_prompt,
            acp_respond_permission,
            acp_close_session,
            mcp_get_status,
            mcp_start_server,
            mcp_stop_server,
            mcp_update_permissions,
            citrix_detect_workspace,
            citrix_open_ica,
            citrix_update_bounds,
            citrix_focus_session,
            citrix_close_session,
        ])
        .run(tauri::generate_context!())
        .expect("Errore critico durante l'avvio dell'applicazione Connsole");
}
