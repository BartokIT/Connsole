//! Prove su Windows con un proxy che verifica davvero NTLM/Negotiate (lato server di SSPI).

use super::super::{resolve, system::SystemConfig, AuthMode, ProxyManager, ProxyMode, ProxySettings};
use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use windows_sys::Win32::Foundation::{SEC_E_OK, SEC_I_CONTINUE_NEEDED};
use windows_sys::Win32::Security::Authentication::Identity::*;
use windows_sys::Win32::Security::Credentials::SecHandle;

/// Lato server dello scambio: restituisce il token da rimandare, o `None` quando l'accesso è valido.
struct Acceptor {
    credentials: SecHandle,
    context: Option<SecHandle>,
}

impl Acceptor {
    fn new(package: &str) -> Self {
        let package: Vec<u16> = package.encode_utf16().chain([0]).collect();
        let mut credentials = SecHandle { dwLower: 0, dwUpper: 0 };
        let mut expiry = 0;
        let status = unsafe {
            AcquireCredentialsHandleW(
                std::ptr::null(), package.as_ptr(), SECPKG_CRED_INBOUND, std::ptr::null(),
                std::ptr::null(), None, std::ptr::null(), &mut credentials, &mut expiry,
            )
        };
        assert_eq!(status, SEC_E_OK);
        Self { credentials, context: None }
    }

    fn accept(&mut self, input: &[u8]) -> Result<Option<Vec<u8>>> {
        let buffer = |data: *mut u8, len: usize| SecBuffer {
            cbBuffer: len as u32, BufferType: SECBUFFER_TOKEN, pvBuffer: data.cast(),
        };
        let mut output = vec![0u8; 16384];
        let mut incoming = buffer(input.as_ptr().cast_mut(), input.len());
        let mut outgoing = buffer(output.as_mut_ptr(), output.len());
        let in_desc = SecBufferDesc { ulVersion: SECBUFFER_VERSION, cBuffers: 1, pBuffers: &mut incoming };
        let mut out_desc = SecBufferDesc { ulVersion: SECBUFFER_VERSION, cBuffers: 1, pBuffers: &mut outgoing };
        let mut next = SecHandle { dwLower: 0, dwUpper: 0 };
        let (mut attributes, mut expiry) = (0, 0);
        let current = self.context.as_ref().map_or(std::ptr::null(), std::ptr::from_ref);
        let status = unsafe {
            AcceptSecurityContext(
                &self.credentials, current, &in_desc, 0, SECURITY_NATIVE_DREP, &mut next,
                &mut out_desc, &mut attributes, &mut expiry,
            )
        };
        self.context = Some(next);
        output.truncate(outgoing.cbBuffer as usize);
        match status {
            SEC_E_OK => Ok(None),
            SEC_I_CONTINUE_NEEDED => Ok(Some(output)),
            other => bail!("rifiutato 0x{:08X}", other as u32),
        }
    }
}

/// Campo di testo del messaggio NTLM finale (28 = dominio, 36 = utente).
fn ntlm_field(message: &[u8], at: usize) -> String {
    let len = u16::from_le_bytes([message[at], message[at + 1]]) as usize;
    let from = u32::from_le_bytes(message[at + 4..at + 8].try_into().unwrap()) as usize;
    let units: Vec<u16> =
        message[from..from + len].chunks(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect();
    String::from_utf16_lossy(&units)
}

struct TestProxy {
    port: u16,
    accepted: Arc<AtomicUsize>,
    names: Arc<Mutex<Vec<String>>>,
}

/// `verify = false`: legge l'utente dal messaggio finale e rifiuta, senza tentare l'accesso.
async fn test_proxy(package: &'static str, verify: bool) -> TestProxy {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let (accepted, names) = (Arc::new(AtomicUsize::new(0)), Arc::new(Mutex::new(Vec::new())));
    let proxy = TestProxy { port, accepted: accepted.clone(), names: names.clone() };
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let (accepted, names) = (accepted.clone(), names.clone());
            tokio::spawn(async move {
                let mut conn = Conn::new(stream);
                let mut acceptor = Acceptor::new(package);
                while let Ok(head) = conn.read_head().await {
                    let mut body = Vec::new();
                    conn.copy_body(head.request_body().unwrap(), &mut Sink::Memory(&mut body)).await.unwrap();
                    let token = head.all("Proxy-Authorization").next().map(|value| {
                        STANDARD.decode(value.strip_prefix(package).unwrap().trim()).unwrap()
                    });
                    let outcome = match token {
                        None => Ok(Some(Vec::new())),
                        Some(token) if !verify && token.get(8) == Some(&3) => {
                            names.lock().unwrap().push(format!("{}\\{}", ntlm_field(&token, 28), ntlm_field(&token, 36)));
                            Err(anyhow!("rifiutato"))
                        }
                        Some(token) => acceptor.accept(&token),
                    };
                    let reply = match outcome {
                        Ok(None) => {
                            accepted.fetch_add(1, Ordering::SeqCst);
                            if head.first.starts_with("CONNECT") {
                                conn.stream.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await.unwrap();
                                let mut data = [0; 64];
                                let n = conn.stream.read(&mut data).await.unwrap();
                                conn.stream.write_all(&data[..n]).await.unwrap();
                                return;
                            }
                            format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}", body.len(), String::from_utf8_lossy(&body))
                        }
                        Ok(Some(token)) => format!(
                            "HTTP/1.1 407 No\r\nProxy-Authenticate: {}\r\nContent-Length: 2\r\n\r\nno",
                            format!("{package} {}", STANDARD.encode(token)).trim()
                        ),
                        Err(_) => format!("HTTP/1.1 407 No\r\nProxy-Authenticate: {package}\r\nContent-Length: 0\r\n\r\n"),
                    };
                    conn.stream.write_all(reply.as_bytes()).await.unwrap();
                }
            });
        }
    });
    proxy
}

async fn manager(port: u16, auth: AuthMode) -> ProxyManager {
    let manager = ProxyManager::new(Arc::new(|| Some("segreta".to_string())));
    let settings = ProxySettings {
        mode: ProxyMode::Manual,
        http_proxy: format!("127.0.0.1:{port}"),
        auth,
        username: "DOM\\mario".to_string(),
        ..Default::default()
    };
    manager.configure(settings).await;
    manager
}

async fn send(manager: &ProxyManager, request: &str) -> String {
    let relay = manager.start_relay().await.unwrap();
    let access = STANDARD.encode(format!("{USER}:{}", relay.token));
    let mut stream = TcpStream::connect(("127.0.0.1", relay.port)).await.unwrap();
    let request = request.replacen("\r\n", &format!("\r\nProxy-Authorization: Basic {access}\r\n"), 1);
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut out = Vec::new();
    timeout(Duration::from_secs(20), stream.read_to_end(&mut out)).await.unwrap().unwrap();
    String::from_utf8_lossy(&out).into_owned()
}

async fn signs_in_as_current_user(package: &'static str) {
    let proxy = test_proxy(package, true).await;
    let manager = manager(proxy.port, AuthMode::Windows).await;
    let tunnel = send(&manager, "CONNECT a.it:443 HTTP/1.1\r\n\r\nPING").await;
    assert!(tunnel.starts_with("HTTP/1.1 200") && tunnel.ends_with("PING"), "{tunnel}");
    let post = send(&manager, "POST http://a.it/ HTTP/1.1\r\nHost: a.it\r\nContent-Length: 4\r\n\r\nciao").await;
    assert!(post.starts_with("HTTP/1.1 200") && post.ends_with("\r\n\r\nciao"), "{post}");
    let result = manager.test("https://a.it").await;
    assert!(result.ok && result.message.ends_with(&format!("autenticazione {package}")), "{}", result.message);
    assert_eq!(proxy.accepted.load(Ordering::SeqCst), 3);
}

#[tokio::test]
async fn ntlm_with_windows_login() {
    signs_in_as_current_user("NTLM").await;
}

#[tokio::test]
async fn negotiate_with_windows_login() {
    signs_in_as_current_user("Negotiate").await;
}

#[tokio::test]
async fn ntlm_with_user_and_password_is_not_retried_after_refusal() {
    let proxy = test_proxy("NTLM", false).await;
    let manager = manager(proxy.port, AuthMode::Credentials).await;
    let request = "CONNECT a.it:443 HTTP/1.1\r\n\r\n";
    let replies = [send(&manager, request).await, send(&manager, request).await];
    assert!(replies.iter().all(|reply| reply.contains("rifiuta utente o password")), "{replies:?}");
    assert_eq!(*proxy.names.lock().unwrap(), ["DOM\\mario"]);
}

#[tokio::test]
async fn follows_the_configuration_script() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let pac_url = format!("http://127.0.0.1:{}/proxy.pac", listener.local_addr().unwrap().port());
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            tokio::spawn(async move {
                let mut conn = Conn::new(stream);
                let _ = conn.read_head().await;
                let script = "function FindProxyForURL(url, host) {\n\
                    if (dnsDomainIs(host, '.interno.test')) return 'DIRECT';\n\
                    if (url.substring(0, 5) == 'http:') return 'PROXY web.test:3128';\n\
                    return 'PROXY a.test:8080; PROXY b.test:8081';\n}";
                let reply = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/x-ns-proxy-autoconfig\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{script}",
                    script.len()
                );
                let _ = conn.stream.write_all(reply.as_bytes()).await;
            });
        }
    });
    let config = SystemConfig { pac_url: Some(pac_url), ..SystemConfig::none("") };
    let hops = move |secure: bool, host: &'static str, port: u16| {
        let config = config.clone();
        async move {
            let run = move || resolve(&config, secure, host, port, false);
            let hops = tokio::task::spawn_blocking(run).await.unwrap().unwrap();
            hops.into_iter()
                .map(|hop| match hop {
                    Hop::Direct => "diretto".to_string(),
                    Hop::Proxy(up) => format!("{}:{}", up.host, up.port),
                })
                .collect::<Vec<_>>()
        }
    };
    assert_eq!(hops(true, "registry.npmjs.org", 443).await, ["a.test:8080", "b.test:8081"]);
    assert_eq!(hops(false, "example.com", 80).await, ["web.test:3128"]);
    assert_eq!(hops(true, "git.interno.test", 8443).await, ["diretto"]);

    let broken = SystemConfig { pac_url: Some("http://127.0.0.1:1/x.pac".into()), ..SystemConfig::none("") };
    let run = move || resolve(&broken, true, "example.com", 443, false);
    let error = tokio::task::spawn_blocking(run).await.unwrap().unwrap_err();
    assert!(format!("{error:#}").contains("Script di configurazione"), "{error:#}");
}
