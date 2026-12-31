<p align="center">
  <img src="src/assets/images/connsole-logo.svg" alt="Logo di Connsole" width="140" />
</p>

<h1 align="center">Connsole</h1>

<p align="center">
  Client terminale per Windows 11 con SSH, SFTP, tunnel e agenti AI in un'unica finestra.
</p>

<p align="center">
  <a href="https://github.com/BartokIT/Connsole/releases/latest"><img src="https://img.shields.io/github/v/release/BartokIT/Connsole?label=release" alt="Ultima release" /></a>
  <img src="https://img.shields.io/badge/Windows%2011-x64-0067B8" alt="Windows 11 x64" />
  <img src="https://img.shields.io/badge/Tauri%202-Rust%20%2B%20React-17808A" alt="Tauri 2, Rust e React" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/licenza-MIT-4A5566" alt="Licenza MIT" /></a>
</p>

<p align="center">
  <a href="#installazione">Installazione</a> ·
  <a href="#funzionalità">Funzionalità</a> ·
  <a href="#configurazione">Configurazione</a> ·
  <a href="#sicurezza">Sicurezza</a> ·
  <a href="#uso-in-azienda">Uso in azienda</a> ·
  <a href="#sviluppo">Sviluppo</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/connsole-scuro.png" />
    <img src="docs/images/connsole-chiaro.png" alt="Finestra di Connsole con l'albero delle sessioni e un terminale SSH (dati di esempio)" width="860" />
  </picture>
</p>

Connsole riunisce terminali locali, sessioni SSH, trasferimento file e tunnel in un'applicazione portabile: non richiede installazione né diritti di amministratore. È pensato anche per gli ambienti aziendali, con supporto per proxy autenticati, sessioni Citrix/RDSH e policy centralizzate.

## Installazione

1. Scarica lo zip dalla pagina dell'[ultima release](https://github.com/BartokIT/Connsole/releases/latest).
2. Estrailo in una cartella a scelta, tenendo insieme `Connsole.exe` e `WebView2Loader.dll`.
3. Avvia `Connsole.exe`.

**Requisiti:** Windows 11 x64. WebView2 è già incluso nel sistema.

> [!NOTE]
> L'eseguibile non è firmato digitalmente, quindi al primo avvio Windows SmartScreen può mostrare un avviso.

## Funzionalità

### Terminali

- **Shell locali**: PowerShell, Prompt dei comandi, WSL2 e una [Bash incorporata](#bash-incorporata) pronta all'uso.
- **SSH**: accesso con password, chiave privata oppure agente SSH (OpenSSH per Windows e Pageant), e collegamento attraverso un bastion (ProxyJump).
- **Programmi a schermo intero**: `tmux`, `vim`, `htop` e simili funzionano con mouse, colori a 24 bit e ridimensionamento.
- **Schede e pannelli**: fino a quattro pannelli per scheda, affiancati o sovrapposti.

### Sessioni

- **Cartelle con ereditarietà**: tema del terminale, bastion e colore identificativo si impostano su una cartella e valgono per tutto il suo contenuto.
- **Importazione ed esportazione YAML** di cartelle e sessioni, senza credenziali.
- **Multi-Exec** per inviare lo stesso comando a più pannelli, e **macro** per le sequenze ricorrenti.

### File e tunnel

- **SFTP** sulla stessa connessione SSH, con editor integrato e cartella sincronizzata con quella del terminale.
- **Tunnel SSH** locali (`-L`), remoti (`-R`) e dinamici SOCKS5 (`-D`), con avvio automatico insieme alla sessione.

### Agenti AI

Connsole esegue sul PC gli agenti AI da riga di comando, in una scheda dedicata, tramite [Agent Client Protocol](https://agentclientprotocol.com). Riconosce Antigravity, Claude Code, Codex, Gemini CLI, OpenCode e Goose, e propone l'installazione di quelli mancanti.

Un **server MCP locale**, spento finché non lo attivi, permette agli agenti di lavorare con i terminali aperti:

| Strumento | Cosa permette |
| --- | --- |
| `list_open_tabs` | Elencare le schede aperte |
| `read_terminal_buffer` | Leggere l'output recente di un terminale |
| `read_sftp_file` | Leggere un file remoto (disattivato all'inizio) |
| `propose_terminal_command` | Proporre un comando, eseguito solo dopo la tua conferma |

### Sessioni Citrix

I file `.ica` si aprono in una scheda di Connsole, tramite l'app Citrix Workspace installata sul PC. Da **Impostazioni → Citrix** puoi aggiungere Connsole al menu "Apri con" di Esplora file.

### Scorciatoie da tastiera

Le scorciatoie dell'app usano solo `Ctrl+Shift`, così le altre combinazioni restano ai programmi nel terminale.

| Scorciatoia | Azione |
| --- | --- |
| `Ctrl+Shift+T` | Apre un'altra scheda della sessione attiva |
| `Ctrl+Shift+W` | Chiude la scheda |
| `Ctrl+Shift+D` | Divide a destra |
| `Ctrl+Shift+E` | Divide in basso |
| `Ctrl+Shift+B` | Mostra o nasconde il pannello laterale |
| `Ctrl+Shift+M` | Attiva o disattiva Multi-Exec |
| `Ctrl+Shift+A` | Apre un agente AI |
| `Ctrl+C`, `Ctrl+Shift+C` | Copia la selezione; senza selezione, `Ctrl+C` interrompe il programma |
| `Ctrl+V`, `Ctrl+Shift+V` | Incolla |

## Configurazione

### Tema

L'app segue il tema chiaro o scuro di Windows; da **Impostazioni → Aspetto** puoi fissarne uno. Ogni sessione o cartella può avere un tema proprio, scelto tra quelli inclusi o creato da te.

### Proxy

In **Impostazioni → Proxy & Rete** scegli il proxy di Windows, compreso lo script di configurazione (PAC), un indirizzo manuale o nessun proxy. Se il proxy richiede l'accesso, Connsole si autentica al posto di `curl`, `npm`, `git` e degli altri programmi nei terminali locali:

- **Accesso Windows**: Negotiate (Kerberos o NTLM), senza inserire la password.
- **Utente e password**: Negotiate, NTLM o Basic, con la password in Gestione credenziali di Windows.

Il pulsante **Prova** mostra quale proxy e quale autenticazione vengono usati per un sito.

<details>
<summary>Limiti</summary>

- Il rilevamento automatico del proxy (WPAD) non è supportato.
- I terminali WSL2 e le connessioni SSH non usano il proxy.
- I proxy `https://` e `socks://` vengono passati ai programmi senza autenticazione.

</details>

### Bash incorporata

Una sessione con protocollo **Bash (incorporata)** offre `bash`, i comandi di base, `grep`, `sed`, `awk`, `find`, `less`, `tar`, `diff`, `tree`, `file`, `nano` e `vim`. La home è la cartella utente di Windows e i programmi del `PATH` restano disponibili. Al primo avvio occupa circa 40 MB in `%LOCALAPPDATA%\Connsole\bash`.

I componenti provengono senza modifiche da [MSYS2](https://www.msys2.org). Le licenze sono in `usr\share\licenses` dentro quella cartella, i sorgenti su [repo.msys2.org](https://repo.msys2.org/msys/sources/).

### Dove sono i dati

| Percorso | Contenuto |
| --- | --- |
| `%APPDATA%\Connsole\connsole.db` | Sessioni, cartelle, tunnel e macro |
| `%APPDATA%\Connsole\vault.bin` | Vault cifrato, se creato |
| `%LOCALAPPDATA%\Connsole` | Cache dell'interfaccia e Bash incorporata |
| `%USERPROFILE%\.ssh\known_hosts` | Chiavi dei server SSH accettate |

## Sicurezza

- **Identità dei server**: alla prima connessione Connsole mostra l'impronta della chiave e chiede conferma. Se la chiave di un server noto cambia, la connessione viene bloccata con un avviso.
- **Credenziali**: le password si salvano in Gestione credenziali di Windows oppure in un vault portabile, cifrato con AES-256-GCM e chiave derivata con Argon2id. La master password del vault non è recuperabile.
- **Server MCP**: accetta solo connessioni dal PC, con un token diverso a ogni avvio.

## Uso in azienda

### Citrix e Remote Desktop

Nelle sessioni Citrix Virtual Apps e RDSH Connsole si adatta da solo: disegna senza GPU, riduce le animazioni, separa i dati temporanei di ogni sessione, usa porte alternative per i tunnel già occupati e tiene spento il server MCP. La modalità si può forzare da **Impostazioni → Citrix**.

### Policy centralizzata

Un amministratore può limitare le funzioni con il file `C:\ProgramData\Connsole\policy.json`. Tutti i campi sono facoltativi: quelli assenti non impongono restrizioni.

```json
{
  "allowSftp": true,
  "allowPortForwarding": false,
  "allowPortableVault": true,
  "allowOsc52Clipboard": false,
  "allowAiAgents": true,
  "allowLocalMcpServer": false,
  "enforceEphemeralTunnelPorts": false,
  "allowedAgentIds": ["claude-code"],
  "allowedSshHosts": ["bastion.example.com", "*.lab.example.com"]
}
```

> [!IMPORTANT]
> Se il file non è valido o contiene un campo sconosciuto, Connsole blocca tutte le funzioni soggette a policy. Verificalo prima di distribuirlo.

## Sviluppo

| Cartella | Contenuto |
| --- | --- |
| `src` | Interfaccia: React, Tailwind CSS e xterm.js |
| `src-tauri` | Backend in Rust: terminali, SSH, SFTP, proxy, Citrix, MCP |
| `scripts` | Bash incorporata e simulatore Citrix |

### Compilare su Windows

Servono Node.js 22 o successivo, Rust 1.92 o successivo e Visual Studio Build Tools con i componenti C++.

```powershell
npm install
npx tauri dev     # avvio in sviluppo
npx tauri build   # eseguibile e installer
```

`npm run lint` controlla i tipi TypeScript.

<details>
<summary>Compilare con Docker, senza installare gli strumenti</summary>

```powershell
# Interfaccia
docker run --rm -v "${PWD}:/workspace" -w /workspace node:22-bookworm bash -c "npm install && npm run lint && npm run build"

# Eseguibile Windows x64
docker run --rm -v "${PWD}:/workspace" -w /workspace/src-tauri rust:latest bash -c "apt-get update -qq && apt-get install -y -qq mingw-w64 && rustup target add x86_64-pc-windows-gnu && CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc CC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-gcc AR_x86_64_pc_windows_gnu=x86_64-w64-mingw32-ar cargo build --release --features custom-protocol --target x86_64-pc-windows-gnu"
```

L'eseguibile è `src-tauri/target/x86_64-pc-windows-gnu/release/connsole.exe`. Per avviarlo serve accanto anche `WebView2Loader.dll`, inclusa nello zip delle release.

</details>

<details>
<summary>Rigenerare la Bash incorporata</summary>

L'archivio è `src-tauri/resources/bash-minimal.tar.xz`. Versioni e componenti si scelgono in `scripts/build-bash-bundle.sh`.

```powershell
docker run --rm -v "${PWD}:/workspace" -w /workspace node:22-bookworm bash scripts/build-bash-bundle.sh
```

</details>

<details>
<summary>Provare le sessioni Citrix senza un server</summary>

```powershell
powershell -ExecutionPolicy Bypass -File scripts\citrix-sim\start.ps1 -Connsole percorso\Connsole.exe
```

Avvia Connsole con un client Citrix simulato, senza toccare quello installato. Apri poi `scripts/citrix-sim/prova.ica` in una scheda Citrix; la chiave `SimMode` del file simula altri casi (`desktop`, `fail`, `stubborn`, `viewer`).

</details>

## Licenza

Connsole è distribuito con licenza [MIT](LICENSE). I componenti di terze parti mantengono la propria: in particolare, i programmi della [Bash incorporata](#bash-incorporata) sono in gran parte GPL.
