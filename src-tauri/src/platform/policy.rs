//! Policy aziendale opzionale, letta da `policy.json` nella cartella dati comune di Windows.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

/// I campi assenti dal file restano ai valori predefiniti (nessuna restrizione); un campo
/// sconosciuto, ad esempio per un errore di battitura, rende il file non valido.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct EnterprisePolicy {
    pub allow_port_forwarding: bool,
    pub allow_sftp: bool,
    pub allow_portable_vault: bool,
    pub enforce_ephemeral_tunnel_ports: bool,
    pub allow_osc52_clipboard: bool,
    pub allow_ai_agents: bool,
    pub allow_local_mcp_server: bool,
    pub allowed_agent_ids: Option<Vec<String>>,
    /// Nomi esatti oppure `*.dominio`; assente: tutti i server
    pub allowed_ssh_hosts: Option<Vec<String>>,
    #[serde(skip_deserializing)]
    pub policy_source: String,
    /// Il file esiste ma non è valido: in quel caso tutto è vietato
    #[serde(skip_deserializing)]
    pub policy_error: Option<String>,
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
            policy_error: None,
        }
    }
}

impl EnterprisePolicy {
    pub fn parse(raw: &str) -> Result<Self, serde_json::Error> {
        // Blocco note e PowerShell antepongono il BOM ai file UTF-8
        serde_json::from_str(raw.trim_start_matches('\u{feff}'))
    }

    /// Una policy illeggibile non può valere come "nessuna restrizione".
    fn locked_down(error: String) -> Self {
        Self {
            allow_port_forwarding: false,
            allow_sftp: false,
            allow_portable_vault: false,
            enforce_ephemeral_tunnel_ports: true,
            allow_osc52_clipboard: false,
            allow_ai_agents: false,
            allow_local_mcp_server: false,
            allowed_agent_ids: Some(Vec::new()),
            allowed_ssh_hosts: Some(Vec::new()),
            policy_source: String::new(),
            policy_error: Some(error),
        }
    }

    pub fn allows_ssh_host(&self, host: &str) -> bool {
        let Some(ref allowed) = self.allowed_ssh_hosts else { return true };
        let host = host.trim().to_ascii_lowercase();
        allowed.iter().map(|pattern| pattern.trim().to_ascii_lowercase()).any(|pattern| {
            match pattern.strip_prefix('*') {
                Some(suffix) => suffix.starts_with('.') && host.ends_with(suffix),
                None => pattern == host,
            }
        })
    }

    /// Messaggio di rifiuto se il server non è tra quelli ammessi.
    pub fn check_ssh_host(&self, host: &str) -> Result<(), String> {
        if self.allows_ssh_host(host) {
            return Ok(());
        }
        Err(format!("Il server '{}' non è tra quelli ammessi dalla policy aziendale", host.trim()))
    }
}

/// La cartella dati comune (`C:\ProgramData`), chiesta a Windows: una variabile d'ambiente la
/// potrebbe cambiare l'utente stesso a cui la policy si applica.
#[cfg(windows)]
fn program_data_dir() -> PathBuf {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::UI::Shell::{FOLDERID_ProgramData, SHGetKnownFolderPath};

    let mut raw: *mut u16 = std::ptr::null_mut();
    let found = unsafe {
        SHGetKnownFolderPath(&FOLDERID_ProgramData, 0, std::ptr::null_mut(), &mut raw) >= 0
    };
    let path = (found && !raw.is_null()).then(|| unsafe {
        let len = (0..).take_while(|i| *raw.add(*i) != 0).count();
        PathBuf::from(std::ffi::OsString::from_wide(std::slice::from_raw_parts(raw, len)))
    });
    unsafe { CoTaskMemFree(raw.cast()) };
    path.unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"))
}

#[cfg(target_os = "macos")]
fn program_data_dir() -> PathBuf {
    let app_support = PathBuf::from("/Library/Application Support");
    if app_support.join("Connsole").join("policy.json").is_file() {
        app_support
    } else {
        PathBuf::from("/etc")
    }
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn program_data_dir() -> PathBuf {
    PathBuf::from("/etc")
}

pub fn load_enterprise_policy() -> EnterprisePolicy {
    let path = program_data_dir().join("Connsole").join("policy.json");
    let loaded = match fs::read_to_string(&path) {
        Ok(raw) => EnterprisePolicy::parse(&raw).map_err(|err| err.to_string()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return EnterprisePolicy::default(),
        Err(err) => Err(err.to_string()),
    };
    let mut policy = loaded.unwrap_or_else(EnterprisePolicy::locked_down);
    policy.policy_source = path.to_string_lossy().to_string();
    policy
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_fields_keep_defaults_and_mistakes_are_errors() {
        let policy = EnterprisePolicy::parse("\u{feff}{\"allowSftp\": false, \"allowedSshHosts\": [\"a.example\"]}").unwrap();
        assert!(!policy.allow_sftp && policy.allow_port_forwarding && policy.policy_error.is_none());
        assert!(EnterprisePolicy::parse("{\"allowSFTP\": false}").is_err());
        assert!(EnterprisePolicy::parse("{\"allowSftp\": false,}").is_err());
        assert!(EnterprisePolicy::parse("{\"policyError\": null}").is_err());

        let locked = EnterprisePolicy::locked_down("errore".into());
        assert!(!locked.allow_sftp && !locked.allows_ssh_host("a.example"));
    }

    #[test]
    fn matches_allowed_ssh_hosts() {
        let mut policy = EnterprisePolicy::default();
        assert!(policy.allows_ssh_host("qualsiasi"));
        policy.allowed_ssh_hosts = Some(vec!["Srv.Example".into(), "*.lab.example".into(), "*".into()]);
        assert!(policy.allows_ssh_host(" srv.example ") && policy.allows_ssh_host("db.LAB.example"));
        for refused in ["srv.example.evil", "lab.example", "evillab.example", "altro"] {
            assert!(policy.check_ssh_host(refused).is_err(), "{refused}");
        }
    }
}
