export interface RustCrateSpec {
  name: string;
  version: string;
  category: 'SSH & Rete' | 'PTY & OS' | 'Sicurezza' | 'Storage & IPC' | 'Frontend';
  purpose: string;
  citrixNote: string;
}

export const RUST_CRATES: RustCrateSpec[] = [
  {
    name: 'tauri',
    version: '2.x',
    category: 'Storage & IPC',
    purpose: 'Guscio applicativo Windows (WebView2), gestione finestre e IPC Channel binari.',
    citrixNote: 'Usa WEBVIEW2_USER_DATA_FOLDER in %LOCALAPPDATA% e fallback titlebar Win32.',
  },
  {
    name: 'russh',
    version: '0.46+',
    category: 'SSH & Rete',
    purpose: 'Client SSHv2 puro Rust asincrono su tokio con multiplexing canali PTY, SFTP e forwarding.',
    citrixNote: 'Zero dipendenze da ssh.exe; chiusura pulita socket al logoff della sessione RDSH.',
  },
  {
    name: 'russh-sftp',
    version: '2.x',
    category: 'SSH & Rete',
    purpose: 'Sottosistema SFTP v3 asincrono sullo stesso trasporto TCP/SSH senza doppia autenticazione.',
    citrixNote: 'Streaming a chunk asincroni per non bloccare I/O lento su \\\\Client\\C$.',
  },
  {
    name: 'portable-pty',
    version: '0.8+',
    category: 'PTY & OS',
    purpose: 'Wrapper nativo Windows ConPTY per PowerShell 7, CMD e WSL2 con resize SIGWINCH.',
    citrixNote: 'ConPTY nativo su Windows Server 2019/2022/2025 VDA senza driver esterni.',
  },
  {
    name: 'tokio',
    version: '1.x',
    category: 'SSH & Rete',
    purpose: 'Runtime asincrono multi-thread per streaming terminale, keepalive e tunnel TCP.',
    citrixNote: 'Worker thread limitati (es. 2-4) per non contendersi core condivisi su server RDSH.',
  },
  {
    name: 'windows-sys',
    version: '0.59+',
    category: 'PTY & OS',
    purpose: 'Binding Win32 per GetSystemMetrics(SM_REMOTESESSION), Mutex Local\\ e Citrix VIP.',
    citrixNote: 'Rileva automaticamente sessione Citrix/RDP e adatta rendering e sicurezza.',
  },
  {
    name: 'keyring',
    version: '3.x',
    category: 'Sicurezza',
    purpose: 'Accesso diretto a Windows Credential Manager (DPAPI) su workstation locali.',
    citrixNote: 'Affiancato al Vault portabile quando DPAPI non esegue roaming tra VDA.',
  },
  {
    name: 'argon2 + aes-gcm',
    version: '0.5 / 0.10',
    category: 'Sicurezza',
    purpose: 'Vault cifrato portabile in %APPDATA% per credenziali e chiavi SSH su farm Citrix/FSLogix.',
    citrixNote: 'Consente roaming sicuro tra server VDA non persistenti indipendente da DPAPI.',
  },
  {
    name: 'rusqlite',
    version: '0.32+',
    category: 'Storage & IPC',
    purpose: 'Database locale per albero sessioni, cronologia, macro e configurazioni tunnel.',
    citrixNote: 'Modalità journal DELETE/TRUNCATE se %APPDATA% è su share SMB Citrix UPM.',
  },
  {
    name: '@xterm/xterm + addons',
    version: '5.5+',
    category: 'Frontend',
    purpose: 'Emulatore VT/Xterm con TrueColor 24-bit, Unicode 11, Mouse SGR 1006, WebGL e Fit.',
    citrixNote: 'Disattiva addon-webgl in sessione RDSH senza vGPU; usa Canvas/DOM a 30fps.',
  },
];

export interface TuiCapabilityRow {
  capability: string;
  sequence: string;
  requiredBy: string;
  implementation: string;
}

export const TUI_CAPABILITIES: TuiCapabilityRow[] = [
  {
    capability: 'TrueColor 24-bit & Palette',
    sequence: 'TERM=xterm-256color · COLORTERM=truecolor',
    requiredBy: 'Textual, Ratatui, Neovim, tmux RGB',
    implementation: 'Inviato in russh via request_pty() + set_env() prima di request_shell().',
  },
  {
    capability: 'Alternate Screen Buffer',
    sequence: 'CSI ?1049h / ?1049l',
    requiredBy: 'tmux, Textual, htop, vim, lazygit',
    implementation: 'Gestito nativamente da xterm.js; mette in pausa il sync automatico SFTP.',
  },
  {
    capability: 'Mouse Tracking SGR & Focus',
    sequence: 'CSI ?1000h · ?1002h · ?1003h · ?1006h · ?1004h',
    requiredBy: 'Widget Textual (click/hover/scroll), tmux mouse on',
    implementation: 'xterm.js inoltra eventi SGR al PTY; Shift+Click bypassa per selezione testo locale.',
  },
  {
    capability: 'Synchronized Output',
    sequence: 'DEC Mode 2026 (CSI ?2026h / l)',
    requiredBy: 'Textual (repaint widget flicker-free), tmux 3.3+',
    implementation: 'Supportato in xterm.js v5+ per evitare tearing durante i redraw rapidi.',
  },
  {
    capability: 'Propagazione Resize (SIGWINCH)',
    sequence: 'SSH_MSG_CHANNEL_REQUEST "window-change"',
    requiredBy: 'Tutti i layout responsive TUI e split tmux',
    implementation: 'ResizeObserver -> FitAddon -> invoke("resize_pty") -> russh window_change().',
  },
  {
    capability: 'Clipboard Remota OSC 52',
    sequence: 'OSC 52 ; c ; <base64> BEL',
    requiredBy: 'tmux set-clipboard on, Textual copy, Neovim',
    implementation: 'Handler custom xterm.js con decodifica UTF-8 e fallback sicuro se bloccato da DLP Citrix.',
  },
  {
    capability: 'Sync Cartella SFTP (OSC 7)',
    sequence: 'OSC 7 ; file://host/path BEL',
    requiredBy: 'SFTP Follow Terminal Folder senza sporcare lo stream',
    implementation: 'Parser OSC 7 passivo; compatibile con tmux allow-passthrough on.',
  },
];

export interface CitrixChecklistItem {
  id: string;
  area: string;
  title: string;
  detail: string;
  severity: 'Critico' | 'Alto' | 'Consigliato';
}

export const CITRIX_CHECKLIST: CitrixChecklistItem[] = [
  {
    id: 'ctx-gpu',
    area: 'Rendering & HDX',
    title: 'Disabilitare WebGL e Mica quando SM_REMOTESESSION è attivo',
    detail: 'Evita software rendering SwiftShader ad alta CPU e riduce fino al 60% la banda Thinwire eliminando blur e trasparenze composite.',
    severity: 'Critico',
  },
  {
    id: 'ctx-webview2',
    area: 'Multi-Utente & Profili',
    title: 'Isolare WEBVIEW2_USER_DATA_FOLDER in %LOCALAPPDATA% + Runtime Machine-Wide',
    detail: 'Impedisce errori di scrittura in Program Files, evita di gonfiare i profili roaming Citrix UPM e garantisce avvio su VDA offline (Fixed Version).',
    severity: 'Critico',
  },
  {
    id: 'ctx-loopback',
    area: 'Sicurezza Tunnel SSH',
    title: 'Proteggere lo stack 127.0.0.1 condiviso tra utenti RDSH',
    detail: 'Usa porte effimere automatiche, supporta Citrix Virtual IP Loopback per sessione e consente policy GPO in ProgramData per vincolare il local forwarding.',
    severity: 'Critico',
  },
  {
    id: 'ctx-mutex',
    area: 'Multi-Sessione',
    title: 'Usare Mutex con prefisso Local\\Connsole_<SessionId>',
    detail: 'Mai creare mutex Global\\: ogni utente loggato sul medesimo server Terminal Server deve poter avviare la propria istanza isolata.',
    severity: 'Alto',
  },
  {
    id: 'ctx-vault',
    area: 'Credenziali & FSLogix',
    title: 'Offrire Vault cifrato portabile (Argon2id + AES-256-GCM) + SQLite journal sicuro',
    detail: 'Garantisce portabilità delle credenziali su farm VDA non persistenti dove DPAPI locale non fa roaming e previene corruzioni SQLite su share SMB.',
    severity: 'Alto',
  },
  {
    id: 'ctx-seamless',
    area: 'UX & Seamless Mode',
    title: 'Fallback titlebar nativa Win32, OSC 52 DLP-safe e SFTP chunked su \\\\Client\\C$',
    detail: 'Elimina bordi tagliati nelle Seamless Apps Citrix, evita freeze su clipboard bloccata e mantiene la UI reattiva sui drive client mappati ad alta latenza.',
    severity: 'Consigliato',
  },
];

export const CODE_SNIPPETS = {
  rustPtyAndTui: `// src-tauri/src/ssh/pty_channel.rs
// Apertura PTY SSH compatibile con tmux, Textual (24-bit TrueColor) e streaming binario Tauri v2
use russh::Channel;
use tauri::ipc::Channel as TauriChannel;

pub async fn start_interactive_shell(
    mut ssh_channel: Channel<russh::client::Msg>,
    cols: u32,
    rows: u32,
    output_stream: TauriChannel<Vec<u8>>,
) -> Result<(), String> {
    // 1. Negoziazione PTY: fondamentale per tmux e widget Textual
    ssh_channel
        .request_pty(true, "xterm-256color", cols, rows, 0, 0, &[])
        .await
        .map_err(|e| e.to_string())?;

    // 2. Abilita TrueColor 24-bit per librerie TUI moderne (Textual, Ratatui)
    let _ = ssh_channel.set_env(true, "COLORTERM", "truecolor").await;
    ssh_channel.request_shell(true).await.map_err(|e| e.to_string())?;

    // 3. Streaming binario raw (zero serializzazione JSON -> 60fps senza lag)
    tokio::spawn(async move {
        while let Some(msg) = ssh_channel.wait().await {
            if let russh::ChannelMsg::Data { data } = msg {
                let _ = output_stream.send(data.to_vec());
            }
        }
    });
    Ok(())
}`,

  rustCitrixDetect: `// src-tauri/src/platform/citrix.rs
// Rilevamento automatico Windows Terminal Server / Citrix Virtual Apps (RDSH)
#[cfg(target_os = "windows")]
use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_REMOTESESSION};

#[derive(serde::Serialize, Clone)]
pub struct RuntimeProfile {
    pub is_remote_session: bool,
    pub is_citrix_ica: bool,
    pub renderer: &'static str,       // "webgl" | "canvas-30fps"
    pub use_native_titlebar: bool,    // true in Citrix Seamless Mode
    pub enforce_ephemeral_ports: bool, // protezione loopback 127.0.0.1 RDSH
}

pub fn detect_runtime_profile() -> RuntimeProfile {
    #[cfg(target_os = "windows")]
    let is_remote = unsafe { GetSystemMetrics(SM_REMOTESESSION) != 0 };
    #[cfg(not(target_os = "windows"))]
    let is_remote = false;

    let session_name = std::env::var("SESSIONNAME").unwrap_or_default();
    let is_citrix = session_name.starts_with("ICA-");
    let rdsh_mode = is_remote || is_citrix;

    RuntimeProfile {
        is_remote_session: is_remote,
        is_citrix_ica: is_citrix,
        renderer: if rdsh_mode { "canvas-30fps" } else { "webgl" },
        use_native_titlebar: is_citrix,
        enforce_ephemeral_ports: rdsh_mode,
    }
}`,

  tauriIpcContract: `// src/lib/tauriIpc.ts — Contratto IPC Tipizzato Frontend <-> Rust Core
import { invoke, Channel } from "@tauri-apps/api/core";

export interface OpenSessionPayload {
  sessionId: string;
  cols: number;
  rows: number;
  termType: "xterm-256color";
  trueColor: boolean;
}

export async function connectSshPane(
  payload: OpenSessionPayload,
  onBinaryChunk: (bytes: Uint8Array) => void
): Promise<string> {
  const onEvent = new Channel<number[]>();
  onEvent.onmessage = (rawBytes) => {
    // Scrive direttamente in xterm.write(Uint8Array) preservando UTF-8 e ANSI
    onBinaryChunk(new Uint8Array(rawBytes));
  };
  return invoke<string>("ssh_open_pty", { payload, onEvent });
}

export async function resizePane(paneId: string, cols: number, rows: number) {
  return invoke("pty_resize", { paneId, cols, rows });
}

export async function broadcastMultiExec(paneIds: string[], command: string) {
  return invoke("pty_broadcast_input", { paneIds, data: command + "\\n" });
}`,

  citrixWebviewBootstrap: `// src-tauri/src/main.rs — Isolamento WebView2 & Mutex per-sessione su Citrix RDSH
fn configure_windows_multiuser_env() {
    // Forza cache WebView2 fuori da %APPDATA% (roaming UPM) e fuori da Program Files
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let wv2_dir = std::path::PathBuf::from(local_app_data)
            .join("Connsole")
            .join("WebView2");
        let _ = std::fs::create_dir_all(&wv2_dir);
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", wv2_dir);
    }

    // Disabilita accelerazione GPU WebView2 se in sessione Citrix/RDSH senza vGPU
    if platform::citrix::detect_runtime_profile().is_remote_session {
        std::env::set_var(
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            "--disable-gpu --disable-gpu-compositing",
        );
    }
}`,
};

export interface RoadmapMilestone {
  phase: string;
  duration: string;
  title: string;
  deliverables: string[];
}

export const ROADMAP_MILESTONES: RoadmapMilestone[] = [
  {
    phase: 'Milestone 1',
    duration: 'Settimane 1–3',
    title: 'Fondamenta Tauri v2, ConPTY e xterm.js',
    deliverables: [
      'Setup progetto Rust + Tauri v2 + React + xterm.js con renderer adattivo WebGL / Canvas.',
      'Motore shell locali Windows ConPTY (PowerShell 7, WSL2, CMD) con streaming binario Channel.',
      'Gestione multi-tab, split orizzontale/verticale e propagazione resize SIGWINCH.',
    ],
  },
  {
    phase: 'Milestone 2',
    duration: 'Settimane 4–6',
    title: 'Core SSH (`russh`), Compatibilità `tmux`/Textual e Session Manager',
    deliverables: [
      'Client SSHv2 nativo (`russh`) con autenticazione chiavi Ed25519/RSA, OpenSSH Agent e Pageant.',
      'Negoziazione `xterm-256color` + `COLORTERM=truecolor`, Mouse SGR 1006, `OSC 52` e test suite Textual/`tmux`.',
      'Albero Session Manager su SQLite con ricerca, cartelle annidate e credenziali DPAPI / Vault portabile.',
    ],
  },
  {
    phase: 'Milestone 3',
    duration: 'Settimane 7–9',
    title: 'SFTP Multiplexed, Tunnel SSH, Macro e Multi-Exec',
    deliverables: [
      'Browser SFTP su canale `russh-sftp` condiviso con sync `OSC 7` (pausa automatica in TUI) ed editor integrato.',
      'Motore Port Forwarding (`-L`, `-R`, `-D` SOCKS5) e coda trasferimenti asincrona per `\\\\Client\\C$`.',
      'Registratore Macro e barra Multi-Exec per broadcast comandi su più pannelli.',
    ],
  },
  {
    phase: 'Milestone 4',
    duration: 'Settimane 10–12',
    title: 'Hardening Enterprise Citrix / RDSH & Packaging Windows',
    deliverables: [
      'Rilevamento `SM_REMOTESESSION`, fallback Seamless Win32, policy GPO in `ProgramData` e guardia loopback `127.0.0.1`.',
      'Packaging MSI per distribuzione GPO / SCCM / Intune con supporto WebView2 Machine-Wide e Fixed Version.',
      'Firma digitale codice (Authenticode), audit sicurezza dipendenze (`cargo-audit`) e benchmark memoria multi-utente.',
    ],
  },
];

export function buildBlueprintMarkdown(): string {
  return `# Connsole — Specifica Architetturale Windows (Rust + Tauri v2)

## 1. Sintesi del Progetto
- **Target**: Applicazione Windows 11 nativa alternativa a MobaXterm, pronta sia per workstation locali sia per **Citrix Virtual Apps / Windows Terminal Server (RDSH)**.
- **Stack**: Rust (tokio, russh, russh-sftp, portable-pty, rusqlite, windows-sys) + Tauri v2 + React + TypeScript + xterm.js v5.
- **Ambito V1**: Terminali multi-tab/split (SSH, PowerShell, WSL2), supporto integrale \`tmux\` e Textual TUI, Session Manager gerarchico, Browser SFTP sincronizzato (\`OSC 7\`), Tunnel SSH (\`-L\`, \`-R\`, \`-D\`), Macro e Multi-Exec.

## 2. Architettura di Sistema
\`\`\`
Windows 11 Desktop / Citrix VDA Seamless (Tauri v2 + WebView2)
├── Frontend: React + TS + xterm.js (WebGL 60fps locale | Canvas/DOM 30fps su Citrix)
│   ├── Session Tree & SFTP Browser (OSC 7 sync, editor integrato, async \\\\Client\\C$)
│   └── Split Panes + Multi-Exec + Tunnels + Macros
├── IPC: Tauri invoke() per comandi CRUD/Resize + Channel<Vec<u8>> binario per stream PTY
└── Rust Core (tokio async · Local\\<SessionId> Mutex)
    ├── Connection Multiplexer: russh (SSHv2 PTY) + russh-sftp + Port Forwarding + RDSH Loopback Guard
    ├── Local PTY Engine: Windows ConPTY (PowerShell, WSL2, CMD)
    └── Storage & Vault: SQLite (journal sicuro UPM) + Windows Credential Manager + Portable Vault (Argon2id + AES-256-GCM)
\`\`\`

## 3. Compatibilità TUI (\`tmux\` & Python Textual)
${TUI_CAPABILITIES.map(
  (c) => `- **${c.capability}** (\`${c.sequence}\`): ${c.implementation}`
).join('\n')}

\`\`\`rust
${CODE_SNIPPETS.rustPtyAndTui}
\`\`\`

## 4. Peculiarità Deployment Citrix Virtual Apps / Terminal Server (RDSH)
${CITRIX_CHECKLIST.map(
  (item) => `- **[${item.severity}] ${item.title}** (${item.area}): ${item.detail}`
).join('\n')}

\`\`\`rust
${CODE_SNIPPETS.rustCitrixDetect}
\`\`\`

\`\`\`rust
${CODE_SNIPPETS.citrixWebviewBootstrap}
\`\`\`

## 5. Matrice Dipendenze (Crate Rust & Frontend)
| Componente | Versione | Categoria | Ruolo | Nota Citrix / RDSH |
| --- | --- | --- | --- | --- |
${RUST_CRATES.map(
  (cr) => `| ${cr.name} | ${cr.version} | ${cr.category} | ${cr.purpose} | ${cr.citrixNote} |`
).join('\n')}

## 6. Contratti IPC Tauri v2
\`\`\`typescript
${CODE_SNIPPETS.tauriIpcContract}
\`\`\`

## 7. Roadmap di Sviluppo V1
${ROADMAP_MILESTONES.map(
  (m) => `### ${m.phase}: ${m.title} (${m.duration})\n${m.deliverables.map((d) => `- ${d}`).join('\n')}`
).join('\n\n')}
`;
}
