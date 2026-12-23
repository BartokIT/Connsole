//! Ambiente MSYS2 incorporato: l'archivio ufficiale `msys2-base-x86_64-*.tar.xz` è distribuito
//! accanto all'eseguibile e viene estratto nel profilo utente al primo utilizzo (nessun diritto admin).

use anyhow::{anyhow, Context, Result};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

const ARCHIVE_PREFIX: &str = "msys2-base-x86_64-";
const ARCHIVE_SUFFIX: &str = ".tar.xz";
/// Cartella radice contenuta nell'archivio ufficiale
const ARCHIVE_ROOT: &str = "msys64";

/// `%LOCALAPPDATA%\Connsole\msys64` (mai roaming, per non gonfiare i profili Citrix UPM / FSLogix)
fn install_root() -> Result<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").context("Variabile LOCALAPPDATA non definita")?;
    Ok(PathBuf::from(local).join("Connsole").join(ARCHIVE_ROOT))
}

pub fn bash_path(root: &Path) -> PathBuf {
    root.join("usr").join("bin").join("bash.exe")
}

fn find_archive(dir: &Path) -> Option<PathBuf> {
    fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|n| n.starts_with(ARCHIVE_PREFIX) && n.ends_with(ARCHIVE_SUFFIX))
        })
        // La data nel nome (AAAAMMGG) rende l'ordine alfabetico anche cronologico
        .max()
}

/// Lettore che segnala l'avanzamento (in percentuale, a passi di 5) sui byte compressi letti.
struct ProgressReader<'a, R> {
    inner: R,
    total: u64,
    read: u64,
    last_step: u64,
    on_percent: &'a dyn Fn(u64),
}

impl<R: Read> Read for ProgressReader<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.read += n as u64;
        let step = self.read * 20 / self.total.max(1);
        if step > self.last_step {
            self.last_step = step;
            (self.on_percent)(step * 5);
        }
        Ok(n)
    }
}

fn unpack(archive: &Path, dest: &Path, on_percent: &dyn Fn(u64)) -> Result<()> {
    let file = File::open(archive)?;
    let reader = ProgressReader {
        total: file.metadata()?.len(),
        inner: file,
        read: 0,
        last_step: 0,
        on_percent,
    };
    tar::Archive::new(liblzma::read::XzDecoder::new(reader)).unpack(dest)?;
    Ok(())
}

/// L'antivirus può tenere aperti per qualche istante i file appena estratti: ritenta la rinomina.
fn rename_with_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut attempt = 0;
    loop {
        match fs::rename(from, to) {
            Err(_) if attempt < 20 => {
                attempt += 1;
                std::thread::sleep(Duration::from_millis(250));
            }
            result => return result,
        }
    }
}

/// Crea il portachiavi di pacman, senza il quale non si possono installare pacchetti.
/// Lo script ufficiale di primo avvio lo salta se HOME esiste già e contatta un keyserver:
/// qui si usano solo le chiavi incluse nell'archivio, quindi funziona anche offline.
fn init_pacman_keyring(root: &Path) -> Result<()> {
    let mut cmd = Command::new(bash_path(root));
    cmd.args([
        "--noprofile",
        "--norc",
        "-c",
        "export PATH=/usr/bin GNUPGHOME=/etc/pacman.d/gnupg; \
         pacman-key --init && pacman-key --populate msys2; status=$?; \
         gpgconf --kill all; exit $status",
    ])
    .env_remove("HOME")
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let status = cmd.status()?;
    if !status.success() {
        return Err(anyhow!("inizializzazione del portachiavi pacman fallita ({status})"));
    }
    Ok(())
}

/// Restituisce la radice MSYS2 pronta all'uso, estraendo l'archivio incorporato se necessario.
pub fn ensure_installed(on_message: &dyn Fn(&str)) -> Result<PathBuf> {
    let root = install_root()?;
    if bash_path(&root).is_file() {
        return Ok(root);
    }

    let parent = root.parent().context("Percorso MSYS2 non valido")?;
    fs::create_dir_all(parent)?;

    // Lock su file: una sola estrazione alla volta, anche fra più finestre o processi Connsole
    let lock = File::create(parent.join("msys2-setup.lock"))?;
    lock.lock().context("Impossibile acquisire il lock di installazione MSYS2")?;
    if bash_path(&root).is_file() {
        return Ok(root);
    }

    let exe_dir = std::env::current_exe()?
        .parent()
        .map(Path::to_path_buf)
        .context("Cartella dell'eseguibile non trovata")?;
    let archive = find_archive(&exe_dir).ok_or_else(|| {
        anyhow!(
            "archivio {ARCHIVE_PREFIX}*{ARCHIVE_SUFFIX} non trovato in {}. \
             Estrai tutti i file dello zip di Connsole nella stessa cartella.",
            exe_dir.display()
        )
    })?;

    on_message("\x1b[36m[connsole-msys2]\x1b[0m Primo avvio: preparazione di MSYS2 (circa 230 MB su disco)...\r\n");
    let staging = parent.join("msys64.partial");
    if staging.exists() {
        fs::remove_dir_all(&staging).context("Impossibile rimuovere un'estrazione incompleta")?;
    }
    unpack(&archive, &staging, &|percent| {
        on_message(&format!("\r\x1b[36m[connsole-msys2]\x1b[0m Estrazione {percent}%"));
    })
    .context("Estrazione di MSYS2 fallita")?;
    on_message("\r\n\x1b[36m[connsole-msys2]\x1b[0m Configurazione iniziale di pacman...\r\n");
    let staged_root = staging.join(ARCHIVE_ROOT);
    init_pacman_keyring(&staged_root)?;
    rename_with_retry(&staged_root, &root).with_context(|| {
        format!("Impossibile completare l'installazione in {}", root.display())
    })?;
    let _ = fs::remove_dir_all(&staging);
    on_message("\x1b[36m[connsole-msys2]\x1b[0m MSYS2 pronto.\r\n");
    Ok(root)
}

/// Converte un percorso iniziale (Windows, `/c/...` o interno a MSYS2) in un percorso Windows.
pub fn resolve_cwd(root: &Path, cwd: &str) -> PathBuf {
    let cwd = cwd.trim();
    let Some(rest) = cwd.strip_prefix('/') else {
        return PathBuf::from(cwd);
    };
    let (first, tail) = rest.split_once('/').unwrap_or((rest, ""));
    if first.len() == 1 && first.as_bytes()[0].is_ascii_alphabetic() {
        return PathBuf::from(format!("{}:\\{}", first.to_uppercase(), tail.replace('/', "\\")));
    }
    root.join(rest.replace('/', "\\"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_windows_drive_and_internal_paths() {
        let root = Path::new("R");
        assert_eq!(resolve_cwd(root, "C:\\Temp"), PathBuf::from("C:\\Temp"));
        assert_eq!(resolve_cwd(root, "/c/Users/me"), PathBuf::from("C:\\Users\\me"));
        assert_eq!(resolve_cwd(root, "/d"), PathBuf::from("D:\\"));
        assert_eq!(resolve_cwd(root, "/home/me"), root.join("home\\me"));
    }

    #[test]
    fn picks_most_recent_archive() {
        let dir = std::env::temp_dir().join(format!("connsole-msys2-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        for name in [
            "msys2-base-x86_64-20250101.tar.xz",
            "msys2-base-x86_64-20261216.tar.xz",
            "altro.tar.xz",
        ] {
            File::create(dir.join(name)).unwrap();
        }
        let found = find_archive(&dir).unwrap();
        fs::remove_dir_all(&dir).unwrap();
        assert!(found.ends_with("msys2-base-x86_64-20261216.tar.xz"));
    }
}
