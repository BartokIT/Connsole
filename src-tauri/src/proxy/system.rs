//! Impostazioni proxy di Windows (server fisso o script PAC) tramite WinHTTP.

use anyhow::Result;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SystemConfig {
    pub source: String,
    pub pac_url: Option<String>,
    pub http: Option<String>,
    pub https: Option<String>,
    pub bypass: Option<String>,
}

impl SystemConfig {
    pub fn none(source: &str) -> Self {
        Self { source: source.to_string(), pac_url: None, http: None, https: None, bypass: None }
    }

    pub fn is_active(&self) -> bool {
        self.pac_url.is_some() || self.http.is_some() || self.https.is_some()
    }
}

pub fn normalize_proxy_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    }
}

/// `host:porta` oppure `http=host:porta;https=host:porta`.
#[cfg(any(windows, test))]
pub fn parse_proxy_server(raw: &str) -> (Option<String>, Option<String>) {
    let trimmed = raw.trim();
    if !trimmed.contains('=') {
        let url = trimmed
            .split([';', ' '])
            .find(|part| !part.is_empty())
            .map(normalize_proxy_url);
        return (url.clone(), url);
    }
    let find = |wanted: &str| {
        trimmed.split([';', ' ']).find_map(|part| {
            let (protocol, address) = part.split_once('=')?;
            (protocol.trim().eq_ignore_ascii_case(wanted) && !address.trim().is_empty())
                .then(|| normalize_proxy_url(address))
        })
    };
    let http = find("http");
    let https = find("https").or_else(|| http.clone());
    (http, https)
}

fn from_environment() -> SystemConfig {
    let read = |upper: &str, lower: &str| {
        std::env::var(upper)
            .or_else(|_| std::env::var(lower))
            .ok()
            .filter(|value| !value.trim().is_empty())
    };
    let http = read("HTTP_PROXY", "http_proxy").map(|url| normalize_proxy_url(&url));
    let https = read("HTTPS_PROXY", "https_proxy").map(|url| normalize_proxy_url(&url));
    if http.is_none() && https.is_none() {
        return SystemConfig::none("Nessun proxy di sistema attivo");
    }
    SystemConfig {
        source: "Variabili d'ambiente (HTTP_PROXY/HTTPS_PROXY)".to_string(),
        pac_url: None,
        https: https.or_else(|| http.clone()),
        http,
        bypass: read("NO_PROXY", "no_proxy"),
    }
}

#[cfg(not(windows))]
pub fn detect() -> SystemConfig {
    from_environment()
}

#[cfg(not(windows))]
pub fn proxies_from_script(_: &str, _: bool, _: &str, _: u16) -> Result<Vec<String>> {
    Err(anyhow::anyhow!("Script PAC supportati solo su Windows"))
}

#[cfg(windows)]
pub use windows_impl::{detect, proxies_from_script};

#[cfg(windows)]
mod windows_impl {
    use super::*;
    use anyhow::anyhow;
    use windows_sys::core::PWSTR;
    use windows_sys::Win32::Foundation::{GetLastError, GlobalFree};
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpGetIEProxyConfigForCurrentUser, WinHttpGetProxyForUrl,
        WinHttpOpen, WinHttpSetTimeouts, ERROR_WINHTTP_LOGIN_FAILURE,
        WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_AUTOPROXY_CONFIG_URL, WINHTTP_AUTOPROXY_OPTIONS,
        WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WINHTTP_PROXY_INFO,
    };

    /// Copia e libera una stringa allocata da WinHTTP.
    unsafe fn take_string(ptr: PWSTR) -> Option<String> {
        if ptr.is_null() {
            return None;
        }
        let mut len = 0;
        while *ptr.add(len) != 0 {
            len += 1;
        }
        let text = String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len));
        GlobalFree(ptr.cast());
        Some(text.trim().to_string()).filter(|text| !text.is_empty())
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn detect() -> SystemConfig {
        let mut raw: WINHTTP_CURRENT_USER_IE_PROXY_CONFIG = unsafe { std::mem::zeroed() };
        if unsafe { WinHttpGetIEProxyConfigForCurrentUser(&mut raw) } == 0 {
            return from_environment();
        }
        let (pac_url, server, bypass) = unsafe {
            (
                take_string(raw.lpszAutoConfigUrl),
                take_string(raw.lpszProxy),
                take_string(raw.lpszProxyBypass),
            )
        };
        let (http, https) = server.as_deref().map(parse_proxy_server).unwrap_or_default();
        if pac_url.is_none() && http.is_none() && https.is_none() {
            return from_environment();
        }
        let source = if pac_url.is_some() {
            "Script di configurazione di Windows"
        } else {
            "Impostazioni proxy di Windows"
        };
        SystemConfig { source: source.to_string(), pac_url, http, https, bypass }
    }

    /// Esegue lo script PAC tramite Windows. Elenco vuoto = connessione diretta.
    pub fn proxies_from_script(
        pac_url: &str,
        secure: bool,
        host: &str,
        port: u16,
    ) -> Result<Vec<String>> {
        let scheme = if secure { "https" } else { "http" };
        let host = if host.contains(':') { format!("[{host}]") } else { host.to_string() };
        let url = match (secure, port) {
            (true, 443) | (false, 80) => format!("{scheme}://{host}/"),
            _ => format!("{scheme}://{host}:{port}/"),
        };
        let (agent, url, pac_url) = (wide("Connsole"), wide(&url), wide(pac_url));
        unsafe {
            let session = WinHttpOpen(
                agent.as_ptr(),
                WINHTTP_ACCESS_TYPE_NO_PROXY,
                std::ptr::null(),
                std::ptr::null(),
                0,
            );
            if session.is_null() {
                return Err(anyhow!("WinHTTP non disponibile (errore {})", GetLastError()));
            }
            WinHttpSetTimeouts(session, 5000, 5000, 5000, 10000);
            let mut options: WINHTTP_AUTOPROXY_OPTIONS = std::mem::zeroed();
            options.dwFlags = WINHTTP_AUTOPROXY_CONFIG_URL;
            options.lpszAutoConfigUrl = pac_url.as_ptr();
            let mut info: WINHTTP_PROXY_INFO = std::mem::zeroed();
            let mut ok = WinHttpGetProxyForUrl(session, url.as_ptr(), &mut options, &mut info);
            let mut error = GetLastError();
            // Solo se il server dello script chiede l'accesso si usa quello di Windows
            if ok == 0 && error == ERROR_WINHTTP_LOGIN_FAILURE {
                options.fAutoLogonIfChallenged = 1;
                ok = WinHttpGetProxyForUrl(session, url.as_ptr(), &mut options, &mut info);
                error = GetLastError();
            }
            WinHttpCloseHandle(session);
            if ok == 0 {
                return Err(anyhow!("Windows non riesce a leggere o eseguire lo script (errore {error})"));
            }
            take_string(info.lpszProxyBypass);
            let proxies = take_string(info.lpszProxy).unwrap_or_default();
            if info.dwAccessType == WINHTTP_ACCESS_TYPE_NO_PROXY {
                return Ok(Vec::new());
            }
            Ok(proxies
                .split([';', ' '])
                .map(|part| part.rsplit_once('=').map_or(part, |(_, address)| address))
                .filter(|part| !part.is_empty())
                .map(normalize_proxy_url)
                .collect())
        }
    }
}
