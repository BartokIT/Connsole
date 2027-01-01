use crate::proxy::ProxyEnv;
use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::env;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostAgentInfo {
    pub id: String,
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub native_acp: bool,
    pub detected_on_host: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpStartRequest {
    pub agent_id: String,
    pub host_cwd: String,
    pub mcp_url: Option<String>,
    pub mcp_token: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpStartResponse {
    pub acp_session_id: String,
    pub agent_id: String,
    pub command_line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpStreamEvent {
    pub acp_session_id: String,
    /// "rpc" | "stderr" | "exit"
    pub kind: String,
    pub payload: Value,
}

struct ManagedAcpProcess {
    stdin: ChildStdin,
    child: Child,
    next_rpc_id: AtomicU64,
    remote_session_id: Option<String>,
}

/// Gestore client ACP (Agent Client Protocol — JSON-RPC 2.0 su stdio) per agenti CLI locali sull'host.
/// Supporta nativamente `agy acp`, `gemini --acp`, `opencode acp`, `goose acp` e gli adapter
/// ufficiali `claude-acp` e `codex-acp` in totale isolamento dalle sessioni SSH/WSL.
#[derive(Default, Clone)]
pub struct AcpManager {
    sessions: Arc<Mutex<HashMap<String, Arc<Mutex<ManagedAcpProcess>>>>>,
}

impl AcpManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Scansiona il `PATH` locale della macchina host per verificare quali agenti ACP sono installati.
    pub fn discover_host_agents(&self) -> Vec<HostAgentInfo> {
        let specs: [(&str, &str, &[&str], &[&str], bool); 6] = [
            ("antigravity", "Antigravity CLI", &["agy"], &["acp"], true),
            ("claude-code", "Claude Code", &["claude-agent-acp", "claude-acp"], &[], false),
            ("codex", "Codex CLI", &["codex-acp"], &[], false),
            ("gemini-cli", "Gemini CLI", &["gemini"], &["--acp"], true),
            ("opencode", "OpenCode", &["opencode"], &["acp"], true),
            ("goose", "Goose", &["goose"], &["acp"], true),
        ];

        specs
            .into_iter()
            .map(|(id, name, cmds, args, native_acp)| {
                let detected_cmd = cmds
                    .iter()
                    .find(|c| resolve_host_binary(c).is_some())
                    .copied();
                HostAgentInfo {
                    id: id.to_string(),
                    name: name.to_string(),
                    command: detected_cmd.unwrap_or(cmds[0]).to_string(),
                    args: args.iter().map(|s| s.to_string()).collect(),
                    native_acp,
                    detected_on_host: detected_cmd.is_some(),
                }
            })
            .collect()
    }

    pub async fn start_session(
        &self,
        req: AcpStartRequest,
        proxy_env: Option<ProxyEnv>,
        on_event: Channel<AcpStreamEvent>,
    ) -> Result<AcpStartResponse> {
        let agent = self
            .discover_host_agents()
            .into_iter()
            .find(|a| a.id == req.agent_id)
            .ok_or_else(|| anyhow!("Agente ACP sconosciuto: {}", req.agent_id))?;

        let resolved_bin = resolve_host_binary(&agent.command);
        let mut cmd = build_agent_command(resolved_bin.as_deref(), &agent.command, &agent.args);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        if !req.host_cwd.trim().is_empty() {
            cmd.current_dir(&req.host_cwd);
        }

        if let Some(ref proxy) = proxy_env {
            cmd.envs(proxy.vars());
        }

        // Espone il server MCP locale di Connsole al processo figlio se abilitato dall'utente
        if let Some(ref url) = req.mcp_url {
            cmd.env("CONNSOLE_MCP_URL", url);
            // Assicura che 127.0.0.1 non passi mai attraverso un eventuale proxy aziendale
            let cur_no_proxy = env::var("NO_PROXY")
                .or_else(|_| env::var("no_proxy"))
                .unwrap_or_default();
            let merged_no_proxy = if cur_no_proxy.trim().is_empty() {
                "127.0.0.1,localhost".to_string()
            } else if !cur_no_proxy.contains("127.0.0.1") {
                format!("{},127.0.0.1,localhost", cur_no_proxy)
            } else {
                cur_no_proxy
            };
            cmd.env("NO_PROXY", &merged_no_proxy);
            cmd.env("no_proxy", &merged_no_proxy);
        }
        if let Some(ref token) = req.mcp_token {
            cmd.env("CONNSOLE_MCP_TOKEN", token);
        }

        let mut child = cmd.spawn().with_context(|| {
            format!(
                "Impossibile avviare '{} {}' sull'host locale. Verifica che il CLI sia nel PATH.",
                agent.command,
                agent.args.join(" ")
            )
        })?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| anyhow!("Impossibile agganciare stdin del processo ACP"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| anyhow!("Impossibile agganciare stdout del processo ACP"))?;
        let stderr = child.stderr.take();

        let acp_session_id = Uuid::new_v4().to_string();
        let entry = Arc::new(Mutex::new(ManagedAcpProcess {
            stdin,
            child,
            next_rpc_id: AtomicU64::new(1),
            remote_session_id: None,
        }));

        self.sessions
            .lock()
            .await
            .insert(acp_session_id.clone(), Arc::clone(&entry));

        // Task stdout JSON-RPC 2.0 -> Frontend via Tauri v2 Channel
        let stdout_session_id = acp_session_id.clone();
        let stdout_channel = on_event.clone();
        let stdout_entry = Arc::clone(&entry);
        let cleanup_map = Arc::clone(&self.sessions);
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if line.trim().is_empty() {
                    continue;
                }
                let parsed = serde_json::from_str::<Value>(&line)
                    .unwrap_or_else(|_| json!({ "raw": line }));

                // Memorizza automaticamente sessionId restituito da `session/new`
                if let Some(sid) = parsed
                    .get("result")
                    .and_then(|r| r.get("sessionId"))
                    .and_then(|v| v.as_str())
                {
                    let mut guard = stdout_entry.lock().await;
                    guard.remote_session_id = Some(sid.to_string());
                }

                let _ = stdout_channel.send(AcpStreamEvent {
                    acp_session_id: stdout_session_id.clone(),
                    kind: "rpc".to_string(),
                    payload: parsed,
                });
            }

            let _ = stdout_channel.send(AcpStreamEvent {
                acp_session_id: stdout_session_id.clone(),
                kind: "exit".to_string(),
                payload: json!({ "reason": "stdout_closed" }),
            });
            cleanup_map.lock().await.remove(&stdout_session_id);
        });

        // Task stderr diagnostico opzionale
        if let Some(stderr_pipe) = stderr {
            let stderr_session_id = acp_session_id.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr_pipe).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let _ = on_event.send(AcpStreamEvent {
                        acp_session_id: stderr_session_id.clone(),
                        kind: "stderr".to_string(),
                        payload: json!({ "line": line }),
                    });
                }
            });
        }

        // Handshake iniziale ACP: `initialize` + `session/new`
        self.write_rpc(
            &acp_session_id,
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientCapabilities": {
                    // Connsole non serve richieste di file: gli agenti usano il proprio accesso
                    "fs": { "readTextFile": false, "writeTextFile": false },
                    "terminal": false
                },
                "clientInfo": { "name": "Connsole", "version": env!("CARGO_PKG_VERSION") }
            }),
        )
        .await?;

        self.write_rpc(
            &acp_session_id,
            "session/new",
            json!({
                "cwd": req.host_cwd,
                "mcpServers": req.mcp_url.as_ref().map(|url| vec![json!({
                    "name": "connsole",
                    "type": "http",
                    "url": url,
                    "headers": req.mcp_token.as_ref().map(|t| vec![json!({
                        "name": "Authorization",
                        "value": format!("Bearer {}", t)
                    })]).unwrap_or_default()
                })]).unwrap_or_default()
            }),
        )
        .await?;

        Ok(AcpStartResponse {
            acp_session_id,
            agent_id: agent.id,
            command_line: if agent.args.is_empty() {
                agent.command
            } else {
                format!("{} {}", agent.command, agent.args.join(" "))
            },
        })
    }

    pub async fn set_model(&self, acp_session_id: &str, model_id: &str) -> Result<()> {
        let session = self.get_session(acp_session_id).await?;
        let remote_sid = {
            let guard = session.lock().await;
            guard.remote_session_id.clone()
        };

        self.write_rpc(
            acp_session_id,
            "session/set_model",
            json!({
                "sessionId": remote_sid,
                "modelId": model_id
            }),
        )
        .await
    }

    pub async fn send_prompt(&self, acp_session_id: &str, text: &str) -> Result<()> {
        let session = self.get_session(acp_session_id).await?;
        let remote_sid = {
            let guard = session.lock().await;
            guard.remote_session_id.clone()
        };

        self.write_rpc(
            acp_session_id,
            "session/prompt",
            json!({
                "sessionId": remote_sid,
                "prompt": [{ "type": "text", "text": text }]
            }),
        )
        .await
    }

    pub async fn respond_permission(
        &self,
        acp_session_id: &str,
        rpc_id: Value,
        approved: bool,
        option_id: Option<String>,
    ) -> Result<()> {
        let session = self.get_session(acp_session_id).await?;
        let outcome = if approved {
            let chosen = option_id.unwrap_or_else(|| "allow_once".to_string());
            json!({ "outcome": "selected", "optionId": chosen })
        } else {
            json!({ "outcome": "cancelled" })
        };
        let frame = json!({
            "jsonrpc": "2.0",
            "id": rpc_id,
            "result": { "outcome": outcome }
        });

        let mut guard = session.lock().await;
        let mut line = serde_json::to_string(&frame)?;
        line.push('\n');
        guard.stdin.write_all(line.as_bytes()).await?;
        guard.stdin.flush().await?;
        Ok(())
    }

    pub async fn close_session(&self, acp_session_id: &str) -> Result<()> {
        let removed = self.sessions.lock().await.remove(acp_session_id);
        if let Some(session) = removed {
            let mut guard = session.lock().await;
            let _ = guard.child.kill().await;
        }
        Ok(())
    }

    async fn get_session(&self, acp_session_id: &str) -> Result<Arc<Mutex<ManagedAcpProcess>>> {
        self.sessions
            .lock()
            .await
            .get(acp_session_id)
            .cloned()
            .ok_or_else(|| anyhow!("Sessione ACP non trovata: {}", acp_session_id))
    }

    async fn write_rpc(&self, acp_session_id: &str, method: &str, params: Value) -> Result<()> {
        let session = self.get_session(acp_session_id).await?;
        let mut guard = session.lock().await;
        let id = guard.next_rpc_id.fetch_add(1, Ordering::SeqCst);
        let frame = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params
        });
        let mut line = serde_json::to_string(&frame)?;
        line.push('\n');
        guard.stdin.write_all(line.as_bytes()).await?;
        guard.stdin.flush().await?;
        Ok(())
    }
}

fn build_agent_command(
    resolved_path: Option<&std::path::Path>,
    fallback_cmd: &str,
    args: &[String],
) -> Command {
    #[cfg(windows)]
    if let Some(path) = resolved_path {
        let mut c = {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            if ext == "cmd" || ext == "bat" {
                let mut cmd = Command::new("cmd.exe");
                cmd.arg("/C").arg(path).args(args);
                cmd
            } else {
                let mut cmd = Command::new(path);
                cmd.args(args);
                cmd
            }
        };
        if let Some(augmented_path) = build_augmented_windows_path() {
            c.env("PATH", augmented_path);
        }
        return c;
    }

    let mut c = Command::new(
        resolved_path
            .map(|p| p.as_os_str().to_os_string())
            .unwrap_or_else(|| fallback_cmd.into()),
    );
    c.args(args);
    #[cfg(target_os = "macos")]
    if let Some(augmented_path) = build_augmented_macos_path() {
        c.env("PATH", augmented_path);
    }
    c
}

#[cfg(target_os = "macos")]
fn macos_extra_bin_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/opt/homebrew/sbin"),
        PathBuf::from("/usr/local/bin"),
    ];
    if let Some(home) = dirs::home_dir() {
        dirs.push(home.join(".local").join("bin"));
        dirs.push(home.join(".cargo").join("bin"));
        dirs.push(home.join(".bun").join("bin"));
        dirs.push(home.join(".npm-global").join("bin"));
        dirs.push(home.join(".volta").join("bin"));
        dirs.push(home.join(".asdf").join("shims"));
    }
    dirs
}

#[cfg(target_os = "macos")]
fn build_augmented_macos_path() -> Option<std::ffi::OsString> {
    let mut dirs = macos_extra_bin_dirs();
    if let Some(existing) = env::var_os("PATH") {
        for p in env::split_paths(&existing) {
            if !dirs.contains(&p) {
                dirs.push(p);
            }
        }
    }
    env::join_paths(dirs).ok()
}

#[cfg(windows)]
fn build_augmented_windows_path() -> Option<std::ffi::OsString> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(local) = env::var("LOCALAPPDATA") {
        let local_p = PathBuf::from(local);
        let node_root = local_p.join("Connsole").join("node");
        if let Ok(entries) = std::fs::read_dir(&node_root) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() && p.join("node.exe").is_file() {
                    dirs.push(p);
                }
            }
        }
        dirs.push(local_p.join("agy").join("bin"));
        dirs.push(local_p.join("Connsole").join("npm"));
    }
    if let Some(existing) = env::var_os("PATH") {
        dirs.extend(env::split_paths(&existing));
    }
    env::join_paths(dirs).ok()
}

fn resolve_host_binary(bin: &str) -> Option<PathBuf> {
    let mut search_dirs: Vec<PathBuf> = env::var_os("PATH")
        .map(|p| env::split_paths(&p).collect())
        .unwrap_or_default();

    // Aggiunge percorsi standard di installazione macOS (le app GUI avviate dal Finder hanno un PATH minimo)
    #[cfg(target_os = "macos")]
    {
        for dir in macos_extra_bin_dirs() {
            if !search_dirs.contains(&dir) {
                search_dirs.push(dir);
            }
        }
    }

    // Aggiunge percorsi standard di installazione Windows (anche prima del riavvio sessione)
    #[cfg(windows)]
    {
        if let Ok(local) = env::var("LOCALAPPDATA") {
            let local_p = PathBuf::from(&local);
            search_dirs.push(local_p.join("agy").join("bin"));
            search_dirs.push(local_p.join("Connsole").join("npm"));
            search_dirs.push(local_p.join("Programs").join("Antigravity").join("bin"));
            search_dirs.push(local_p.join("Programs").join("Antigravity"));
            search_dirs.push(local_p.join("Antigravity").join("bin"));
            search_dirs.push(local_p.join("Microsoft").join("WinGet").join("Links"));
        }
        if let Ok(appdata) = env::var("APPDATA") {
            search_dirs.push(PathBuf::from(appdata).join("npm"));
        }
        if let Ok(profile) = env::var("USERPROFILE") {
            let home_p = PathBuf::from(profile);
            search_dirs.push(home_p.join(".local").join("bin"));
            search_dirs.push(home_p.join(".cargo").join("bin"));
        }
        if let Ok(pf) = env::var("ProgramFiles") {
            search_dirs.push(PathBuf::from(pf).join("Antigravity").join("bin"));
        }
    }

    #[cfg(windows)]
    let exts: Vec<String> = env::var("PATHEXT")
        .unwrap_or_else(|_| ".EXE;.CMD;.BAT;.COM".to_string())
        .split(';')
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    for dir in search_dirs {
        #[cfg(windows)]
        {
            // Su Windows controlla PRIMA le estensioni eseguibili (.exe, .cmd, .bat, .com)
            // per evitare di agganciare gli shim POSIX senza estensione creati da `npm install -g`.
            for ext in &exts {
                let candidate = dir.join(format!("{}{}", bin, ext));
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        #[cfg(not(windows))]
        {
            let direct: PathBuf = dir.join(bin);
            if direct.is_file() {
                return Some(direct);
            }
        }
    }
    None
}
