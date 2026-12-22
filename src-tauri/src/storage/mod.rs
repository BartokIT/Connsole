use anyhow::{Context, Result};
use rusqlite::Connection;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// Gestore SQLite locale con schema allineato a `src/types.ts` (cartelle gerarchiche,
/// sessioni con ereditarietà `color_scheme` e `auto_tunnel_id`, tunnel e macro).
#[derive(Clone)]
pub struct StorageManager {
    conn: Arc<Mutex<Connection>>,
    db_path: PathBuf,
}

impl StorageManager {
    pub fn open_default() -> Result<Self> {
        let base_dir = env::var("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| env::temp_dir())
            .join("Connsole");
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
                auto_tunnel_id TEXT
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
                auto_tunnel_id TEXT
            );

            CREATE TABLE IF NOT EXISTS tunnels (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                session_id TEXT NOT NULL,
                tunnel_type TEXT NOT NULL,
                local_port INTEGER NOT NULL,
                remote_host TEXT NOT NULL,
                remote_port INTEGER NOT NULL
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

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path: path.to_path_buf(),
        })
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    /// Espone la connessione protetta da Mutex per i futuri comandi CRUD in Milestone 4.
    #[allow(dead_code)]
    pub fn connection(&self) -> Arc<Mutex<Connection>> {
        Arc::clone(&self.conn)
    }
}

/// Astrazione del Vault credenziali:
/// - `WindowsCredentialManager`: usa Windows DPAPI/Credential Manager tramite `keyring`.
/// - `PortableEncryptedVault`: file cifrato AES-256-GCM + Argon2id per modalità portable USB/Citrix.
#[allow(dead_code)]
pub trait VaultBackend: Send + Sync {
    fn store_secret(&self, key: &str, secret: &str) -> Result<()>;
    fn load_secret(&self, key: &str) -> Result<Option<String>>;
    fn delete_secret(&self, key: &str) -> Result<()>;
}

#[allow(dead_code)]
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
