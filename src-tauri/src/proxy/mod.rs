//! Proxy locale di Connsole: i programmi nei terminali usano un indirizzo fisso su 127.0.0.1 e
//! Connsole sceglie il proxy aziendale (anche da script PAC) e si autentica al loro posto.

mod auth;
mod relay;
mod system;

use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use system::SystemConfig;

/// Chiave della password del proxy in Gestione credenziali di Windows.
pub const PASSWORD_KEY: &str = "proxy:password";
const LOCAL_BYPASS: &str = "localhost,127.0.0.1,::1";
const ROUTE_TTL: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProxyMode {
    System,
    Manual,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AuthMode {
    /// Accesso Windows dell'utente corrente (Negotiate/NTLM)
    Windows,
    /// Utente e password dedicati (Negotiate/NTLM/Basic)
    Credentials,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxySettings {
    pub mode: ProxyMode,
    pub http_proxy: String,
    pub https_proxy: String,
    pub no_proxy: String,
    pub auth: AuthMode,
    pub username: String,
}

impl Default for ProxySettings {
    fn default() -> Self {
        Self {
            mode: ProxyMode::None,
            http_proxy: String::new(),
            https_proxy: String::new(),
            no_proxy: String::new(),
            auth: AuthMode::None,
            username: String::new(),
        }
    }
}

/// Valori da propagare ai processi figli.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProxyEnv {
    pub http_proxy: String,
    pub https_proxy: String,
    pub no_proxy: String,
}

impl ProxyEnv {
    pub fn vars(&self) -> Vec<(&'static str, &str)> {
        let mut vars = Vec::new();
        if !self.http_proxy.is_empty() {
            for name in ["HTTP_PROXY", "http_proxy", "npm_config_proxy"] {
                vars.push((name, self.http_proxy.as_str()));
            }
        }
        if !self.https_proxy.is_empty() {
            for name in ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "npm_config_https_proxy"] {
                vars.push((name, self.https_proxy.as_str()));
            }
        }
        for name in ["NO_PROXY", "no_proxy"] {
            vars.push((name, self.no_proxy.as_str()));
        }
        vars
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStatus {
    pub active: bool,
    pub source: String,
    pub pac_url: Option<String>,
    pub http_proxy: Option<String>,
    pub https_proxy: Option<String>,
    pub bypass: Option<String>,
    /// Indirizzo del proxy locale, senza il codice di accesso
    pub relay: Option<String>,
    pub has_password: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyTestResult {
    pub ok: bool,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Upstream {
    pub host: String,
    pub port: u16,
    /// Credenziali scritte nell'URL (`http://utente:password@proxy`)
    pub credentials: Option<(String, String)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Hop {
    Direct,
    Proxy(Upstream),
}

/// Esito delle credenziali esplicite: dopo un rifiuto non si riprova, per non bloccare l'account.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CredentialState {
    Unknown,
    Accepted,
    Rejected,
}

type PasswordLoader = Arc<dyn Fn() -> Option<String> + Send + Sync>;
type RouteCache = HashMap<(bool, String, u16), (Instant, Vec<Hop>)>;

struct Inner {
    settings: Mutex<ProxySettings>,
    routes: Mutex<RouteCache>,
    credential_state: tokio::sync::Mutex<CredentialState>,
    relay: tokio::sync::OnceCell<relay::RelayInfo>,
    load_password: PasswordLoader,
}

#[derive(Clone)]
pub struct ProxyManager {
    inner: Arc<Inner>,
}

impl ProxyManager {
    pub fn new(load_password: PasswordLoader) -> Self {
        Self {
            inner: Arc::new(Inner {
                settings: Mutex::new(ProxySettings::default()),
                routes: Mutex::new(HashMap::new()),
                credential_state: tokio::sync::Mutex::new(CredentialState::Unknown),
                relay: tokio::sync::OnceCell::new(),
                load_password,
            }),
        }
    }

    fn settings(&self) -> ProxySettings {
        self.inner.settings.lock().unwrap().clone()
    }

    /// Applica le impostazioni: valgono da subito anche per i terminali già aperti.
    pub async fn configure(&self, settings: ProxySettings) {
        let changed = {
            let mut current = self.inner.settings.lock().unwrap();
            let changed = *current != settings;
            *current = settings;
            changed
        };
        if changed {
            self.reset().await;
        }
    }

    /// Dimentica percorsi ed esito delle credenziali (nuove impostazioni, nuova password o nuova prova).
    pub async fn reset(&self) {
        self.inner.routes.lock().unwrap().clear();
        *self.inner.credential_state.lock().await = CredentialState::Unknown;
    }

    /// Variabili d'ambiente per un nuovo processo, avviando il proxy locale se serve.
    pub async fn env(&self) -> Result<Option<ProxyEnv>> {
        let settings = self.settings();
        let config = active_config(&settings);
        if !config.is_active() {
            return Ok(None);
        }
        let no_proxy = match config.bypass.as_deref().map(env_bypass) {
            Some(extra) if !extra.is_empty() => format!("{LOCAL_BYPASS},{extra}"),
            _ => LOCAL_BYPASS.to_string(),
        };
        if !needs_relay(&settings, &config) {
            return Ok(Some(ProxyEnv {
                http_proxy: config.http.unwrap_or_default(),
                https_proxy: config.https.unwrap_or_default(),
                no_proxy,
            }));
        }
        let relay = self.start_relay().await?;
        let url = format!("http://{}:{}@127.0.0.1:{}", relay::USER, relay.token, relay.port);
        Ok(Some(ProxyEnv { http_proxy: url.clone(), https_proxy: url, no_proxy }))
    }

    async fn start_relay(&self) -> Result<&relay::RelayInfo> {
        self.inner
            .relay
            .get_or_try_init(|| relay::start(self.clone()))
            .await
    }

    pub fn status(&self) -> ProxyStatus {
        let settings = self.settings();
        let config = active_config(&settings);
        let relay = (config.is_active() && needs_relay(&settings, &config))
            .then(|| self.inner.relay.get())
            .flatten()
            .map(|info| format!("127.0.0.1:{}", info.port));
        ProxyStatus {
            active: config.is_active(),
            source: config.source,
            pac_url: config.pac_url,
            http_proxy: config.http.as_deref().map(hide_credentials),
            https_proxy: config.https.as_deref().map(hide_credentials),
            bypass: config.bypass,
            relay,
            has_password: (self.inner.load_password)().is_some(),
        }
    }

    /// Apre (e chiude) un collegamento verso `url` con le stesse regole usate per i terminali.
    pub async fn test(&self, url: &str) -> ProxyTestResult {
        self.reset().await;
        let outcome = async {
            let (secure, host, port) = parse_target_url(url)?;
            relay::open_tunnel(self, secure, &host, port).await.map(|tunnel| tunnel.description)
        }
        .await;
        match outcome {
            Ok(message) => ProxyTestResult { ok: true, message },
            Err(error) => ProxyTestResult { ok: false, message: format!("{error:#}") },
        }
    }

    /// Percorsi da provare, in ordine, per raggiungere una destinazione.
    async fn route(&self, secure: bool, host: &str, port: u16) -> Result<Vec<Hop>> {
        let key = (secure, host.to_ascii_lowercase(), port);
        if let Some((when, hops)) = self.inner.routes.lock().unwrap().get(&key) {
            if when.elapsed() < ROUTE_TTL {
                return Ok(hops.clone());
            }
        }
        let settings = self.settings();
        let target = key.clone();
        let hops = tokio::task::spawn_blocking(move || {
            let config = active_config(&settings);
            resolve(&config, target.0, &target.1, target.2, settings.mode == ProxyMode::Manual)
        })
        .await??;
        let mut routes = self.inner.routes.lock().unwrap();
        routes.retain(|_, (when, _)| when.elapsed() < ROUTE_TTL);
        routes.insert(key, (Instant::now(), hops.clone()));
        Ok(hops)
    }
}

fn active_config(settings: &ProxySettings) -> SystemConfig {
    match settings.mode {
        ProxyMode::None => SystemConfig::none("Connessione diretta"),
        ProxyMode::System => system::detect(),
        ProxyMode::Manual => {
            let pick = |first: &str, second: &str| {
                [first, second]
                    .iter()
                    .map(|value| value.trim())
                    .find(|value| !value.is_empty())
                    .map(system::normalize_proxy_url)
            };
            SystemConfig {
                source: "Proxy manuale".to_string(),
                pac_url: None,
                http: pick(&settings.http_proxy, &settings.https_proxy),
                https: pick(&settings.https_proxy, &settings.http_proxy),
                bypass: Some(settings.no_proxy.trim().to_string()).filter(|v| !v.is_empty()),
            }
        }
    }
}

/// Il proxy locale non serve se non c'è nulla da risolvere né autenticare, e non sa parlare con
/// proxy `https://` o `socks://`: in questi casi l'indirizzo passa così com'è.
fn needs_relay(settings: &ProxySettings, config: &SystemConfig) -> bool {
    if config.pac_url.is_some() {
        return true;
    }
    let supported = [&config.http, &config.https]
        .into_iter()
        .flatten()
        .all(|url| parse_upstream(url).is_ok());
    let url_credentials = [&config.http, &config.https]
        .into_iter()
        .flatten()
        .any(|url| parse_upstream(url).is_ok_and(|up| up.credentials.is_some()));
    supported && (settings.auth != AuthMode::None || url_credentials)
}

fn resolve(
    config: &SystemConfig,
    secure: bool,
    host: &str,
    port: u16,
    suffix_bypass: bool,
) -> Result<Vec<Hop>> {
    if let Some(ref pac_url) = config.pac_url {
        match system::proxies_from_script(pac_url, secure, host, port) {
            Ok(proxies) if proxies.is_empty() => return Ok(vec![Hop::Direct]),
            Ok(proxies) => {
                return proxies.iter().map(|p| parse_upstream(p).map(Hop::Proxy)).collect()
            }
            // Come i browser: se lo script non è leggibile valgono le altre impostazioni
            Err(error) if config.http.is_none() && config.https.is_none() => {
                return Err(error.context("Script di configurazione proxy non utilizzabile"))
            }
            Err(_) => {}
        }
    }
    let server = if secure { &config.https } else { &config.http };
    let bypassed = config
        .bypass
        .as_deref()
        .is_some_and(|list| matches_bypass(list, host, port, suffix_bypass));
    match server {
        Some(url) if !bypassed => Ok(vec![Hop::Proxy(parse_upstream(url)?)]),
        _ => Ok(vec![Hop::Direct]),
    }
}

fn parse_upstream(url: &str) -> Result<Upstream> {
    let url = url.trim();
    let rest = match url.split_once("://") {
        Some((scheme, rest)) if scheme.eq_ignore_ascii_case("http") => rest,
        Some((scheme, _)) => return Err(anyhow!("Tipo di proxy non supportato: {scheme}")),
        None => url,
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let (userinfo, address) = match authority.rsplit_once('@') {
        Some((userinfo, address)) => (Some(userinfo), address),
        None => (None, authority),
    };
    let (host, port) = split_host_port(address, 80)?;
    let credentials = userinfo.map(|info| {
        let (user, password) = info.split_once(':').unwrap_or((info, ""));
        (percent_decode(user), percent_decode(password))
    });
    Ok(Upstream { host, port, credentials })
}

fn hide_credentials(url: &str) -> String {
    match parse_upstream(url) {
        Ok(up) if up.credentials.is_some() => format!("http://***@{}:{}", up.host, up.port),
        _ => url.to_string(),
    }
}

/// Destinazione di un URL `http(s)://host[:porta]/...`: (https, host, porta).
fn parse_target_url(url: &str) -> Result<(bool, String, u16)> {
    let url = url.trim();
    let (scheme, rest) = url.split_once("://").unwrap_or(("https", url));
    let secure = match scheme.to_ascii_lowercase().as_str() {
        "https" => true,
        "http" => false,
        other => return Err(anyhow!("Protocollo non supportato: {other}")),
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let address = authority.rsplit_once('@').map_or(authority, |(_, address)| address);
    let (host, port) = split_host_port(address, if secure { 443 } else { 80 })?;
    Ok((secure, host, port))
}

fn split_host_port(address: &str, default_port: u16) -> Result<(String, u16)> {
    let invalid = || anyhow!("Indirizzo non valido: {address}");
    let (host, port) = if let Some(rest) = address.strip_prefix('[') {
        let (host, tail) = rest.split_once(']').ok_or_else(invalid)?;
        (host, tail.strip_prefix(':'))
    } else {
        match address.rsplit_once(':') {
            Some((host, _)) if host.contains(':') => (address, None),
            Some((host, port)) => (host, Some(port)),
            None => (address, None),
        }
    };
    if host.is_empty() || host.contains(|c: char| c.is_whitespace() || c.is_control()) {
        return Err(invalid());
    }
    let port = match port {
        Some(port) if !port.is_empty() => port.parse().map_err(|_| invalid())?,
        _ => default_port,
    };
    Ok((host.to_string(), port))
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = bytes
            .get(i + 1..i + 3)
            .filter(|_| bytes[i] == b'%')
            .and_then(|pair| std::str::from_utf8(pair).ok())
            .and_then(|pair| u8::from_str_radix(pair, 16).ok());
        out.push(hex.unwrap_or(bytes[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn bypass_items(list: &str) -> impl Iterator<Item = &str> {
    list.split([';', ',', ' ']).map(str::trim).filter(|item| !item.is_empty())
}

/// Eccezioni in formato NO_PROXY: `<local>` non ha equivalente e `*.dominio` diventa `.dominio`.
fn env_bypass(list: &str) -> String {
    bypass_items(list)
        .filter(|item| !item.eq_ignore_ascii_case("<local>") && *item != "<-loopback>")
        .map(|item| item.strip_prefix('*').filter(|rest| rest.starts_with('.')).unwrap_or(item))
        .collect::<Vec<_>>()
        .join(",")
}

/// `suffix`: come in NO_PROXY, `dominio` vale anche per i suoi sottodomini.
fn matches_bypass(list: &str, host: &str, port: u16, suffix: bool) -> bool {
    let host = host.to_ascii_lowercase();
    bypass_items(list).any(|item| {
        let mut item = item.to_ascii_lowercase();
        if item == "<local>" {
            return !host.contains(['.', ':']);
        }
        if let Some((_, rest)) = item.split_once("://") {
            item = rest.to_string();
        }
        if let Some((name, item_port)) = item.rsplit_once(':') {
            if let (false, Ok(item_port)) = (name.contains(':'), item_port.parse::<u16>()) {
                if item_port != port {
                    return false;
                }
                item = name.to_string();
            }
        }
        if let Some(domain) = item.strip_prefix('.') {
            return host == domain || host.ends_with(&item);
        }
        wildcard_match(&item, &host) || (suffix && host.ends_with(&format!(".{item}")))
    })
}

fn wildcard_match(pattern: &str, text: &str) -> bool {
    let mut parts = pattern.split('*');
    let first = parts.next().unwrap_or_default();
    let Some(mut rest) = text.strip_prefix(first) else { return false };
    let parts: Vec<&str> = parts.collect();
    let Some((last, middle)) = parts.split_last() else { return rest.is_empty() };
    for part in middle {
        let Some(at) = rest.find(part) else { return false };
        rest = &rest[at + part.len()..];
    }
    rest.ends_with(last)
}

#[cfg(test)]
mod tests;
