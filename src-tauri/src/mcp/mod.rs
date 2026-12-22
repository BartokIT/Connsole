use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{oneshot, Mutex};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpPermissions {
    pub list_open_tabs: bool,
    pub read_terminal_buffer: bool,
    pub read_sftp_file: bool,
    /// Anche se true, il server MCP NON esegue mai comandi direttamente:
    /// inoltra solo una richiesta di conferma al frontend Connsole.
    pub propose_terminal_command: bool,
}

impl Default for McpPermissions {
    fn default() -> Self {
        Self {
            list_open_tabs: true,
            read_terminal_buffer: true,
            read_sftp_file: true,
            propose_terminal_command: true,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub enabled: bool,
    pub endpoint: String,
    pub port: Option<u16>,
    pub transport: String,
    pub auth_token_preview: String,
    pub permissions: McpPermissions,
}

struct RunningMcp {
    port: u16,
    token: String,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

/// Server MCP locale esposto da Connsole agli agenti AI locali sull'host.
///
/// Sicurezza:
/// - Ascolta solo su `127.0.0.1:<porta_effimera>` con autenticazione `Authorization: Bearer <token>`
///   generato casualmente a ogni avvio (evita accessi cross-user su server Citrix/RDSH).
/// - In Milestone 5 su Windows RDSH può essere esteso a Windows Named Pipe per-sessione
///   (`\\.\pipe\connsole-mcp-<SessionId>`).
/// - I tool distruttivi sono vietati; `propose_terminal_command` richiede sempre conferma UI.
#[derive(Default, Clone)]
pub struct LocalMcpManager {
    running: Arc<Mutex<Option<RunningMcp>>>,
    permissions: Arc<Mutex<McpPermissions>>,
}

impl LocalMcpManager {
    pub fn new() -> Self {
        Self {
            running: Arc::new(Mutex::new(None)),
            permissions: Arc::new(Mutex::new(McpPermissions::default())),
        }
    }

    pub async fn status(&self) -> McpServerStatus {
        let perms = self.permissions.lock().await.clone();
        let guard = self.running.lock().await;
        match guard.as_ref() {
            Some(active) => McpServerStatus {
                enabled: true,
                endpoint: format!("http://127.0.0.1:{}/mcp", active.port),
                port: Some(active.port),
                transport: "loopback-http".to_string(),
                auth_token_preview: mask_token(&active.token),
                permissions: perms,
            },
            None => McpServerStatus {
                enabled: false,
                endpoint: String::new(),
                port: None,
                transport: "loopback-http".to_string(),
                auth_token_preview: String::new(),
                permissions: perms,
            },
        }
    }

    /// Restituisce `(url, bearer_token)` se il server MCP è attivo (per iniettarlo ai processi ACP figli).
    pub async fn active_credentials(&self) -> Option<(String, String)> {
        let guard = self.running.lock().await;
        guard
            .as_ref()
            .map(|r| (format!("http://127.0.0.1:{}/mcp", r.port), r.token.clone()))
    }

    pub async fn update_permissions(&self, next: McpPermissions) -> McpServerStatus {
        *self.permissions.lock().await = next;
        self.status().await
    }

    pub async fn start(&self) -> Result<McpServerStatus> {
        {
            let guard = self.running.lock().await;
            if guard.is_some() {
                drop(guard);
                return Ok(self.status().await);
            }
        }

        // Porta effimera 127.0.0.1:0 -> zero collisioni tra utenti diversi su Citrix RDSH
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| anyhow!("Impossibile avviare il server MCP locale: {}", e))?;
        let port = listener.local_addr()?.port();
        let token = format!("cn_mcp_{}", Uuid::new_v4().simple());
        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();

        let token_for_task = token.clone();
        let perms_for_task = Arc::clone(&self.permissions);

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => break,
                    accept_res = listener.accept() => {
                        if let Ok((mut stream, _addr)) = accept_res {
                            let expected_token = token_for_task.clone();
                            let perms_ref = Arc::clone(&perms_for_task);
                            tokio::spawn(async move {
                                let _ = handle_http_mcp_request(&mut stream, &expected_token, &perms_ref).await;
                            });
                        }
                    }
                }
            }
        });

        *self.running.lock().await = Some(RunningMcp {
            port,
            token,
            shutdown_tx: Some(shutdown_tx),
        });

        Ok(self.status().await)
    }

    pub async fn stop(&self) -> McpServerStatus {
        let prev = self.running.lock().await.take();
        if let Some(mut running) = prev {
            if let Some(tx) = running.shutdown_tx.take() {
                let _ = tx.send(());
            }
        }
        self.status().await
    }
}

async fn handle_http_mcp_request(
    stream: &mut tokio::net::TcpStream,
    expected_token: &str,
    perms_ref: &Arc<Mutex<McpPermissions>>,
) -> Result<()> {
    let mut buf = vec![0u8; 65536];
    let n = stream.read(&mut buf).await?;
    if n == 0 {
        return Ok(());
    }
    let raw = String::from_utf8_lossy(&buf[..n]);
    let mut sections = raw.splitn(2, "\r\n\r\n");
    let headers = sections.next().unwrap_or("");
    let body = sections.next().unwrap_or("").trim();

    let expected_header = format!("authorization: bearer {}", expected_token.to_lowercase());
    let authorized = headers
        .lines()
        .any(|line| line.trim().to_lowercase() == expected_header);

    if !authorized {
        let resp = "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: 29\r\nConnection: close\r\n\r\n{\"error\":\"invalid_mcp_token\"}";
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let req_json: Value = serde_json::from_str(body).unwrap_or_else(|_| json!({}));
    let id = req_json.get("id").cloned().unwrap_or(Value::Null);
    let method = req_json.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let perms = perms_ref.lock().await.clone();

    let response_payload = match method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": "2025-03-26",
                "serverInfo": { "name": "connsole-local-mcp", "version": "0.1.0" },
                "capabilities": { "tools": {} }
            }
        }),
        "tools/list" => {
            let mut tools = Vec::new();
            if perms.list_open_tabs {
                tools.push(json!({
                    "name": "list_open_tabs",
                    "description": "Elenca i tab terminale SSH/WSL/PowerShell aperti in Connsole."
                }));
            }
            if perms.read_terminal_buffer {
                tools.push(json!({
                    "name": "read_terminal_buffer",
                    "description": "Legge le ultime N righe di output di un tab terminale di Connsole."
                }));
            }
            if perms.read_sftp_file {
                tools.push(json!({
                    "name": "read_sftp_file",
                    "description": "Legge un file remoto in sola lettura via sessione SFTP attiva."
                }));
            }
            if perms.propose_terminal_command {
                tools.push(json!({
                    "name": "propose_terminal_command",
                    "description": "Invia una proposta di comando al tab Connsole (richiede approvazione utente)."
                }));
            }
            json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": tools } })
        }
        "tools/call" => {
            // TODO(Antigravity M5): collegare l'esecuzione dei tool al registro tab/buffer live
            // e al canale di approvazione UI Tauri (`tauri::Emitter::emit("mcp-command-proposal", ...)`).
            let tool_name = req_json
                .get("params")
                .and_then(|p| p.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or("unknown");
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "content": [{
                        "type": "text",
                        "text": format!("Connsole MCP scaffold: tool '{}' ricevuto. Completa il bridge live in Milestone 5.", tool_name)
                    }]
                }
            })
        }
        _ => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("Metodo MCP non supportato: {}", method) }
        }),
    };

    let body_str = serde_json::to_string(&response_payload)?;
    let http_resp = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body_str.len(),
        body_str
    );
    stream.write_all(http_resp.as_bytes()).await?;
    Ok(())
}

fn mask_token(token: &str) -> String {
    if token.len() <= 12 {
        return "••••••••".to_string();
    }
    format!("{}••••{}", &token[..10], &token[token.len() - 4..])
}
