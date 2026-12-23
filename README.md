<p align="center">
  <img src="src/assets/images/connsole-logo.png" alt="Connsole Logo" width="220" />
</p>

<h1 align="center">Connsole</h1>

<p align="center">
  <strong>All-in-one Windows 11 Terminal, SSHv2, SFTP &amp; Local AI Agent (ACP/MCP) Client</strong><br />
  Built with <strong>Rust + Tauri v2</strong> and <strong>React + Tailwind CSS + xterm.js</strong>.
</p>

<p align="center">
  <a href="https://github.com/BartokIT/Connsole/releases/latest">Download Windows x64</a> •
  <a href="#caratteristiche-principali">Caratteristiche</a> •
  <a href="#scorciatoie-da-tastiera">Scorciatoie</a> •
  <a href="#agenti-ai-acp--server-mcp-locale">AI Agents (ACP) &amp; MCP</a> •
  <a href="#citrix-virtual-apps--windows-rdsh">Citrix / RDSH</a> •
  <a href="#sviluppo-e-build">Build</a>
</p>

---

## Caratteristiche principali

### Terminali nativi Windows & SSHv2
- **ConPTY nativo (`portable-pty`)**: supporto completo per **PowerShell**, **Prompt dei comandi (CMD)**, **WSL2** e **MSYS2** (bash e `pacman` incorporati, senza diritti di amministratore).
- **SSHv2 nativo in Rust (`russh`)**:
  - Verifica host key contro `~/.ssh/known_hosts` con **TOFU** (Trust On First Use) e blocco immediato con alert in caso di mismatch **MITM**.
  - Autenticazione tramite **chiave privata** (Ed25519 / ECDSA / RSA), **Windows OpenSSH Agent / Pageant**, **Windows Credential Manager (DPAPI)** e **Portable Encrypted Vault**.
  - Piena compatibilità **TUI** (`tmux`, Python Textual, Ratatui, Bubble Tea, `htop`, `vim`): `xterm-256color`, `COLORTERM=truecolor`, Mouse SGR 1006, Alternate Screen (`CSI ?1049h`), `SIGWINCH` live su resize e `OSC 52` clipboard remota governata da policy.
- **Renderer adattivo `xterm.js`**: `WebglAddon` (60fps) su workstation Windows 11, fallback automatico su Canvas/DOM throttled a 30fps in ambienti Citrix/RDSH, ricerca buffer (`SearchAddon`) e copia/incolla sicuro con bracketed paste.

### Session Manager, Split, SFTP, Tunnel & Multi-Exec
- **Albero gerarchico con ereditarietà**: organizza le sessioni in cartelle annidate con ereditarietà automatica dello **schema colori terminale** (6 temi: *Windows Dark*, *Produzione Crimson*, *Nord*, *Dracula*, *Solarized Dark*, *Monokai Pro*) e del **tunnel SSH automatico**.
- **Import / Export YAML dichiarativo**: esporta e importa l'intera struttura cartelle/sessioni senza mai scrivere credenziali in chiaro.
- **Tab stile VS Code & Split ridimensionabili**: menu contestuale sui tab, rinomina inline, split orizzontali/verticali fino a 4 pannelli con divisori trascinabili e persistenza delle sessioni al cambio tab.
- **SFTP multiplexato (`russh-sftp`)**: browser file sulla stessa connessione SSH con **sincronizzazione bidirezionale `OSC 7`** (con pausa automatica dentro `tmux`/TUI), editor integrato e trasferimenti asincroni chunked a 64 KiB (sicuri contro i freeze su `\\Client\C$`).
- **Tunnel SSH nativi**: port forwarding locale (`-L` `direct-tcpip`), remoto (`-R` `tcpip-forward`) e proxy dinamico **SOCKS5 (`-D`)**, con avvio automatico alla connessione della sessione.
- **Multi-Exec & Macro**: invio simultaneo di comandi a più pannelli ConPTY/SSH selezionati ed esecuzione sequenziale di macro registrabili.

### Persistenza & Sicurezza Credenziali
- **SQLite locale (`%APPDATA%\Connsole\connsole.db`)**: persistenza transazionale con `PRAGMA journal_mode = DELETE;` (compatibile con profili di rete Citrix UPM / FSLogix).
- **Windows Credential Manager (DPAPI)**: integrazione nativa Win32 (`keyring` `windows-native`) per memorizzare password SSH cifrate nel profilo Windows.
- **Portable Encrypted Vault**: archivio portabile cifrato `%APPDATA%\Connsole\vault.bin` con derivazione chiave **Argon2id**, cifratura autenticata **AES-256-GCM** e pulizia RAM tramite `zeroize`.

---

## Agenti AI (ACP) & Server MCP Locale

Connsole integra un tab dedicato per eseguire **agenti AI CLI locali sull'host Windows** tramite **ACP (Agent Client Protocol — JSON-RPC 2.0 su `stdio`)**, isolati dalle sessioni SSH/WSL:

- **Agenti supportati con auto-discovery**: Antigravity CLI (`agy acp`), Claude Code (`claude-agent-acp`), Codex CLI (`codex-acp`), Gemini CLI (`gemini --acp`), OpenCode (`opencode acp`) e Goose (`goose acp`).
- **Installazione CLI one-click senza diritti admin**: se un agente non è rilevato, il pulsante **Installa CLI** apre un tab `cmd.exe` e installa automaticamente il CLI (con bootstrap portabile user-local di Node.js/npm se assente).
- **Esperienza nativa**: rendering **Markdown** con blocchi codice copiabili, menu comandi **`/`** dinamico (`available_commands_update` + `/model`, `/auto`, `/mode`, `/clear`), cambio modello live (`session/set_model`), card di approvazione `session/request_permission` e toggle per-tab **Auto-Approva**.
- **Server MCP locale di Connsole**: espone in modo controllato (`127.0.0.1:<ephemeral>` con Bearer token per-avvio, oppure Named Pipe per-sessione su Citrix) 4 tool sui terminali reali:
  - `list_open_tabs`
  - `read_terminal_buffer` (ring-buffer rolling da 32 KiB con rimozione ANSI)
  - `read_sftp_file` (sola lettura)
  - `propose_terminal_command` (richiede **sempre** conferma manuale esplicita nella UI)

---

## Citrix Virtual Apps / Windows RDSH

Connsole rileva automaticamente `SM_REMOTESESSION` e `SESSIONNAME=ICA-*` all'avvio:
- Isola la cache WebView2 in `%LOCALAPPDATA%\Connsole\WebView2\session-<SessionId>` (mai in `%APPDATA%` roaming) e disabilita il GPU compositing (`--disable-gpu`) per evitare schermate nere senza vGPU.
- Passa automaticamente al renderer `xterm.js` Canvas/DOM a 30fps, disabilita le animazioni CSS e forza la titlebar Win32 nativa (`use_native_titlebar`).
- Acquisisce un mutex per-sessione `Local\Connsole_<SessionId>`, attiva il fallback su porte effimere per i tunnel locali e sposta il server MCP su Windows Named Pipe (`\\.\pipe\connsole-mcp-<SessionId>`).
- Supporta policy enterprise in sola lettura da `C:\ProgramData\Connsole\policy.json` (`allowPortForwarding`, `allowSftp`, `allowPortableVault`, `allowOsc52Clipboard`, `allowAiAgents`, `allowLocalMcpServer`, `allowedAgentIds`).

---

## Scorciatoie da tastiera

Tutte le scorciatoie applicative sono confinate su `Ctrl+Shift+*` per lasciare liberi `Ctrl+B`, `Tab`, `Esc`, `Alt+Frecce` e `F1–F12` per `tmux`, `vim` e applicazioni TUI:

| Scorciatoia | Azione |
| --- | --- |
| `Ctrl+Shift+B` | Mostra / nascondi sidebar |
| `Ctrl+Shift+T` | Nuova scheda terminale |
| `Ctrl+Shift+W` | Chiudi scheda attiva |
| `Ctrl+Shift+D` | Split a destra |
| `Ctrl+Shift+E` | Split sotto |
| `Ctrl+Shift+M` | Attiva / disattiva Multi-Exec |
| `Ctrl+Shift+A` | Apri nuovo tab Agente AI (ACP) |
| `Ctrl+C` / `Ctrl+Shift+C` | Copia testo selezionato (`Ctrl+C` invia `SIGINT` se nessuna selezione) |
| `Ctrl+V` / `Ctrl+Shift+V` | Incolla nel terminale (bracketed paste) |

---

## Installazione rapida (Windows 11 x64)

1. Scarica `Connsole-v0.1.14-windows-x64.zip` dalla pagina [Releases](https://github.com/BartokIT/Connsole/releases/latest).
2. Estrai l'archivio in una cartella a piacere (mantieni insieme `Connsole.exe`, `WebView2Loader.dll` e `msys2-base-x86_64-*.tar.xz`).
3. Avvia **`Connsole.exe`** (WebView2 è già preinstallato su Windows 11).

---

### Sessioni MSYS2

Crea una sessione con protocollo **MSYS2 bash (incorporato)**. Al primo avvio Connsole estrae l'ambiente in `%LOCALAPPDATA%\Connsole\msys64` (circa 230 MB) e prepara `pacman`, anche offline. Per ripartire da zero chiudi Connsole ed elimina quella cartella: verranno rimossi anche i pacchetti installati e la home MSYS2.

MSYS2 è distribuito senza modifiche dall'[archivio ufficiale](https://github.com/msys2/msys2-installer/releases); le licenze dei singoli pacchetti sono in `msys64\usr\share\licenses` e i sorgenti su [packages.msys2.org](https://packages.msys2.org).

---

## Sviluppo e Build

### Prerequisiti locali (Windows)
- **Node.js 22+**, **Rust 1.92+** e **Visual Studio Build Tools (C++)**

```powershell
npm install
npx tauri dev       # sviluppo con hot-reload
npx tauri build     # genera eseguibile e installer .msi / .exe
```

### Build cross-compilata via Docker (senza toolchain locale)

```powershell
# 1. Build frontend
docker run --rm -v "${PWD}:/workspace" -w /workspace node:22-bookworm bash -c "npm install && npm run lint && npm run build"

# 2. Cross-compilazione release Windows x64 (con bundle frontend incorporato)
docker run --rm -v "${PWD}:/workspace" -w /workspace/src-tauri rust:latest bash -c "apt-get update -qq && apt-get install -y -qq mingw-w64 && rustup target add x86_64-pc-windows-gnu && CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc CC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-gcc AR_x86_64_pc_windows_gnu=x86_64-w64-mingw32-ar cargo build --release --features custom-protocol --target x86_64-pc-windows-gnu"
```

Per creare lo zip di release aggiungi accanto all'eseguibile `WebView2Loader.dll` e l'archivio MSYS2, verificandone l'hash:

```powershell
gh release download 2026-12-16 -R msys2/msys2-installer -p "msys2-base-x86_64-20261216.tar.xz"
# atteso: 4fc0648206189b7a97146dcd52ab305e26f64475910d7933f2e905d3d5c2b702
(Get-FileHash msys2-base-x86_64-20261216.tar.xz).Hash
```
