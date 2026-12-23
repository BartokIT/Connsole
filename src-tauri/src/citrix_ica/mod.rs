use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CitrixWorkspaceInfo {
    pub installed: bool,
    pub install_dir: Option<String>,
    pub wfica_path: Option<String>,
    pub ccm_sdk_path: Option<String>,
    pub ccm_sdk_available: bool,
    pub ccm_exports: Vec<String>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CitrixBounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CitrixOpenRequest {
    pub file_name: String,
    pub ica_content: String,
    pub embed_in_tab: bool,
    pub bounds: Option<CitrixBounds>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CitrixSessionInfo {
    pub id: String,
    pub title: String,
    pub address: String,
    pub application: String,
    pub is_seamless: bool,
    pub embed_in_tab: bool,
    pub embedded_ready: bool,
    pub ccm_sdk_used: bool,
    pub pid: Option<u32>,
    pub status: String,
}

struct ActiveCitrixSession {
    info: CitrixSessionInfo,
    temp_ica_path: PathBuf,
    child: Option<Child>,
    embedded_hwnd: isize,
    last_bounds: Option<CitrixBounds>,
    visible: bool,
}

#[derive(Clone, Default)]
pub struct CitrixIcaManager {
    sessions: Arc<Mutex<HashMap<String, ActiveCitrixSession>>>,
}

impl CitrixIcaManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn detect_workspace(&self) -> CitrixWorkspaceInfo {
        detect_citrix_workspace_impl()
    }

    pub fn open_ica(
        &self,
        parent_hwnd: isize,
        request: CitrixOpenRequest,
    ) -> Result<CitrixSessionInfo> {
        let ws = detect_citrix_workspace_impl();
        let wfica_path = ws.wfica_path.clone().ok_or_else(|| {
            anyhow!(
                "Citrix Workspace App non trovato su questo PC (wfica32.exe assente). Installa Citrix Workspace App e riprova."
            )
        })?;

        let parsed = parse_ica_metadata(&request.ica_content, &request.file_name);
        let id = Uuid::new_v4().to_string();

        let temp_dir = std::env::temp_dir().join("Connsole").join("ica");
        fs::create_dir_all(&temp_dir).context("Impossibile creare directory temporanea .ica")?;
        let temp_ica_path = temp_dir.join(format!("{}.ica", id));

        let prepared_content = if request.embed_in_tab {
            prepare_ica_for_embedding(&request.ica_content, request.bounds)
        } else {
            request.ica_content.clone()
        };
        fs::write(&temp_ica_path, prepared_content)
            .context("Impossibile scrivere il file .ica temporaneo")?;

        let existing_hwnds = snapshot_citrix_windows();

        // Verifica disponibilità dinamica CCMSDK64.dll (inizializzazione leggera se presente)
        let ccm_sdk_used = ws
            .ccm_sdk_path
            .as_deref()
            .map(probe_ccm_sdk_runtime)
            .unwrap_or(false);

        let child = Command::new(&wfica_path)
            .arg(&temp_ica_path)
            .spawn()
            .with_context(|| format!("Impossibile avviare '{}'", wfica_path))?;
        let pid = child.id();

        let info = CitrixSessionInfo {
            id: id.clone(),
            title: parsed.title,
            address: parsed.address,
            application: parsed.application,
            is_seamless: parsed.is_seamless,
            embed_in_tab: request.embed_in_tab,
            embedded_ready: false,
            ccm_sdk_used,
            pid: Some(pid),
            status: if request.embed_in_tab {
                "Avvio sessione Citrix e aggancio al tab...".to_string()
            } else {
                "Sessione Citrix avviata in finestra nativa".to_string()
            },
        };

        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| anyhow!("Lock CitrixIcaManager corrotto"))?;
            guard.insert(
                id.clone(),
                ActiveCitrixSession {
                    info: info.clone(),
                    temp_ica_path,
                    child: Some(child),
                    embedded_hwnd: 0,
                    last_bounds: request.bounds,
                    visible: true,
                },
            );
        }

        if request.embed_in_tab && parent_hwnd != 0 {
            let sessions_map = Arc::clone(&self.sessions);
            let session_id = id.clone();
            std::thread::spawn(move || {
                watch_and_embed_window(
                    sessions_map,
                    session_id,
                    pid,
                    parent_hwnd,
                    existing_hwnds,
                );
            });
        }

        Ok(info)
    }

    pub fn update_bounds(
        &self,
        session_id: &str,
        bounds: CitrixBounds,
        visible: bool,
    ) -> Result<Option<CitrixSessionInfo>> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| anyhow!("Lock CitrixIcaManager corrotto"))?;
        let Some(sess) = guard.get_mut(session_id) else {
            return Ok(None);
        };
        sess.last_bounds = Some(bounds);
        sess.visible = visible;

        if sess.embedded_hwnd != 0 {
            apply_embedded_window_geometry(sess.embedded_hwnd, bounds, visible);
        }
        Ok(Some(sess.info.clone()))
    }

    pub fn focus_session(&self, session_id: &str) -> Result<()> {
        let guard = self
            .sessions
            .lock()
            .map_err(|_| anyhow!("Lock CitrixIcaManager corrotto"))?;
        let Some(sess) = guard.get(session_id) else {
            return Err(anyhow!("Sessione Citrix non trovata"));
        };
        if sess.embedded_hwnd != 0 {
            focus_native_window(sess.embedded_hwnd);
        }
        Ok(())
    }

    pub fn close_session(&self, session_id: &str, logoff: bool) -> Result<()> {
        let removed = {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| anyhow!("Lock CitrixIcaManager corrotto"))?;
            guard.remove(session_id)
        };

        if let Some(mut sess) = removed {
            if sess.embedded_hwnd != 0 {
                close_native_window(sess.embedded_hwnd);
            }
            if logoff {
                if let Some(ccm_path) = detect_citrix_workspace_impl().ccm_sdk_path {
                    let _ = try_ccm_disconnect_or_logoff(&ccm_path, true);
                }
            }
            if let Some(mut child) = sess.child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
            let _ = fs::remove_file(&sess.temp_ica_path);
        }
        Ok(())
    }
}

struct ParsedIcaMeta {
    title: String,
    address: String,
    application: String,
    is_seamless: bool,
}

fn parse_ica_metadata(content: &str, fallback_name: &str) -> ParsedIcaMeta {
    let mut title = String::new();
    let mut address = String::new();
    let mut ssl_proxy = String::new();
    let mut application = String::new();
    let mut is_seamless = false;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('[') || line.starts_with(';') || line.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            match key.as_str() {
                "title" if !val.is_empty() => title = val.to_string(),
                "address" if !val.is_empty() => address = val.to_string(),
                "sslproxyhost" if !val.is_empty() => ssl_proxy = val.to_string(),
                "initialprogram" if !val.is_empty() => {
                    application = val.trim_start_matches('#').to_string();
                }
                "twimode" => {
                    is_seamless = val.eq_ignore_ascii_case("on") || val == "1" || val.eq_ignore_ascii_case("true");
                }
                _ => {}
            }
        }
    }

    let resolved_title = if !title.is_empty() {
        title
    } else if !application.is_empty() {
        application.clone()
    } else {
        Path::new(fallback_name)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Citrix ICA".to_string())
    };

    let resolved_address = if !ssl_proxy.is_empty() {
        ssl_proxy
    } else if !address.is_empty() {
        address
    } else {
        "Citrix Gateway".to_string()
    };

    ParsedIcaMeta {
        title: resolved_title,
        address: resolved_address,
        application: if application.is_empty() {
            "Published Desktop".to_string()
        } else {
            application
        },
        is_seamless,
    }
}

/// Adatta il file `.ica` per l'apertura in finestra non-fullscreen compatibile con embedding nel tab.
fn prepare_ica_for_embedding(content: &str, bounds: Option<CitrixBounds>) -> String {
    let width = bounds.map(|b| b.width.max(640)).unwrap_or(1280);
    let height = bounds.map(|b| b.height.max(480)).unwrap_or(800);

    let mut out = Vec::new();
    let mut in_wfclient_or_app = false;
    let mut saw_twi = false;
    let mut saw_hres = false;
    let mut saw_vres = false;

    for raw_line in content.lines() {
        let trimmed = raw_line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            let section = trimmed.to_ascii_lowercase();
            in_wfclient_or_app = section != "[applicationservers]" && section != "[encoding]";
            out.push(raw_line.to_string());
            continue;
        }
        if in_wfclient_or_app {
            if let Some((k, _)) = trimmed.split_once('=') {
                let key = k.trim().to_ascii_lowercase();
                match key.as_str() {
                    "twimode" => {
                        saw_twi = true;
                        out.push("TWIMode=Off".to_string());
                        continue;
                    }
                    "desiredhres" => {
                        saw_hres = true;
                        out.push(format!("DesiredHRES={}", width));
                        continue;
                    }
                    "desiredvres" => {
                        saw_vres = true;
                        out.push(format!("DesiredVRES={}", height));
                        continue;
                    }
                    "screenpercent" => {
                        // Evita che ScreenPercent sovrascriva le dimensioni finestra del tab
                        continue;
                    }
                    _ => {}
                }
            }
        }
        out.push(raw_line.to_string());
    }

    if !saw_twi {
        out.push("TWIMode=Off".to_string());
    }
    if !saw_hres {
        out.push(format!("DesiredHRES={}", width));
    }
    if !saw_vres {
        out.push(format!("DesiredVRES={}", height));
    }

    out.join("\r\n") + "\r\n"
}

// ============================================================================
// Implementazione Windows (Registry + CCMSDK64.dll FFI + Win32 HWND Embedding)
// ============================================================================

#[cfg(windows)]
fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn read_registry_install_folder() -> Option<PathBuf> {
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
        KEY_READ, REG_SZ,
    };

    let targets: &[(HKEY, &str)] = &[
        (HKEY_LOCAL_MACHINE, r"SOFTWARE\Citrix\Install\ICA Client"),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Citrix\Install\ICA Client",
        ),
        (HKEY_CURRENT_USER, r"SOFTWARE\Citrix\Install\ICA Client"),
    ];

    for &(root, subkey) in targets {
        let wide_sub = to_wide_null(subkey);
        let mut hkey: HKEY = std::ptr::null_mut();
        let status = unsafe { RegOpenKeyExW(root, wide_sub.as_ptr(), 0, KEY_READ, &mut hkey) };
        if status != 0 {
            continue;
        }
        let val_name = to_wide_null("InstallFolder");
        let mut val_type: u32 = 0;
        let mut buf = vec![0u16; 512];
        let mut byte_len = (buf.len() * 2) as u32;
        let q_status = unsafe {
            RegQueryValueExW(
                hkey,
                val_name.as_ptr(),
                std::ptr::null(),
                &mut val_type,
                buf.as_mut_ptr() as *mut u8,
                &mut byte_len,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if q_status == 0 && val_type == REG_SZ && byte_len >= 2 {
            let u16_len = (byte_len as usize) / 2;
            let trimmed = buf[..u16_len]
                .iter()
                .take_while(|&&c| c != 0)
                .copied()
                .collect::<Vec<u16>>();
            let path = PathBuf::from(String::from_utf16_lossy(&trimmed));
            if path.is_dir() {
                return Some(path);
            }
        }
    }
    None
}

#[cfg(windows)]
fn detect_citrix_workspace_impl() -> CitrixWorkspaceInfo {
    let mut candidate_dirs: Vec<PathBuf> = Vec::new();
    if let Some(reg_dir) = read_registry_install_folder() {
        candidate_dirs.push(reg_dir);
    }
    candidate_dirs.push(PathBuf::from(r"C:\Program Files (x86)\Citrix\ICA Client"));
    candidate_dirs.push(PathBuf::from(r"C:\Program Files\Citrix\ICA Client"));
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        candidate_dirs.push(PathBuf::from(local).join("Citrix").join("ICA Client"));
    }

    let install_dir = candidate_dirs.into_iter().find(|d| d.is_dir());
    let Some(dir) = install_dir else {
        return CitrixWorkspaceInfo {
            installed: false,
            install_dir: None,
            wfica_path: None,
            ccm_sdk_path: None,
            ccm_sdk_available: false,
            ccm_exports: Vec::new(),
        };
    };

    let wfica_path = ["wfica32.exe", "wfica64.exe"]
        .iter()
        .map(|f| dir.join(f))
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().to_string());

    let ccm_sdk_path = ["CCMSDK64.dll", "CCMSDK.dll"]
        .iter()
        .map(|f| dir.join(f))
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().to_string());

    let ccm_exports = ccm_sdk_path
        .as_deref()
        .map(inspect_ccm_exports)
        .unwrap_or_default();

    let ccm_sdk_available = !ccm_exports.is_empty();

    CitrixWorkspaceInfo {
        installed: wfica_path.is_some(),
        install_dir: Some(dir.to_string_lossy().to_string()),
        wfica_path,
        ccm_sdk_path,
        ccm_sdk_available,
        ccm_exports,
    }
}

#[cfg(windows)]
fn inspect_ccm_exports(dll_path: &str) -> Vec<String> {
    use windows_sys::Win32::Foundation::FreeLibrary;
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    let wide = to_wide_null(dll_path);
    let module = unsafe { LoadLibraryW(wide.as_ptr()) };
    if module.is_null() {
        return Vec::new();
    }
    let probes = [
        "CCMInitialize",
        "CCMUninitialize",
        "CCMLaunchApplication",
        "CCMGetSessionInfo",
        "CCMDisconnectSession",
        "CCMLogoffSession",
        "CCMDisconnectAllSessions",
        "CCMLogoffAllSessions",
    ];
    let mut found = Vec::new();
    for sym in probes {
        let c_name = std::ffi::CString::new(sym).unwrap();
        let addr = unsafe { GetProcAddress(module, c_name.as_ptr() as *const u8) };
        if addr.is_some() {
            found.push(sym.to_string());
        }
    }
    unsafe { FreeLibrary(module) };
    found
}

#[cfg(windows)]
fn probe_ccm_sdk_runtime(dll_path: &str) -> bool {
    !inspect_ccm_exports(dll_path).is_empty()
}

#[cfg(windows)]
fn try_ccm_disconnect_or_logoff(dll_path: &str, logoff: bool) -> bool {
    use windows_sys::Win32::Foundation::FreeLibrary;
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    let wide = to_wide_null(dll_path);
    let module = unsafe { LoadLibraryW(wide.as_ptr()) };
    if module.is_null() {
        return false;
    }

    type InitFn = unsafe extern "system" fn(*const u16) -> i32;
    type UninitFn = unsafe extern "system" fn() -> i32;
    type ActionAllFn = unsafe extern "system" fn() -> i32;

    let init_ptr = unsafe { GetProcAddress(module, b"CCMInitialize\0".as_ptr()) };
    let uninit_ptr = unsafe { GetProcAddress(module, b"CCMUninitialize\0".as_ptr()) };
    let action_name: &[u8] = if logoff {
        b"CCMLogoffAllSessions\0"
    } else {
        b"CCMDisconnectAllSessions\0"
    };
    let action_ptr = unsafe { GetProcAddress(module, action_name.as_ptr()) };

    let mut ok = false;
    if let (Some(init_f), Some(action_f)) = (init_ptr, action_ptr) {
        let init: InitFn = unsafe { std::mem::transmute(init_f) };
        let action: ActionAllFn = unsafe { std::mem::transmute(action_f) };
        let app_name = to_wide_null("Connsole");
        if unsafe { init(app_name.as_ptr()) } == 0 {
            ok = unsafe { action() } == 0;
            if let Some(uninit_f) = uninit_ptr {
                let uninit: UninitFn = unsafe { std::mem::transmute(uninit_f) };
                unsafe { uninit() };
            }
        }
    }
    unsafe { FreeLibrary(module) };
    ok
}

#[cfg(windows)]
fn snapshot_citrix_windows() -> HashSet<isize> {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetClassNameW, IsWindowVisible};

    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let mut class_buf = [0u16; 128];
        let len = GetClassNameW(hwnd, class_buf.as_mut_ptr(), class_buf.len() as i32);
        if len > 0 {
            let cls = String::from_utf16_lossy(&class_buf[..len as usize]);
            if cls.contains("Ctx") || cls.contains("Wfica") || cls.contains("Transparent Windows") {
                let set = &mut *(lparam as *mut HashSet<isize>);
                set.insert(hwnd as isize);
            }
        }
        1
    }

    let mut set = HashSet::new();
    unsafe {
        EnumWindows(Some(enum_cb), &mut set as *mut HashSet<isize> as LPARAM);
    }
    set
}

#[cfg(windows)]
fn find_new_citrix_window(pid: u32, before: &HashSet<isize>) -> Option<isize> {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowThreadProcessId, IsWindowVisible,
    };

    struct SearchCtx<'a> {
        pid: u32,
        before: &'a HashSet<isize>,
        found: Option<isize>,
    }

    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam as *mut SearchCtx);
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let h_val = hwnd as isize;
        if ctx.before.contains(&h_val) {
            return 1;
        }
        let mut win_pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut win_pid);
        if win_pid == ctx.pid {
            ctx.found = Some(h_val);
            return 0;
        }
        let mut class_buf = [0u16; 128];
        let len = GetClassNameW(hwnd, class_buf.as_mut_ptr(), class_buf.len() as i32);
        if len > 0 {
            let cls = String::from_utf16_lossy(&class_buf[..len as usize]);
            if cls.contains("Ctx") || cls.contains("Wfica") || cls.contains("Transparent Windows") {
                ctx.found = Some(h_val);
                return 0;
            }
        }
        1
    }

    let mut ctx = SearchCtx {
        pid,
        before,
        found: None,
    };
    unsafe {
        EnumWindows(Some(enum_cb), &mut ctx as *mut SearchCtx as LPARAM);
    }
    ctx.found
}

#[cfg(windows)]
fn watch_and_embed_window(
    sessions: Arc<Mutex<HashMap<String, ActiveCitrixSession>>>,
    session_id: String,
    pid: u32,
    parent_hwnd: isize,
    before: HashSet<isize>,
) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetParent, SetWindowLongPtrW, GWL_STYLE, WS_BORDER, WS_CAPTION,
        WS_CHILD, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
    };

    for _ in 0..75 {
        std::thread::sleep(Duration::from_millis(200));

        // Ferma se la sessione è stata chiusa dall'utente
        let still_exists = sessions
            .lock()
            .map(|g| g.contains_key(&session_id))
            .unwrap_or(false);
        if !still_exists {
            return;
        }

        if let Some(child_hwnd) = find_new_citrix_window(pid, &before) {
            unsafe {
                let h_child = child_hwnd as HWND;
                let h_parent = parent_hwnd as HWND;
                let style = GetWindowLongPtrW(h_child, GWL_STYLE) as u32;
                let new_style = (style
                    & !(WS_CAPTION | WS_THICKFRAME | WS_BORDER | WS_SYSMENU | WS_POPUP))
                    | WS_CHILD;
                SetWindowLongPtrW(h_child, GWL_STYLE, new_style as isize);
                SetParent(h_child, h_parent);
            }

            if let Ok(mut guard) = sessions.lock() {
                if let Some(sess) = guard.get_mut(&session_id) {
                    sess.embedded_hwnd = child_hwnd;
                    sess.info.embedded_ready = true;
                    sess.info.status = "Sessione Citrix integrata nel tab".to_string();
                    if let Some(bounds) = sess.last_bounds {
                        apply_embedded_window_geometry(child_hwnd, bounds, sess.visible);
                    }
                }
            }
            return;
        }
    }

    if let Ok(mut guard) = sessions.lock() {
        if let Some(sess) = guard.get_mut(&session_id) {
            sess.info.status =
                "Finestra Citrix non agganciabile (in esecuzione in finestra esterna)".to_string();
        }
    }
}

#[cfg(windows)]
fn apply_embedded_window_geometry(hwnd: isize, bounds: CitrixBounds, visible: bool) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MoveWindow, ShowWindow, SW_HIDE, SW_SHOW,
    };
    unsafe {
        let h = hwnd as HWND;
        if visible && bounds.width > 10 && bounds.height > 10 {
            MoveWindow(h, bounds.x, bounds.y, bounds.width, bounds.height, 1);
            ShowWindow(h, SW_SHOW);
        } else {
            ShowWindow(h, SW_HIDE);
        }
    }
}

#[cfg(windows)]
fn focus_native_window(hwnd: isize) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::SetForegroundWindow;
    unsafe {
        SetForegroundWindow(hwnd as HWND);
    }
}

#[cfg(windows)]
fn close_native_window(hwnd: isize) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};
    unsafe {
        PostMessageW(hwnd as HWND, WM_CLOSE, 0, 0);
    }
}

// Stubs per compilazione non-Windows
#[cfg(not(windows))]
fn detect_citrix_workspace_impl() -> CitrixWorkspaceInfo {
    CitrixWorkspaceInfo {
        installed: false,
        install_dir: None,
        wfica_path: None,
        ccm_sdk_path: None,
        ccm_sdk_available: false,
        ccm_exports: Vec::new(),
    }
}

#[cfg(not(windows))]
fn probe_ccm_sdk_runtime(_dll_path: &str) -> bool {
    false
}

#[cfg(not(windows))]
fn try_ccm_disconnect_or_logoff(_dll_path: &str, _logoff: bool) -> bool {
    false
}

#[cfg(not(windows))]
fn snapshot_citrix_windows() -> HashSet<isize> {
    HashSet::new()
}

#[cfg(not(windows))]
fn watch_and_embed_window(
    _sessions: Arc<Mutex<HashMap<String, ActiveCitrixSession>>>,
    _session_id: String,
    _pid: u32,
    _parent_hwnd: isize,
    _before: HashSet<isize>,
) {
}

#[cfg(not(windows))]
fn apply_embedded_window_geometry(_hwnd: isize, _bounds: CitrixBounds, _visible: bool) {}

#[cfg(not(windows))]
fn focus_native_window(_hwnd: isize) {}

#[cfg(not(windows))]
fn close_native_window(_hwnd: isize) {}
