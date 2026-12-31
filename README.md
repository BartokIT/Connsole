<p align="center">
  <img src="src/assets/images/connsole-logo.svg" alt="Connsole Logo" width="220" />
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
- **ConPTY nativo (`portable-pty`)**: supporto completo per **PowerShell**, **Prompt dei comandi (CMD)**, **WSL2** e **Bash incorporata** (senza installazioni né diritti di amministratore).
- **SSHv2 nativo in Rust (`russh`)**:
  - Verifica host key contro `~/.ssh/known_hosts` con **conferma dell'impronta** alla prima connessione e blocco con avviso se la chiave cambia (**MITM**).
  - Autenticazione tramite **chiave privata** (Ed25519 / ECDSA / RSA), **Windows OpenSSH Agent / Pageant**, **Windows Credential Manager (DPAPI)** e **Portable Encrypted Vault**.
  - Piena compatibilità **TUI** (`tmux`, Python Textual, Ratatui, Bubble Tea, `htop`, `vim`): `xterm-256color`, `COLORTERM=truecolor`, Mouse SGR 1006, Alternate Screen (`CSI ?1049h`), `SIGWINCH` live su resize e `OSC 52` clipboard remota governata da policy.
- **Renderer adattivo `xterm.js`**: `WebglAddon` (60fps) su workstation Windows 11, fallback automatico su Canvas/DOM throttled a 30fps in ambienti Citrix/RDSH, ricerca buffer (`SearchAddon`) e copia/incolla sicuro con bracketed paste.

### Session Manager, Split, SFTP, Tunnel & Multi-Exec
- **Albero gerarchico con ereditarietà**: organizza le sessioni in cartelle annidate con ereditarietà automatica dello **schema colori terminale** (chiaro o scuro come l'app, sempre chiaro, sempre scuro, *Produzione Crimson*, *Nord*, *Dracula*, *Solarized Dark*, *Monokai Pro*) e del **tunnel SSH automatico**.
- **Tema chiaro e scuro**: segue Windows oppure si fissa da **Impostazioni → Aspetto**; ogni sessione o cartella può avere il proprio.
- **Import / Export YAML dichiarativo**: esporta e importa l'intera struttura cartelle/sessioni senza mai scrivere credenziali in chiaro.
- **Tab stile VS Code & Split ridimensionabili**: menu contestuale sui tab, rinomina inline, split orizzontali/verticali fino a 4 pannelli con divisori trascinabili e persistenza delle sessioni al cambio tab.
- **SFTP multiplexato (`russh-sftp`)**: browser file sulla stessa connessione SSH con **sincronizzazione bidirezionale `OSC 7`** (con pausa automatica dentro `tmux`/TUI), editor integrato e trasferimenti asincroni chunked a 64 KiB (sicuri contro i freeze su `\\Client\C$`).
- **Tunnel SSH nativi**: port forwarding locale (`-L` `direct-tcpip`), remoto (`-R` `tcpip-forward`) e proxy dinamico **SOCKS5 (`-D`)**, con avvio automatico alla connessione della sessione.
- **Multi-Exec & Macro**: invio simultaneo di comandi a più pannelli ConPTY/SSH selezionati ed esecuzione sequenziale di macro registrabili.

### Persistenza & Sicurezza Credenziali
- **SQLite locale (`%APPDATA%\Connsole\connsole.db`)**: persistenza transazionale con `PRAGMA journal_mode = DELETE;` (compatibile con profili di rete Citrix UPM / FSLogix).
- **Windows Credential Manager (DPAPI)**: integrazione nativa Win32 (`keyring` `windows-native`) per memorizzare password SSH cifrate nel profilo Windows.
- **Portable Encrypted Vault**: archivio portabile cifrato `%APPDATA%\Connsole\vault.bin` con derivazione chiave **Argon2id**, cifratura autenticata **AES-256-GCM** e pulizia RAM tramite `zeroize`. La master password si sceglie al primo salvataggio e si chiede una volta per avvio.

---

## Agenti AI (ACP) & Server MCP Locale

Connsole integra un tab dedicato per eseguire **agenti AI CLI locali sull'host Windows** tramite **ACP (Agent Client Protocol — JSON-RPC 2.0 su `stdio`)**, isolati dalle sessioni SSH/WSL:

- **Agenti supportati con auto-discovery**: Antigravity CLI (`agy acp`), Claude Code (`claude-agent-acp`), Codex CLI (`codex-acp`), Gemini CLI (`gemini --acp`), OpenCode (`opencode acp`) e Goose (`goose acp`).
- **Installazione CLI one-click senza diritti admin**: se un agente non è rilevato, il pulsante **Installa CLI** apre un tab `cmd.exe` e installa automaticamente il CLI (con bootstrap portabile user-local di Node.js/npm se assente).
- **Esperienza nativa**: rendering **Markdown** con blocchi codice copiabili, menu comandi **`/`** dinamico (`available_commands_update` + `/model`, `/auto`, `/mode`, `/clear`), cambio modello live (`session/set_model`), card di approvazione `session/request_permission` e toggle per-tab **Auto-Approva**.
- **Server MCP locale di Connsole**: espone in modo controllato (`127.0.0.1:<ephemeral>` con Bearer token per-avvio; non disponibile in modalità Citrix/RDSH) 4 tool sui terminali reali:
  - `list_open_tabs`
  - `read_terminal_buffer` (ring-buffer rolling da 32 KiB con rimozione ANSI)
  - `read_sftp_file` (sola lettura)
  - `propose_terminal_command` (richiede **sempre** conferma manuale esplicita nella UI)

---

## Citrix Virtual Apps / Windows RDSH

Connsole rileva automaticamente `SM_REMOTESESSION` e `SESSIONNAME=ICA-*` all'avvio:
- Isola la cache WebView2 in `%LOCALAPPDATA%\Connsole\WebView2\session-<SessionId>` (mai in `%APPDATA%` roaming) e disabilita il GPU compositing (`--disable-gpu`) per evitare schermate nere senza vGPU.
- Passa automaticamente al renderer `xterm.js` Canvas/DOM a 30fps, disabilita le animazioni CSS e forza la titlebar Win32 nativa (`use_native_titlebar`).
- Acquisisce un mutex per-sessione `Local\Connsole_<SessionId>`, attiva il fallback su porte effimere per i tunnel locali e tiene spento il server MCP locale. La modalità è automatica e si può forzare da **Impostazioni → Citrix**.
- Supporta policy enterprise in sola lettura da `C:\ProgramData\Connsole\policy.json` (`allowPortForwarding`, `allowSftp`, `allowPortableVault`, `allowOsc52Clipboard`, `allowAiAgents`, `allowLocalMcpServer`, `allowedAgentIds`, `allowedSshHosts` con nomi esatti o `*.dominio`). Un file non valido blocca le funzioni soggette a policy.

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

1. Scarica `Connsole-v0.4.0-windows-x64.zip` dalla pagina [Releases](https://github.com/BartokIT/Connsole/releases/latest).
2. Estrai l'archivio in una cartella a piacere (mantieni `Connsole.exe` e `WebView2Loader.dll` insieme).
3. Avvia **`Connsole.exe`** (WebView2 è già preinstallato su Windows 11).

---

### Proxy aziendale

In **Impostazioni → Proxy & Rete** Connsole usa il proxy di Windows, compreso lo **script di configurazione (PAC)**, oppure un indirizzo manuale. Se il proxy richiede l'accesso, un piccolo proxy locale su `127.0.0.1` si autentica al posto di `curl`, `npm`, `git` e degli altri programmi nei terminali locali:

- **Accesso Windows**: Negotiate (Kerberos o NTLM) e NTLM, senza scrivere la password.
- **Utente e password**: Negotiate, NTLM o Basic; la password è in Gestione credenziali di Windows. Dopo un rifiuto Connsole non riprova, per non bloccare l'account.

Il pulsante **Prova** mostra quale proxy e quale autenticazione vengono usati per un sito. Limiti: il rilevamento automatico (WPAD) non è supportato, i terminali WSL2 e le connessioni SSH non usano il proxy, e i proxy `https://` o `socks://` vengono passati ai programmi senza autenticazione.

### Bash incorporata

Crea una sessione con protocollo **Bash (incorporata)**: non serve installare nulla. Include `bash`, i comandi di base (`ls`, `cat`, `cp`, `sort`...), `grep`, `sed`, `awk`, `find`, `less`, `tar`, `diff`, `tree`, `file` e gli editor `nano` e `vim` (in versione ridotta, senza manuale in linea); la home è la cartella utente di Windows e restano disponibili i programmi del `PATH` di Windows. Al primo avvio viene estratta in `%LOCALAPPDATA%\Connsole\bash` (circa 40 MB).

I componenti provengono senza modifiche da [MSYS2](https://www.msys2.org); licenze e versioni sono in `usr\share\licenses` dentro quella cartella, i sorgenti su [repo.msys2.org](https://repo.msys2.org/msys/sources/).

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

La bash incorporata è in `src-tauri/resources/bash-minimal.tar.xz`; per aggiornarla usa `scripts/build-bash-bundle.sh`.

### Provare le sessioni Citrix senza un server

```powershell
powershell -ExecutionPolicy Bypass -File scripts\citrix-sim\start.ps1
```

Avvia Connsole (l'ultima build in `dist-win`, oppure quella indicata con `-Connsole`) con un client Citrix simulato, senza toccare quello installato. Poi apri `scripts/citrix-sim/prova.ica` in un tab Citrix; la chiave `SimMode` del file simula altri casi (`desktop`, `fail`, `stubborn`, `viewer`).
