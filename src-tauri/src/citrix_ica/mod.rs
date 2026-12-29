use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CitrixWorkspaceInfo {
    pub installed: bool,
    pub install_dir: Option<String>,
    pub wfica_path: Option<String>,
    #[serde(skip)]
    pub launcher_path: Option<PathBuf>,
    pub ccm_sdk_path: Option<String>,
    pub ccm_sdk_available: bool,
    pub ccm_exports: Vec<String>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq)]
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
    pub status: String,
    /// Il client Citrix si è chiuso: la sessione non è più utilizzabile
    pub ended: bool,
}

struct ActiveCitrixSession {
    info: CitrixSessionInfo,
    temp_ica_path: PathBuf,
    owned: OwnedProcesses,
    parent_hwnd: isize,
    embedded_hwnd: isize,
    last_bounds: Option<CitrixBounds>,
    visible: bool,
}

/// Processi Citrix nati per una sessione, distinti da quelli delle altre.
struct OwnedProcesses {
    pids: HashSet<u32>,
    /// Già presenti all'apertura, o di altre sessioni chiuse nel frattempo
    foreign: HashSet<u32>,
    opened: Instant,
}

#[derive(Clone, Default)]
pub struct CitrixIcaManager {
    sessions: Arc<Mutex<HashMap<String, ActiveCitrixSession>>>,
    /// Aree lasciate libere dalla WebView per mostrare le sessioni
    openings: Arc<Mutex<Vec<CitrixBounds>>>,
}

impl CitrixIcaManager {
    pub fn new() -> Self {
        remove_stale_ica_files();
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            openings: Arc::default(),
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

        let temp_dir = ica_temp_dir();
        fs::create_dir_all(&temp_dir).context("Impossibile creare directory temporanea .ica")?;
        let temp_ica_path = temp_dir.join(format!("{}.ica", id));

        let prepared_content = if request.embed_in_tab {
            prepare_ica_for_embedding(&request.ica_content, request.bounds)
        } else {
            request.ica_content.clone()
        };
        fs::write(&temp_ica_path, prepared_content)
            .context("Impossibile scrivere il file .ica temporaneo")?;

        let before = CitrixSnapshot::take();

        // Verifica disponibilità dinamica CCMSDK64.dll (inizializzazione leggera se presente)
        let ccm_sdk_used = ws
            .ccm_sdk_path
            .as_deref()
            .map(probe_ccm_sdk_runtime)
            .unwrap_or(false);

        let info = CitrixSessionInfo {
            id: id.clone(),
            title: parsed.title,
            address: parsed.address,
            application: parsed.application,
            is_seamless: parsed.is_seamless,
            embed_in_tab: request.embed_in_tab,
            embedded_ready: false,
            ccm_sdk_used,
            status: if request.embed_in_tab {
                "Avvio sessione Citrix e aggancio al tab...".to_string()
            } else {
                "Sessione Citrix avviata in finestra nativa".to_string()
            },
            ended: false,
        };

        // Registrata prima dell'avvio: nessun'altra sessione può prenderne i processi
        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| anyhow!("Lock CitrixIcaManager corrotto"))?;
            guard.insert(
                id.clone(),
                ActiveCitrixSession {
                    info: info.clone(),
                    temp_ica_path: temp_ica_path.clone(),
                    owned: OwnedProcesses {
                        pids: HashSet::new(),
                        foreign: before.pids,
                        opened: Instant::now(),
                    },
                    parent_hwnd,
                    embedded_hwnd: 0,
                    last_bounds: request.bounds,
                    visible: true,
                },
            );
        }

        // L'avviatore passa la sessione a un altro processo e termina: non serve conservarlo
        let mut command = match ws.launcher_path {
            Some(ref launcher) => {
                let mut command = Command::new(launcher);
                command.arg(&temp_ica_path);
                command
            }
            // wfica32 non accetta percorsi tra virgolette: solo il nome, dalla sua cartella
            None => {
                let mut command = Command::new(&wfica_path);
                command.current_dir(&temp_dir).arg(format!("{id}.ica"));
                command
            }
        };
        if let Err(error) = command.spawn() {
            self.close_session(&id, false)?;
            return Err(error).context("Impossibile avviare il client Citrix");
        }

        if request.embed_in_tab {
            let sessions = Arc::clone(&self.sessions);
            let id = id.clone();
            std::thread::spawn(move || follow_keyboard_focus(sessions, id));
        }
        let sessions = Arc::clone(&self.sessions);
        std::thread::spawn(move || watch_session(sessions, id, before.windows));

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
        let info = sess.info.clone();
        let parent = sess.parent_hwnd;
        drop(guard);
        self.refresh_openings(parent)?;
        Ok(Some(info))
    }

    /// La WebView disegna sopra le finestre agganciate anche se sono in primo piano: va
    /// ritagliata dove si trova la sessione visibile. Da chiamare solo dai comandi (thread
    /// dell'interfaccia) e senza il lock delle sessioni.
    fn refresh_openings(&self, parent_hwnd: isize) -> Result<()> {
        let wanted: Vec<CitrixBounds> = self
            .sessions
            .lock()
            .map_err(|_| anyhow!("Lock CitrixIcaManager corrotto"))?
            .values()
            .filter(|sess| sess.embedded_hwnd != 0 && sess.visible)
            .filter_map(|sess| sess.last_bounds)
            .collect();
        let mut openings = self
            .openings
            .lock()
            .map_err(|_| anyhow!("Lock CitrixIcaManager corrotto"))?;
        if *openings != wanted {
            set_webview_openings(parent_hwnd, &wanted);
            *openings = wanted;
        }
        Ok(())
    }

    pub fn focus_session(&self, session_id: &str) -> Result<()> {
        let guard = self
            .sessions
            .lock()
            .map_err(|_| anyhow!("Lock CitrixIcaManager corrotto"))?;
        let Some(sess) = guard.get(session_id) else {
            return Err(anyhow!("Sessione Citrix non trovata"));
        };
        let (parent, embedded, pids) =
            (sess.parent_hwnd, sess.embedded_hwnd, sess.owned.pids.clone());
        drop(guard);
        // Su un altro thread: un client Citrix bloccato non deve bloccare Connsole
        std::thread::spawn(move || focus_session_window(parent, embedded, &pids));
        Ok(())
    }

    /// Chiude la sessione. Restituisce `false` se il logoff richiesto non è stato possibile:
    /// in quel caso la sessione è solo disconnessa.
    pub fn close_session(&self, session_id: &str, logoff: bool) -> Result<bool> {
        let removed = {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| anyhow!("Lock CitrixIcaManager corrotto"))?;
            let removed = guard.remove(session_id);
            if let Some(ref closed) = removed {
                for other in guard.values_mut() {
                    other.owned.foreign.extend(&closed.owned.pids);
                }
            }
            removed
        };
        let Some(sess) = removed else { return Ok(true) };
        self.refresh_openings(sess.parent_hwnd)?;

        // L'unica funzione di logoff chiude tutte le sessioni Citrix dell'utente: si usa solo
        // se non ce ne sono altre, aperte in altri tab o fuori da Connsole
        let logged_off = logoff
            && !sess.owned.pids.is_empty()
            && citrix_processes().iter().all(|pid| sess.owned.pids.contains(pid))
            && detect_citrix_workspace_impl()
                .ccm_sdk_path
                .is_some_and(|path| try_ccm_logoff_all(&path));

        close_session_windows(sess.embedded_hwnd, &sess.owned.pids);
        let _ = fs::remove_file(&sess.temp_ica_path);
        let pids = sess.owned.pids;
        std::thread::spawn(move || {
            // Tempo per chiudersi da solo, poi si termina: sul server la sessione resta disconnessa
            for _ in 0..20 {
                std::thread::sleep(Duration::from_millis(200));
                if !citrix_processes().iter().any(|pid| pids.contains(pid)) {
                    return;
                }
            }
            for pid in citrix_processes().into_iter().filter(|pid| pids.contains(pid)) {
                terminate_process(pid);
            }
        });
        Ok(!logoff || logged_off)
    }
}

fn ica_temp_dir() -> PathBuf {
    std::env::temp_dir().join("Connsole").join("ica")
}

/// I file .ica contengono credenziali temporanee: elimina quelli rimasti da chiusure anomale.
fn remove_stale_ica_files() {
    let Ok(entries) = fs::read_dir(ica_temp_dir()) else { return };
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .is_ok_and(|time| {
                SystemTime::now().duration_since(time).is_ok_and(|age| age > Duration::from_secs(600))
            });
        if old && entry.path().extension().is_some_and(|ext| ext == "ica") {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Processi e finestre Citrix già presenti prima dell'avvio di una sessione.
struct CitrixSnapshot {
    pids: HashSet<u32>,
    windows: HashSet<isize>,
}

impl CitrixSnapshot {
    fn take() -> Self {
        let pids = citrix_processes();
        let windows = session_windows(&pids).into_iter().map(|window| window.hwnd).collect();
        Self { pids, windows }
    }
}

#[derive(Debug, Clone, Copy)]
struct CitrixProcess {
    parent: u32,
    /// Visualizzatore del desktop, distinto dal motore della sessione
    viewer: bool,
}

#[derive(Debug, Clone, Copy)]
struct SessionWindow {
    hwnd: isize,
    /// Appartiene al visualizzatore del desktop, che contiene la finestra del motore
    viewer: bool,
    area: i64,
}

/// La finestra della sessione: quella del visualizzatore se c'è, altrimenti la più grande.
fn choose_window(windows: &[SessionWindow]) -> Option<SessionWindow> {
    windows.iter().copied().max_by_key(|window| (window.viewer, window.area))
}

/// Assegna ogni nuovo processo a una sola sessione: quella del processo che lo ha avviato,
/// altrimenti la più recente ancora senza processi, altrimenti la più recente.
fn assign_processes(mut sessions: Vec<&mut OwnedProcesses>, running: &HashMap<u32, CitrixProcess>) {
    for owned in &mut sessions {
        owned.pids.retain(|pid| running.contains_key(pid));
        // Windows può riusare il numero di un processo terminato
        owned.foreign.retain(|pid| running.contains_key(pid));
    }
    // I motori prima dei visualizzatori, che sono avviati da loro
    let mut new: Vec<(&u32, &CitrixProcess)> = running
        .iter()
        .filter(|(pid, _)| !sessions.iter().any(|owned| owned.pids.contains(pid)))
        .collect();
    new.sort_by_key(|(pid, process)| (process.viewer, **pid));
    for (pid, process) in new {
        let owner = sessions
            .iter_mut()
            .filter(|owned| !owned.foreign.contains(pid))
            .max_by_key(|owned| {
                (owned.pids.contains(&process.parent), owned.pids.is_empty(), owned.opened)
            });
        if let Some(owned) = owner {
            owned.pids.insert(*pid);
        }
    }
}

/// Segue una sessione per tutta la sua durata: trova i processi, aggancia la finestra (anche se
/// Citrix la ricrea) e segnala la chiusura.
fn watch_session(
    sessions: Arc<Mutex<HashMap<String, ActiveCitrixSession>>>,
    session_id: String,
    windows_before: HashSet<isize>,
) {
    // L'accesso può richiedere tempo, ad esempio per la conferma su un altro dispositivo
    const START_TIMEOUT: Duration = Duration::from_secs(180);
    // Dopo l'avvio il file .ica è già stato letto
    const ICA_LIFETIME: Duration = Duration::from_secs(30);
    let started = Instant::now();
    let mut first_seen: Option<Instant> = None;
    let mut embedded_viewer = false;

    loop {
        std::thread::sleep(Duration::from_millis(if first_seen.is_some() { 500 } else { 250 }));
        let (embed, parent, embedded, pids, running) = {
            let Ok(mut guard) = sessions.lock() else { return };
            let running = session_processes();
            let open = guard.values_mut().filter(|sess| !sess.info.ended);
            assign_processes(open.map(|sess| &mut sess.owned).collect(), &running);
            let Some(sess) = guard.get_mut(&session_id) else { return };
            if first_seen.is_some_and(|seen| seen.elapsed() > ICA_LIFETIME) {
                let _ = fs::remove_file(&sess.temp_ica_path);
            }
            let embed = sess.info.embed_in_tab && sess.parent_hwnd != 0;
            (embed, sess.parent_hwnd, sess.embedded_hwnd, sess.owned.pids.clone(), running)
        };

        let alive = embedded != 0 && window_exists(embedded);
        // Una seconda applicazione può riusare un processo già aperto: contano anche le finestre nuove
        let sources = if pids.is_empty() { running.into_keys().collect() } else { pids.clone() };
        let windows: Vec<SessionWindow> = session_windows(&sources)
            .into_iter()
            .filter(|window| !windows_before.contains(&window.hwnd))
            .collect();
        let best = choose_window(&windows);
        if first_seen.is_none() && (!pids.is_empty() || best.is_some()) {
            first_seen = Some(Instant::now());
        }

        let replace = best.filter(|window| embed && (!alive || (window.viewer && !embedded_viewer)));
        let new_window = replace.map(|window| {
            embedded_viewer = window.viewer;
            attach_window(window.hwnd, parent);
            window.hwnd
        });

        let Ok(mut guard) = sessions.lock() else { return };
        let Some(sess) = guard.get_mut(&session_id) else { return };
        if let Some(hwnd) = new_window {
            sess.embedded_hwnd = hwnd;
            sess.info.embedded_ready = true;
            sess.info.status = "Sessione Citrix integrata nel tab".to_string();
            if let Some(bounds) = sess.last_bounds {
                apply_embedded_window_geometry(hwnd, bounds, sess.visible);
            }
            continue;
        }
        if embedded != 0 && !alive {
            sess.embedded_hwnd = 0;
            sess.info.embedded_ready = false;
            sess.info.status = "In attesa della finestra Citrix...".to_string();
        }
        let gone = first_seen.is_some() && pids.is_empty() && !alive && best.is_none();
        let never_started = first_seen.is_none() && started.elapsed() > START_TIMEOUT;
        if gone || never_started {
            sess.info.ended = true;
            sess.info.status = if gone {
                "Il client Citrix ha chiuso la sessione.".to_string()
            } else {
                "Il client Citrix non ha aperto la sessione: controlla le sue finestre.".to_string()
            };
            let _ = fs::remove_file(&sess.temp_ica_path);
            return;
        }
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

/// Adatta il file `.ica` per una finestra non a schermo intero, grande quanto il tab. Le chiavi
/// mancanti vanno nella sezione dell'applicazione: altrove il client le ignora.
fn prepare_ica_for_embedding(content: &str, bounds: Option<CitrixBounds>) -> String {
    let width = bounds.map(|b| b.width.max(640)).unwrap_or(1280);
    let height = bounds.map(|b| b.height.max(480)).unwrap_or(800);
    let wanted = [
        ("twimode", "TWIMode=Off".to_string()),
        ("desiredhres", format!("DesiredHRES={width}")),
        ("desiredvres", format!("DesiredVRES={height}")),
    ];
    let section_name = |line: &str| {
        line.strip_prefix('[')
            .and_then(|rest| rest.strip_suffix(']'))
            .map(|name| name.trim().to_ascii_lowercase())
    };

    let mut applications = HashSet::new();
    let mut section = String::new();
    for line in content.lines().map(str::trim) {
        if let Some(name) = section_name(line) {
            section = name;
        } else if section == "applicationservers" {
            if let Some((name, _)) = line.split_once('=') {
                applications.insert(name.trim().to_ascii_lowercase());
            }
        }
    }

    let mut out: Vec<String> = Vec::new();
    section.clear();
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if let Some(name) = section_name(line) {
            out.push(raw_line.to_string());
            if applications.contains(&name) {
                out.extend(wanted.iter().map(|(_, text)| text.clone()));
            }
            section = name;
            continue;
        }
        let key = line.split_once('=').map(|(key, _)| key.trim().to_ascii_lowercase());
        if let Some(key) = key.filter(|_| applications.contains(&section) || section == "wfclient") {
            // ScreenPercent prevarrebbe sulle dimensioni del tab
            if key == "screenpercent" || wanted.iter().any(|(name, _)| *name == key) {
                continue;
            }
        }
        out.push(raw_line.to_string());
    }
    out.join("\r\n") + "\r\n"
}

// ============================================================================
// Implementazione Windows (Registry + CCMSDK FFI + finestre Win32)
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
    // Per le prove con il simulatore (scripts/citrix-sim)
    if let Some(dir) = std::env::var_os("CONNSOLE_CITRIX_DIR") {
        candidate_dirs.push(PathBuf::from(dir));
    }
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
            launcher_path: None,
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

    let launcher_path = Some(dir.join("wfcrun32.exe")).filter(|path| path.is_file());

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
        launcher_path,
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
fn try_ccm_logoff_all(dll_path: &str) -> bool {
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
    let action_ptr = unsafe { GetProcAddress(module, b"CCMLogoffAllSessions\0".as_ptr()) };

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

/// Programmi Citrix che mostrano una sessione (il secondo valore indica i visualizzatori).
#[cfg(windows)]
const SESSION_PROGRAMS: [(&str, bool); 4] = [
    ("wfica32.exe", false),
    ("wfica64.exe", false),
    ("cdviewer.exe", true),
    ("citrix.desktopviewer.app.exe", true),
];

/// Processi Citrix con una sessione, nella sessione Windows corrente.
#[cfg(windows)]
fn session_processes() -> HashMap<u32, CitrixProcess> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;

    let windows_session = |pid: u32| {
        let mut id = u32::MAX;
        (unsafe { ProcessIdToSessionId(pid, &mut id) } != 0).then_some(id)
    };
    let current = windows_session(std::process::id());
    let mut found = HashMap::new();
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return found;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        while more {
            let len = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
            let name = String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase();
            if let Some((_, viewer)) = SESSION_PROGRAMS.iter().find(|(program, _)| *program == name) {
                if windows_session(entry.th32ProcessID) == current {
                    let parent = entry.th32ParentProcessID;
                    found.insert(entry.th32ProcessID, CitrixProcess { parent, viewer: *viewer });
                }
            }
            more = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot);
    }
    found
}

fn citrix_processes() -> HashSet<u32> {
    session_processes().into_keys().collect()
}

/// Finestre principali dei processi indicati, esclusi messaggi e finestre di avanzamento.
#[cfg(windows)]
fn session_windows(pids: &HashSet<u32>) -> Vec<SessionWindow> {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindow, GetWindowRect, GetWindowThreadProcessId, IsIconic,
        IsWindowVisible, GW_OWNER,
    };
    const MIN_WIDTH: i32 = 320;
    const MIN_HEIGHT: i32 = 240;

    struct Search {
        processes: HashMap<u32, CitrixProcess>,
        found: Vec<SessionWindow>,
    }

    unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let search = &mut *(lparam as *mut Search);
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let Some(&CitrixProcess { viewer, .. }) = search.processes.get(&pid) else { return 1 };
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 || !GetWindow(hwnd, GW_OWNER).is_null() {
            return 1;
        }
        let mut class = [0u16; 16];
        let len = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32).max(0) as usize;
        let mut rect: RECT = std::mem::zeroed();
        GetWindowRect(hwnd, &mut rect);
        let (width, height) = (rect.right - rect.left, rect.bottom - rect.top);
        let dialog = String::from_utf16_lossy(&class[..len]) == "#32770";
        if !dialog && width >= MIN_WIDTH && height >= MIN_HEIGHT {
            let area = i64::from(width) * i64::from(height);
            search.found.push(SessionWindow { hwnd: hwnd as isize, viewer, area });
        }
        1
    }

    let mut processes = session_processes();
    processes.retain(|pid, _| pids.contains(pid));
    if processes.is_empty() {
        return Vec::new();
    }
    let mut search = Search { processes, found: Vec::new() };
    unsafe { EnumWindows(Some(visit), std::ptr::from_mut(&mut search) as LPARAM) };
    search.found
}

#[cfg(windows)]
fn window_exists(hwnd: isize) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::IsWindow;
    unsafe { IsWindow(hwnd as _) != 0 }
}

/// Trasforma la finestra Citrix in una finestra figlia di Connsole, senza bordi.
#[cfg(windows)]
fn attach_window(hwnd: isize, parent: isize) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetParent, SetWindowLongPtrW, SetWindowPos, GWL_STYLE, SWP_ASYNCWINDOWPOS,
        SWP_FRAMECHANGED, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_BORDER, WS_CAPTION, WS_CHILD,
        WS_CLIPSIBLINGS, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
    };
    let child = hwnd as HWND;
    unsafe {
        let style = GetWindowLongPtrW(child, GWL_STYLE) as u32;
        let style = (style & !(WS_CAPTION | WS_THICKFRAME | WS_BORDER | WS_SYSMENU | WS_POPUP))
            | WS_CHILD
            | WS_CLIPSIBLINGS;
        SetWindowLongPtrW(child, GWL_STYLE, style as isize);
        SetParent(child, parent as HWND);
        let flags = SWP_ASYNCWINDOWPOS | SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER;
        SetWindowPos(child, std::ptr::null_mut(), 0, 0, 0, 0, flags);
    }
}

/// Ritaglia la WebView di Connsole nelle aree indicate (nessuna area: WebView intera).
#[cfg(windows)]
fn set_webview_openings(parent: isize, openings: &[CitrixBounds]) {
    use windows_sys::Win32::Graphics::Gdi::{
        CombineRgn, CreateRectRgn, DeleteObject, SetWindowRgn, RGN_DIFF,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::FindWindowExW;
    // Più grande di qualsiasi schermo, così ingrandendo la finestra non resta nulla di tagliato
    const EXTENT: i32 = 30_000;

    let class: Vec<u16> = "WRY_WEBVIEW\0".encode_utf16().collect();
    unsafe {
        let none = std::ptr::null_mut();
        let webview = FindWindowExW(parent as _, none, class.as_ptr(), std::ptr::null());
        if webview.is_null() {
            return;
        }
        if openings.is_empty() {
            SetWindowRgn(webview, std::ptr::null_mut(), 1);
            return;
        }
        let region = CreateRectRgn(0, 0, EXTENT, EXTENT);
        for area in openings {
            let hole = CreateRectRgn(area.x, area.y, area.x + area.width, area.y + area.height);
            CombineRgn(region, region, hole, RGN_DIFF);
            DeleteObject(hole);
        }
        // Da qui la regione appartiene a Windows
        SetWindowRgn(webview, region, 1);
    }
}

/// Operazioni asincrone: un client Citrix bloccato non deve bloccare Connsole.
#[cfg(windows)]
fn apply_embedded_window_geometry(hwnd: isize, bounds: CitrixBounds, visible: bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, ShowWindowAsync, HWND_TOP, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SW_HIDE,
        SW_SHOWNA,
    };
    let window = hwnd as _;
    unsafe {
        if visible && bounds.width > 10 && bounds.height > 10 {
            let flags = SWP_ASYNCWINDOWPOS | SWP_NOACTIVATE;
            SetWindowPos(window, HWND_TOP, bounds.x, bounds.y, bounds.width, bounds.height, flags);
            ShowWindowAsync(window, SW_SHOWNA);
        } else {
            ShowWindowAsync(window, SW_HIDE);
        }
    }
}

#[cfg(windows)]
fn focus_session_window(parent: isize, embedded: isize, pids: &HashSet<u32>) {
    use windows_sys::Win32::UI::WindowsAndMessaging::SetForegroundWindow;
    unsafe {
        if embedded != 0 {
            SetForegroundWindow(parent as _);
            give_keyboard_focus(parent, input_window(embedded));
        } else if let Some(window) = choose_window(&session_windows(pids)) {
            SetForegroundWindow(window.hwnd as _);
        }
    }
}

/// La finestra più interna al centro di quella agganciata: è lì che Citrix riceve i tasti, non
/// nella cornice esterna.
#[cfg(windows)]
fn input_window(embedded: isize) -> isize {
    use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        ChildWindowFromPointEx, GetClientRect, CWP_SKIPDISABLED, CWP_SKIPINVISIBLE,
    };
    let mut current = embedded as HWND;
    // Limite di sicurezza: le finestre possono cambiare durante la ricerca
    for _ in 0..16 {
        let mut rect: RECT = unsafe { std::mem::zeroed() };
        let child = unsafe {
            GetClientRect(current, &mut rect);
            let center = POINT { x: rect.right / 2, y: rect.bottom / 2 };
            ChildWindowFromPointEx(current, center, CWP_SKIPDISABLED | CWP_SKIPINVISIBLE)
        };
        if child.is_null() || child == current {
            break;
        }
        current = child;
    }
    current as isize
}

/// `SetFocus` agisce solo sulle finestre della propria coda di input: ci si collega per il tempo
/// necessario a quelle di Connsole e di Citrix. Non chiamare dal thread dell'interfaccia.
#[cfg(windows)]
fn give_keyboard_focus(parent: isize, target: isize) {
    use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::SetFocus;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
    unsafe {
        let current = GetCurrentThreadId();
        let parent_thread = GetWindowThreadProcessId(parent as _, std::ptr::null_mut());
        let target_thread = GetWindowThreadProcessId(target as _, std::ptr::null_mut());
        if parent_thread == 0 || target_thread == 0 {
            return;
        }
        let parent_attached = AttachThreadInput(current, parent_thread, 1) != 0;
        let target_attached =
            target_thread != parent_thread && AttachThreadInput(current, target_thread, 1) != 0;
        SetFocus(target as _);
        if target_attached {
            AttachThreadInput(current, target_thread, 0);
        }
        if parent_attached {
            AttachThreadInput(current, parent_thread, 0);
        }
    }
}

/// La finestra con il focus della tastiera nell'applicazione in primo piano (0: nessuna).
#[cfg(windows)]
fn focused_window() -> isize {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetGUIThreadInfo, GUITHREADINFO};
    unsafe {
        let mut info: GUITHREADINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
        if GetGUIThreadInfo(0, &mut info) == 0 {
            return 0;
        }
        info.hwndFocus as isize
    }
}

/// Una finestra agganciata non viene più attivata da Windows, quindi con un clic riceve il mouse
/// ma non la tastiera: qui si passa il focus quando si fa clic nella sessione, e lo si
/// ripristina quando si torna al tab o a Connsole.
#[cfg(windows)]
fn follow_keyboard_focus(
    sessions: Arc<Mutex<HashMap<String, ActiveCitrixSession>>>,
    session_id: String,
) {
    use windows_sys::Win32::Foundation::{HWND, POINT};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetForegroundWindow, IsChild, IsWindowVisible, WindowFromPoint,
    };

    let mut button_down = false;
    // La sessione appena aperta riceve subito la tastiera
    let mut had_focus = true;
    let mut previous = 0;
    loop {
        std::thread::sleep(Duration::from_millis(30));
        let (parent, embedded, visible) = {
            let Ok(guard) = sessions.lock() else { return };
            let Some(sess) = guard.get(&session_id).filter(|sess| !sess.info.ended) else { return };
            (sess.parent_hwnd, sess.embedded_hwnd, sess.visible)
        };

        // Tutti i pulsanti vanno letti sempre: la lettura azzera i clic già avvenuti
        let pressed = [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON]
            .iter()
            .filter(|key| unsafe { GetAsyncKeyState(i32::from(**key)) } != 0)
            .count()
            > 0;
        let clicked = pressed && !button_down;
        button_down = pressed;

        let ready = embedded != 0
            && visible
            && unsafe {
                GetForegroundWindow() as isize == parent && IsWindowVisible(embedded as HWND) != 0
            };
        if !ready {
            previous = 0;
            continue;
        }
        let returned = previous != embedded;
        previous = embedded;

        let inside = |hwnd: isize| {
            hwnd == embedded || unsafe { IsChild(embedded as HWND, hwnd as HWND) } != 0
        };
        let focused = focused_window();
        if clicked {
            let mut point = POINT { x: 0, y: 0 };
            let under_mouse = unsafe {
                GetCursorPos(&mut point);
                WindowFromPoint(point) as isize
            };
            had_focus = inside(under_mouse);
            // Se il client ha già scelto una propria finestra interna, va rispettata
            if had_focus && (focused == embedded || !inside(focused)) && focused != under_mouse {
                give_keyboard_focus(parent, under_mouse);
            }
        } else if returned && had_focus {
            give_keyboard_focus(parent, input_window(embedded));
        } else {
            had_focus = inside(focused);
        }
    }
}

#[cfg(windows)]
fn close_session_windows(embedded: isize, pids: &HashSet<u32>) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, ShowWindowAsync, SW_HIDE, WM_CLOSE};
    unsafe {
        if embedded != 0 {
            ShowWindowAsync(embedded as _, SW_HIDE);
            PostMessageW(embedded as _, WM_CLOSE, 0, 0);
        }
        for window in session_windows(pids) {
            PostMessageW(window.hwnd as _, WM_CLOSE, 0, 0);
        }
    }
}

#[cfg(windows)]
fn terminate_process(pid: u32) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    unsafe {
        let process = OpenProcess(PROCESS_TERMINATE, 0, pid);
        if !process.is_null() {
            TerminateProcess(process, 1);
            CloseHandle(process);
        }
    }
}

// Stubs per compilazione non-Windows
#[cfg(not(windows))]
fn detect_citrix_workspace_impl() -> CitrixWorkspaceInfo {
    CitrixWorkspaceInfo {
        installed: false,
        install_dir: None,
        wfica_path: None,
        launcher_path: None,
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
fn try_ccm_logoff_all(_dll_path: &str) -> bool {
    false
}

#[cfg(not(windows))]
fn session_processes() -> HashMap<u32, CitrixProcess> {
    HashMap::new()
}

#[cfg(not(windows))]
fn session_windows(_pids: &HashSet<u32>) -> Vec<SessionWindow> {
    Vec::new()
}

#[cfg(not(windows))]
fn window_exists(_hwnd: isize) -> bool {
    false
}

#[cfg(not(windows))]
fn attach_window(_hwnd: isize, _parent: isize) {}

#[cfg(not(windows))]
fn set_webview_openings(_parent: isize, _openings: &[CitrixBounds]) {}

#[cfg(not(windows))]
fn apply_embedded_window_geometry(_hwnd: isize, _bounds: CitrixBounds, _visible: bool) {}

#[cfg(not(windows))]
fn focus_session_window(_parent: isize, _embedded: isize, _pids: &HashSet<u32>) {}

#[cfg(not(windows))]
fn follow_keyboard_focus(
    _sessions: Arc<Mutex<HashMap<String, ActiveCitrixSession>>>,
    _session_id: String,
) {
}

#[cfg(not(windows))]
fn close_session_windows(_embedded: isize, _pids: &HashSet<u32>) {}

#[cfg(not(windows))]
fn terminate_process(_pid: u32) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn puts_window_settings_in_the_application_section() {
        let ica = "[WFClient]\r\nDesiredHRES=1\r\n[ApplicationServers]\r\nMia App=\r\n[Mia App]\r\n\
                   Title=X\r\nTWIMode=On\r\nScreenPercent=80\r\n[Compress]\r\nDriverName=P\r\n";
        let bounds = CitrixBounds { x: 0, y: 0, width: 1000, height: 300 };
        assert_eq!(
            prepare_ica_for_embedding(ica, Some(bounds)),
            "[WFClient]\r\n[ApplicationServers]\r\nMia App=\r\n[Mia App]\r\nTWIMode=Off\r\n\
             DesiredHRES=1000\r\nDesiredVRES=480\r\nTitle=X\r\n[Compress]\r\nDriverName=P\r\n"
        );
    }

    #[test]
    fn gives_each_process_to_one_session() {
        let process = |parent, viewer| CitrixProcess { parent, viewer };
        let start = Instant::now();
        let session = |foreign: &[u32], seconds| OwnedProcesses {
            pids: HashSet::new(),
            foreign: foreign.iter().copied().collect(),
            opened: start + Duration::from_secs(seconds),
        };
        // 1: sessione aperta fuori da Connsole
        let mut running = HashMap::from([(1, process(9, false)), (10, process(9, false))]);
        let mut first = session(&[1], 0);
        assign_processes(vec![&mut first], &running);
        assert_eq!(first.pids, HashSet::from([10]));

        // Il processo della seconda sessione non va alla prima, in qualunque ordine siano
        let mut second = session(&[1, 10], 5);
        running.insert(20, process(9, false));
        assign_processes(vec![&mut second, &mut first], &running);
        assert_eq!((&first.pids, &second.pids), (&HashSet::from([10]), &HashSet::from([20])));

        // Un visualizzatore segue il motore che lo ha avviato
        running.insert(5, process(10, true));
        assign_processes(vec![&mut first, &mut second], &running);
        assert_eq!((&first.pids, &second.pids), (&HashSet::from([5, 10]), &HashSet::from([20])));

        // Dopo una riconnessione il nuovo motore torna alla sessione rimasta senza
        running.retain(|pid, _| [1, 20].contains(pid));
        running.insert(30, process(9, false));
        assign_processes(vec![&mut first, &mut second], &running);
        assert_eq!((&first.pids, &second.pids), (&HashSet::from([30]), &HashSet::from([20])));
    }

    #[test]
    fn prefers_the_viewer_then_the_largest_window() {
        let window = |hwnd, viewer, area| SessionWindow { hwnd, viewer, area };
        let chosen = |list: &[SessionWindow]| choose_window(list).map(|window| window.hwnd);
        assert_eq!(chosen(&[window(1, false, 9), window(2, false, 20)]), Some(2));
        assert_eq!(chosen(&[window(1, false, 9), window(2, true, 5)]), Some(2));
        assert_eq!(chosen(&[]), None);
    }
}
