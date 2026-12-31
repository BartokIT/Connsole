use crate::ssh::SshManager;
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex as StdMutex};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{oneshot, Mutex};
use uuid::Uuid;

const RING_BUFFER_MAX_BYTES: usize = 32 * 1024; // 32 KiB per sessione PTY/SSH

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpCommandProposal {
    pub proposal_id: String,
    pub pty_id: String,
    pub command: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveTerminalMeta {
    pub pty_id: String,
    pub protocol: String,
    pub label: String,
    pub cwd: String,
}

struct TerminalRingEntry {
    meta: LiveTerminalMeta,
    ring: VecDeque<u8>,
}

/// Registro condiviso (thread-safe, sincrono per uso sia da thread ConPTY che task Tokio SSH)
/// che mantiene metadati e ring-buffer delle sessioni terminale aperte per i tool MCP.
#[derive(Default, Clone)]
pub struct TerminalBufferRegistry {
    entries: Arc<StdMutex<HashMap<String, TerminalRingEntry>>>,
}

impl TerminalBufferRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&self, pty_id: String, protocol: String, label: String, cwd: String) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.insert(
                pty_id.clone(),
                TerminalRingEntry {
                    meta: LiveTerminalMeta {
                        pty_id,
                        protocol,
                        label,
                        cwd,
                    },
                    ring: VecDeque::with_capacity(4096),
                },
            );
        }
    }

    pub fn append_output(&self, pty_id: &str, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.entries.lock() {
            if let Some(entry) = guard.get_mut(pty_id) {
                for &b in bytes {
                    if entry.ring.len() >= RING_BUFFER_MAX_BYTES {
                        entry.ring.pop_front();
                    }
                    entry.ring.push_back(b);
                }
            }
        }
    }

    pub fn unregister(&self, pty_id: &str) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.remove(pty_id);
        }
    }

    pub fn list_tabs(&self) -> Vec<LiveTerminalMeta> {
        let Ok(guard) = self.entries.lock() else {
            return Vec::new();
        };
        guard.values().map(|e| e.meta.clone()).collect()
    }

    pub fn read_tail_lines(&self, pty_id: &str, max_lines: usize) -> Option<String> {
        let guard = self.entries.lock().ok()?;
        let entry = guard.get(pty_id)?;
        let raw_bytes: Vec<u8> = entry.ring.iter().copied().collect();
        let clean = strip_ansi_sequences(&String::from_utf8_lossy(&raw_bytes));
        let lines: Vec<&str> = clean.lines().collect();
        let take = max_lines.clamp(1, 200);
        let start = lines.len().saturating_sub(take);
        Some(lines[start..].join("\n"))
    }
}

struct RunningMcp {
    endpoint: String,
    port: Option<u16>,
    transport: String,
    token: String,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

/// Server MCP locale esposto da Connsole agli agenti AI locali sull'host.
///
/// Sicurezza:
/// - Su workstation Windows 11 ascolta su `127.0.0.1:<porta_effimera>` con `Authorization: Bearer <token>`.
/// - Su Citrix Virtual Apps / Windows RDSH abilita il trasporto Windows Named Pipe per-sessione
///   (`\\.\pipe\connsole-mcp-<SessionId>`) con `reject_remote_clients(true)` + Bearer token.
/// - `propose_terminal_command` non esegue mai comandi automaticamente: emette un evento UI
///   `"mcp-command-proposal"` che richiede conferma esplicita dell'utente.
#[derive(Clone)]
pub struct LocalMcpManager {
    running: Arc<Mutex<Option<RunningMcp>>>,
    permissions: Arc<Mutex<McpPermissions>>,
    buffers: TerminalBufferRegistry,
    ssh: SshManager,
    allow_sftp: bool,
    citrix_rdsh: bool,
    windows_session_id: u32,
    app_handle: Arc<StdMutex<Option<AppHandle>>>,
}

impl LocalMcpManager {
    pub fn new(
        buffers: TerminalBufferRegistry,
        ssh: SshManager,
        allow_sftp: bool,
        citrix_rdsh: bool,
        windows_session_id: u32,
    ) -> Self {
        Self {
            running: Arc::new(Mutex::new(None)),
            permissions: Arc::new(Mutex::new(McpPermissions::default())),
            buffers,
            ssh,
            allow_sftp,
            citrix_rdsh,
            windows_session_id,
            app_handle: Arc::new(StdMutex::new(None)),
        }
    }

    pub fn attach_app_handle(&self, handle: AppHandle) {
        if let Ok(mut guard) = self.app_handle.lock() {
            *guard = Some(handle);
        }
    }

    pub async fn status(&self) -> McpServerStatus {
        let perms = self.permissions.lock().await.clone();
        let guard = self.running.lock().await;
        match guard.as_ref() {
            Some(active) => McpServerStatus {
                enabled: true,
                endpoint: active.endpoint.clone(),
                port: active.port,
                transport: active.transport.clone(),
                auth_token_preview: mask_token(&active.token),
                permissions: perms,
            },
            None => McpServerStatus {
                enabled: false,
                endpoint: String::new(),
                port: None,
                transport: if self.citrix_rdsh {
                    "named-pipe".to_string()
                } else {
                    "loopback-http".to_string()
                },
                auth_token_preview: String::new(),
                permissions: perms,
            },
        }
    }

    /// Restituisce `(endpoint, bearer_token)` se il server MCP è attivo (per iniettarlo ai processi ACP figli).
    pub async fn active_credentials(&self) -> Option<(String, String)> {
        let guard = self.running.lock().await;
        guard
            .as_ref()
            .map(|r| (r.endpoint.clone(), r.token.clone()))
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

        let token = format!("cn_mcp_{}", Uuid::new_v4().simple());
        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

        let ctx = McpDispatchContext {
            expected_token: token.clone(),
            permissions: Arc::clone(&self.permissions),
            buffers: self.buffers.clone(),
            ssh: self.ssh.clone(),
            allow_sftp: self.allow_sftp,
            app_handle: Arc::clone(&self.app_handle),
        };

        #[cfg(windows)]
        if self.citrix_rdsh {
            let pipe_name = format!(r"\\.\pipe\connsole-mcp-{}", self.windows_session_id);
            let pipe_endpoint = pipe_name.clone();
            spawn_windows_named_pipe_server(pipe_name, ctx, shutdown_rx)?;

            *self.running.lock().await = Some(RunningMcp {
                endpoint: pipe_endpoint,
                port: None,
                transport: "named-pipe".to_string(),
                token,
                shutdown_tx: Some(shutdown_tx),
            });
            return Ok(self.status().await);
        }

        // Workstation standard: loopback effimero 127.0.0.1:0 + Bearer token
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| anyhow!("Impossibile avviare il server MCP locale: {}", e))?;
        let port = listener.local_addr()?.port();
        let endpoint = format!("http://127.0.0.1:{}/mcp", port);

        let mut rx = shutdown_rx;
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut rx => break,
                    accept_res = listener.accept() => {
                        if let Ok((mut stream, _addr)) = accept_res {
                            let req_ctx = ctx.clone();
                            tokio::spawn(async move {
                                let _ = handle_http_mcp_stream(&mut stream, &req_ctx).await;
                            });
                        }
                    }
                }
            }
        });

        *self.running.lock().await = Some(RunningMcp {
            endpoint,
            port: Some(port),
            transport: "loopback-http".to_string(),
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

#[derive(Clone)]
struct McpDispatchContext {
    expected_token: String,
    permissions: Arc<Mutex<McpPermissions>>,
    buffers: TerminalBufferRegistry,
    ssh: SshManager,
    allow_sftp: bool,
    app_handle: Arc<StdMutex<Option<AppHandle>>>,
}

#[cfg(windows)]
fn spawn_windows_named_pipe_server(
    pipe_name: String,
    ctx: McpDispatchContext,
    mut shutdown_rx: oneshot::Receiver<()>,
) -> Result<()> {
    use tokio::net::windows::named_pipe::ServerOptions;

    let mut server = ServerOptions::new()
        .first_pipe_instance(true)
        .reject_remote_clients(true)
        .create(&pipe_name)
        .map_err(|e| anyhow!("Impossibile creare Named Pipe MCP '{}': {}", pipe_name, e))?;

    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut shutdown_rx => break,
                res = server.connect() => {
                    if res.is_err() {
                        break;
                    }
                    let mut connected = server;
                    let req_ctx = ctx.clone();
                    tokio::spawn(async move {
                        let _ = handle_http_mcp_stream(&mut connected, &req_ctx).await;
                    });
                    match ServerOptions::new()
                        .reject_remote_clients(true)
                        .create(&pipe_name)
                    {
                        Ok(next) => server = next,
                        Err(_) => break,
                    }
                }
            }
        }
    });

    Ok(())
}

async fn handle_http_mcp_stream<S>(stream: &mut S, ctx: &McpDispatchContext) -> Result<()>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    // Leggi fino al separatore header/body (\r\n\r\n) e poi esattamente Content-Length byte
    let mut raw_bytes = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end = loop {
        let n = stream.read(&mut tmp).await?;
        if n == 0 {
            return Ok(());
        }
        raw_bytes.extend_from_slice(&tmp[..n]);
        if let Some(pos) = raw_bytes.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        if raw_bytes.len() > 64 * 1024 {
            return Ok(());
        }
    };

    let headers_str = String::from_utf8_lossy(&raw_bytes[..header_end]).to_string();
    let request_line = headers_str.lines().next().unwrap_or("");
    let http_method = request_line.split_whitespace().next().unwrap_or("POST");

    let content_length: usize = headers_str
        .lines()
        .find_map(|line| {
            let (k, v) = line.split_once(':')?;
            if k.trim().eq_ignore_ascii_case("content-length") {
                v.trim().parse::<usize>().ok()
            } else {
                None
            }
        })
        .unwrap_or(0);

    let body_start = header_end + 4;
    while raw_bytes.len() < body_start + content_length && raw_bytes.len() < 1024 * 1024 {
        let n = stream.read(&mut tmp).await?;
        if n == 0 {
            break;
        }
        raw_bytes.extend_from_slice(&tmp[..n]);
    }

    let body_slice = &raw_bytes[body_start..(body_start + content_length).min(raw_bytes.len())];
    let body = String::from_utf8_lossy(body_slice).trim().to_string();

    let expected_header = format!("authorization: bearer {}", ctx.expected_token.to_lowercase());
    let authorized = headers_str
        .lines()
        .any(|line| line.trim().to_lowercase() == expected_header);

    if !authorized {
        let resp = "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: 29\r\nConnection: close\r\n\r\n{\"error\":\"invalid_mcp_token\"}";
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    // Specifica MCP Streamable HTTP: GET SSE non richiesto -> 405, DELETE chiusura sessione -> 200
    if http_method.eq_ignore_ascii_case("GET") {
        let resp = "HTTP/1.1 405 Method Not Allowed\r\nAllow: POST, DELETE\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }
    if http_method.eq_ignore_ascii_case("DELETE") {
        let resp = "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let req_json: Value = serde_json::from_str(&body).unwrap_or_else(|_| json!({}));
    let has_id = req_json.get("id").is_some() && !req_json.get("id").unwrap().is_null();
    let id = req_json.get("id").cloned().unwrap_or(Value::Null);
    let method = req_json.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let perms = ctx.permissions.lock().await.clone();

    // Notifiche JSON-RPC (es. notifications/initialized, notifications/cancelled) -> 202 Accepted
    if method.starts_with("notifications/") || !has_id {
        let resp = "HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let response_payload = match method {
        "initialize" => {
            let client_ver = req_json
                .get("params")
                .and_then(|p| p.get("protocolVersion"))
                .and_then(|v| v.as_str())
                .unwrap_or("2025-03-26");
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": client_ver,
                    "serverInfo": { "name": "connsole-local-mcp", "version": "0.3.2" },
                    "capabilities": { "tools": { "listChanged": false } }
                }
            })
        }
        "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
        "tools/list" => {
            let mut tools = Vec::new();
            if perms.list_open_tabs {
                tools.push(json!({
                    "name": "list_open_tabs",
                    "description": "Elenca le sessioni terminale SSH/WSL/PowerShell aperte in Connsole.",
                    "inputSchema": { "type": "object", "properties": {} }
                }));
            }
            if perms.read_terminal_buffer {
                tools.push(json!({
                    "name": "read_terminal_buffer",
                    "description": "Legge le ultime N righe dal ring-buffer reale di un terminale Connsole.",
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "ptyId": { "type": "string" },
                            "lines": { "type": "integer", "default": 60 }
                        },
                        "required": ["ptyId"]
                    }
                }));
            }
            if perms.read_sftp_file {
                tools.push(json!({
                    "name": "read_sftp_file",
                    "description": "Legge un file remoto in sola lettura tramite sessione SFTP multiplexata.",
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "ptyId": { "type": "string" },
                            "remotePath": { "type": "string" }
                        },
                        "required": ["ptyId", "remotePath"]
                    }
                }));
            }
            if perms.propose_terminal_command {
                tools.push(json!({
                    "name": "propose_terminal_command",
                    "description": "Propone un comando da eseguire in un terminale Connsole (richiede conferma manuale dell'utente nella UI).",
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "ptyId": { "type": "string" },
                            "command": { "type": "string" },
                            "reason": { "type": "string" }
                        },
                        "required": ["ptyId", "command"]
                    }
                }));
            }
            json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": tools } })
        }
        "tools/call" => {
            let params = req_json.get("params").cloned().unwrap_or_else(|| json!({}));
            let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            execute_mcp_tool(id, tool_name, &args, &perms, ctx).await
        }
        _ => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("Metodo MCP non supportato: {}", method) }
        }),
    };

    let body_str = serde_json::to_string(&response_payload)?;
    let http_resp = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nMcp-Session-Id: connsole-local\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body_str.len(),
        body_str
    );
    stream.write_all(http_resp.as_bytes()).await?;
    Ok(())
}

async fn execute_mcp_tool(
    id: Value,
    tool_name: &str,
    args: &Value,
    perms: &McpPermissions,
    ctx: &McpDispatchContext,
) -> Value {
    match tool_name {
        "list_open_tabs" => {
            if !perms.list_open_tabs {
                return mcp_tool_error(id, "Permesso list_open_tabs disabilitato.");
            }
            let tabs = ctx.buffers.list_tabs();
            let text = serde_json::to_string_pretty(&tabs).unwrap_or_else(|_| "[]".to_string());
            mcp_tool_ok(id, text)
        }
        "read_terminal_buffer" => {
            if !perms.read_terminal_buffer {
                return mcp_tool_error(id, "Permesso read_terminal_buffer disabilitato.");
            }
            let pty_id = args.get("ptyId").and_then(|v| v.as_str()).unwrap_or("");
            let lines = args
                .get("lines")
                .and_then(|v| v.as_u64())
                .unwrap_or(60) as usize;
            match ctx.buffers.read_tail_lines(pty_id, lines) {
                Some(content) => mcp_tool_ok(id, content),
                None => mcp_tool_error(id, &format!("Sessione terminale '{}' non trovata.", pty_id)),
            }
        }
        "read_sftp_file" => {
            if !perms.read_sftp_file || !ctx.allow_sftp {
                return mcp_tool_error(id, "Permesso read_sftp_file o policy SFTP disabilitata.");
            }
            let pty_id = args.get("ptyId").and_then(|v| v.as_str()).unwrap_or("");
            let remote_path = args.get("remotePath").and_then(|v| v.as_str()).unwrap_or("");
            if pty_id.is_empty() || remote_path.is_empty() {
                return mcp_tool_error(id, "Parametri ptyId e remotePath obbligatori.");
            }
            match ctx.ssh.sftp_read_file(pty_id, remote_path).await {
                Ok(content) => mcp_tool_ok(id, content),
                Err(err) => mcp_tool_error(id, &format!("Errore SFTP: {}", err)),
            }
        }
        "propose_terminal_command" => {
            if !perms.propose_terminal_command {
                return mcp_tool_error(id, "Permesso propose_terminal_command disabilitato.");
            }
            let pty_id = args.get("ptyId").and_then(|v| v.as_str()).unwrap_or("");
            let command = args.get("command").and_then(|v| v.as_str()).unwrap_or("");
            let reason = args
                .get("reason")
                .and_then(|v| v.as_str())
                .unwrap_or("Proposta comando ricevuta via MCP");
            if pty_id.is_empty() || command.is_empty() {
                return mcp_tool_error(id, "Parametri ptyId e command obbligatori.");
            }

            let proposal = McpCommandProposal {
                proposal_id: Uuid::new_v4().to_string(),
                pty_id: pty_id.to_string(),
                command: command.to_string(),
                reason: reason.to_string(),
            };

            // Inoltra sempre alla UI per approvazione manuale esplicita (mai esecuzione automatica)
            if let Ok(guard) = ctx.app_handle.lock() {
                if let Some(ref handle) = *guard {
                    let _ = handle.emit("mcp-command-proposal", &proposal);
                }
            }

            mcp_tool_ok(
                id,
                format!(
                    "Proposta '{}' inviata all'interfaccia Connsole per conferma manuale dell'utente (comando: {}).",
                    proposal.proposal_id, proposal.command
                ),
            )
        }
        other => mcp_tool_error(id, &format!("Tool MCP sconosciuto: {}", other)),
    }
}

fn mcp_tool_ok(id: Value, text: String) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "content": [{ "type": "text", "text": text }]
        }
    })
}

fn mcp_tool_error(id: Value, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "isError": true,
            "content": [{ "type": "text", "text": message }]
        }
    })
}

fn strip_ansi_sequences(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            match chars.peek().copied() {
                Some('[') => {
                    chars.next();
                    while let Some(c) = chars.next() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    chars.next();
                    while let Some(c) = chars.next() {
                        if c == '\x07' {
                            break;
                        }
                        if c == '\x1b' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                Some(_) => {
                    chars.next();
                }
                None => {}
            }
        } else if ch != '\r' {
            out.push(ch);
        }
    }
    out
}

fn mask_token(token: &str) -> String {
    if token.len() <= 12 {
        return "••••••••".to_string();
    }
    format!("{}••••{}", &token[..10], &token[token.len() - 4..])
}
