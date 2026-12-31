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

/// Porta in primo piano (e ripristina se minimizzata) la finestra di Connsole già aperta nella sessione corrente.
#[cfg(windows)]
pub fn focus_existing_connsole_window() {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        FindWindowW, IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
    };

    let title: Vec<u16> = OsStr::new("Connsole").encode_wide().chain(Some(0)).collect();
    unsafe {
        let hwnd = FindWindowW(std::ptr::null(), title.as_ptr());
        if !hwnd.is_null() {
            if IsIconic(hwnd) != 0 {
                ShowWindow(hwnd, SW_RESTORE);
            } else {
                ShowWindow(hwnd, SW_SHOW);
            }
            SetForegroundWindow(hwnd);
        }
    }
}

#[cfg(not(windows))]
pub fn focus_existing_connsole_window() {}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingIcaFile {
    pub file_name: String,
    pub ica_content: String,
}

/// Raccoglie eventuali percorsi di file `.ica` passati come argomenti da riga di comando / doppio click.
pub fn collect_ica_args() -> Vec<String> {
    env::args()
        .skip(1)
        .filter(|arg| {
            let trimmed = arg.trim().trim_matches('"');
            let lower = trimmed.to_ascii_lowercase();
            lower.ends_with(".ica") && std::path::Path::new(trimmed).is_file()
        })
        .map(|arg| arg.trim().trim_matches('"').to_string())
        .collect()
}

pub fn read_pending_ica_files(paths: &[String]) -> Vec<PendingIcaFile> {
    let mut out = Vec::new();
    for raw in paths {
        let p = std::path::Path::new(raw);
        if let Ok(bytes) = fs::read(p) {
            let ica_content = String::from_utf8_lossy(&bytes).to_string();
            if !ica_content.trim().is_empty() {
                let file_name = p
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| "session.ica".to_string());
                out.push(PendingIcaFile {
                    file_name,
                    ica_content,
                });
            }
        }
    }
    out
}

#[cfg(windows)]
fn single_instance_pipe_name(session_id: u32) -> String {
    format!(r"\\.\pipe\connsole-single-instance-{}", session_id)
}

/// Inoltra gli argomenti `.ica` dalla seconda istanza all'istanza principale già in esecuzione.
#[cfg(windows)]
pub fn send_args_to_primary_instance(session_id: u32, ica_paths: &[String]) {
    use std::io::Write;
    let pipe = single_instance_pipe_name(session_id);
    if let Ok(mut file) = fs::OpenOptions::new().write(true).open(&pipe) {
        if let Ok(json_line) = serde_json::to_string(&serde_json::json!({ "icaPaths": ica_paths })) {
            let _ = file.write_all(json_line.as_bytes());
            let _ = file.write_all(b"\n");
            let _ = file.flush();
        }
    }
}

#[cfg(not(windows))]
pub fn send_args_to_primary_instance(_session_id: u32, _ica_paths: &[String]) {}

/// Avvia un listener Named Pipe per-sessione sull'istanza principale per ricevere file `.ica`
/// aperti successivamente (doppio click / "Apri con Connsole") e riportare la finestra in primo piano.
#[cfg(windows)]
pub fn spawn_single_instance_listener(session_id: u32, app_handle: tauri::AppHandle) {
    use tauri::{Emitter, Manager};
    use tokio::io::{AsyncBufReadExt, BufReader};
    use tokio::net::windows::named_pipe::ServerOptions;

    let pipe_name = single_instance_pipe_name(session_id);
    tauri::async_runtime::spawn(async move {
        let Ok(mut server) = ServerOptions::new()
            .first_pipe_instance(true)
            .reject_remote_clients(true)
            .create(&pipe_name)
        else {
            return;
        };

        loop {
            if server.connect().await.is_err() {
                break;
            }
            let connected = server;
            let handle = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let mut reader = BufReader::new(connected);
                let mut line = String::new();
                if reader.read_line(&mut line).await.is_ok() {
                    if let Some(win) = handle.get_webview_window("main") {
                        let _ = win.unminimize();
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(line.trim()) {
                        if let Some(arr) = val.get("icaPaths").and_then(|v| v.as_array()) {
                            let paths: Vec<String> = arr
                                .iter()
                                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                                .collect();
                            for item in read_pending_ica_files(&paths) {
                                let _ = handle.emit("open-ica-file", &item);
                            }
                        }
                    }
                }
            });

            match ServerOptions::new()
                .reject_remote_clients(true)
                .create(&pipe_name)
            {
                Ok(next) => server = next,
                Err(_) => break,
            }
        }
    });
}

#[cfg(not(windows))]
pub fn spawn_single_instance_listener(_session_id: u32, _app_handle: tauri::AppHandle) {}

/// Registra Connsole in `HKCU\Software\Classes` (senza diritti di amministratore) come applicazione
/// abilitata ad aprire file `.ica` in Esplora File di Windows ("Apri con" e doppio click).
#[cfg(windows)]
pub fn register_ica_file_association_hkcu() -> Result<String, String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
        REG_OPTION_NON_VOLATILE, REG_SZ,
    };
    use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    fn write_hkcu_sz(subkey: &str, value_name: Option<&str>, data: &str) -> Result<(), String> {
        let wide_sub = to_wide(subkey);
        let mut hkey: HKEY = std::ptr::null_mut();
        let status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                wide_sub.as_ptr(),
                0,
                std::ptr::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                std::ptr::null(),
                &mut hkey,
                std::ptr::null_mut(),
            )
        };
        if status != 0 {
            return Err(format!("Errore apertura chiave HKCU\\{} (codice {})", subkey, status));
        }
        let wide_val = value_name.map(to_wide);
        let wide_data = to_wide(data);
        let byte_len = (wide_data.len() * 2) as u32;
        let set_status = unsafe {
            RegSetValueExW(
                hkey,
                wide_val.as_ref().map_or(std::ptr::null(), |w| w.as_ptr()),
                0,
                REG_SZ,
                wide_data.as_ptr() as *const u8,
                byte_len,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if set_status != 0 {
            return Err(format!("Errore scrittura HKCU\\{} (codice {})", subkey, set_status));
        }
        Ok(())
    }

    let exe_path = env::current_exe().map_err(|e| format!("Impossibile risolvere percorso exe: {}", e))?;
    let exe_str = exe_path.to_string_lossy().to_string();
    let exe_name = exe_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "Connsole.exe".to_string());
    let open_cmd = format!("\"{}\" \"%1\"", exe_str);
    let icon_val = format!("\"{}\",0", exe_str);

    // 1. Registra l'app nel menu "Apri con" di Esplora File per i file .ica
    let app_base = format!(r"Software\Classes\Applications\{}", exe_name);
    write_hkcu_sz(&app_base, Some("FriendlyAppName"), "Connsole")?;
    write_hkcu_sz(&format!(r"{}\DefaultIcon", app_base), None, &icon_val)?;
    write_hkcu_sz(&format!(r"{}\shell\open\command", app_base), None, &open_cmd)?;
    write_hkcu_sz(&format!(r"{}\SupportedTypes", app_base), Some(".ica"), "")?;

    // 2. Registra il ProgID Connsole.IcaFile e lo collega a .ica (OpenWithProgids)
    write_hkcu_sz(r"Software\Classes\Connsole.IcaFile", None, "Citrix ICA Session (Connsole)")?;
    write_hkcu_sz(r"Software\Classes\Connsole.IcaFile\DefaultIcon", None, &icon_val)?;
    write_hkcu_sz(r"Software\Classes\Connsole.IcaFile\shell\open\command", None, &open_cmd)?;
    write_hkcu_sz(r"Software\Classes\.ica\OpenWithProgids", Some("Connsole.IcaFile"), "")?;

    unsafe {
        SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, std::ptr::null(), std::ptr::null());
    }

    Ok(exe_str)
}

#[cfg(not(windows))]
pub fn register_ica_file_association_hkcu() -> Result<String, String> {
    Err("Associazione file .ica supportata solo su Windows.".to_string())
}
