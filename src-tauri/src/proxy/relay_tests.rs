use super::super::{AuthMode, ProxyManager, ProxyMode, ProxySettings};
use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

/// Server finto: per ogni richiesta (intestazione, corpo) restituisce la risposta grezza.
async fn server(handler: impl Fn(&Head, &[u8]) -> String + Send + Sync + 'static) -> u16 {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let handler = Arc::new(handler);
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let handler = handler.clone();
            tokio::spawn(async move {
                let mut conn = Conn::new(stream);
                while let Ok(head) = conn.read_head().await {
                    let mut body = Vec::new();
                    let framing = head.request_body().unwrap();
                    conn.copy_body(framing, &mut Sink::Memory(&mut body)).await.unwrap();
                    let response = handler(&head, &body);
                    conn.stream.write_all(response.as_bytes()).await.unwrap();
                    if response.contains("Connection: close") {
                        break;
                    }
                }
            });
        }
    });
    port
}

fn ok(body: &str) -> String {
    format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len())
}

const NEEDS_BASIC: &str =
    "HTTP/1.1 407 No\r\nProxy-Authenticate: Basic realm=\"x\"\r\nContent-Length: 3\r\n\r\nabc";

async fn manager(proxy_port: u16, auth: AuthMode, no_proxy: &str) -> ProxyManager {
    let manager = ProxyManager::new(Arc::new(|| Some("segreta".to_string())));
    let settings = ProxySettings {
        mode: ProxyMode::Manual,
        http_proxy: format!("http://127.0.0.1:{proxy_port}"),
        no_proxy: no_proxy.to_string(),
        auth,
        username: "mario".to_string(),
        ..Default::default()
    };
    manager.configure(settings).await;
    manager
}

async fn send(manager: &ProxyManager, request: &str) -> String {
    let relay = manager.start_relay().await.unwrap();
    let access = STANDARD.encode(format!("{USER}:{}", relay.token));
    let request = request.replacen("\r\n", &format!("\r\nProxy-Authorization: Basic {access}\r\n"), 1);
    raw(relay.port, &request).await
}

async fn raw(port: u16, request: &str) -> String {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut out = Vec::new();
    timeout(Duration::from_secs(10), stream.read_to_end(&mut out)).await.unwrap().unwrap();
    String::from_utf8(out).unwrap()
}

#[tokio::test]
async fn rejects_clients_without_the_access_code() {
    let manager = manager(1, AuthMode::Windows, "").await;
    let port = manager.start_relay().await.unwrap().port;
    let reply = raw(port, "GET http://a/ HTTP/1.1\r\nHost: a\r\n\r\n").await;
    assert!(reply.starts_with("HTTP/1.1 407"), "{reply}");
}

#[tokio::test]
async fn replays_body_and_authenticates_with_basic() {
    let expected = format!("Basic {}", STANDARD.encode("mario:segreta"));
    let port = server(move |head, body| {
        if head.all("Proxy-Authorization").any(|value| value == expected) {
            ok(&format!("{}|{}", head.first, String::from_utf8_lossy(body)))
        } else {
            NEEDS_BASIC.to_string()
        }
    })
    .await;
    let manager = manager(port, AuthMode::Credentials, "").await;
    let sized = send(&manager, "POST http://a.it/x HTTP/1.1\r\nHost: a.it\r\nContent-Length: 4\r\n\r\nciao").await;
    assert!(sized.ends_with("POST http://a.it/x HTTP/1.1|ciao"), "{sized}");
    let chunked = send(
        &manager,
        "POST http://a.it/x HTTP/1.1\r\nHost: a.it\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nciao\r\n0\r\n\r\n",
    )
    .await;
    assert!(chunked.ends_with("|4\r\nciao\r\n0\r\n\r\n"), "{chunked}");
}

#[tokio::test]
async fn tries_a_wrong_password_only_once() {
    let attempts = Arc::new(AtomicUsize::new(0));
    let counter = attempts.clone();
    let port = server(move |head, _| {
        counter.fetch_add(head.all("Proxy-Authorization").count(), Ordering::SeqCst);
        NEEDS_BASIC.to_string()
    })
    .await;
    let manager = manager(port, AuthMode::Credentials, "").await;
    let request = "CONNECT a.it:443 HTTP/1.1\r\nHost: a.it\r\n\r\n";
    let mut tasks = Vec::new();
    for _ in 0..12 {
        let manager = manager.clone();
        tasks.push(tokio::spawn(async move { send(&manager, request).await }));
    }
    for task in tasks {
        let reply = task.await.unwrap();
        assert!(reply.starts_with("HTTP/1.1 502 Connsole:") && reply.contains("password"), "{reply}");
    }
    assert_eq!(attempts.load(Ordering::SeqCst), 1);
    manager.reset().await;
    send(&manager, request).await;
    assert_eq!(attempts.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn reaches_excluded_hosts_directly() {
    let port = server(|head, body| {
        let host = head.all("Host").next().unwrap_or_default().to_string();
        assert!(head.all("Proxy-Authorization").next().is_none());
        if head.first.contains("/tunnel") {
            return "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\ndal tunnel".to_string();
        }
        ok(&format!("{} {host} {}", head.first, body.len()))
    })
    .await;
    // Il proxy indicato non esiste: la risposta può arrivare solo dal collegamento diretto
    let manager = manager(1, AuthMode::Windows, "localhost").await;
    let reply = send(
        &manager,
        &format!("PUT http://localhost:{port}/p?q HTTP/1.1\r\nHost: h\r\nExpect: 100-continue\r\nContent-Length: 3\r\n\r\nabc"),
    )
    .await;
    assert!(reply.starts_with("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200"), "{reply}");
    assert!(reply.ends_with("PUT /p?q HTTP/1.1 h 3"), "{reply}");
    let inner = "GET /tunnel HTTP/1.1\r\nHost: h\r\n\r\n";
    let reply = send(&manager, &format!("CONNECT localhost:{port} HTTP/1.1\r\n\r\n{inner}")).await;
    assert!(reply.starts_with("HTTP/1.1 200 Connection established\r\n\r\nHTTP/1.1 200"), "{reply}");
    assert!(reply.ends_with("dal tunnel"), "{reply}");
    assert!(manager.test(&format!("http://localhost:{port}")).await.message.contains("diretto"));
}

#[tokio::test]
async fn explains_unreachable_or_unusable_proxy() {
    let unreachable = manager(1, AuthMode::Windows, "").await;
    let reply = send(&unreachable, "GET http://a.it/ HTTP/1.1\r\nHost: a.it\r\n\r\n").await;
    assert!(reply.starts_with("HTTP/1.1 502 Connsole: Impossibile collegarsi"), "{reply}");
    let port = server(|_, _| NEEDS_BASIC.to_string()).await;
    let basic_only = manager(port, AuthMode::Windows, "").await;
    let reply = send(&basic_only, "CONNECT a.it:443 HTTP/1.1\r\n\r\n").await;
    assert!(reply.contains("accetta solo: Basic; servono utente e password"), "{reply}");
}

#[tokio::test]
async fn passes_the_address_through_when_no_relay_is_needed() {
    let plain = manager(8080, AuthMode::None, "a.it").await;
    let env = plain.env().await.unwrap().unwrap();
    assert_eq!(env.http_proxy, "http://127.0.0.1:8080");
    assert_eq!(env.no_proxy, "localhost,127.0.0.1,::1,a.it");
    let relayed = manager(8080, AuthMode::Windows, "").await;
    assert!(relayed.env().await.unwrap().unwrap().https_proxy.starts_with("http://connsole:"));
}
