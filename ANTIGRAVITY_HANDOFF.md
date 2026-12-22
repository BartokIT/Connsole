# Connsole — Handoff Package per Antigravity (Windows 11 · Rust + Tauri v2)

Questo repository contiene il **prototipo UI completo** e lo **scaffolding nativo Rust + Tauri v2** di **Connsole**, un client terminale Windows 11 all-in-one ispirato a MobaXterm, progettato per:
- Terminali locali Windows ConPTY (**PowerShell 7**, **WSL2**, **CMD**) e **SSHv2** nativo (`russh`)
- Piena compatibilità TUI (**`tmux`**, **Python Textual**, Ratatui, Bubble Tea: `xterm-256color`, `COLORTERM=truecolor`, Mouse SGR 1006, Alternate Screen `?1049h`, `OSC 52`, `SIGWINCH`)
- Gestione sessioni ad albero gerarchico con **ereditarietà** da cartella di **schema colori terminale** (`colorScheme`) e **tunnel SSH automatico** (`autoTunnelId`)
- Import / Export dichiarativo **YAML** (senza credenziali in chiaro)
- Browser **SFTP** multiplexato con sincronizzazione `OSC 7` (in pausa automatica durante TUI) ed editor integrato
- **Tunnel SSH** (`-L`, `-R`, `-D` SOCKS5), **Macro**, **Multi-Exec** e tab in stile VS Code (menu contestuale, rinomina inline, split affiancato di sessioni diverse)
- **Tab nativo AI Agents (ACP)** direttamente sulla macchina host Windows (`agy acp`, `claude-acp`, `codex-acp`, `gemini --acp`, `opencode acp`, `goose acp`) separato dalle sessioni SSH/WSL, con UI strutturata nativa (tool call + approvazioni `session/request_permission`)
- **Server MCP locale di Connsole** su `127.0.0.1:<ephemeral>` con token Bearer (o Named Pipe per-sessione su Citrix RDSH) per esporre in modo controllato `list_open_tabs`, `read_terminal_buffer`, `read_sftp_file` e `propose_terminal_command` (sempre con conferma manuale)
- **Hardening Enterprise Citrix Virtual Apps / Windows Terminal Server (RDSH)**

---

## Prompt iniziale consigliato per Antigravity

Copia e incolla questo prompt quando apri questo repository in Antigravity:

> Leggi `ANTIGRAVITY_HANDOFF.md` ed esamina l'UI esistente in `src/` e lo scaffolding Rust in `src-tauri/`.
> L'obiettivo è trasformare il prototipo **Connsole** nell'applicazione desktop Windows nativa Rust + Tauri v2 descritta in `ANTIGRAVITY_HANDOFF.md`, preservando l'intera UI React/Tailwind, i temi terminale, l'ereditarietà delle cartelle, il YAML import/export, il menu tab in stile VS Code, il tab nativo AI Agents (ACP) e il server MCP locale.
> Procedi una Milestone alla volta (M1 -> M2 -> M3 -> M4 -> M5), verificando compilazione Rust (`cargo check`) e build frontend (`npm run lint && npm run build`) alla fine di ogni milestone. Inizia dalla Milestone 1: installa `@tauri-apps/cli`, `@tauri-apps/api`, `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-webgl`, `@xterm/addon-search`, collega il motore ConPTY reale (`src-tauri/src/pty/mod.rs`) a `xterm.js` dentro `TerminalPaneView.tsx` quando `isTauriRuntime()` è true, mantenendo il fallback web per la preview browser.

---

## 1. Cosa è già pronto nel repository

### Frontend (`src/`)
- `src/App.tsx`: Shell completa Windows 11 scura, top bar con logo **Connsole** (`src/assets/images/conduit_app_logo_1797872520961.jpg`), tab strip pulita con pulsante **`+`** adiacente ai tab (scelta tra **Sessione** con ricerca istantanea integrata e **Agente AI (ACP)**), menu contestuale stile VS Code + rinomina inline, split multi-sessione (fino a 4 pannelli), Multi-Exec e modalità Citrix/RDSH.
- `src/components/ResizableSplitPanes.tsx`: Divisori interattivi trascinabili via Pointer Events per split sinistra/destra (`split-vertical`), alto/basso (`split-horizontal`) e griglia 2×2, con doppio clic per ripristinare 50/50 e persistenza delle proporzioni per tab.
- `src/types.ts`: Modello dati completo (`SessionFolder`, `SessionProfile`, `SshTunnel`, `MacroItem`, `WorkspaceTab`, `TerminalPane`, `EnvironmentProfile`, `TerminalColorSchemeId`, tipi ACP/MCP).
- `src/utils/folderTree.ts`: Risoluzione ereditarietà gerarchica (`resolveInheritedFromFolder`, `resolveSessionSettings`) per tema terminale e tunnel automatico (supporta eredità, override e `'none'` per disattivare un tunnel ereditato).
- `src/utils/sessionYaml.ts` & `src/components/SessionsYamlModal.tsx`: Export/Import YAML gerarchico completo (`js-yaml`) con merge/replace e preservazione di `colorScheme` e `autoTunnelId`.
- `src/data/terminalThemes.ts`: 6 schemi colore (`windows-dark`, `prod-crimson`, `nord`, `dracula`, `solarized-dark`, `monokai`).
- `src/components/SidebarPanel.tsx` & `src/components/SidebarIcons.tsx`: Pannello laterale ad alta densità con icone SVG duotone personalizzate (cartelle, SSH, WSL2, PowerShell, tipi file SFTP), guide verticali d'albero, browser SFTP, pannello Tunnel SSH (con guardia porte effimere Citrix), Macro e sezione `AI` (Agenti ACP + Server MCP locale).
- `src/components/Modals.tsx`, `src/components/FolderTreePicker.tsx`, `src/components/SplitSessionModal.tsx`: Modali completi con selettore cartelle ad albero gerarchico e selettore sessione per Split Destra / Split Sotto.
- `src/components/TerminalPaneView.tsx`: Pannello terminale con temi applicati, banner tunnel automatico, ricerca buffer e simulazione `tmux`/`Textual` (pronto per montare `xterm.js` in runtime Tauri, con resize observer compatibile con `ResizableSplitPanes`).
- `src/components/AiAgentTabView.tsx` & `src/data/aiAgentsData.ts`: Tab nativo **AI Agents (ACP)** locale sull'host (Opzione B — UI strutturata con card tool call ACP/MCP e card interattive `session/request_permission`) + pannello sidebar `AI` con controlli del Server MCP locale.
- `src/components/BlueprintView.tsx` & `src/data/blueprintData.ts`: Documentazione tecnica interattiva + export Markdown.
- `src/lib/tauriBridge.ts`: Facade IPC tipizzata pronta per Tauri v2 (ConPTY, SSH, SFTP, Tunnel, ACP Agents e Server MCP locale) con auto-rilevamento `isTauriRuntime()`.

### Backend Nativo Rust + Tauri v2 (`src-tauri/`)
- `src-tauri/Cargo.toml`: Dipendenze configurate (`tauri` v2, `tokio`, `portable-pty`, `russh`, `russh-sftp`, `rusqlite`, `keyring`, `argon2`, `aes-gcm`, `zeroize`, `windows-sys`).
- `src-tauri/tauri.conf.json` & `src-tauri/capabilities/default.json`: Configurazione finestra Windows 11 scura, dev server su porta `3000`, build bundle `.msi` / `.nsis`.
- `src-tauri/src/main.rs`: Bootstrap pre-WebView2 che imposta `WEBVIEW2_USER_DATA_FOLDER` in `%LOCALAPPDATA%\Connsole\WebView2` e `--disable-gpu` su sessioni Citrix/RDSH.
- `src-tauri/src/lib.rs`: Registrazione stato applicativo e contratti IPC completi (inclusi ACP e MCP).
- `src-tauri/src/platform/citrix.rs`: Rilevamento `SM_REMOTESESSION` + `SESSIONNAME=ICA-*`, mutex per-sessione `Local\Connsole_<SessionId>`, lettura `C:\ProgramData\Connsole\policy.json` (inclusi flag `allow_ai_agents`, `allow_local_mcp_server`, `allowed_agent_ids`).
- `src-tauri/src/pty/mod.rs`: Implementazione base reale `portable-pty` (ConPTY) con streaming binario su `tauri::ipc::Channel<Vec<u8>>`, write, resize e broadcast Multi-Exec.
- `src-tauri/src/ssh/mod.rs`: Contratti e struttura `SshManager` per `russh`, `russh-sftp` e port forwarding (`-L`, `-R`, `-D`).
- `src-tauri/src/storage/mod.rs`: Schema SQLite (`DELETE` journal mode sicuro per Citrix UPM/FSLogix) e trait `VaultBackend` (DPAPI `keyring` + Portable Vault cifrato).
- `src-tauri/src/agents/acp.rs`: Client Rust **ACP (Agent Client Protocol)** JSON-RPC 2.0 su `stdio` con auto-discovery su `PATH` (`agy acp`, `claude-acp`, `codex-acp`, `gemini --acp`, `opencode acp`, `goose acp`), streaming eventi su `tauri::ipc::Channel` e gestione `session/request_permission`.
- `src-tauri/src/mcp/mod.rs`: **Server MCP locale** (`127.0.0.1:<porta_effimera>` + autenticazione Bearer token per-avvio) con permessi granulari per esporre tool Connsole agli agenti AI locali.

---

## 2. Prerequisiti su Windows e Bootstrap

```powershell
# 1. Verifica prerequisiti Windows
rustc --version
cargo --version
node --version

# 2. Installa dipendenze frontend + Tauri v2 + xterm.js
npm install
npm install @tauri-apps/api @xterm/xterm @xterm/addon-fit @xterm/addon-webgl @xterm/addon-search
npm install -D @tauri-apps/cli

# 3. Genera le icone Windows (.ico / .png) dal logo Connsole
npx tauri icon src/assets/images/conduit_app_logo_1797872520961.jpg

# 4. Avvia in sviluppo (apre finestra nativa Windows + Vite su :3000)
npx tauri dev

# 5. Compila installer Windows (.msi / .exe)
npx tauri build
```

---

## 3. Piano di Implementazione per Milestone (Antigravity)

### Milestone 1 — ConPTY Reale + `xterm.js` + Renderer Adattivo Citrix
- [ ] Aggiorna `src/lib/tauriBridge.ts` per importare `invoke` e `Channel` da `@tauri-apps/api/core`.
- [ ] Crea `src/components/XtermCanvas.tsx` basato su `@xterm/xterm` + `FitAddon` + `SearchAddon`, caricando `WebglAddon` solo quando `!citrixRdshMode` (altrimenti Canvas/DOM throttled a 30fps).
- [ ] Mappa i 6 temi di `src/data/terminalThemes.ts` in oggetti `ITheme` di xterm.js (inclusi i 16 colori ANSI).
- [ ] In `TerminalPaneView.tsx`, usa `XtermCanvas` collegato a `pty_open_local` / `pty_write_input` / `pty_resize` quando `isTauriRuntime()` è `true`, mantenendo il simulatore in browser.
- [ ] All'avvio in `App.tsx`, chiama `getRuntimeProfile()` per attivare automaticamente `citrixRdshMode` se `is_remote_session || is_citrix_ica`.
- [ ] Registra le scorciatoie applicative solo su `Ctrl+Shift+*` lasciando passare `Ctrl+B`, `Tab`, `Esc`, `Alt+Frecce`, `F1–F12` al terminale.

### Milestone 2 — SSHv2 Nativo (`russh`) + Full `tmux` / Textual TUI Compliance
- [ ] Completa `src-tauri/src/ssh/mod.rs` implementando `russh::client::Handler` con verifica host key (`known_hosts` TOFU + alert su mismatch MITM).
- [ ] Supporta autenticazione: chiave privata Ed25519/RSA (`russh_keys`), Windows OpenSSH Agent / Pageant e password recuperata dal Vault.
- [ ] Negozia `request_pty(true, "xterm-256color", cols, rows, ...)` + `set_env("COLORTERM", "truecolor")` + `window_change()` su resize.
- [ ] Intercetta `OSC 7` nel frontend per sincronizzare il pannello SFTP e metti automaticamente in pausa la sync quando `xterm.buffer.active.type === 'alternate'` (`CSI ?1049h` di `tmux` / Textual).
- [ ] Implementa gestione `OSC 52` per clipboard remota (rispettando `policy.allow_osc52_clipboard`).

### Milestone 3 — SFTP Multiplexed, Auto-Tunnel SSH, Macro & Multi-Exec
- [ ] Apri il sottosistema `sftp` (`russh-sftp`) sulla stessa connessione SSH multiplexata (`sftp_list_dir`, `sftp_read_file`, `sftp_write_file`, upload/download chunked asincroni con progress `Channel` per evitare freeze su `\\Client\C$`).
- [ ] Implementa `tunnel_start` e `tunnel_stop` su `direct-tcpip` (`-L`), `tcpip-forward` (`-R`) e listener SOCKS5 (`-D`), applicando porte effimere automatiche e policy `allow_local_port_forwarding` in ambiente Citrix/RDSH.
- [ ] Collega l'apertura sessione all'avvio reale del tunnel risolto via `resolveSessionSettings(session, folders)`.
- [ ] Collega Multi-Exec al comando Rust `pty_broadcast_input` e Macro all'invio sequenziale con gestione delay/prompt.

### Milestone 4 — Persistenza SQLite, Vault Credenziali & Hardening Citrix/MSI
- [ ] Sposta la persistenza di cartelle, sessioni, tunnel e macro da `localStorage` a `src-tauri/src/storage/mod.rs` (`rusqlite` con `PRAGMA journal_mode = DELETE;` in `%APPDATA%\Connsole\connsole.db`).
- [ ] Implementa `WindowsCredentialManager` (`keyring`) e `PortableEncryptedVault` (`%APPDATA%\Connsole\vault.bin`, `Argon2id` + `AES-256-GCM` + `zeroize`).
- [ ] Verifica il mutex `Local\Connsole_<SessionId>` su Windows multi-utente e il fallback titlebar Win32 nativa in Citrix Seamless Mode (`use_native_titlebar`).
- [ ] Genera e testa l'installer MSI (`npx tauri build --bundles msi`) con supporto WebView2 Machine-Wide / Fixed Version.

### Milestone 5 — Agenti AI Locali (ACP) & Server MCP Locale di Connsole
- [ ] Collega `AiAgentTabView.tsx` e il pannello laterale `AI` ai comandi Rust reali (`discover_host_agents`, `acp_start_session`, `acp_send_prompt`, `acp_respond_permission`, `acp_close_session`) quando `isTauriRuntime()` è `true`.
- [ ] Mappa gli eventi JSON-RPC 2.0 ACP (`session/update` con delta testo/tool call, `session/request_permission`) direttamente nella timeline nativa di `AiAgentTabView.tsx` per `agy acp`, `claude-acp`, `codex-acp`, `gemini --acp`, `opencode acp` e `goose acp`.
- [ ] Completa `src-tauri/src/mcp/mod.rs` collegando `tools/call` (`list_open_tabs`, `read_terminal_buffer`, `read_sftp_file`, `propose_terminal_command`) al ring-buffer reale delle sessioni PTY/SSH aperte e al flusso di conferma esplicita UI (nessun comando eseguito automaticamente senza click dell'utente).
- [ ] Su ambienti Citrix RDSH multi-utente, abilita il trasporto Windows Named Pipe per-sessione (`\\.\pipe\connsole-mcp-<SessionId>`) con ACL ristretta al SID dell'utente corrente, rispettando `policy.allow_ai_agents` e `policy.allow_local_mcp_server`.
