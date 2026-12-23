//! Server HTTP locale (solo 127.0.0.1) che inoltra le richieste ai proxy aziendali o alla rete.

use super::auth::{challenge_token, usable_schemes, Authenticator, Identity, Scheme};
use super::{split_host_port, AuthMode, CredentialState, Hop, ProxyManager, Upstream};
use anyhow::{anyhow, bail, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::time::Duration;
use tokio::io::{copy_bidirectional, AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::MutexGuard;
use tokio::time::timeout;

pub const USER: &str = "connsole";
const MAX_HEAD: usize = 128 * 1024;
/// Il corpo va conservato per ripetere la richiesta durante l'autenticazione
const MAX_REPLAY_BODY: usize = 64 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const HEAD_TIMEOUT: Duration = Duration::from_secs(300);
const MAX_ROUNDS: usize = 8;

pub struct RelayInfo {
    pub port: u16,
    pub token: String,
}

pub async fn start(manager: ProxyManager) -> Result<RelayInfo> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .context("Impossibile avviare il proxy locale")?;
    let port = listener.local_addr()?.port();
    // Su un server condiviso 127.0.0.1 è raggiungibile da tutti gli utenti: serve un codice
    let token = uuid::Uuid::new_v4().simple().to_string();
    let expected = format!("Basic {}", STANDARD.encode(format!("{USER}:{token}")));
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            };
            let (manager, expected) = (manager.clone(), expected.clone());
            tokio::spawn(async move {
                let _ = serve(&manager, stream, &expected).await;
            });
        }
    });
    Ok(RelayInfo { port, token })
}

/// Connessione con i byte già letti ma non ancora consumati.
struct Conn {
    stream: TcpStream,
    buffer: Vec<u8>,
}

impl Conn {
    fn new(stream: TcpStream) -> Self {
        let _ = stream.set_nodelay(true);
        Self { stream, buffer: Vec::new() }
    }

    async fn fill(&mut self) -> Result<usize> {
        self.buffer.reserve(16 * 1024);
        Ok(self.stream.read_buf(&mut self.buffer).await?)
    }

    /// Legge fino a `end` compreso.
    async fn read_until(&mut self, end: &[u8]) -> Result<Vec<u8>> {
        let mut from = 0;
        loop {
            if let Some(at) = self.buffer[from..].windows(end.len()).position(|w| w == end) {
                return Ok(self.buffer.drain(..from + at + end.len()).collect());
            }
            if self.buffer.len() > MAX_HEAD {
                bail!("Intestazione troppo grande");
            }
            from = self.buffer.len().saturating_sub(end.len() - 1);
            if self.fill().await? == 0 {
                bail!("Connessione chiusa");
            }
        }
    }

    async fn read_head(&mut self) -> Result<Head> {
        let bytes = timeout(HEAD_TIMEOUT, self.read_until(b"\r\n\r\n"))
            .await
            .map_err(|_| anyhow!("Tempo scaduto"))??;
        Head::parse(&bytes)
    }

    /// Risposta finale, ignorando quelle intermedie (1xx).
    async fn read_response(&mut self) -> Result<Head> {
        loop {
            let head = self.read_head().await?;
            if !(100..200).contains(&head.status()?) {
                return Ok(head);
            }
        }
    }

    /// Trasferisce un corpo, così com'è, verso `sink`.
    async fn copy_body(&mut self, body: Body, sink: &mut Sink<'_>) -> Result<()> {
        match body {
            Body::Empty => Ok(()),
            Body::Length(length) => self.copy_exact(length, sink).await,
            Body::UntilClose => loop {
                if !self.buffer.is_empty() {
                    sink.write(&self.buffer).await?;
                    self.buffer.clear();
                }
                if self.fill().await? == 0 {
                    return Ok(());
                }
            },
            Body::Chunked => loop {
                let line = self.read_until(b"\r\n").await?;
                sink.write(&line).await?;
                let text = String::from_utf8_lossy(&line);
                let size = text.split(';').next().unwrap_or_default().trim();
                let size = u64::from_str_radix(size, 16).map_err(|_| anyhow!("Blocco non valido"))?;
                if size > 0 {
                    let with_newline = size.checked_add(2).ok_or_else(|| anyhow!("Blocco non valido"))?;
                    self.copy_exact(with_newline, sink).await?;
                    continue;
                }
                loop {
                    let trailer = self.read_until(b"\r\n").await?;
                    sink.write(&trailer).await?;
                    if trailer == b"\r\n" {
                        return Ok(());
                    }
                }
            },
        }
    }

    async fn copy_exact(&mut self, mut remaining: u64, sink: &mut Sink<'_>) -> Result<()> {
        while remaining > 0 {
            if self.buffer.is_empty() && self.fill().await? == 0 {
                bail!("Connessione chiusa prima della fine dei dati");
            }
            let take = remaining.min(self.buffer.len() as u64) as usize;
            sink.write(&self.buffer[..take]).await?;
            self.buffer.drain(..take);
            remaining -= take as u64;
        }
        Ok(())
    }
}

enum Sink<'a> {
    Stream(&'a mut TcpStream),
    Memory(&'a mut Vec<u8>),
    Discard,
}

impl Sink<'_> {
    async fn write(&mut self, data: &[u8]) -> Result<()> {
        match self {
            Sink::Stream(stream) => stream.write_all(data).await?,
            Sink::Memory(memory) => {
                if memory.len() + data.len() > MAX_REPLAY_BODY {
                    bail!("Richiesta troppo grande per il proxy con autenticazione (massimo 64 MB)");
                }
                memory.extend_from_slice(data);
            }
            Sink::Discard => {}
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Body {
    Empty,
    Length(u64),
    Chunked,
    UntilClose,
}

/// Intestazione HTTP; i byte sono trattati come Latin-1 per restituirli identici.
#[derive(Debug, Clone)]
struct Head {
    first: String,
    headers: Vec<(String, String)>,
}

impl Head {
    fn parse(bytes: &[u8]) -> Result<Self> {
        let text: String = bytes.iter().map(|byte| *byte as char).collect();
        let mut lines = text.trim_start_matches("\r\n").split("\r\n");
        let first = lines.next().unwrap_or_default().to_string();
        let headers = lines
            .filter(|line| !line.is_empty())
            .map(|line| {
                let (name, value) = line.split_once(':').ok_or_else(|| anyhow!("Intestazione non valida"))?;
                if name.is_empty() || name.contains(|c: char| c.is_whitespace()) {
                    bail!("Intestazione non valida");
                }
                Ok((name.to_string(), value.trim().to_string()))
            })
            .collect::<Result<_>>()?;
        Ok(Self { first, headers })
    }

    fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a str> {
        self.headers
            .iter()
            .filter(move |(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }

    fn has_token(&self, name: &str, token: &str) -> bool {
        self.all(name).flat_map(|value| value.split(',')).any(|item| item.trim().eq_ignore_ascii_case(token))
    }

    fn status(&self) -> Result<u16> {
        self.first
            .split(' ')
            .nth(1)
            .and_then(|code| code.parse().ok())
            .ok_or_else(|| anyhow!("Risposta non valida dal server"))
    }

    fn declared_body(&self) -> Result<Option<Body>> {
        if self.has_token("Transfer-Encoding", "chunked") {
            return Ok(Some(Body::Chunked));
        }
        let mut lengths = self.all("Content-Length").map(str::parse::<u64>);
        let Some(first) = lengths.next() else { return Ok(None) };
        let first = first.map_err(|_| anyhow!("Content-Length non valido"))?;
        if lengths.any(|other| other != Ok(first)) {
            bail!("Content-Length non valido");
        }
        Ok(Some(Body::Length(first)))
    }

    fn request_body(&self) -> Result<Body> {
        Ok(self.declared_body()?.unwrap_or(Body::Empty))
    }

    fn response_body(&self, method: &str) -> Result<Body> {
        let status = self.status()?;
        let tunnel = method == "CONNECT" && (200..300).contains(&status);
        if method == "HEAD" || tunnel || matches!(status, 204 | 304) {
            return Ok(Body::Empty);
        }
        Ok(self.declared_body()?.unwrap_or(Body::UntilClose))
    }

    /// La connessione può servire un'altra richiesta.
    fn keeps_alive(&self) -> bool {
        let closes = self.has_token("Connection", "close") || self.has_token("Proxy-Connection", "close");
        let keeps = self.has_token("Connection", "keep-alive")
            || self.has_token("Proxy-Connection", "keep-alive");
        !closes && (keeps || !self.first.starts_with("HTTP/1.0"))
    }

    /// Rimuove le intestazioni valide solo per il singolo collegamento.
    fn strip_hop_headers(&mut self) {
        let named: Vec<String> = self
            .all("Connection")
            .flat_map(|value| value.split(','))
            .map(|name| name.trim().to_ascii_lowercase())
            .collect();
        self.headers.retain(|(name, _)| {
            let name = name.to_ascii_lowercase();
            let fixed = [
                "connection", "proxy-connection", "keep-alive", "proxy-authorization",
                "proxy-authenticate", "proxy-support", "upgrade", "expect",
            ];
            !fixed.contains(&name.as_str())
                && (!named.contains(&name) || matches!(name.as_str(), "transfer-encoding" | "content-length"))
        });
    }

    fn to_bytes(&self, extra: &[(&str, &str)]) -> Vec<u8> {
        let mut text = format!("{}\r\n", self.first);
        for (name, value) in &self.headers {
            text.push_str(&format!("{name}: {value}\r\n"));
        }
        for (name, value) in extra {
            text.push_str(&format!("{name}: {value}\r\n"));
        }
        text.push_str("\r\n");
        text.chars().map(|c| c as u8).collect()
    }
}

async fn serve(manager: &ProxyManager, stream: TcpStream, expected: &str) -> Result<()> {
    let mut client = Conn::new(stream);
    let head = client.read_head().await?;
    if !head.all("Proxy-Authorization").any(|value| value == expected) {
        let challenge = [("Proxy-Authenticate", "Basic realm=\"Connsole\"")];
        return reply(&mut client, 407, "Proxy Authentication Required", &challenge, "").await;
    }
    let result = match head.first.split(' ').collect::<Vec<_>>()[..] {
        ["CONNECT", target, _] => {
            let target = split_host_port(target, 443);
            match target {
                Ok((host, port)) => serve_tunnel(manager, &mut client, &host, port).await,
                Err(error) => Err(Failure::Before(error)),
            }
        }
        [method, target, _] => serve_request(manager, &mut client, &head, method, target).await,
        _ => Err(Failure::Before(anyhow!("Richiesta non valida"))),
    };
    match result {
        Err(Failure::Before(error)) => {
            let message = format!("Connsole: {error:#}");
            reply(&mut client, 502, &ascii(&message), &[], &message).await
        }
        Err(Failure::During(error)) => Err(error),
        Ok(()) => Ok(()),
    }
}

enum Failure {
    /// Il client non ha ancora ricevuto nulla: si può spiegare il problema
    Before(anyhow::Error),
    During(anyhow::Error),
}

/// La riga di stato è ASCII: curl e npm la mostrano nei loro errori.
fn ascii(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            'à' => 'a',
            'è' | 'é' | 'È' => 'e',
            'ì' => 'i',
            'ò' => 'o',
            'ù' => 'u',
            c if c.is_ascii() && !c.is_ascii_control() => c,
            _ => ' ',
        })
        .collect()
}

async fn reply(client: &mut Conn, status: u16, reason: &str, headers: &[(&str, &str)], body: &str) -> Result<()> {
    let mut text = format!("HTTP/1.1 {status} {reason}\r\n");
    for (name, value) in headers {
        text.push_str(&format!("{name}: {value}\r\n"));
    }
    text.push_str(&format!(
        "Content-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    ));
    client.stream.write_all(text.as_bytes()).await?;
    client.stream.shutdown().await?;
    // Chiudere con dati non letti farebbe scartare la risposta al client
    let mut sink = [0u8; 8192];
    let _ = timeout(Duration::from_secs(2), async {
        while matches!(client.stream.read(&mut sink).await, Ok(n) if n > 0) {}
    })
    .await;
    Ok(())
}

pub struct Tunnel {
    conn: Conn,
    pub description: String,
}

/// Collegamento TCP verso la destinazione, diretto o attraverso il proxy scelto.
pub async fn open_tunnel(manager: &ProxyManager, secure: bool, host: &str, port: u16) -> Result<Tunnel> {
    let address = if host.contains(':') { format!("[{host}]:{port}") } else { format!("{host}:{port}") };
    let request = Head {
        first: format!("CONNECT {address} HTTP/1.1"),
        headers: vec![("Host".to_string(), address.clone())],
    };
    let mut last_error = None;
    for hop in manager.route(secure, host, port).await? {
        let upstream = match hop {
            Hop::Direct => match connect(host, port).await {
                Ok(stream) => {
                    let description = "Collegamento diretto, senza proxy".to_string();
                    return Ok(Tunnel { conn: Conn::new(stream), description });
                }
                Err(error) => {
                    last_error = Some(error);
                    continue;
                }
            },
            Hop::Proxy(upstream) => upstream,
        };
        let stream = match connect(&upstream.host, upstream.port).await {
            Ok(stream) => stream,
            Err(error) => {
                last_error = Some(error);
                continue;
            }
        };
        let exchange = exchange(manager, &upstream, stream, "CONNECT", &request, &[]).await?;
        let status = exchange.response.status()?;
        if !(200..300).contains(&status) {
            bail!("Il proxy {}:{} rifiuta {address}: {}", upstream.host, upstream.port, &exchange.response.first);
        }
        let access = exchange.scheme.map_or("senza autenticazione".to_string(), |scheme| {
            format!("autenticazione {}", scheme.name())
        });
        let description = format!("Tramite {}:{}, {access}", upstream.host, upstream.port);
        return Ok(Tunnel { conn: exchange.conn, description });
    }
    Err(last_error.unwrap_or_else(|| anyhow!("Nessun percorso verso {address}")))
}

async fn serve_tunnel(manager: &ProxyManager, client: &mut Conn, host: &str, port: u16) -> Result<(), Failure> {
    // HTTPS è il caso normale; per la porta 80 vale la regola http dello script
    let mut tunnel = open_tunnel(manager, port != 80, host, port).await.map_err(Failure::Before)?;
    let run = async {
        client.stream.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n").await?;
        client.stream.write_all(&tunnel.conn.buffer).await?;
        tunnel.conn.stream.write_all(&client.buffer).await?;
        copy_bidirectional(&mut client.stream, &mut tunnel.conn.stream).await?;
        Ok(())
    };
    run.await.map_err(Failure::During)
}

async fn serve_request(
    manager: &ProxyManager,
    client: &mut Conn,
    head: &Head,
    method: &str,
    target: &str,
) -> Result<(), Failure> {
    let (host, port, path) = parse_absolute(target).map_err(Failure::Before)?;
    let body = head.request_body().map_err(Failure::Before)?;
    let hops = manager.route(false, &host, port).await.map_err(Failure::Before)?;
    let expects = head.has_token("Expect", "100-continue");
    let mut request = head.clone();
    request.strip_hop_headers();

    let mut last_error = anyhow!("Nessun percorso verso {host}");
    for hop in hops {
        let (address, upstream) = match hop {
            Hop::Direct => ((host.clone(), port), None),
            Hop::Proxy(upstream) => ((upstream.host.clone(), upstream.port), Some(upstream)),
        };
        let stream = match connect(&address.0, address.1).await {
            Ok(stream) => stream,
            Err(error) => {
                last_error = error;
                continue;
            }
        };
        if expects && body != Body::Empty {
            let proceed = client.stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await;
            proceed.map_err(|error| Failure::During(error.into()))?;
        }
        let (mut server, mut response) = if let Some(upstream) = upstream {
            let mut data = Vec::new();
            client.copy_body(body, &mut Sink::Memory(&mut data)).await.map_err(Failure::Before)?;
            let exchange = exchange(manager, &upstream, stream, method, &request, &data)
                .await
                .map_err(Failure::Before)?;
            (exchange.conn, exchange.response)
        } else {
            let mut server = Conn::new(stream);
            request.first = format!("{method} {path} HTTP/1.1");
            let bytes = request.to_bytes(&[("Connection", "close")]);
            let sent = async {
                server.stream.write_all(&bytes).await?;
                client.copy_body(body, &mut Sink::Stream(&mut server.stream)).await
            };
            // Il server può rispondere (es. 413) senza leggere tutto: conta la sua risposta
            let sent = sent.await;
            let response = match server.read_response().await {
                Ok(response) => response,
                Err(error) => return Err(Failure::Before(sent.err().unwrap_or(error))),
            };
            (server, response)
        };
        let run = async {
            let body = response.response_body(method)?;
            response.strip_hop_headers();
            client.stream.write_all(&response.to_bytes(&[("Connection", "close")])).await?;
            server.copy_body(body, &mut Sink::Stream(&mut client.stream)).await?;
            client.stream.shutdown().await?;
            Ok(())
        };
        return run.await.map_err(Failure::During);
    }
    Err(Failure::Before(last_error))
}

/// `http://host[:porta]/percorso` → (host, porta, /percorso)
fn parse_absolute(target: &str) -> Result<(String, u16, String)> {
    let rest = target
        .get(..7)
        .filter(|scheme| scheme.eq_ignore_ascii_case("http://"))
        .map(|_| &target[7..])
        .ok_or_else(|| anyhow!("Richiesta non valida per un proxy"))?;
    let end = rest.find(['/', '?']).unwrap_or(rest.len());
    let address = rest[..end].rsplit_once('@').map_or(&rest[..end], |(_, address)| address);
    let (host, port) = split_host_port(address, 80)?;
    let path = &rest[end..];
    let path = if path.starts_with('/') { path.to_string() } else { format!("/{path}") };
    Ok((host, port, path))
}

async fn connect(host: &str, port: u16) -> Result<TcpStream> {
    timeout(CONNECT_TIMEOUT, TcpStream::connect((host, port)))
        .await
        .map_err(|_| anyhow!("{host}:{port} non risponde"))?
        .with_context(|| format!("Impossibile collegarsi a {host}:{port}"))
}

struct Exchange {
    conn: Conn,
    response: Head,
    scheme: Option<Scheme>,
}

/// Invia una richiesta al proxy aziendale, autenticandosi se risponde 407.
async fn exchange(
    manager: &ProxyManager,
    upstream: &Upstream,
    stream: TcpStream,
    method: &str,
    request: &Head,
    body: &[u8],
) -> Result<Exchange> {
    let name = format!("{}:{}", upstream.host, upstream.port);
    let mut conn = Conn::new(stream);
    let mut auth: Option<Authenticator> = None;
    let mut header: Option<String> = None;
    // Con credenziali esplicite mai verificate si prova una richiesta alla volta: tentativi
    // paralleli con una password errata bloccherebbero l'account
    let mut gate: Option<MutexGuard<'_, CredentialState>> = None;

    for _ in 0..MAX_ROUNDS {
        let mut extra = vec![("Connection", "keep-alive"), ("Proxy-Connection", "keep-alive")];
        if let Some(ref value) = header {
            extra.push(("Proxy-Authorization", value));
        }
        conn.stream.write_all(&request.to_bytes(&extra)).await?;
        conn.stream.write_all(body).await?;
        let response = conn
            .read_response()
            .await
            .with_context(|| format!("Il proxy {name} non ha risposto correttamente"))?;
        if response.status()? != 407 {
            if let Some(ref mut state) = gate {
                **state = CredentialState::Accepted;
            }
            return Ok(Exchange { conn, response, scheme: auth.map(|auth| auth.scheme) });
        }

        let framing = response.response_body(method)?;
        let reusable = framing != Body::UntilClose && response.keeps_alive();
        if reusable {
            conn.copy_body(framing, &mut Sink::Discard).await?;
        }
        let challenges: Vec<&str> = response.all("Proxy-Authenticate").collect();

        if let Some(current) = auth.take() {
            let challenge = challenge_token(&challenges, current.scheme).unwrap_or_default().to_string();
            let rejected = current.finished || challenge.is_empty();
            if rejected {
                if current_identity_is_explicit(manager, upstream) {
                    match gate {
                        Some(ref mut state) => **state = CredentialState::Rejected,
                        None => *manager.inner.credential_state.lock().await = CredentialState::Rejected,
                    }
                    bail!("Il proxy {name} rifiuta utente o password: correggili nelle Impostazioni");
                }
                bail!("Il proxy {name} rifiuta l'accesso Windows ({})", current.scheme.name());
            }
            if !reusable {
                bail!("Il proxy {name} ha chiuso la connessione durante l'autenticazione");
            }
            let (next, value) = step(current, challenge).await;
            header = Some(value?);
            auth = Some(next);
            continue;
        }

        let identity = identity(manager, upstream)?;
        if identity.is_some() {
            let state = manager.inner.credential_state.lock().await;
            match *state {
                CredentialState::Rejected => {
                    bail!("Il proxy {name} rifiuta utente o password: correggili nelle Impostazioni")
                }
                CredentialState::Unknown => gate = Some(state),
                CredentialState::Accepted => {}
            }
        }
        let mut failure = None;
        for scheme in usable_schemes(&challenges, &identity) {
            let candidate = Authenticator::new(scheme, identity.clone(), &upstream.host);
            let (candidate, value) = step(candidate, String::new()).await;
            match value {
                Ok(value) => {
                    header = Some(value);
                    auth = Some(candidate);
                    break;
                }
                Err(error) => failure = Some(error),
            }
        }
        if auth.is_none() {
            let offered: Vec<&str> =
                challenges.iter().filter_map(|value| value.split([' ', ',']).next()).collect();
            return Err(failure.unwrap_or_else(|| {
                let hint = if offered.iter().any(|name| name.eq_ignore_ascii_case("basic")) {
                    "; servono utente e password nelle Impostazioni"
                } else {
                    ""
                };
                anyhow!("Il proxy {name} accetta solo: {}{hint}", offered.join(", "))
            }));
        }
        if !reusable {
            conn = Conn::new(connect(&upstream.host, upstream.port).await?);
        }
    }
    bail!("Autenticazione con il proxy {name} non conclusa")
}

/// SSPI può contattare il controller di dominio: fuori dai thread asincroni.
async fn step(mut auth: Authenticator, challenge: String) -> (Authenticator, Result<String>) {
    tokio::task::spawn_blocking(move || {
        let value = auth.next_header(&challenge);
        (auth, value)
    })
    .await
    .expect("autenticazione interrotta")
}

fn current_identity_is_explicit(manager: &ProxyManager, upstream: &Upstream) -> bool {
    upstream.credentials.is_some() || manager.settings().auth == AuthMode::Credentials
}

fn identity(manager: &ProxyManager, upstream: &Upstream) -> Result<Identity> {
    if upstream.credentials.is_some() {
        return Ok(upstream.credentials.clone());
    }
    let settings = manager.settings();
    match settings.auth {
        AuthMode::Windows => Ok(None),
        AuthMode::None => bail!("Il proxy richiede l'autenticazione: attivala nelle Impostazioni"),
        AuthMode::Credentials => {
            let user = settings.username.trim().to_string();
            let password = (manager.inner.load_password)();
            match password {
                Some(password) if !user.is_empty() => Ok(Some((user, password))),
                _ => bail!("Mancano utente o password del proxy nelle Impostazioni"),
            }
        }
    }
}

#[cfg(test)]
#[path = "relay_tests.rs"]
mod tests;

#[cfg(all(test, windows))]
#[path = "windows_tests.rs"]
mod windows_tests;
