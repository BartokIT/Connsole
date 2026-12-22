use crate::mcp::TerminalBufferRegistry;
use crate::storage::{PortableEncryptedVault, VaultBackend, WindowsCredentialManager};
use anyhow::{anyhow, Context, Result};
use async_trait::async_trait;
use russh::client;
use russh::{Channel as RusshChannel, ChannelMsg};
use russh_keys::key::PrivateKeyWithHashAlg;
use russh_keys::known_hosts::{check_known_hosts, learn_known_hosts};
use russh_keys::{load_secret_key, HashAlg, PublicKey};
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, Mutex};
use uuid::Uuid;

const SFTP_CHUNK_SIZE: usize = 64 * 1024; // 64 KiB chunks (Citrix \\Client\C$ safe)
const SFTP_MAX_EDITOR_BYTES: usize = 4 * 1024 * 1024; // 4 MiB cap for inline text editor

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
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub passphrase: Option<String>,
    #[serde(default = "default_true")]
    pub true_color: bool,
}

fn default_true() -> bool {
    true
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpTransferProgress {
    pub transferred_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub done: bool,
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

struct ActiveTunnelRuntime {
    info: ActiveTunnelInfo,
    shutdown_tx: Option<oneshot::Sender<()>>,
    remote_cleanup: Option<(
        Arc<Mutex<client::Handle<ConnsoleSshHandler>>>,
        u32,
        Arc<Mutex<HashMap<u32, u16>>>,
    )>,
}

/// Comandi inviati dal frontend/manager al task proprietario del canale shell SSH.
enum SshChannelCommand {
    Write(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Close,
}

/// Handler client `russh` con verifica `known_hosts` TOFU, protezione MITM e reverse forward `-R`.
pub struct ConnsoleSshHandler {
    host: String,
    port: u16,
    host_key_notice: Arc<StdMutex<Option<String>>>,
    mitm_error: Arc<StdMutex<Option<String>>>,
    remote_forwards: Arc<Mutex<HashMap<u32, u16>>>,
}

impl ConnsoleSshHandler {
    fn new(
        host: String,
        port: u16,
        host_key_notice: Arc<StdMutex<Option<String>>>,
        mitm_error: Arc<StdMutex<Option<String>>>,
        remote_forwards: Arc<Mutex<HashMap<u32, u16>>>,
    ) -> Self {
        Self {
            host,
            port,
            host_key_notice,
            mitm_error,
            remote_forwards,
        }
    }
}

#[async_trait]
impl client::Handler for ConnsoleSshHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKey,
    ) -> Result<bool, Self::Error> {
        if let Some(home) = dirs::home_dir() {
            let _ = fs::create_dir_all(home.join(".ssh"));
        }

        match check_known_hosts(&self.host, self.port, server_public_key) {
            Ok(true) => Ok(true),
            Ok(false) => {
                let learn_res = learn_known_hosts(&self.host, self.port, server_public_key);
                let msg = match learn_res {
                    Ok(()) => format!(
                        "[connsole-ssh] TOFU: nuova host key per {}:{} salvata in ~/.ssh/known_hosts (fingerprint {}).",
                        self.host,
                        self.port,
                        server_public_key.fingerprint(HashAlg::Sha256)
                    ),
                    Err(err) => format!(
                        "[connsole-ssh] TOFU: host key accettata per {}:{} (impossibile aggiornare known_hosts: {}).",
                        self.host, self.port, err
                    ),
                };
                if let Ok(mut guard) = self.host_key_notice.lock() {
                    *guard = Some(msg);
                }
                Ok(true)
            }
            Err(russh_keys::Error::KeyChanged { line }) => {
                let alert = format!(
                    "ALERT MITM: la host key di {}:{} NON corrisponde a quella salvata in ~/.ssh/known_hosts (riga {}). Connessione interrotta per sicurezza.",
                    self.host, self.port, line
                );
                if let Ok(mut guard) = self.mitm_error.lock() {
                    *guard = Some(alert);
                }
                Ok(false)
            }
            Err(err) => {
                let _ = learn_known_hosts(&self.host, self.port, server_public_key);
                if let Ok(mut guard) = self.host_key_notice.lock() {
                    *guard = Some(format!(
                        "[connsole-ssh] TOFU: host key per {}:{} registrata (dettaglio lettura: {}).",
                        self.host, self.port, err
                    ));
                }
                Ok(true)
            }
        }
    }

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: RusshChannel<client::Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let target_local_port = self
            .remote_forwards
            .lock()
            .await
            .get(&connected_port)
            .copied();

        if let Some(local_port) = target_local_port {
            tokio::spawn(async move {
                if let Ok(mut local_stream) = TcpStream::connect(("127.0.0.1", local_port)).await {
                    let mut ssh_stream = channel.into_stream();
                    let _ = tokio::io::copy_bidirectional(&mut local_stream, &mut ssh_stream).await;
                }
            });
        }
        Ok(())
    }
}

#[allow(dead_code)]
struct ManagedSshConnection {
    session_id: String,
    host: String,
    port: u16,
    username: String,
    handle: Arc<Mutex<client::Handle<ConnsoleSshHandler>>>,
    cmd_tx: mpsc::UnboundedSender<SshChannelCommand>,
    sftp: Arc<Mutex<Option<Arc<SftpSession>>>>,
    remote_forwards: Arc<Mutex<HashMap<u32, u16>>>,
}

/// Gestore asincrono delle connessioni SSHv2, SFTP multiplexato e Port Forwarding (`russh`).
#[derive(Clone)]
pub struct SshManager {
    connections: Arc<Mutex<HashMap<String, ManagedSshConnection>>>,
    active_tunnels: Arc<Mutex<HashMap<String, ActiveTunnelRuntime>>>,
    portable_vault: PortableEncryptedVault,
    buffers: TerminalBufferRegistry,
}

impl Default for SshManager {
    fn default() -> Self {
        Self::new(
            PortableEncryptedVault::default_instance(),
            TerminalBufferRegistry::new(),
        )
    }
}

impl SshManager {
    pub fn new(portable_vault: PortableEncryptedVault, buffers: TerminalBufferRegistry) -> Self {
        Self {
            connections: Arc::new(Mutex::new(HashMap::new())),
            active_tunnels: Arc::new(Mutex::new(HashMap::new())),
            portable_vault,
            buffers,
        }
    }

    pub async fn open_ssh_pty(
        &self,
        payload: SshOpenPayload,
        on_data: Channel<Vec<u8>>,
    ) -> Result<SshOpenResponse> {
        let host = payload.host.trim().to_string();
        if host.is_empty() {
            return Err(anyhow!("Host SSH non specificato."));
        }
        let port = if payload.port == 0 { 22 } else { payload.port };
        let username = payload.username.trim().to_string();
        if username.is_empty() {
            return Err(anyhow!("Username SSH non specificato."));
        }

        let config = Arc::new(client::Config {
            inactivity_timeout: Some(Duration::from_secs(600)),
            keepalive_interval: Some(Duration::from_secs(30)),
            keepalive_max: 3,
            ..Default::default()
        });

        let host_key_notice = Arc::new(StdMutex::new(None));
        let mitm_error = Arc::new(StdMutex::new(None));
        let remote_forwards = Arc::new(Mutex::new(HashMap::new()));
        let handler = ConnsoleSshHandler::new(
            host.clone(),
            port,
            Arc::clone(&host_key_notice),
            Arc::clone(&mitm_error),
            Arc::clone(&remote_forwards),
        );

        let mut handle = match client::connect(config, (host.as_str(), port), handler).await {
            Ok(h) => h,
            Err(err) => {
                if let Ok(mut mitm) = mitm_error.lock() {
                    if let Some(alert) = mitm.take() {
                        return Err(anyhow!(alert));
                    }
                }
                return Err(anyhow!(
                    "Connessione TCP/SSH verso {}:{} fallita: {}",
                    host,
                    port,
                    err
                ));
            }
        };

        authenticate_session(&mut handle, &payload, &self.portable_vault).await?;

        let mut channel = handle
            .channel_open_session()
            .await
            .context("Impossibile aprire il canale sessione SSH")?;

        let term_type = if payload.term_type.trim().is_empty() {
            "xterm-256color".to_string()
        } else {
            payload.term_type.clone()
        };
        let cols = payload.cols.max(20) as u32;
        let rows = payload.rows.max(4) as u32;

        channel
            .request_pty(true, &term_type, cols, rows, 0, 0, &[])
            .await
            .context("Negoziazione PTY SSH fallita")?;

        if payload.true_color {
            let _ = channel.set_env(false, "COLORTERM", "truecolor").await;
        }

        channel
            .request_shell(true)
            .await
            .context("Avvio shell interattiva SSH fallito")?;

        if let Ok(mut notice) = host_key_notice.lock() {
            if let Some(msg) = notice.take() {
                let _ = on_data.send(format!("\x1b[33m{}\x1b[0m\r\n", msg).into_bytes());
            }
        }

        let pty_id = Uuid::new_v4().to_string();
        let (cmd_tx, mut cmd_rx) = mpsc::unbounded_channel::<SshChannelCommand>();
        let shared_handle = Arc::new(Mutex::new(handle));

        self.connections.lock().await.insert(
            pty_id.clone(),
            ManagedSshConnection {
                session_id: payload.session_id.clone(),
                host: host.clone(),
                port,
                username: username.clone(),
                handle: Arc::clone(&shared_handle),
                cmd_tx,
                sftp: Arc::new(Mutex::new(None)),
                remote_forwards,
            },
        );

        self.buffers.register(
            pty_id.clone(),
            "ssh".to_string(),
            format!("{}@{}:{}", username, host, port),
            "~".to_string(),
        );

        let cleanup_map = Arc::clone(&self.connections);
        let cleanup_id = pty_id.clone();
        let ring_buffers = self.buffers.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    maybe_cmd = cmd_rx.recv() => {
                        match maybe_cmd {
                            Some(SshChannelCommand::Write(bytes)) => {
                                if channel.data(&bytes[..]).await.is_err() {
                                    break;
                                }
                            }
                            Some(SshChannelCommand::Resize { cols, rows }) => {
                                let _ = channel.window_change(cols, rows, 0, 0).await;
                            }
                            Some(SshChannelCommand::Close) | None => {
                                let _ = channel.eof().await;
                                let _ = channel.close().await;
                                break;
                            }
                        }
                    }
                    maybe_msg = channel.wait() => {
                        match maybe_msg {
                            Some(ChannelMsg::Data { data }) => {
                                ring_buffers.append_output(&cleanup_id, &data);
                                if on_data.send(data.to_vec()).is_err() {
                                    break;
                                }
                            }
                            Some(ChannelMsg::ExtendedData { data, .. }) => {
                                ring_buffers.append_output(&cleanup_id, &data);
                                if on_data.send(data.to_vec()).is_err() {
                                    break;
                                }
                            }
                            Some(ChannelMsg::ExitStatus { exit_status }) => {
                                let _ = on_data.send(
                                    format!(
                                        "\r\n\x1b[90m[connsole-ssh] Sessione terminata (exit code {}).\x1b[0m\r\n",
                                        exit_status
                                    )
                                    .into_bytes(),
                                );
                            }
                            Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                                break;
                            }
                            _ => {}
                        }
                    }
                }
            }
            ring_buffers.unregister(&cleanup_id);
            cleanup_map.lock().await.remove(&cleanup_id);
        });

        Ok(SshOpenResponse {
            pty_id,
            negotiated_cipher: "russh-sshv2 (chacha20/aes-gcm)".to_string(),
            sftp_ready: true,
        })
    }

    pub async fn write_ssh_input(&self, pty_id: &str, data: &[u8]) -> Result<()> {
        let tx = self
            .connections
            .lock()
            .await
            .get(pty_id)
            .map(|c| c.cmd_tx.clone())
            .ok_or_else(|| anyhow!("Sessione SSH non trovata: {}", pty_id))?;

        tx.send(SshChannelCommand::Write(data.to_vec()))
            .map_err(|_| anyhow!("Canale SSH chiuso"))?;
        Ok(())
    }

    pub async fn resize_ssh(&self, pty_id: &str, cols: u16, rows: u16) -> Result<()> {
        let tx = self
            .connections
            .lock()
            .await
            .get(pty_id)
            .map(|c| c.cmd_tx.clone())
            .ok_or_else(|| anyhow!("Sessione SSH non trovata: {}", pty_id))?;

        tx.send(SshChannelCommand::Resize {
            cols: cols.max(20) as u32,
            rows: rows.max(4) as u32,
        })
        .map_err(|_| anyhow!("Canale SSH chiuso"))?;
        Ok(())
    }

    pub async fn close_ssh(&self, pty_id: &str) -> Result<()> {
        if let Some(conn) = self.connections.lock().await.remove(pty_id) {
            let _ = conn.cmd_tx.send(SshChannelCommand::Close);
        }
        Ok(())
    }

    // -------------------------------------------------------------------------
    // SFTP Multiplexed (`russh-sftp` sullo stesso trasporto SSH)
    // -------------------------------------------------------------------------

    async fn get_or_open_sftp(&self, pty_id: &str) -> Result<Arc<SftpSession>> {
        let (handle, sftp_slot) = {
            let guard = self.connections.lock().await;
            let conn = guard
                .get(pty_id)
                .ok_or_else(|| anyhow!("Sessione SSH non attiva per SFTP: {}", pty_id))?;
            (Arc::clone(&conn.handle), Arc::clone(&conn.sftp))
        };

        let mut slot = sftp_slot.lock().await;
        if let Some(existing) = slot.as_ref() {
            return Ok(Arc::clone(existing));
        }

        let channel = handle
            .lock()
            .await
            .channel_open_session()
            .await
            .context("Impossibile aprire canale SFTP multiplexato")?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .context("Impossibile avviare il sottosistema SFTP sul server remoto")?;

        let sftp = SftpSession::new(channel.into_stream())
            .await
            .context("Handshake SFTP fallito")?;
        let shared = Arc::new(sftp);
        *slot = Some(Arc::clone(&shared));
        Ok(shared)
    }

    pub async fn sftp_canonicalize(&self, pty_id: &str, remote_path: &str) -> Result<String> {
        let sftp = self.get_or_open_sftp(pty_id).await?;
        let target = if remote_path.trim().is_empty() || remote_path.trim() == "~" {
            "."
        } else {
            remote_path
        };
        let canonical = sftp
            .canonicalize(target)
            .await
            .with_context(|| format!("Impossibile risolvere il percorso remoto '{}'", target))?;
        Ok(canonical)
    }

    pub async fn sftp_list_dir(&self, pty_id: &str, remote_path: &str) -> Result<Vec<SftpEntry>> {
        let sftp = self.get_or_open_sftp(pty_id).await?;
        let target = if remote_path.trim().is_empty() || remote_path.trim() == "~" {
            ".".to_string()
        } else {
            remote_path.to_string()
        };

        let read_dir = sftp
            .read_dir(&target)
            .await
            .with_context(|| format!("Impossibile elencare la cartella remota '{}'", target))?;

        let mut entries = Vec::new();
        for entry in read_dir {
            let name = entry.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let meta = entry.metadata();
            let is_dir = meta.is_dir();
            let perms = format_unix_permissions(meta.permissions.unwrap_or(0), is_dir);
            let size = meta.size.unwrap_or(0);
            let modified = meta
                .mtime
                .map(|ts| format_unix_timestamp(ts as i64))
                .unwrap_or_else(|| "-".to_string());

            entries.push(SftpEntry {
                name,
                entry_type: if is_dir { "dir".to_string() } else { "file".to_string() },
                permissions: perms,
                size,
                modified,
            });
        }
        Ok(entries)
    }

    pub async fn sftp_read_file(&self, pty_id: &str, remote_path: &str) -> Result<String> {
        let sftp = self.get_or_open_sftp(pty_id).await?;
        let mut file = sftp
            .open(remote_path)
            .await
            .with_context(|| format!("Impossibile aprire '{}' in lettura SFTP", remote_path))?;

        let mut data = Vec::new();
        let mut chunk = [0u8; SFTP_CHUNK_SIZE];
        loop {
            let n = file.read(&mut chunk).await?;
            if n == 0 {
                break;
            }
            if data.len() + n > SFTP_MAX_EDITOR_BYTES {
                return Err(anyhow!(
                    "Il file supera il limite di {} MB per l'editor integrato: usa il download SFTP.",
                    SFTP_MAX_EDITOR_BYTES / (1024 * 1024)
                ));
            }
            data.extend_from_slice(&chunk[..n]);
        }

        Ok(String::from_utf8_lossy(&data).to_string())
    }

    pub async fn sftp_write_file(
        &self,
        pty_id: &str,
        remote_path: &str,
        content: &str,
    ) -> Result<()> {
        let sftp = self.get_or_open_sftp(pty_id).await?;
        let mut file = sftp
            .create(remote_path)
            .await
            .with_context(|| format!("Impossibile scrivere '{}' via SFTP", remote_path))?;

        for slice in content.as_bytes().chunks(SFTP_CHUNK_SIZE) {
            file.write_all(slice).await?;
        }
        file.flush().await?;
        Ok(())
    }

    pub async fn sftp_create_dir(&self, pty_id: &str, remote_path: &str) -> Result<()> {
        let sftp = self.get_or_open_sftp(pty_id).await?;
        sftp.create_dir(remote_path)
            .await
            .with_context(|| format!("Impossibile creare la cartella '{}'", remote_path))?;
        Ok(())
    }

    pub async fn sftp_remove(&self, pty_id: &str, remote_path: &str, is_dir: bool) -> Result<()> {
        let sftp = self.get_or_open_sftp(pty_id).await?;
        if is_dir {
            sftp.remove_dir(remote_path)
                .await
                .with_context(|| format!("Impossibile rimuovere la cartella '{}'", remote_path))?;
        } else {
            sftp.remove_file(remote_path)
                .await
                .with_context(|| format!("Impossibile rimuovere il file '{}'", remote_path))?;
        }
        Ok(())
    }

    /// Download asincrono chunked (64 KiB) con Channel di progresso — evita freeze su `\\Client\C$`.
    pub async fn sftp_download_file(
        &self,
        pty_id: &str,
        remote_path: &str,
        local_path: &str,
        on_progress: Channel<SftpTransferProgress>,
    ) -> Result<u64> {
        let sftp = self.get_or_open_sftp(pty_id).await?;
        let total_bytes = sftp
            .metadata(remote_path)
            .await
            .ok()
            .and_then(|m| m.size)
            .unwrap_or(0);

        let mut remote_file = sftp
            .open(remote_path)
            .await
            .with_context(|| format!("Impossibile aprire '{}' per il download", remote_path))?;

        if let Some(parent) = PathBuf::from(local_path).parent() {
            let _ = tokio::fs::create_dir_all(parent).await;
        }
        let mut local_file = tokio::fs::File::create(local_path)
            .await
            .with_context(|| format!("Impossibile creare il file locale '{}'", local_path))?;

        let mut buf = vec![0u8; SFTP_CHUNK_SIZE];
        let mut transferred: u64 = 0;

        loop {
            let n = remote_file.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            local_file.write_all(&buf[..n]).await?;
            transferred += n as u64;

            let percent = if total_bytes > 0 {
                ((transferred * 100) / total_bytes).min(100) as u8
            } else {
                50
            };
            let _ = on_progress.send(SftpTransferProgress {
                transferred_bytes: transferred,
                total_bytes,
                percent,
                done: false,
            });
        }

        local_file.flush().await?;
        let _ = on_progress.send(SftpTransferProgress {
            transferred_bytes: transferred,
            total_bytes: total_bytes.max(transferred),
            percent: 100,
            done: true,
        });
        Ok(transferred)
    }

    /// Upload asincrono chunked (64 KiB) con Channel di progresso — evita freeze su `\\Client\C$`.
    pub async fn sftp_upload_file(
        &self,
        pty_id: &str,
        local_path: &str,
        remote_path: &str,
        on_progress: Channel<SftpTransferProgress>,
    ) -> Result<u64> {
        let sftp = self.get_or_open_sftp(pty_id).await?;
        let mut local_file = tokio::fs::File::open(local_path)
            .await
            .with_context(|| format!("Impossibile aprire il file locale '{}'", local_path))?;
        let total_bytes = local_file.metadata().await.map(|m| m.len()).unwrap_or(0);

        let mut remote_file = sftp
            .create(remote_path)
            .await
            .with_context(|| format!("Impossibile creare il file remoto '{}'", remote_path))?;

        let mut buf = vec![0u8; SFTP_CHUNK_SIZE];
        let mut transferred: u64 = 0;

        loop {
            let n = local_file.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            remote_file.write_all(&buf[..n]).await?;
            transferred += n as u64;

            let percent = if total_bytes > 0 {
                ((transferred * 100) / total_bytes).min(100) as u8
            } else {
                50
            };
            let _ = on_progress.send(SftpTransferProgress {
                transferred_bytes: transferred,
                total_bytes,
                percent,
                done: false,
            });
        }

        remote_file.flush().await?;
        let _ = on_progress.send(SftpTransferProgress {
            transferred_bytes: transferred,
            total_bytes: total_bytes.max(transferred),
            percent: 100,
            done: true,
        });
        Ok(transferred)
    }

    // -------------------------------------------------------------------------
    // SSH Tunnels: -L (direct-tcpip), -R (tcpip-forward), -D (SOCKS5)
    // -------------------------------------------------------------------------

    async fn find_handle_for_session(
        &self,
        session_id: &str,
    ) -> Option<(
        Arc<Mutex<client::Handle<ConnsoleSshHandler>>>,
        Arc<Mutex<HashMap<u32, u16>>>,
    )> {
        let guard = self.connections.lock().await;
        if let Some(conn) = guard.get(session_id) {
            return Some((Arc::clone(&conn.handle), Arc::clone(&conn.remote_forwards)));
        }
        guard
            .values()
            .find(|c| c.session_id == session_id)
            .map(|c| (Arc::clone(&c.handle), Arc::clone(&c.remote_forwards)))
    }

    pub async fn start_tunnel(&self, spec: TunnelSpec) -> Result<ActiveTunnelInfo> {
        // Se già attivo con lo stesso ID, ritorna le info esistenti
        if let Some(existing) = self.active_tunnels.lock().await.get(&spec.id) {
            return Ok(existing.info.clone());
        }

        let (handle, remote_forwards) = self
            .find_handle_for_session(&spec.session_id)
            .await
            .ok_or_else(|| {
                anyhow!(
                    "Nessuna connessione SSH attiva per la sessione '{}'. Apri prima la sessione SSH.",
                    spec.session_id
                )
            })?;

        match spec.tunnel_type.as_str() {
            "remote" => {
                let remote_port = spec.remote_port as u32;
                remote_forwards
                    .lock()
                    .await
                    .insert(remote_port, spec.local_port);

                handle
                    .lock()
                    .await
                    .tcpip_forward("127.0.0.1", remote_port)
                    .await
                    .with_context(|| {
                        format!(
                            "tcpip-forward (-R) sulla porta remota {} fallito",
                            spec.remote_port
                        )
                    })?;

                let info = ActiveTunnelInfo {
                    id: spec.id.clone(),
                    bound_local_port: spec.local_port,
                    used_ephemeral_fallback: false,
                };
                self.active_tunnels.lock().await.insert(
                    spec.id,
                    ActiveTunnelRuntime {
                        info: info.clone(),
                        shutdown_tx: None,
                        remote_cleanup: Some((handle, remote_port, remote_forwards)),
                    },
                );
                Ok(info)
            }
            "dynamic" => {
                let (listener, used_ephemeral_fallback) =
                    bind_local_listener(spec.local_port, spec.allow_ephemeral_fallback).await?;
                let bound_local_port = listener.local_addr()?.port();
                let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();

                let tunnel_handle = Arc::clone(&handle);
                tokio::spawn(async move {
                    loop {
                        tokio::select! {
                            _ = &mut shutdown_rx => break,
                            accepted = listener.accept() => {
                                let Ok((stream, peer)) = accepted else { break };
                                let h = Arc::clone(&tunnel_handle);
                                tokio::spawn(async move {
                                    let _ = handle_socks5_client(stream, peer, h).await;
                                });
                            }
                        }
                    }
                });

                let info = ActiveTunnelInfo {
                    id: spec.id.clone(),
                    bound_local_port,
                    used_ephemeral_fallback,
                };
                self.active_tunnels.lock().await.insert(
                    spec.id,
                    ActiveTunnelRuntime {
                        info: info.clone(),
                        shutdown_tx: Some(shutdown_tx),
                        remote_cleanup: None,
                    },
                );
                Ok(info)
            }
            _ => {
                // "local" (-L direct-tcpip)
                let (listener, used_ephemeral_fallback) =
                    bind_local_listener(spec.local_port, spec.allow_ephemeral_fallback).await?;
                let bound_local_port = listener.local_addr()?.port();
                let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();

                let tunnel_handle = Arc::clone(&handle);
                let remote_host = spec.remote_host.clone();
                let remote_port = spec.remote_port as u32;

                tokio::spawn(async move {
                    loop {
                        tokio::select! {
                            _ = &mut shutdown_rx => break,
                            accepted = listener.accept() => {
                                let Ok((mut inbound, peer)) = accepted else { break };
                                let h = Arc::clone(&tunnel_handle);
                                let dst_host = remote_host.clone();
                                tokio::spawn(async move {
                                    let open_res = h
                                        .lock()
                                        .await
                                        .channel_open_direct_tcpip(
                                            dst_host,
                                            remote_port,
                                            peer.ip().to_string(),
                                            peer.port() as u32,
                                        )
                                        .await;
                                    if let Ok(ch) = open_res {
                                        let mut ssh_stream = ch.into_stream();
                                        let _ = tokio::io::copy_bidirectional(
                                            &mut inbound,
                                            &mut ssh_stream,
                                        )
                                        .await;
                                    }
                                });
                            }
                        }
                    }
                });

                let info = ActiveTunnelInfo {
                    id: spec.id.clone(),
                    bound_local_port,
                    used_ephemeral_fallback,
                };
                self.active_tunnels.lock().await.insert(
                    spec.id,
                    ActiveTunnelRuntime {
                        info: info.clone(),
                        shutdown_tx: Some(shutdown_tx),
                        remote_cleanup: None,
                    },
                );
                Ok(info)
            }
        }
    }

    pub async fn stop_tunnel(&self, tunnel_id: &str) -> Result<()> {
        if let Some(mut runtime) = self.active_tunnels.lock().await.remove(tunnel_id) {
            if let Some(tx) = runtime.shutdown_tx.take() {
                let _ = tx.send(());
            }
            if let Some((handle, remote_port, remote_forwards)) = runtime.remote_cleanup.take() {
                remote_forwards.lock().await.remove(&remote_port);
                let _ = handle
                    .lock()
                    .await
                    .cancel_tcpip_forward("127.0.0.1", remote_port)
                    .await;
            }
        }
        Ok(())
    }
}

async fn bind_local_listener(
    local_port: u16,
    allow_ephemeral_fallback: bool,
) -> Result<(TcpListener, bool)> {
    match TcpListener::bind(("127.0.0.1", local_port)).await {
        Ok(l) => Ok((l, false)),
        Err(_) if allow_ephemeral_fallback => {
            let ephemeral = TcpListener::bind(("127.0.0.1", 0)).await?;
            Ok((ephemeral, true))
        }
        Err(err) => Err(anyhow!(
            "Porta locale {} occupata (attiva fallback effimero per RDSH): {}",
            local_port,
            err
        )),
    }
}

/// Minimal RFC 1928 SOCKS5 CONNECT handler over SSH `direct-tcpip`.
async fn handle_socks5_client(
    mut stream: TcpStream,
    peer: std::net::SocketAddr,
    handle: Arc<Mutex<client::Handle<ConnsoleSshHandler>>>,
) -> Result<()> {
    // 1. Greeting: VER | NMETHODS | METHODS...
    let mut head = [0u8; 2];
    stream.read_exact(&mut head).await?;
    if head[0] != 0x05 {
        return Err(anyhow!("Versione SOCKS non supportata"));
    }
    let mut methods = vec![0u8; head[1] as usize];
    stream.read_exact(&mut methods).await?;
    // Risponde NO AUTH (0x00)
    stream.write_all(&[0x05, 0x00]).await?;

    // 2. Request: VER | CMD | RSV | ATYP | DST.ADDR | DST.PORT
    let mut req = [0u8; 4];
    stream.read_exact(&mut req).await?;
    if req[0] != 0x05 || req[1] != 0x01 {
        let _ = stream
            .write_all(&[0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
            .await;
        return Err(anyhow!("Comando SOCKS5 non supportato (solo CONNECT)"));
    }

    let dest_host = match req[3] {
        0x01 => {
            let mut addr = [0u8; 4];
            stream.read_exact(&mut addr).await?;
            Ipv4Addr::from(addr).to_string()
        }
        0x03 => {
            let mut len = [0u8; 1];
            stream.read_exact(&mut len).await?;
            let mut domain = vec![0u8; len[0] as usize];
            stream.read_exact(&mut domain).await?;
            String::from_utf8_lossy(&domain).to_string()
        }
        0x04 => {
            let mut addr = [0u8; 16];
            stream.read_exact(&mut addr).await?;
            Ipv6Addr::from(addr).to_string()
        }
        _ => return Err(anyhow!("Tipo indirizzo SOCKS5 non valido")),
    };

    let mut port_buf = [0u8; 2];
    stream.read_exact(&mut port_buf).await?;
    let dest_port = u16::from_be_bytes(port_buf);

    let channel = match handle
        .lock()
        .await
        .channel_open_direct_tcpip(
            dest_host,
            dest_port as u32,
            peer.ip().to_string(),
            peer.port() as u32,
        )
        .await
    {
        Ok(ch) => ch,
        Err(err) => {
            let _ = stream
                .write_all(&[0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .await;
            return Err(err.into());
        }
    };

    // Reply: succeeded
    stream
        .write_all(&[0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0])
        .await?;

    let mut ssh_stream = channel.into_stream();
    let _ = tokio::io::copy_bidirectional(&mut stream, &mut ssh_stream).await;
    Ok(())
}

fn format_unix_permissions(mode: u32, is_dir: bool) -> String {
    let mut s = String::with_capacity(10);
    s.push(if is_dir { 'd' } else { '-' });
    let flags = [
        (0o400, 'r'),
        (0o200, 'w'),
        (0o100, 'x'),
        (0o040, 'r'),
        (0o020, 'w'),
        (0o010, 'x'),
        (0o004, 'r'),
        (0o002, 'w'),
        (0o001, 'x'),
    ];
    for (bit, ch) in flags {
        s.push(if mode & bit != 0 { ch } else { '-' });
    }
    s
}

fn format_unix_timestamp(secs: i64) -> String {
    // Formato compatto ISO-like senza dipendenze extra (UTC)
    if secs <= 0 {
        return "-".to_string();
    }
    let days = secs / 86_400;
    let rem = secs % 86_400;
    let hours = rem / 3_600;
    let mins = (rem % 3_600) / 60;
    // Calcolo calendario civile (algoritmo Howard Hinnant)
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02} {:02}:{:02}", year, m, d, hours, mins)
}

async fn authenticate_session(
    handle: &mut client::Handle<ConnsoleSshHandler>,
    payload: &SshOpenPayload,
    portable_vault: &PortableEncryptedVault,
) -> Result<()> {
    let username = payload.username.trim();
    match payload.auth_method.as_str() {
        "ssh-key" => {
            let key_path = resolve_ssh_key_path(payload.key_path.as_deref())?;
            let passphrase = payload.passphrase.as_deref();
            let key_pair = load_secret_key(&key_path, passphrase).with_context(|| {
                format!(
                    "Impossibile caricare la chiave privata SSH da {}",
                    key_path.display()
                )
            })?;
            let key_with_hash = PrivateKeyWithHashAlg::new(Arc::new(key_pair), None)
                .context("Impossibile preparare la chiave privata SSH")?;
            let ok = handle
                .authenticate_publickey(username, key_with_hash)
                .await
                .context("Errore durante autenticazione SSH publickey")?;
            if !ok {
                return Err(anyhow!(
                    "Autenticazione con chiave privata ({}) rifiutata dal server.",
                    key_path.display()
                ));
            }
            Ok(())
        }
        "agent" => authenticate_via_agent(handle, username).await,
        "credential-manager" | "portable-vault" => {
            let scoped_key = format!("ssh:{}:{}", payload.session_id, username);
            let secret = if let Some(ref pwd) = payload.password {
                Some(pwd.clone())
            } else if payload.auth_method == "portable-vault" {
                portable_vault
                    .load_secret(&scoped_key)
                    .ok()
                    .flatten()
                    .or_else(|| portable_vault.load_secret(&payload.session_id).ok().flatten())
            } else {
                let vault = WindowsCredentialManager::default();
                vault
                    .load_secret(&scoped_key)
                    .ok()
                    .flatten()
                    .or_else(|| vault.load_secret(&payload.session_id).ok().flatten())
            };

            let Some(password) = secret else {
                return Err(anyhow!(
                    "Nessuna password salvata nel Vault per '{}@{}' (sessione {}).",
                    username,
                    payload.host,
                    payload.session_id
                ));
            };

            let ok = handle
                .authenticate_password(username, password)
                .await
                .context("Errore durante autenticazione SSH con password")?;
            if !ok {
                return Err(anyhow!(
                    "Autenticazione con password rifiutata per '{}@{}'.",
                    username,
                    payload.host
                ));
            }
            Ok(())
        }
        other => Err(anyhow!("Metodo di autenticazione SSH non supportato: {}", other)),
    }
}

fn resolve_ssh_key_path(configured: Option<&str>) -> Result<PathBuf> {
    if let Some(raw) = configured {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return Ok(expand_tilde(trimmed));
        }
    }

    if let Some(home) = dirs::home_dir() {
        for candidate in ["id_ed25519", "id_ecdsa", "id_rsa"] {
            let p = home.join(".ssh").join(candidate);
            if p.is_file() {
                return Ok(p);
            }
        }
    }

    Err(anyhow!(
        "Nessuna chiave privata SSH trovata (specifica keyPath o genera ~/.ssh/id_ed25519)."
    ))
}

fn expand_tilde(path: &str) -> PathBuf {
    if let Some(rest) = path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(path)
}

#[cfg(windows)]
async fn authenticate_via_agent(
    handle: &mut client::Handle<ConnsoleSshHandler>,
    username: &str,
) -> Result<()> {
    use russh_keys::agent::client::AgentClient;

    if let Ok(mut agent) = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await {
        if let Ok(identities) = agent.request_identities().await {
            for identity in identities {
                if matches!(
                    handle
                        .authenticate_publickey_with(username, identity, &mut agent)
                        .await,
                    Ok(true)
                ) {
                    return Ok(());
                }
            }
        }
    }

    let mut pageant_agent = AgentClient::connect_pageant().await;
    if let Ok(identities) = pageant_agent.request_identities().await {
        for identity in identities {
            if matches!(
                handle
                    .authenticate_publickey_with(username, identity, &mut pageant_agent)
                    .await,
                Ok(true)
            ) {
                return Ok(());
            }
        }
    }

    Err(anyhow!(
        "Nessuna chiave valida trovata su Windows OpenSSH Agent o Pageant per l'utente '{}'.",
        username
    ))
}

#[cfg(not(windows))]
async fn authenticate_via_agent(
    handle: &mut client::Handle<ConnsoleSshHandler>,
    username: &str,
) -> Result<()> {
    use russh_keys::agent::client::AgentClient;

    let mut agent = AgentClient::connect_env()
        .await
        .context("SSH_AUTH_SOCK non disponibile")?;
    let identities = agent
        .request_identities()
        .await
        .context("Impossibile leggere le chiavi da ssh-agent")?;

    for identity in identities {
        if matches!(
            handle
                .authenticate_publickey_with(username, identity, &mut agent)
                .await,
            Ok(true)
        ) {
            return Ok(());
        }
    }

    Err(anyhow!(
        "Nessuna chiave accettata da ssh-agent per '{}'.",
        username
    ))
}
