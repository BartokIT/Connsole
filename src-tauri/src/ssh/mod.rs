use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::TcpListener;
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::sync::Mutex;
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshOpenPayload {
    pub session_id: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    /// "ssh-key" | "credential-manager" | "portable-vault" | "agent"
    pub auth_method: String,
    pub key_path: Option<String>,
    pub term_type: String,
    pub cols: u16,
    pub rows: u16,
    pub auto_tunnel_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshOpenResponse {
    pub pty_id: String,
    pub negotiated_cipher: String,
    pub sftp_ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpEntry {
    pub name: String,
    pub entry_type: String, // "dir" | "file"
    pub permissions: String,
    pub size: u64,
    pub modified: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelSpec {
    pub id: String,
    pub session_id: String,
    /// "local" | "remote" | "dynamic"
    pub tunnel_type: String,
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
    /// Se true (es. Citrix RDSH multi-utente), passa alla porta effimera (127.0.0.1:0) in caso di EADDRINUSE
    pub allow_ephemeral_fallback: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveTunnelInfo {
    pub id: String,
    pub bound_local_port: u16,
    pub used_ephemeral_fallback: bool,
}

#[allow(dead_code)]
struct ManagedSshConnection {
    host: String,
    port: u16,
    username: String,
    // TODO(Antigravity M2): sostituire con `russh::client::Handle<ClientHandler>`
    // + canale shell attivo + `russh_sftp::client::SftpSession` multiplexato
}

/// Gestore asincrono delle connessioni SSHv2, SFTP multiplexato e Port Forwarding (russh).
#[derive(Default, Clone)]
pub struct SshManager {
    connections: Arc<Mutex<HashMap<String, ManagedSshConnection>>>,
    active_tunnels: Arc<Mutex<HashMap<String, ActiveTunnelInfo>>>,
}

impl SshManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// TODO(Antigravity M2): implementare handshake reale con `russh::client::connect`:
    /// 1. Verificare host key contro `~/.ssh/known_hosts` (TOFU / alert MITM).
    /// 2. Autenticare in base a `payload.auth_method` (OpenSSH key, Pageant/Windows ssh-agent, Vault).
    /// 3. Aprire `channel_open_session()` -> `request_pty(false, term_type, cols, rows, 0, 0, &[])`
    ///    -> `request_shell(false)` e inviare `ChannelMsg::Data` su `on_data: Channel<Vec<u8>>`.
    /// 4. Supportare `window_change(cols, rows, 0, 0)` per resize live di `tmux` e Textual TUI.
    pub async fn open_ssh_pty(
        &self,
        payload: SshOpenPayload,
        on_data: Channel<Vec<u8>>,
    ) -> Result<SshOpenResponse> {
        let pty_id = Uuid::new_v4().to_string();
        self.connections.lock().await.insert(
            pty_id.clone(),
            ManagedSshConnection {
                host: payload.host.clone(),
                port: payload.port,
                username: payload.username.clone(),
            },
        );

        let banner = format!(
            "\r\n\x1b[36m[Connsole SSH scaffold]\x1b[0m Connessione target: {}@{}:{} (TERM={}, {}x{})\r\n\x1b[33mCompleta Milestone 2 (russh) in src-tauri/src/ssh/mod.rs per attivare lo stream SSHv2 reale.\x1b[0m\r\n",
            payload.username, payload.host, payload.port, payload.term_type, payload.cols, payload.rows
        );
        let _ = on_data.send(banner.into_bytes());

        Ok(SshOpenResponse {
            pty_id,
            negotiated_cipher: "chacha20-poly1305@openssh.com (scaffold)".to_string(),
            sftp_ready: false,
        })
    }

    pub async fn write_ssh_input(&self, pty_id: &str, _data: &[u8]) -> Result<()> {
        let guard = self.connections.lock().await;
        if !guard.contains_key(pty_id) {
            return Err(anyhow!("Sessione SSH non trovata: {}", pty_id));
        }
        // TODO(Antigravity M2): inoltrare i byte grezzi su `channel.data(data).await`
        Ok(())
    }

    pub async fn resize_ssh(&self, pty_id: &str, _cols: u16, _rows: u16) -> Result<()> {
        let guard = self.connections.lock().await;
        if !guard.contains_key(pty_id) {
            return Err(anyhow!("Sessione SSH non trovata: {}", pty_id));
        }
        // TODO(Antigravity M2): chiamare `channel.window_change(cols as u32, rows as u32, 0, 0).await`
        Ok(())
    }

    pub async fn close_ssh(&self, pty_id: &str) -> Result<()> {
        self.connections.lock().await.remove(pty_id);
        Ok(())
    }

    /// TODO(Antigravity M3): usare `russh_sftp::client::SftpSession` sullo stesso trasporto SSH.
    pub async fn sftp_list_dir(&self, pty_id: &str, _remote_path: &str) -> Result<Vec<SftpEntry>> {
        let guard = self.connections.lock().await;
        if !guard.contains_key(pty_id) {
            return Err(anyhow!("Sessione SSH non attiva per SFTP: {}", pty_id));
        }
        Ok(vec![])
    }

    pub async fn sftp_read_file(&self, pty_id: &str, _remote_path: &str) -> Result<String> {
        let guard = self.connections.lock().await;
        if !guard.contains_key(pty_id) {
            return Err(anyhow!("Sessione SSH non attiva per SFTP: {}", pty_id));
        }
        Err(anyhow!(
            "SFTP read_file non ancora implementato: completare Milestone 3 con russh-sftp"
        ))
    }

    pub async fn sftp_write_file(
        &self,
        pty_id: &str,
        _remote_path: &str,
        _content: &str,
    ) -> Result<()> {
        let guard = self.connections.lock().await;
        if !guard.contains_key(pty_id) {
            return Err(anyhow!("Sessione SSH non attiva per SFTP: {}", pty_id));
        }
        Err(anyhow!(
            "SFTP write_file non ancora implementato: completare Milestone 3 con russh-sftp"
        ))
    }

    /// Avvia il binding locale del tunnel con guardia porte effimere per ambienti Citrix RDSH.
    /// TODO(Antigravity M3): collegare il `TcpListener` asincrono a `russh::client::Handle::channel_open_direct_tcpip`.
    pub async fn start_tunnel(&self, spec: TunnelSpec) -> Result<ActiveTunnelInfo> {
        let (listener, used_ephemeral_fallback) =
            match TcpListener::bind(("127.0.0.1", spec.local_port)) {
                Ok(l) => (l, false),
                Err(_) if spec.allow_ephemeral_fallback => {
                    let ephemeral = TcpListener::bind(("127.0.0.1", 0))?;
                    (ephemeral, true)
                }
                Err(err) => {
                    return Err(anyhow!(
                        "Porta locale {} occupata (attiva fallback effimero per RDSH): {}",
                        spec.local_port,
                        err
                    ));
                }
            };

        let bound_local_port = listener.local_addr()?.port();
        drop(listener);

        let info = ActiveTunnelInfo {
            id: spec.id.clone(),
            bound_local_port,
            used_ephemeral_fallback,
        };
        self.active_tunnels
            .lock()
            .await
            .insert(spec.id, info.clone());
        Ok(info)
    }

    pub async fn stop_tunnel(&self, tunnel_id: &str) -> Result<()> {
        self.active_tunnels.lock().await.remove(tunnel_id);
        Ok(())
    }
}
