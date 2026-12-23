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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemProxyInfo {
    pub enabled: bool,
    pub http_proxy: Option<String>,
    pub https_proxy: Option<String>,
    pub no_proxy: Option<String>,
    pub raw_server: Option<String>,
    pub source: String,
}

fn normalize_proxy_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("http://{}", trimmed)
    }
}

fn parse_windows_proxy_server(raw: &str) -> (Option<String>, Option<String>) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (None, None);
    }
    if trimmed.contains('=') {
        let mut http_p = None;
        let mut https_p = None;
        for part in trimmed.split(';') {
            if let Some((proto, addr)) = part.split_once('=') {
                let p = proto.trim().to_ascii_lowercase();
                let a = addr.trim();
                if a.is_empty() {
                    continue;
                }
                if p == "http" {
                    http_p = Some(normalize_proxy_url(a));
                } else if p == "https" {
                    https_p = Some(normalize_proxy_url(a));
                }
            }
        }
        if https_p.is_none() {
            https_p = http_p.clone();
        }
        (http_p, https_p)
    } else {
        let norm = normalize_proxy_url(trimmed);
        (Some(norm.clone()), Some(norm))
    }
}

fn normalize_no_proxy(raw: &str) -> Option<String> {
    let mut items: Vec<String> = Vec::new();
    for part in raw.split(|c| c == ';' || c == ',') {
        let t = part.trim();
        if t.is_empty() {
            continue;
        }
        if t.eq_ignore_ascii_case("<local>") {
            items.push("localhost".to_string());
            items.push("127.0.0.1".to_string());
        } else {
            items.push(t.to_string());
        }
    }
    if items.is_empty() {
        None
    } else {
        Some(items.join(","))
    }
}

#[cfg(windows)]
pub fn detect_system_proxy() -> SystemProxyInfo {
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, REG_DWORD,
        REG_SZ,
    };

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let subkey = to_wide(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings");
    let mut hkey: HKEY = std::ptr::null_mut();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            KEY_READ,
            &mut hkey,
        )
    };

    if status == 0 {
        let mut enable_val: u32 = 0;
        let mut enable_type: u32 = 0;
        let mut enable_len: u32 = 4;
        let enable_name = to_wide("ProxyEnable");
        let enable_ok = unsafe {
            RegQueryValueExW(
                hkey,
                enable_name.as_ptr(),
                std::ptr::null(),
                &mut enable_type,
                &mut enable_val as *mut u32 as *mut u8,
                &mut enable_len,
            )
        } == 0
            && enable_type == REG_DWORD;

        let read_reg_str = |name: &str| -> Option<String> {
            let wname = to_wide(name);
            let mut vtype: u32 = 0;
            let mut buf = vec![0u16; 1024];
            let mut blen = (buf.len() * 2) as u32;
            let ok = unsafe {
                RegQueryValueExW(
                    hkey,
                    wname.as_ptr(),
                    std::ptr::null(),
                    &mut vtype,
                    buf.as_mut_ptr() as *mut u8,
                    &mut blen,
                )
            };
            if ok == 0 && vtype == REG_SZ && blen >= 2 {
                let u16_len = (blen as usize) / 2;
                let trimmed: Vec<u16> = buf[..u16_len]
                    .iter()
                    .take_while(|&&c| c != 0)
                    .copied()
                    .collect();
                let s = String::from_utf16_lossy(&trimmed).trim().to_string();
                if !s.is_empty() {
                    return Some(s);
                }
            }
            None
        };

        let raw_server = read_reg_str("ProxyServer");
        let raw_override = read_reg_str("ProxyOverride");
        unsafe { RegCloseKey(hkey) };

        if enable_ok && enable_val != 0 {
            if let Some(ref srv) = raw_server {
                let (http_proxy, https_proxy) = parse_windows_proxy_server(srv);
                let no_proxy = raw_override.as_deref().and_then(normalize_no_proxy);
                return SystemProxyInfo {
                    enabled: http_proxy.is_some() || https_proxy.is_some(),
                    http_proxy,
                    https_proxy,
                    no_proxy,
                    raw_server,
                    source: "Windows Internet Settings (HKCU)".to_string(),
                };
            }
        }
    }

    let env_http = std::env::var("HTTP_PROXY")
        .or_else(|_| std::env::var("http_proxy"))
        .ok()
        .filter(|s| !s.trim().is_empty());
    let env_https = std::env::var("HTTPS_PROXY")
        .or_else(|_| std::env::var("https_proxy"))
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| env_http.clone());
    let env_no = std::env::var("NO_PROXY")
        .or_else(|_| std::env::var("no_proxy"))
        .ok()
        .filter(|s| !s.trim().is_empty());

    let enabled = env_http.is_some() || env_https.is_some();
    SystemProxyInfo {
        enabled,
        raw_server: env_http.clone().or_else(|| env_https.clone()),
        http_proxy: env_http,
        https_proxy: env_https,
        no_proxy: env_no,
        source: if enabled {
            "Variabili d'ambiente (HTTP_PROXY/HTTPS_PROXY)".to_string()
        } else {
            "Nessun proxy di sistema attivo".to_string()
        },
    }
}

#[cfg(not(windows))]
pub fn detect_system_proxy() -> SystemProxyInfo {
    let env_http = std::env::var("HTTP_PROXY")
        .or_else(|_| std::env::var("http_proxy"))
        .ok()
        .filter(|s| !s.trim().is_empty());
    let env_https = std::env::var("HTTPS_PROXY")
        .or_else(|_| std::env::var("https_proxy"))
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| env_http.clone());
    let env_no = std::env::var("NO_PROXY")
        .or_else(|_| std::env::var("no_proxy"))
        .ok()
        .filter(|s| !s.trim().is_empty());
    let enabled = env_http.is_some() || env_https.is_some();
    SystemProxyInfo {
        enabled,
        raw_server: env_http.clone().or_else(|| env_https.clone()),
        http_proxy: env_http,
        https_proxy: env_https,
        no_proxy: env_no,
        source: if enabled {
            "Variabili d'ambiente".to_string()
        } else {
            "Nessun proxy di sistema attivo".to_string()
        },
    }
}
