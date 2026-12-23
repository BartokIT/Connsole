mod msys2;

use crate::mcp::TerminalBufferRegistry;
use anyhow::{anyhow, Context, Result};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyEnvConfig {
    pub http_proxy: Option<String>,
    pub https_proxy: Option<String>,
    pub no_proxy: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPtyRequest {
    /// "powershell" | "wsl" | "msys2" | "cmd"
    pub shell: String,
    pub cwd: Option<String>,
    pub cols: u16,
    pub rows: u16,
    /// Distribuzione WSL opzionale (es. "Ubuntu")
    pub wsl_distro: Option<String>,
    /// Proxy opzionale (di sistema o manuale) da propagare a curl, npm, winget, ecc.
    #[serde(default)]
    pub proxy_env: Option<ProxyEnvConfig>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyOpenResponse {
    pub pty_id: String,
    pub backend: String,
}

struct ManagedPty {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

/// Gestore thread-safe delle sessioni ConPTY locali (PowerShell 7, WSL2, MSYS2, CMD).
#[derive(Default, Clone)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, Arc<Mutex<ManagedPty>>>>>,
    buffers: TerminalBufferRegistry,
}

impl PtyManager {
    pub fn new(buffers: TerminalBufferRegistry) -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            buffers,
        }
    }

    pub fn open_local(
        &self,
        req: LocalPtyRequest,
        on_data: Channel<Vec<u8>>,
    ) -> Result<PtyOpenResponse> {
        // Prepara la shell prima del ConPTY: il primo avvio di MSYS2 può richiedere l'estrazione
        let mut cmd = build_shell_command(&req, &on_data)?;

        let pty_system = native_pty_system();
        let size = PtySize {
            rows: req.rows.max(4),
            cols: req.cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        };

        let pair = pty_system
            .openpty(size)
            .context("Impossibile aprire un'istanza ConPTY locale")?;

        // MSYS2 risolve da sé il percorso iniziale (accetta anche /c/... e /home/...)
        if let Some(ref cwd) = req.cwd.as_ref().filter(|_| req.shell != "msys2") {
            if !cwd.trim().is_empty() && !cwd.starts_with('/') {
                cmd.cwd(cwd);
            }
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");

        if let Some(ref proxy) = req.proxy_env {
            if let Some(ref hp) = proxy.http_proxy {
                let v = hp.trim();
                if !v.is_empty() {
                    cmd.env("HTTP_PROXY", v);
                    cmd.env("http_proxy", v);
                    cmd.env("npm_config_proxy", v);
                }
            }
            if let Some(ref hsp) = proxy.https_proxy {
                let v = hsp.trim();
                if !v.is_empty() {
                    cmd.env("HTTPS_PROXY", v);
                    cmd.env("https_proxy", v);
                    cmd.env("ALL_PROXY", v);
                    cmd.env("npm_config_https_proxy", v);
                }
            }
            if let Some(ref np) = proxy.no_proxy {
                let v = np.trim();
                if !v.is_empty() {
                    cmd.env("NO_PROXY", v);
                    cmd.env("no_proxy", v);
                }
            }
        }

        let child = pair
            .slave
            .spawn_command(cmd)
            .context("Impossibile avviare la shell nel ConPTY")?;

        let mut reader = pair
            .master
            .try_clone_reader()
            .context("Impossibile clonare lo stream di lettura ConPTY")?;
        let writer = pair
            .master
            .take_writer()
            .context("Impossibile ottenere lo stream di scrittura ConPTY")?;

        let pty_id = Uuid::new_v4().to_string();
        let entry = Arc::new(Mutex::new(ManagedPty {
            master: pair.master,
            writer,
            child,
        }));

        self.sessions
            .lock()
            .map_err(|_| anyhow!("Lock PtyManager corrotto"))?
            .insert(pty_id.clone(), entry);

        self.buffers.register(
            pty_id.clone(),
            req.shell.clone(),
            format!("conpty:{}", req.shell),
            req.cwd.clone().unwrap_or_default(),
        );

        // Thread dedicato allo streaming raw VT100/ANSI verso xterm.js tramite Tauri v2 Channel
        let cleanup_map = Arc::clone(&self.sessions);
        let cleanup_id = pty_id.clone();
        let ring_buffers = self.buffers.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        ring_buffers.append_output(&cleanup_id, &buf[..n]);
                        if on_data.send(buf[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
            ring_buffers.unregister(&cleanup_id);
            if let Ok(mut guard) = cleanup_map.lock() {
                guard.remove(&cleanup_id);
            }
        });

        Ok(PtyOpenResponse {
            pty_id,
            backend: format!("conpty:{}", req.shell),
        })
    }

    pub fn write_input(&self, pty_id: &str, data: &[u8]) -> Result<()> {
        let session = self
            .sessions
            .lock()
            .map_err(|_| anyhow!("Lock PtyManager corrotto"))?
            .get(pty_id)
            .cloned()
            .ok_or_else(|| anyhow!("Sessione PTY non trovata: {}", pty_id))?;

        let mut guard = session
            .lock()
            .map_err(|_| anyhow!("Lock sessione PTY corrotto"))?;
        guard.writer.write_all(data)?;
        guard.writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, pty_id: &str, cols: u16, rows: u16) -> Result<()> {
        let session = self
            .sessions
            .lock()
            .map_err(|_| anyhow!("Lock PtyManager corrotto"))?
            .get(pty_id)
            .cloned()
            .ok_or_else(|| anyhow!("Sessione PTY non trovata: {}", pty_id))?;

        let guard = session
            .lock()
            .map_err(|_| anyhow!("Lock sessione PTY corrotto"))?;
        guard.master.resize(PtySize {
            rows: rows.max(4),
            cols: cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        })?;
        Ok(())
    }

    pub fn close(&self, pty_id: &str) -> Result<()> {
        let removed = self
            .sessions
            .lock()
            .map_err(|_| anyhow!("Lock PtyManager corrotto"))?
            .remove(pty_id);

        if let Some(session) = removed {
            if let Ok(mut guard) = session.lock() {
                let _ = guard.child.kill();
            }
        }
        Ok(())
    }

    pub fn broadcast_input(&self, pty_ids: &[String], data: &[u8]) -> usize {
        let mut delivered = 0;
        for id in pty_ids {
            if self.write_input(id, data).is_ok() {
                delivered += 1;
            }
        }
        delivered
    }
}

fn build_shell_command(
    req: &LocalPtyRequest,
    on_data: &Channel<Vec<u8>>,
) -> Result<CommandBuilder> {
    let cmd = match req.shell.to_lowercase().as_str() {
        "wsl" => {
            let mut cmd = CommandBuilder::new("wsl.exe");
            if let Some(ref distro) = req.wsl_distro {
                if !distro.trim().is_empty() {
                    cmd.arg("-d");
                    cmd.arg(distro);
                }
            }
            if let Some(ref cwd) = req.cwd {
                if cwd.starts_with('/') {
                    cmd.arg("--cd");
                    cmd.arg(cwd);
                }
            }
            cmd
        }
        "msys2" => {
            let root = msys2::ensure_installed(&|message| {
                let _ = on_data.send(message.as_bytes().to_vec());
            })?;
            let mut cmd = CommandBuilder::new(msys2::bash_path(&root));
            cmd.arg("--login");
            cmd.arg("-i");
            cmd.env("MSYSTEM", "UCRT64");
            // Un eventuale HOME di Windows (es. impostato per Git) non deve sostituire /home/<utente>
            cmd.env_remove("HOME");
            let start_dir = req
                .cwd
                .as_deref()
                .filter(|cwd| !cwd.trim().is_empty())
                .map(|cwd| msys2::resolve_cwd(&root, cwd))
                .filter(|dir| dir.is_dir());
            if let Some(dir) = start_dir {
                // Senza CHERE_INVOKING il profilo di login torna sempre nella home
                cmd.env("CHERE_INVOKING", "1");
                cmd.cwd(dir);
            }
            cmd
        }
        "cmd" => CommandBuilder::new("cmd.exe"),
        _ => {
            // Preferisce PowerShell 7 (pwsh.exe), con fallback automatico su Windows PowerShell
            let exe = if command_exists_in_path("pwsh.exe") {
                "pwsh.exe"
            } else {
                "powershell.exe"
            };
            let mut cmd = CommandBuilder::new(exe);
            cmd.arg("-NoLogo");
            cmd
        }
    };
    Ok(cmd)
}

fn command_exists_in_path(binary: &str) -> bool {
    let Ok(path_var) = std::env::var("PATH") else {
        return false;
    };
    std::env::split_paths(&path_var).any(|dir| dir.join(binary).is_file())
}
