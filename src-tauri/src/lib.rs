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
    acquire_per_session_mutex, collect_ica_args, detect_runtime_profile,
    focus_existing_connsole_window, read_pending_ica_files,
    register_ica_file_association_hkcu, send_args_to_primary_instance,
    spawn_single_instance_listener, PendingIcaFile, RuntimeProfile, SessionMutexGuard,
};
use platform::policy::{load_enterprise_policy, EnterprisePolicy};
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
    pub pending_ica_files: std::sync::Mutex<Vec<PendingIcaFile>>,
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
    let bastion_host = payload.bastion.as_ref().map(|bastion| bastion.host.as_str());
    for host in [Some(payload.host.as_str()), bastion_host].into_iter().flatten() {
        state.enterprise_policy.check_ssh_host(host)?;
    }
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
    local_dir: String,
    on_progress: Channel<SftpTransferProgress>,
) -> Result<String, String> {
    if !state.enterprise_policy.allow_sftp {
        return Err("SFTP disabilitato dalla policy aziendale".to_string());
    }
    state
        .ssh
        .sftp_download_file(&pty_id, &remote_path, &local_dir, on_progress)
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
    if let Some(ref target) = spec.ssh_target {
        let bastion_host = target.bastion.as_ref().map(|bastion| bastion.host.as_str());
        for host in [Some(target.host.as_str()), bastion_host].into_iter().flatten() {
            state.enterprise_policy.check_ssh_host(host)?;
        }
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
async fn mcp_set_citrix_mode(
    state: State<'_, AppState>,
    active: bool,
) -> Result<McpServerStatus, String> {
    Ok(state.mcp.set_citrix_mode(active).await)
}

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

#[tauri::command]
fn take_pending_ica_files(state: State<'_, AppState>) -> Vec<PendingIcaFile> {
    state
        .pending_ica_files
        .lock()
        .map(|mut guard| std::mem::take(&mut *guard))
        .unwrap_or_default()
}

#[tauri::command]
fn register_ica_file_association() -> Result<String, String> {
    register_ica_file_association_hkcu()
}

#[tauri::command]
fn get_default_downloads_dir() -> String {
    dirs::download_dir()
        .or_else(dirs::home_dir)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| {
            if cfg!(windows) {
                r"C:\Users\Public\Downloads".to_string()
            } else {
                "/tmp".to_string()
            }
        })
}

#[tauri::command]
async fn pick_local_file(
    window: tauri::WebviewWindow,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    #[cfg(windows)]
    let owner_hwnd: isize = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner_hwnd: isize = {
        let _ = &window;
        0
    };

    tokio::task::spawn_blocking(move || open_local_file_dialog(owner_hwnd, initial_dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pick_local_folder(
    window: tauri::WebviewWindow,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    #[cfg(windows)]
    let owner_hwnd: isize = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner_hwnd: isize = {
        let _ = &window;
        0
    };

    tokio::task::spawn_blocking(move || open_local_folder_dialog(owner_hwnd, initial_dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pick_ica_file(window: tauri::WebviewWindow) -> Result<Option<PendingIcaFile>, String> {
    #[cfg(windows)]
    let owner_hwnd: isize = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner_hwnd: isize = {
        let _ = &window;
        0
    };

    let chosen = tokio::task::spawn_blocking(move || open_ica_file_dialog(owner_hwnd))
        .await
        .map_err(|e| e.to_string())??;

    Ok(chosen.and_then(|path| read_pending_ica_files(&[path]).into_iter().next()))
}

#[cfg(windows)]
fn open_ica_file_dialog(owner_hwnd: isize) -> Result<Option<String>, String> {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_EXPLORER, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST,
        OPENFILENAMEW,
    };

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let resolved_dir = dirs::download_dir().or_else(dirs::home_dir);
    let initial_dir_wide = resolved_dir.map(|d| to_wide_null(&d.to_string_lossy()));
    let title_wide = to_wide_null("Seleziona file sessione Citrix (.ica)");
    let filter_wide: Vec<u16> = "File Citrix ICA (*.ica)\0*.ica\0Tutti i file (*.*)\0*.*\0\0"
        .encode_utf16()
        .collect();
    let mut file_buf = vec![0u16; 4096];

    let mut ofn: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    ofn.hwndOwner = owner_hwnd as HWND;
    ofn.lpstrFilter = filter_wide.as_ptr();
    ofn.nFilterIndex = 1;
    ofn.lpstrFile = file_buf.as_mut_ptr();
    ofn.nMaxFile = file_buf.len() as u32;
    ofn.lpstrInitialDir = initial_dir_wide
        .as_ref()
        .map_or(std::ptr::null(), |w| w.as_ptr());
    ofn.lpstrTitle = title_wide.as_ptr();
    ofn.Flags = OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;

    let ok = unsafe { GetOpenFileNameW(&mut ofn) };
    if ok == 0 {
        return Ok(None);
    }

    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    let chosen = String::from_utf16_lossy(&file_buf[..len]);
    if chosen.is_empty() {
        Ok(None)
    } else {
        Ok(Some(chosen))
    }
}

#[cfg(not(windows))]
fn open_ica_file_dialog(_owner_hwnd: isize) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(windows)]
fn open_local_file_dialog(
    owner_hwnd: isize,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    use std::path::PathBuf;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_EXPLORER, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST,
        OPENFILENAMEW,
    };

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let resolved_dir: Option<PathBuf> = initial_dir
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(dirs::download_dir)
        .or_else(dirs::home_dir);

    let initial_dir_wide = resolved_dir.map(|d| to_wide_null(&d.to_string_lossy()));
    let title_wide = to_wide_null("Seleziona file da caricare via SFTP");
    let filter_wide: Vec<u16> = "Tutti i file (*.*)\0*.*\0\0".encode_utf16().collect();
    let mut file_buf = vec![0u16; 4096];

    let mut ofn: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    ofn.hwndOwner = owner_hwnd as HWND;
    ofn.lpstrFilter = filter_wide.as_ptr();
    ofn.nFilterIndex = 1;
    ofn.lpstrFile = file_buf.as_mut_ptr();
    ofn.nMaxFile = file_buf.len() as u32;
    ofn.lpstrInitialDir = initial_dir_wide
        .as_ref()
        .map_or(std::ptr::null(), |w| w.as_ptr());
    ofn.lpstrTitle = title_wide.as_ptr();
    ofn.Flags = OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;

    let ok = unsafe { GetOpenFileNameW(&mut ofn) };
    if ok == 0 {
        return Ok(None);
    }

    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    let chosen = String::from_utf16_lossy(&file_buf[..len]);
    if chosen.is_empty() {
        Ok(None)
    } else {
        Ok(Some(chosen))
    }
}

#[cfg(windows)]
fn open_local_folder_dialog(
    owner_hwnd: isize,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    use windows_sys::Win32::Foundation::{HWND, LPARAM};
    use windows_sys::Win32::System::Com::{
        CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED,
    };
    use windows_sys::Win32::UI::Shell::{
        SHBrowseForFolderW, SHGetPathFromIDListW, BFFM_INITIALIZED, BFFM_SETSELECTIONW,
        BIF_NEWDIALOGSTYLE, BIF_RETURNONLYFSDIRS, BROWSEINFOW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::SendMessageW;

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe extern "system" fn browse_callback(
        hwnd: HWND,
        umsg: u32,
        _lparam: LPARAM,
        lpdata: LPARAM,
    ) -> i32 {
        if umsg == BFFM_INITIALIZED && lpdata != 0 {
            SendMessageW(hwnd, BFFM_SETSELECTIONW, 1, lpdata);
        }
        0
    }

    let title_wide = to_wide_null("Seleziona cartella locale SFTP (Download / Upload)");
    let initial_wide = initial_dir
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(to_wide_null);
    let mut display_name = vec![0u16; 260];

    unsafe {
        let co_hr = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32);
        let mut bi: BROWSEINFOW = std::mem::zeroed();
        bi.hwndOwner = owner_hwnd as HWND;
        bi.pszDisplayName = display_name.as_mut_ptr();
        bi.lpszTitle = title_wide.as_ptr();
        bi.ulFlags = BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE;
        if let Some(ref init_w) = initial_wide {
            bi.lpfn = Some(browse_callback);
            bi.lParam = init_w.as_ptr() as LPARAM;
        }

        let pidl = SHBrowseForFolderW(&mut bi);
        let result = if pidl.is_null() {
            Ok(None)
        } else {
            let mut path_buf = vec![0u16; 4096];
            let ok = SHGetPathFromIDListW(pidl, path_buf.as_mut_ptr());
            CoTaskMemFree(pidl as *const _);
            if ok != 0 {
                let len = path_buf
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(path_buf.len());
                let chosen = String::from_utf16_lossy(&path_buf[..len]);
                if chosen.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(chosen))
                }
            } else {
                Ok(None)
            }
        };

        if co_hr >= 0 {
            CoUninitialize();
        }
        result
    }
}

#[cfg(target_os = "macos")]
fn run_macos_file_dialog(
    prompt: &str,
    initial_dir: Option<&std::path::Path>,
    choose_folder: bool,
    show_invisibles: bool,
) -> Result<Option<String>, String> {
    fn escape_applescript(s: &str) -> String {
        s.replace('\\', "\\\\").replace('"', "\\\"")
    }

    let kind = if choose_folder {
        "choose folder"
    } else {
        "choose file"
    };
    let mut script = format!(
        "POSIX path of ({} with prompt \"{}\"",
        kind,
        escape_applescript(prompt)
    );
    if let Some(dir) = initial_dir.filter(|p| p.is_dir()) {
        script.push_str(&format!(
            " default location POSIX file \"{}\"",
            escape_applescript(&dir.to_string_lossy())
        ));
    }
    if show_invisibles {
        script.push_str(" invisibles true");
    }
    script.push(')');

    let output = std::process::Command::new("osascript")
        .arg("-e")
        .arg(&script)
        .output()
        .map_err(|e| format!("Impossibile aprire la finestra di dialogo macOS: {}", e))?;

    if !output.status.success() {
        return Ok(None);
    }

    let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if chosen.is_empty() {
        Ok(None)
    } else {
        Ok(Some(chosen))
    }
}

#[cfg(target_os = "macos")]
fn open_local_file_dialog(
    _owner_hwnd: isize,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    let resolved_dir = initial_dir
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(dirs::download_dir)
        .or_else(dirs::home_dir);
    run_macos_file_dialog(
        "Seleziona file da caricare via SFTP",
        resolved_dir.as_deref(),
        false,
        false,
    )
}

#[cfg(target_os = "macos")]
fn open_local_folder_dialog(
    _owner_hwnd: isize,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    let resolved_dir = initial_dir
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(dirs::download_dir)
        .or_else(dirs::home_dir);
    run_macos_file_dialog(
        "Seleziona cartella locale SFTP (Download / Upload)",
        resolved_dir.as_deref(),
        true,
        false,
    )
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn open_local_file_dialog(
    _owner_hwnd: isize,
    _initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn open_local_folder_dialog(
    _owner_hwnd: isize,
    _initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    Ok(None)
}

#[tauri::command]
async fn pick_ssh_key_file(
    window: tauri::WebviewWindow,
    initial_path: Option<String>,
) -> Result<Option<String>, String> {
    #[cfg(windows)]
    let owner_hwnd: isize = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner_hwnd: isize = {
        let _ = &window;
        0
    };

    tokio::task::spawn_blocking(move || open_ssh_key_file_dialog(owner_hwnd, initial_path))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(windows)]
fn open_ssh_key_file_dialog(
    owner_hwnd: isize,
    initial_path: Option<String>,
) -> Result<Option<String>, String> {
    use std::path::PathBuf;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_EXPLORER, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST,
        OPENFILENAMEW,
    };

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let initial_dir: Option<PathBuf> = initial_path
        .as_deref()
        .map(|raw| raw.trim())
        .filter(|s| !s.is_empty())
        .map(|raw| {
            if let Some(rest) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
                if let Some(home) = dirs::home_dir() {
                    return home.join(rest);
                }
            }
            PathBuf::from(raw)
        })
        .and_then(|p| {
            if p.is_dir() {
                Some(p)
            } else {
                p.parent().filter(|parent| parent.is_dir()).map(PathBuf::from)
            }
        })
        .or_else(|| {
            dirs::home_dir()
                .map(|h| h.join(".ssh"))
                .filter(|p| p.is_dir())
        })
        .or_else(dirs::home_dir);

    let initial_dir_wide = initial_dir.map(|d| to_wide_null(&d.to_string_lossy()));
    let title_wide = to_wide_null("Seleziona chiave privata SSH");
    let filter_wide: Vec<u16> = "Chiavi SSH (*.pem;*.key;*.ppk;id_*)\0*.pem;*.key;*.ppk;id_*\0Tutti i file (*.*)\0*.*\0\0"
        .encode_utf16()
        .collect();
    let mut file_buf = vec![0u16; 4096];

    let mut ofn: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    ofn.hwndOwner = owner_hwnd as HWND;
    ofn.lpstrFilter = filter_wide.as_ptr();
    ofn.nFilterIndex = 2; // Mostra tutti i file di default (le chiavi SSH spesso non hanno estensione)
    ofn.lpstrFile = file_buf.as_mut_ptr();
    ofn.nMaxFile = file_buf.len() as u32;
    ofn.lpstrInitialDir = initial_dir_wide
        .as_ref()
        .map_or(std::ptr::null(), |w| w.as_ptr());
    ofn.lpstrTitle = title_wide.as_ptr();
    ofn.Flags = OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;

    let ok = unsafe { GetOpenFileNameW(&mut ofn) };
    if ok == 0 {
        return Ok(None);
    }

    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    let chosen = String::from_utf16_lossy(&file_buf[..len]);
    if chosen.is_empty() {
        Ok(None)
    } else {
        Ok(Some(chosen))
    }
}

#[cfg(target_os = "macos")]
fn open_ssh_key_file_dialog(
    _owner_hwnd: isize,
    initial_path: Option<String>,
) -> Result<Option<String>, String> {
    let initial_dir = initial_path
        .as_deref()
        .map(|raw| raw.trim())
        .filter(|s| !s.is_empty())
        .map(|raw| {
            if let Some(rest) = raw.strip_prefix("~/") {
                if let Some(home) = dirs::home_dir() {
                    return home.join(rest);
                }
            }
            std::path::PathBuf::from(raw)
        })
        .and_then(|p| {
            if p.is_dir() {
                Some(p)
            } else {
                p.parent().filter(|parent| parent.is_dir()).map(std::path::PathBuf::from)
            }
        })
        .or_else(|| dirs::home_dir().map(|h| h.join(".ssh")).filter(|p| p.is_dir()))
        .or_else(dirs::home_dir);

    run_macos_file_dialog(
        "Seleziona chiave privata SSH",
        initial_dir.as_deref(),
        false,
        true,
    )
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn open_ssh_key_file_dialog(
    _owner_hwnd: isize,
    _initial_path: Option<String>,
) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let runtime_profile = detect_runtime_profile();
    let startup_ica_paths = collect_ica_args();
    let session_mutex = acquire_per_session_mutex(runtime_profile.windows_session_id);
    if !session_mutex.is_primary {
        send_args_to_primary_instance(runtime_profile.windows_session_id, &startup_ica_paths);
        focus_existing_connsole_window();
        return;
    }
    let pending_ica = read_pending_ica_files(&startup_ica_paths);
    let windows_session_id = runtime_profile.windows_session_id;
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
        pending_ica_files: std::sync::Mutex::new(pending_ica),
        _session_mutex: session_mutex,
    };

    tauri::Builder::default()
        .manage(app_state)
        .setup(move |app| {
            mcp_for_setup.attach_app_handle(app.handle().clone());
            spawn_single_instance_listener(windows_session_id, app.handle().clone());
            if let Some(win) = app.get_webview_window("main") {
                if use_native_titlebar {
                    let _ = win.set_decorations(true);
                }
                // Sfondo mostrato prima che l'interfaccia sia pronta, secondo il tema di Windows
                let background = match win.theme() {
                    Ok(tauri::Theme::Light) => tauri::window::Color(255, 255, 255, 255),
                    _ => tauri::window::Color(13, 16, 22, 255),
                };
                let _ = win.set_background_color(Some(background));

                #[cfg(windows)]
                if let Ok(hwnd) = win.hwnd() {
                    use platform::window_icon;
                    let hwnd = hwnd.0 as isize;
                    window_icon::follow_taskbar_theme(hwnd);
                    win.on_window_event(move |event| match event {
                        // Windows avvisa mentre sta ancora scrivendo le preferenze
                        tauri::WindowEvent::ThemeChanged(_) => {
                            std::thread::spawn(move || {
                                std::thread::sleep(std::time::Duration::from_millis(500));
                                window_icon::follow_taskbar_theme(hwnd);
                            });
                        }
                        tauri::WindowEvent::Focused(true) => {
                            window_icon::follow_taskbar_theme(hwnd)
                        }
                        _ => {}
                    });
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_runtime_profile,
            get_enterprise_policy,
            take_pending_ica_files,
            register_ica_file_association,
            get_default_downloads_dir,
            pick_ssh_key_file,
            pick_local_file,
            pick_local_folder,
            pick_ica_file,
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
            mcp_set_citrix_mode,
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
