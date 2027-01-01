#[cfg(windows)]
mod bash;

use crate::mcp::TerminalBufferRegistry;
use crate::proxy::{ProxyEnv, ProxySettings};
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
pub struct LocalPtyRequest {
    /// Windows: "powershell" | "wsl" | "bash" | "cmd"
    /// macOS/Unix: "zsh" | "bash" | "fish" | "sh" (o fallback su $SHELL)
    pub shell: String,
    pub cwd: Option<String>,
    pub cols: u16,
    pub rows: u16,
    /// Distribuzione WSL opzionale (es. "Ubuntu")
    pub wsl_distro: Option<String>,
    /// Impostazioni proxy da applicare e propagare a curl, npm, git, ecc.
    #[serde(default)]
    pub proxy: Option<ProxySettings>,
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

/// Gestore thread-safe delle sessioni ConPTY locali (PowerShell 7, WSL2, bash incorporata, CMD).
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
        proxy_env: Option<ProxyEnv>,
        on_data: Channel<Vec<u8>>,
    ) -> Result<PtyOpenResponse> {
        // Prepara la shell prima del ConPTY: il primo avvio della bash incorporata la estrae su disco
        let mut cmd = build_shell_command(&req)?;

        let pty_system = native_pty_system();
        let size = PtySize {
            rows: req.rows.max(4),
            cols: req.cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        };

        let pair = pty_system
            .openpty(size)
            .context("Impossibile aprire un'istanza PTY locale")?;

        #[cfg(windows)]
        {
            // La bash incorporata risolve da sé il percorso iniziale (accetta anche /c/...)
            if let Some(ref cwd) = req.cwd.as_ref().filter(|_| req.shell != "bash") {
                if !cwd.trim().is_empty() && !cwd.starts_with('/') {
                    cmd.cwd(cwd);
                }
            }
        }
        #[cfg(not(windows))]
        {
            if let Some(dir) = resolve_unix_cwd(req.cwd.as_deref()) {
                cmd.cwd(dir);
            }
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");

        if let Some(ref proxy) = proxy_env {
            for (name, value) in proxy.vars() {
                cmd.env(name, value);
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

        let backend_label = if cfg!(windows) {
            format!("conpty:{}", req.shell)
        } else {
            format!("pty:{}", req.shell)
        };

        self.buffers.register(
            pty_id.clone(),
            req.shell.clone(),
            backend_label.clone(),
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
            backend: backend_label,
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

#[cfg(windows)]
fn build_shell_command(req: &LocalPtyRequest) -> Result<CommandBuilder> {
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
        "bash" => {
            let root = bash::ensure_installed()?;
            let mut cmd = CommandBuilder::new(bash::bash_path(&root));
            cmd.arg("--login");
            cmd.arg("-i");
            // La home è quella di Windows, salvo un HOME già impostato dall'utente
            let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"));
            if let Some(ref home) = home {
                cmd.env("HOME", home);
            }
            let start_dir = req
                .cwd
                .as_deref()
                .filter(|cwd| !cwd.trim().is_empty())
                .map(|cwd| bash::resolve_cwd(&root, cwd))
                .filter(|dir| dir.is_dir())
                .or_else(|| std::env::var_os("USERPROFILE").map(Into::into));
            if let Some(dir) = start_dir {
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

#[cfg(not(windows))]
fn resolve_unix_cwd(cwd: Option<&str>) -> Option<std::path::PathBuf> {
    let raw = cwd.map(str::trim).filter(|s| !s.is_empty());
    let candidate = match raw {
        Some("~") => dirs::home_dir(),
        Some(path) => {
            if let Some(rest) = path.strip_prefix("~/") {
                dirs::home_dir().map(|h| h.join(rest))
            } else {
                Some(std::path::PathBuf::from(path))
            }
        }
        None => dirs::home_dir(),
    };
    candidate.filter(|p| p.is_dir()).or_else(dirs::home_dir)
}

#[cfg(not(windows))]
fn resolve_unix_shell_binary(candidates: &[&str]) -> Option<String> {
    for candidate in candidates {
        let p = std::path::Path::new(candidate);
        if p.is_absolute() {
            if p.is_file() {
                return Some((*candidate).to_string());
            }
        } else if command_exists_in_path(candidate) {
            return Some((*candidate).to_string());
        }
    }
    None
}

#[cfg(not(windows))]
fn build_shell_command(req: &LocalPtyRequest) -> Result<CommandBuilder> {
    let default_shell = std::env::var("SHELL")
        .ok()
        .filter(|s| !s.trim().is_empty() && std::path::Path::new(s).is_file())
        .unwrap_or_else(|| "/bin/zsh".to_string());

    let (exe, login_flag) = match req.shell.to_lowercase().as_str() {
        "zsh" => (
            resolve_unix_shell_binary(&["/bin/zsh", "/opt/homebrew/bin/zsh", "/usr/local/bin/zsh", "zsh"])
                .unwrap_or(default_shell),
            true,
        ),
        "bash" => (
            resolve_unix_shell_binary(&["/opt/homebrew/bin/bash", "/usr/local/bin/bash", "/bin/bash", "bash"])
                .unwrap_or(default_shell),
            true,
        ),
        "fish" => (
            resolve_unix_shell_binary(&["/opt/homebrew/bin/fish", "/usr/local/bin/fish", "fish"])
                .ok_or_else(|| anyhow!("Shell 'fish' non trovata su questo sistema"))?,
            true,
        ),
        "sh" => ("/bin/sh".to_string(), false),
        _ => (default_shell, true),
    };

    let mut cmd = CommandBuilder::new(exe);
    if login_flag {
        cmd.arg("-l");
    }
    Ok(cmd)
}

fn command_exists_in_path(binary: &str) -> bool {
    let Ok(path_var) = std::env::var("PATH") else {
        return false;
    };
    std::env::split_paths(&path_var).any(|dir| dir.join(binary).is_file())
}
