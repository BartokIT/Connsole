//! Bash incorporata: un sottoinsieme minimo di MSYS2 (bash e comandi essenziali) incluso
//! nell'eseguibile ed estratto nel profilo utente al primo utilizzo (nessun diritto admin).
//! L'archivio si rigenera con `scripts/build-bash-bundle.sh`.

use anyhow::{Context, Result};
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::Duration;

const BUNDLE: &[u8] = include_bytes!("../../resources/bash-minimal.tar.xz");

/// Impronta FNV-1a dell'archivio: una nuova versione del pacchetto usa una nuova cartella,
/// senza toccare file eventualmente in uso.
fn bundle_id() -> String {
    let hash = BUNDLE.iter().fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
        (hash ^ u64::from(*byte)).wrapping_mul(0x0100_0000_01b3)
    });
    format!("{hash:016x}")
}

pub fn bash_path(root: &Path) -> PathBuf {
    root.join("usr").join("bin").join("bash.exe")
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

/// Restituisce la radice della bash incorporata, estraendola in
/// `%LOCALAPPDATA%\Connsole\bash\<impronta>` se non è già presente.
pub fn ensure_installed() -> Result<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").context("Variabile LOCALAPPDATA non definita")?;
    install_into(&PathBuf::from(local).join("Connsole").join("bash"))
}

fn install_into(parent: &Path) -> Result<PathBuf> {
    let root = parent.join(bundle_id());
    if bash_path(&root).is_file() {
        return Ok(root);
    }
    fs::create_dir_all(parent)?;

    // Lock su file: una sola estrazione alla volta, anche fra più finestre o processi Connsole
    let lock = File::create(parent.join("setup.lock"))?;
    lock.lock().context("Impossibile acquisire il lock di preparazione della bash")?;
    if bash_path(&root).is_file() {
        return Ok(root);
    }

    let staging = parent.join("partial");
    if staging.exists() {
        fs::remove_dir_all(&staging).context("Impossibile rimuovere un'estrazione incompleta")?;
    }
    tar::Archive::new(liblzma::read::XzDecoder::new(BUNDLE))
        .unpack(&staging)
        .context("Estrazione della bash incorporata fallita")?;
    rename_with_retry(&staging, &root)
        .with_context(|| format!("Impossibile completare la preparazione in {}", root.display()))?;
    remove_old_versions(parent, &root);
    Ok(root)
}

/// Elimina le versioni estratte da release precedenti. Windows rifiuta di rinominare una cartella
/// con programmi in esecuzione: in quel caso la versione resta intatta fino al prossimo cambio.
fn remove_old_versions(parent: &Path, current: &Path) {
    let Ok(entries) = fs::read_dir(parent) else { return };
    for path in entries.flatten().map(|entry| entry.path()) {
        let is_version = path.file_name().and_then(|name| name.to_str()).is_some_and(|name| {
            name.len() == 16 && name.bytes().all(|b| b.is_ascii_hexdigit())
        });
        if path == current || !is_version || !path.is_dir() {
            continue;
        }
        let trash = parent.join("partial");
        if fs::rename(&path, &trash).is_ok() {
            let _ = fs::remove_dir_all(&trash);
        }
    }
}

/// Converte un percorso iniziale (Windows, `/c/...` o interno all'ambiente) in un percorso Windows.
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
        assert_eq!(resolve_cwd(root, "/usr/bin"), root.join("usr\\bin"));
    }

    #[test]
    fn extracts_once_and_recovers_from_partial() {
        let parent = std::env::temp_dir().join(format!("connsole-bash-{}", std::process::id()));
        fs::create_dir_all(parent.join("partial").join("residuo")).unwrap();
        fs::create_dir_all(parent.join("0123456789abcdef").join("usr")).unwrap();
        fs::create_dir_all(parent.join("altro")).unwrap();
        let root = install_into(&parent).unwrap();
        assert!(!parent.join("0123456789abcdef").exists() && parent.join("altro").exists());
        assert!(bash_path(&root).is_file());
        assert!(root.join("etc").join("profile").is_file());
        assert!(!root.join("residuo").exists() && !parent.join("partial").exists());
        assert_eq!(install_into(&parent).unwrap(), root);
        fs::remove_dir_all(&parent).unwrap();
    }
}
