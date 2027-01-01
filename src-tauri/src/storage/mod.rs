use aes_gcm::aead::{Aead, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Nonce};
use anyhow::{anyhow, Context, Result};
use argon2::Argon2;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use zeroize::Zeroizing;

const VAULT_MAGIC: &[u8; 8] = b"CNSLVLT1";
const VAULT_SALT_LEN: usize = 16;
const VAULT_NONCE_LEN: usize = 12;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredFolder {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub color_scheme: Option<String>,
    #[serde(default)]
    pub auto_tunnel_id: Option<String>,
    #[serde(default)]
    pub bastion_session_id: Option<String>,
    #[serde(default)]
    pub accent_color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredSession {
    pub id: String,
    pub name: String,
    pub folder_id: Option<String>,
    pub protocol: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: String,
    pub key_path: Option<String>,
    pub default_path: String,
    pub term_type: String,
    pub true_color: bool,
    pub osc52_clipboard: bool,
    pub color_scheme: Option<String>,
    #[serde(default)]
    pub auto_tunnel_id: Option<String>,
    #[serde(default)]
    pub bastion_session_id: Option<String>,
    #[serde(default)]
    pub accent_color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredTunnel {
    pub id: String,
    pub name: String,
    pub session_id: String,
    #[serde(rename = "type")]
    pub tunnel_type: String,
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub ephemeral_port: Option<u16>,
    #[serde(default)]
    pub transferred_kb: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredMacro {
    pub id: String,
    pub name: String,
    pub description: String,
    pub commands: Vec<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub folders: Vec<StoredFolder>,
    pub sessions: Vec<StoredSession>,
    pub tunnels: Vec<StoredTunnel>,
    pub macros: Vec<StoredMacro>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    pub portable_vault_exists: bool,
    pub portable_vault_unlocked: bool,
    pub allow_portable_vault: bool,
    pub vault_path: String,
}

/// Risoluzione cartella dati applicazione:
/// - Windows: `%APPDATA%\Connsole` (fallback `LOCALAPPDATA`/temp)
/// - macOS: `~/Library/Application Support/Connsole`
/// - Linux: `$XDG_DATA_HOME/Connsole` o `~/.local/share/Connsole`
pub fn resolve_appdata_dir() -> PathBuf {
    #[cfg(windows)]
    {
        env::var("APPDATA")
            .or_else(|_| env::var("LOCALAPPDATA"))
            .map(PathBuf::from)
            .unwrap_or_else(|_| env::temp_dir())
            .join("Connsole")
    }
    #[cfg(not(windows))]
    {
        dirs::data_dir()
            .or_else(|| dirs::home_dir().map(|h| h.join(".config")))
            .unwrap_or_else(env::temp_dir)
            .join("Connsole")
    }
}

/// Gestore SQLite locale con schema allineato a `src/types.ts` (cartelle gerarchiche,
/// sessioni con ereditarietà `color_scheme` e `auto_tunnel_id`, tunnel e macro).
#[derive(Clone)]
pub struct StorageManager {
    conn: Arc<Mutex<Connection>>,
    db_path: PathBuf,
}

impl StorageManager {
    pub fn open_default() -> Result<Self> {
        let base_dir = resolve_appdata_dir();
        fs::create_dir_all(&base_dir)?;
        let db_path = base_dir.join("connsole.db");
        Self::open_at(&db_path)
    }

    pub fn open_at(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)
            .with_context(|| format!("Impossibile aprire SQLite in {}", path.display()))?;

        // CRITICO per Citrix UPM / FSLogix: evitare WAL su profili sincronizzati di rete
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = DELETE;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS folders (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
                color_scheme TEXT,
                auto_tunnel_id TEXT,
                bastion_session_id TEXT
            );

            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
                protocol TEXT NOT NULL,
                host TEXT NOT NULL,
                port INTEGER NOT NULL DEFAULT 22,
                username TEXT NOT NULL DEFAULT '',
                auth_method TEXT NOT NULL,
                key_path TEXT,
                default_path TEXT NOT NULL DEFAULT '~',
                term_type TEXT NOT NULL DEFAULT 'xterm-256color',
                true_color INTEGER NOT NULL DEFAULT 1,
                osc52_clipboard INTEGER NOT NULL DEFAULT 1,
                color_scheme TEXT,
                auto_tunnel_id TEXT,
                bastion_session_id TEXT
            );

            CREATE TABLE IF NOT EXISTS tunnels (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                session_id TEXT NOT NULL,
                tunnel_type TEXT NOT NULL,
                local_port INTEGER NOT NULL,
                remote_host TEXT NOT NULL,
                remote_port INTEGER NOT NULL,
                auto_start INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS macros (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                commands_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            "#,
        )?;

        // Migrazioni idempotenti per database esistenti creati con versioni precedenti
        let _ = conn.execute("ALTER TABLE folders ADD COLUMN bastion_session_id TEXT", []);
        let _ = conn.execute("ALTER TABLE sessions ADD COLUMN bastion_session_id TEXT", []);
        let _ = conn.execute("ALTER TABLE folders ADD COLUMN accent_color TEXT", []);
        let _ = conn.execute("ALTER TABLE sessions ADD COLUMN accent_color TEXT", []);
        let _ = conn.execute(
            "ALTER TABLE tunnels ADD COLUMN auto_start INTEGER NOT NULL DEFAULT 0",
            [],
        );

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path: path.to_path_buf(),
        })
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    /// Carica l'intero workspace da SQLite. Ritorna `Ok(None)` se il database è vuoto (primo avvio).
    pub fn load_workspace(&self) -> Result<Option<WorkspaceSnapshot>> {
        let guard = self
            .conn
            .lock()
            .map_err(|_| anyhow!("Lock SQLite corrotto"))?;

        let mut folders = Vec::new();
        {
            let mut stmt = guard.prepare(
                "SELECT id, name, parent_id, color_scheme, auto_tunnel_id, bastion_session_id, accent_color FROM folders",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(StoredFolder {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    parent_id: row.get(2)?,
                    color_scheme: row.get(3)?,
                    auto_tunnel_id: row.get(4)?,
                    bastion_session_id: row.get(5)?,
                    accent_color: row.get(6)?,
                })
            })?;
            for r in rows {
                folders.push(r?);
            }
        }

        let mut sessions = Vec::new();
        {
            let mut stmt = guard.prepare(
                "SELECT id, name, folder_id, protocol, host, port, username, auth_method, key_path, default_path, term_type, true_color, osc52_clipboard, color_scheme, auto_tunnel_id, bastion_session_id, accent_color FROM sessions",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(StoredSession {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    folder_id: row.get(2)?,
                    protocol: row.get(3)?,
                    host: row.get(4)?,
                    port: row.get::<_, i64>(5)? as u16,
                    username: row.get(6)?,
                    auth_method: row.get(7)?,
                    key_path: row.get(8)?,
                    default_path: row.get(9)?,
                    term_type: row.get(10)?,
                    true_color: row.get::<_, i64>(11)? != 0,
                    osc52_clipboard: row.get::<_, i64>(12)? != 0,
                    color_scheme: row.get(13)?,
                    auto_tunnel_id: row.get(14)?,
                    bastion_session_id: row.get(15)?,
                    accent_color: row.get(16)?,
                })
            })?;
            for r in rows {
                sessions.push(r?);
            }
        }

        let mut tunnels = Vec::new();
        {
            let mut stmt = guard.prepare(
                "SELECT id, name, session_id, tunnel_type, local_port, remote_host, remote_port, auto_start FROM tunnels",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(StoredTunnel {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    session_id: row.get(2)?,
                    tunnel_type: row.get(3)?,
                    local_port: row.get::<_, i64>(4)? as u16,
                    remote_host: row.get(5)?,
                    remote_port: row.get::<_, i64>(6)? as u16,
                    auto_start: row.get::<_, i64>(7).unwrap_or(0) != 0,
                    active: false,
                    ephemeral_port: None,
                    transferred_kb: 0,
                })
            })?;
            for r in rows {
                tunnels.push(r?);
            }
        }

        let mut macros = Vec::new();
        {
            let mut stmt = guard.prepare(
                "SELECT id, name, description, commands_json, created_at FROM macros",
            )?;
            let rows = stmt.query_map([], |row| {
                let raw_cmds: String = row.get(3)?;
                let commands: Vec<String> = serde_json::from_str(&raw_cmds).unwrap_or_default();
                Ok(StoredMacro {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    description: row.get(2)?,
                    commands,
                    created_at: row.get(4)?,
                })
            })?;
            for r in rows {
                macros.push(r?);
            }
        }

        if folders.is_empty() && sessions.is_empty() && tunnels.is_empty() && macros.is_empty() {
            return Ok(None);
        }

        Ok(Some(WorkspaceSnapshot {
            folders,
            sessions,
            tunnels,
            macros,
        }))
    }

    /// Salva in transazione atomica l'intero stato di cartelle, sessioni, tunnel e macro.
    pub fn save_workspace(&self, snapshot: &WorkspaceSnapshot) -> Result<()> {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| anyhow!("Lock SQLite corrotto"))?;

        let tx = guard.transaction()?;
        tx.execute("DELETE FROM sessions", [])?;
        tx.execute("DELETE FROM folders", [])?;
        tx.execute("DELETE FROM tunnels", [])?;
        tx.execute("DELETE FROM macros", [])?;

        // Inserisce prima tutte le cartelle con parent_id NULL, poi aggiorna i parent_id
        // per evitare errori di ordinamento FK su alberi gerarchici arbitrari.
        for f in &snapshot.folders {
            tx.execute(
                "INSERT INTO folders (id, name, parent_id, color_scheme, auto_tunnel_id, bastion_session_id, accent_color) VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6)",
                params![f.id, f.name, f.color_scheme, f.auto_tunnel_id, f.bastion_session_id, f.accent_color],
            )?;
        }
        for f in &snapshot.folders {
            if let Some(ref pid) = f.parent_id {
                tx.execute(
                    "UPDATE folders SET parent_id = ?1 WHERE id = ?2",
                    params![pid, f.id],
                )?;
            }
        }

        for s in &snapshot.sessions {
            tx.execute(
                "INSERT INTO sessions (id, name, folder_id, protocol, host, port, username, auth_method, key_path, default_path, term_type, true_color, osc52_clipboard, color_scheme, auto_tunnel_id, bastion_session_id, accent_color)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
                params![
                    s.id,
                    s.name,
                    s.folder_id,
                    s.protocol,
                    s.host,
                    s.port as i64,
                    s.username,
                    s.auth_method,
                    s.key_path,
                    s.default_path,
                    s.term_type,
                    if s.true_color { 1i64 } else { 0i64 },
                    if s.osc52_clipboard { 1i64 } else { 0i64 },
                    s.color_scheme,
                    s.auto_tunnel_id,
                    s.bastion_session_id,
                    s.accent_color,
                ],
            )?;
        }

        for t in &snapshot.tunnels {
            tx.execute(
                "INSERT INTO tunnels (id, name, session_id, tunnel_type, local_port, remote_host, remote_port, auto_start)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    t.id,
                    t.name,
                    t.session_id,
                    t.tunnel_type,
                    t.local_port as i64,
                    t.remote_host,
                    t.remote_port as i64,
                    if t.auto_start { 1i64 } else { 0i64 },
                ],
            )?;
        }

        for m in &snapshot.macros {
            let commands_json = serde_json::to_string(&m.commands)?;
            tx.execute(
                "INSERT INTO macros (id, name, description, commands_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![m.id, m.name, m.description, commands_json, m.created_at],
            )?;
        }

        tx.commit()?;
        Ok(())
    }
}

/// Astrazione del Vault credenziali:
/// - `WindowsCredentialManager`: usa Windows DPAPI/Credential Manager tramite `keyring`.
/// - `PortableEncryptedVault`: file cifrato AES-256-GCM + Argon2id per modalità portable USB/Citrix.
pub trait VaultBackend: Send + Sync {
    fn store_secret(&self, key: &str, secret: &str) -> Result<()>;
    fn load_secret(&self, key: &str) -> Result<Option<String>>;
    fn delete_secret(&self, key: &str) -> Result<()>;
}

pub struct WindowsCredentialManager {
    service_name: String,
}

impl Default for WindowsCredentialManager {
    fn default() -> Self {
        Self {
            service_name: "io.connsole.desktop".to_string(),
        }
    }
}

impl VaultBackend for WindowsCredentialManager {
    fn store_secret(&self, key: &str, secret: &str) -> Result<()> {
        let entry = keyring::Entry::new(&self.service_name, key)?;
        entry.set_password(secret)?;
        Ok(())
    }

    fn load_secret(&self, key: &str) -> Result<Option<String>> {
        let entry = keyring::Entry::new(&self.service_name, key)?;
        match entry.get_password() {
            Ok(val) => Ok(Some(val)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    fn delete_secret(&self, key: &str) -> Result<()> {
        let entry = keyring::Entry::new(&self.service_name, key)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.into()),
        }
    }
}

struct UnlockedVaultState {
    key: Zeroizing<[u8; 32]>,
    salt: [u8; VAULT_SALT_LEN],
    secrets: HashMap<String, Zeroizing<String>>,
}

/// Vault portabile cifrato (`%APPDATA%\Connsole\vault.bin`) con Argon2id + AES-256-GCM + zeroize.
#[derive(Clone)]
pub struct PortableEncryptedVault {
    vault_path: PathBuf,
    state: Arc<Mutex<Option<UnlockedVaultState>>>,
}

impl PortableEncryptedVault {
    pub fn default_instance() -> Self {
        let vault_path = resolve_appdata_dir().join("vault.bin");
        Self {
            vault_path,
            state: Arc::new(Mutex::new(None)),
        }
    }

    pub fn vault_path(&self) -> &Path {
        &self.vault_path
    }

    pub fn exists(&self) -> bool {
        self.vault_path.is_file()
    }

    pub fn is_unlocked(&self) -> bool {
        self.state
            .lock()
            .map(|g| g.is_some())
            .unwrap_or(false)
    }

    /// Sblocca il vault esistente oppure inizializza un nuovo `vault.bin` cifrato con la master password.
    pub fn unlock(&self, master_password: &str) -> Result<()> {
        let master = Zeroizing::new(master_password.to_string());
        if master.is_empty() {
            return Err(anyhow!("La master password del Portable Vault non può essere vuota."));
        }

        if self.vault_path.is_file() {
            let raw = fs::read(&self.vault_path).with_context(|| {
                format!("Impossibile leggere il Portable Vault in {}", self.vault_path.display())
            })?;
            let header_len = VAULT_MAGIC.len() + VAULT_SALT_LEN + VAULT_NONCE_LEN;
            if raw.len() < header_len + 16 || &raw[..VAULT_MAGIC.len()] != VAULT_MAGIC {
                return Err(anyhow!("Formato file vault.bin non valido o corrotto."));
            }

            let mut salt = [0u8; VAULT_SALT_LEN];
            salt.copy_from_slice(&raw[VAULT_MAGIC.len()..VAULT_MAGIC.len() + VAULT_SALT_LEN]);

            let nonce_start = VAULT_MAGIC.len() + VAULT_SALT_LEN;
            let nonce_slice = &raw[nonce_start..nonce_start + VAULT_NONCE_LEN];
            let ciphertext = &raw[header_len..];

            let key = derive_argon2_key(master.as_bytes(), &salt)?;
            let cipher = Aes256Gcm::new_from_slice(&*key)
                .map_err(|_| anyhow!("Errore inizializzazione cifrario AES-256-GCM"))?;
            let plaintext = Zeroizing::new(
                cipher
                    .decrypt(Nonce::from_slice(nonce_slice), ciphertext)
                    .map_err(|_| anyhow!("Master password errata o vault.bin manomesso."))?,
            );

            let map: HashMap<String, String> = serde_json::from_slice(&plaintext)
                .context("Contenuto Portable Vault non valido")?;
            let secrets = map
                .into_iter()
                .map(|(k, v)| (k, Zeroizing::new(v)))
                .collect();

            let mut guard = self
                .state
                .lock()
                .map_err(|_| anyhow!("Lock Portable Vault corrotto"))?;
            *guard = Some(UnlockedVaultState { key, salt, secrets });
        } else {
            let mut salt = [0u8; VAULT_SALT_LEN];
            use aes_gcm::aead::rand_core::RngCore;
            OsRng.fill_bytes(&mut salt);
            let key = derive_argon2_key(master.as_bytes(), &salt)?;

            let unlocked = UnlockedVaultState {
                key,
                salt,
                secrets: HashMap::new(),
            };
            self.persist_locked(&unlocked)?;

            let mut guard = self
                .state
                .lock()
                .map_err(|_| anyhow!("Lock Portable Vault corrotto"))?;
            *guard = Some(unlocked);
        }
        Ok(())
    }

    pub fn lock(&self) {
        if let Ok(mut guard) = self.state.lock() {
            *guard = None;
        }
    }

    fn persist_locked(&self, unlocked: &UnlockedVaultState) -> Result<()> {
        if let Some(parent) = self.vault_path.parent() {
            fs::create_dir_all(parent)?;
        }

        let plain_map: HashMap<&String, &String> = unlocked
            .secrets
            .iter()
            .map(|(k, v)| (k, &**v))
            .collect();
        let plaintext = Zeroizing::new(serde_json::to_vec(&plain_map)?);

        let mut nonce_bytes = [0u8; VAULT_NONCE_LEN];
        use aes_gcm::aead::rand_core::RngCore;
        OsRng.fill_bytes(&mut nonce_bytes);

        let cipher = Aes256Gcm::new_from_slice(&*unlocked.key)
            .map_err(|_| anyhow!("Errore inizializzazione cifrario AES-256-GCM"))?;
        let ciphertext = cipher
            .encrypt(Nonce::from_slice(&nonce_bytes), plaintext.as_ref())
            .map_err(|_| anyhow!("Errore cifratura Portable Vault"))?;

        let mut out =
            Vec::with_capacity(VAULT_MAGIC.len() + VAULT_SALT_LEN + VAULT_NONCE_LEN + ciphertext.len());
        out.extend_from_slice(VAULT_MAGIC);
        out.extend_from_slice(&unlocked.salt);
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&ciphertext);

        let tmp_path = self.vault_path.with_extension("bin.tmp");
        fs::write(&tmp_path, &out)?;
        fs::rename(&tmp_path, &self.vault_path)?;
        Ok(())
    }
}

impl VaultBackend for PortableEncryptedVault {
    fn store_secret(&self, key: &str, secret: &str) -> Result<()> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| anyhow!("Lock Portable Vault corrotto"))?;
        let unlocked = guard
            .as_mut()
            .ok_or_else(|| anyhow!("Portable Vault bloccato: sbloccalo prima con la master password."))?;
        unlocked
            .secrets
            .insert(key.to_string(), Zeroizing::new(secret.to_string()));
        self.persist_locked(unlocked)
    }

    fn load_secret(&self, key: &str) -> Result<Option<String>> {
        let guard = self
            .state
            .lock()
            .map_err(|_| anyhow!("Lock Portable Vault corrotto"))?;
        let unlocked = guard
            .as_ref()
            .ok_or_else(|| anyhow!("Portable Vault bloccato."))?;
        Ok(unlocked.secrets.get(key).map(|v| (**v).clone()))
    }

    fn delete_secret(&self, key: &str) -> Result<()> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| anyhow!("Lock Portable Vault corrotto"))?;
        let unlocked = guard
            .as_mut()
            .ok_or_else(|| anyhow!("Portable Vault bloccato."))?;
        unlocked.secrets.remove(key);
        self.persist_locked(unlocked)
    }
}

fn derive_argon2_key(password: &[u8], salt: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
    let mut key = Zeroizing::new([0u8; 32]);
    Argon2::default()
        .hash_password_into(password, salt, &mut *key)
        .map_err(|e| anyhow!("Errore derivazione chiave Argon2id: {}", e))?;
    Ok(key)
}
