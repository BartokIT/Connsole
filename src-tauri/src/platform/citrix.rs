use serde::{Deserialize, Serialize};
use std::env;
use std::fs;
use std::path::PathBuf;

/// Profilo runtime rilevato all'avvio su Windows (locale vs Citrix Virtual Apps / RDSH).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeProfile {
    pub is_remote_session: bool,
    pub is_citrix_ica: bool,
    pub session_name: String,
    pub windows_session_id: u32,
    pub gpu_disabled: bool,
    pub use_native_titlebar: bool,
    pub webview2_data_dir: String,
    pub ephemeral_tunnel_ports_recommended: bool,
}

fn default_true() -> bool {
    true
}

/// Policy enterprise opzionale caricata da `C:\ProgramData\Connsole\policy.json` (sola lettura).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnterprisePolicy {
    pub allow_port_forwarding: bool,
    pub allow_sftp: bool,
    pub allow_portable_vault: bool,
    pub enforce_ephemeral_tunnel_ports: bool,
    #[serde(default = "default_true")]
    pub allow_osc52_clipboard: bool,
    pub allow_ai_agents: bool,
    pub allow_local_mcp_server: bool,
    pub allowed_agent_ids: Option<Vec<String>>,
    pub allowed_ssh_hosts: Option<Vec<String>>,
    pub policy_source: String,
}

impl Default for EnterprisePolicy {
    fn default() -> Self {
        Self {
            allow_port_forwarding: true,
            allow_sftp: true,
            allow_portable_vault: true,
            enforce_ephemeral_tunnel_ports: false,
            allow_osc52_clipboard: true,
            allow_ai_agents: true,
            allow_local_mcp_server: true,
            allowed_agent_ids: None,
            allowed_ssh_hosts: None,
            policy_source: "default".to_string(),
        }
    }
}

/// Rileva se Connsole sta girando dentro una sessione Citrix ICA o Windows RDSH/Terminal Server.
pub fn detect_runtime_profile() -> RuntimeProfile {
    let session_name = env::var("SESSIONNAME").unwrap_or_else(|_| "Console".to_string());
    let is_citrix_ica = session_name.to_uppercase().starts_with("ICA-");

    #[cfg(windows)]
    let (is_remote_session, windows_session_id) = unsafe {
        use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;
        use windows_sys::Win32::System::Threading::GetCurrentProcessId;
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_REMOTESESSION};

        let remote_metric = GetSystemMetrics(SM_REMOTESESSION) != 0;
        let mut sid: u32 = 0;
        let _ = ProcessIdToSessionId(GetCurrentProcessId(), &mut sid);
        (remote_metric || is_citrix_ica, sid)
    };

    #[cfg(not(windows))]
    let (is_remote_session, windows_session_id) = (is_citrix_ica, 0u32);

    let webview2_data_dir = resolve_webview2_user_data_dir(windows_session_id);
    let gpu_disabled = is_remote_session
        || env::var("CONNSOLE_FORCE_SOFTWARE_RENDERING")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);

    RuntimeProfile {
        is_remote_session,
        is_citrix_ica,
        session_name,
        windows_session_id,
        gpu_disabled,
        use_native_titlebar: is_remote_session || is_citrix_ica,
        webview2_data_dir: webview2_data_dir.to_string_lossy().to_string(),
        ephemeral_tunnel_ports_recommended: is_remote_session,
    }
}

/// Calcola il percorso isolato per la cache WebView2 sotto `%LOCALAPPDATA%\Connsole\WebView2`
/// (mai `%APPDATA%` roaming, per non gonfiare i profili Citrix UPM / FSLogix).
pub fn resolve_webview2_user_data_dir(session_id: u32) -> PathBuf {
    let local_app_data = env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| env::temp_dir());
    local_app_data
        .join("Connsole")
        .join("WebView2")
        .join(format!("session-{}", session_id))
}

/// DEVE essere chiamata in `main()` PRIMA di inizializzare Tauri/WebView2.
/// Configura cache locale isolata e disabilita il compositing GPU su Citrix/RDSH
/// per evitare finestre nere o crash su server senza vGPU.
pub fn configure_windows_multiuser_env() -> RuntimeProfile {
    let profile = detect_runtime_profile();

    // Garantisce che la cartella WebView2 esista in LocalAppData
    let _ = fs::create_dir_all(&profile.webview2_data_dir);
    env::set_var("WEBVIEW2_USER_DATA_FOLDER", &profile.webview2_data_dir);

    if profile.gpu_disabled {
        let extra = "--disable-gpu --disable-gpu-compositing --disable-gpu-sandbox";
        let merged = match env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
            Ok(existing) if !existing.trim().is_empty() => format!("{} {}", existing, extra),
            _ => extra.to_string(),
        };
        env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", merged);
    }

    profile
}

/// Carica `C:\ProgramData\Connsole\policy.json` (se presente) per restrizioni enterprise.
pub fn load_enterprise_policy() -> EnterprisePolicy {
    let program_data = env::var("ProgramData").unwrap_or_else(|_| "C:\\ProgramData".to_string());
    let path = PathBuf::from(program_data).join("Connsole").join("policy.json");

    match fs::read_to_string(&path) {
        Ok(raw) => match serde_json::from_str::<EnterprisePolicy>(&raw) {
            Ok(mut policy) => {
                policy.policy_source = path.to_string_lossy().to_string();
                policy
            }
            Err(_) => EnterprisePolicy::default(),
        },
        Err(_) => EnterprisePolicy::default(),
    }
}

/// Guardia RAII per il Mutex Windows per-sessione (`Local\Connsole_<SessionId>`).
/// Mantiene l'handle aperto per l'intera durata del processo e lo rilascia al termine.
pub struct SessionMutexGuard {
    pub is_primary: bool,
    #[cfg(windows)]
    handle: isize,
}

#[cfg(windows)]
impl Drop for SessionMutexGuard {
    fn drop(&mut self) {
        if self.handle != 0 {
            unsafe {
                windows_sys::Win32::Foundation::CloseHandle(self.handle as _);
            }
        }
    }
}

/// Acquisisce un Mutex locale per sessione Windows (`Local\Connsole_<SessionId>`).
/// Evita collisioni tra utenti diversi sullo stesso server RDSH/Citrix (a differenza di `Global\`).
#[cfg(windows)]
pub fn acquire_per_session_mutex(session_id: u32) -> SessionMutexGuard {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows_sys::Win32::System::Threading::CreateMutexW;

    let name = format!("Local\\Connsole_{}", session_id);
    let wide: Vec<u16> = OsStr::new(&name).encode_wide().chain(Some(0)).collect();

    unsafe {
        let handle = CreateMutexW(std::ptr::null(), 0, wide.as_ptr());
        if handle.is_null() {
            return SessionMutexGuard {
                is_primary: true,
                handle: 0,
            };
        }
        SessionMutexGuard {
            is_primary: GetLastError() != ERROR_ALREADY_EXISTS,
            handle: handle as isize,
        }
    }
}

#[cfg(not(windows))]
pub fn acquire_per_session_mutex(_session_id: u32) -> SessionMutexGuard {
    SessionMutexGuard { is_primary: true }
}
