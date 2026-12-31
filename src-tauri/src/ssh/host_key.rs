//! Verifica della chiave host di un server rispetto a `known_hosts`.

use anyhow::{anyhow, Context, Result};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use hmac::{Hmac, Mac};
use russh::keys::{parse_public_key_base64, Algorithm, PublicKey};
use sha1::Sha1;
use std::fs;
use std::path::Path;

#[derive(Debug, PartialEq, Eq)]
pub enum HostKeyState {
    Known,
    /// Nessuna chiave registrata per questo server
    New,
    /// Il server è registrato, ma con chiavi diverse da quella presentata
    Changed { line: usize },
    /// La chiave presentata è marcata `@revoked`
    Revoked { line: usize },
}

struct Recorded {
    line: usize,
    key: PublicKey,
    revoked: bool,
}

fn host_pattern(host: &str, port: u16) -> String {
    if port == 22 {
        host.to_string()
    } else {
        format!("[{host}]:{port}")
    }
}

/// Confronta il nome con il primo campo di una riga, in chiaro o cifrato (`|1|sale|hash`).
fn matches_host(patterns: &str, host: &str) -> bool {
    patterns.split(',').any(|entry| {
        let Some(hashed) = entry.strip_prefix("|1|") else { return entry == host };
        let Some((salt, hash)) = hashed.split_once('|') else { return false };
        let (Ok(salt), Ok(hash)) = (STANDARD.decode(salt), STANDARD.decode(hash)) else {
            return false;
        };
        Hmac::<Sha1>::new_from_slice(&salt)
            .is_ok_and(|mac| mac.chain_update(host).verify_slice(&hash).is_ok())
    })
}

/// I campi `(nomi, chiave, revocata)` di una riga che riguarda il server, altrimenti `None`.
fn host_line<'a>(line: &'a str, host: &str) -> Option<(&'a str, bool)> {
    let mut fields = line.split_whitespace();
    let mut first = fields.next().filter(|field| !field.starts_with('#'))?;
    let mut revoked = false;
    if first.starts_with('@') {
        // Le chiavi di un'autorità di certificazione non sono chiavi del server
        if first != "@revoked" {
            return None;
        }
        revoked = true;
        first = fields.next()?;
    }
    if !matches_host(first, host) {
        return None;
    }
    let _algorithm = fields.next()?;
    Some((fields.next()?, revoked))
}

fn read_lines(path: &Path) -> Result<Vec<String>> {
    match fs::read(path) {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).lines().map(str::to_string).collect()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(err) => Err(err).with_context(|| format!("lettura di {}", path.display())),
    }
}

/// Le chiavi registrate per il server. Una riga del server che non si riesce a leggere è un
/// errore: senza quella chiave non si può sapere se il server è cambiato.
fn recorded_keys(host: &str, port: u16, path: &Path) -> Result<Vec<Recorded>> {
    let host = host_pattern(host, port);
    let mut recorded = Vec::new();
    for (index, text) in read_lines(path)?.iter().enumerate() {
        let line = index + 1;
        if let Some((key, revoked)) = host_line(text, &host) {
            let key = parse_public_key_base64(key)
                .map_err(|err| anyhow!("riga {line} non leggibile ({err})"))?;
            recorded.push(Recorded { line, key, revoked });
        }
    }
    Ok(recorded)
}

pub fn host_key_state(host: &str, port: u16, key: &PublicKey, path: &Path) -> Result<HostKeyState> {
    let recorded = recorded_keys(host, port, path)?;
    let same = |entry: &&Recorded| entry.key.key_data() == key.key_data();
    if let Some(entry) = recorded.iter().filter(|entry| entry.revoked).find(same) {
        return Ok(HostKeyState::Revoked { line: entry.line });
    }
    let mut valid = recorded.iter().filter(|entry| !entry.revoked);
    if valid.clone().any(|entry| same(&entry)) {
        return Ok(HostKeyState::Known);
    }
    // Anche una chiave nota di un altro tipo conta: altrimenti basterebbe presentarne una di
    // tipo diverso per passare da server nuovo
    Ok(valid.next().map_or(HostKeyState::New, |entry| HostKeyState::Changed { line: entry.line }))
}

/// Gli algoritmi di chiave host con in testa quelli già registrati per il server: così il server
/// presenta una chiave confrontabile con quella nota, come fa OpenSSH.
pub fn order_algorithms(defaults: &[Algorithm], host: &str, port: u16, path: &Path) -> Vec<Algorithm> {
    let recorded = recorded_keys(host, port, path).unwrap_or_default();
    let known = |algorithm: &Algorithm| {
        recorded.iter().filter(|entry| !entry.revoked).any(|entry| {
            let recorded = entry.key.algorithm();
            let both_rsa = matches!((&recorded, algorithm), (Algorithm::Rsa { .. }, Algorithm::Rsa { .. }));
            both_rsa || recorded == *algorithm
        })
    };
    let (mut ordered, rest): (Vec<_>, Vec<_>) = defaults.iter().cloned().partition(known);
    ordered.extend(rest);
    ordered
}

/// Elimina da `known_hosts` le chiavi registrate per il server (non le revoche).
pub fn forget_host(host: &str, port: u16, path: &Path) -> Result<()> {
    let host = host_pattern(host, port);
    let lines = read_lines(path)?;
    let kept: Vec<&str> = lines
        .iter()
        .map(String::as_str)
        .filter(|line| !host_line(line, &host).is_some_and(|(_, revoked)| !revoked))
        .collect();
    if kept.len() == lines.len() {
        return Ok(());
    }
    let mut text = kept.join("\n");
    if !text.is_empty() {
        text.push('\n');
    }
    fs::write(path, text).with_context(|| format!("scrittura di {}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use HostKeyState::{Changed, Known, New, Revoked};

    const ED: &str = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOTwqaTs9BejkLZZwHiEu0eoaEUrzD38vD56Jh2mFEYl";
    const ED2: &str = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFvE5TS0nF6gLHSG3vGygm0uo8o9huZmXYG0uQ4YmZml";
    const EC: &str = "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBJ3OabsijncBQDiG0jXqFw+UHsg9+24FsX7mlBB1nRtjfEbJbTNx6iwbycSk2dQI3gVJpW6kMuhBhQRiCDrziH4=";
    // `|1|` di "nascosto.example" con sale "c2FsZQ==" (HMAC-SHA1)
    const HASHED: &str = "|1|c2FsZQ==|__HASH__";

    fn key(line: &str) -> PublicKey {
        parse_public_key_base64(line.split(' ').nth(1).unwrap()).unwrap()
    }

    fn file(name: &str, content: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("connsole-kh-{}-{name}", std::process::id()));
        fs::write(&path, content).unwrap();
        path
    }

    fn hashed(host: &str) -> String {
        let mac = Hmac::<Sha1>::new_from_slice(b"sale").unwrap().chain_update(host);
        HASHED.replace("__HASH__", &STANDARD.encode(mac.finalize().into_bytes()))
    }

    #[test]
    fn tells_known_new_changed_and_revoked_keys() {
        let content = format!(
            "# commento\nsrv.example,10.0.0.1 {ED}\n[srv.example]:2222 {ED2}\n{} {ED}\n@revoked vecchio.example {ED2}\n@cert-authority *.example {EC}\n",
            hashed("nascosto.example")
        );
        let path = file("stati", &content);
        let state = |host, port, line| host_key_state(host, port, &key(line), &path).unwrap();
        assert_eq!(state("srv.example", 22, ED), Known);
        assert_eq!(state("10.0.0.1", 22, ED), Known);
        assert_eq!(state("srv.example", 22, ED2), Changed { line: 2 });
        // Una chiave di un altro tipo non fa passare il server per nuovo
        assert_eq!(state("srv.example", 22, EC), Changed { line: 2 });
        assert_eq!(state("srv.example", 2222, ED2), Known);
        assert_eq!(state("srv.example", 2222, ED), Changed { line: 3 });
        assert_eq!(state("nascosto.example", 22, ED), Known);
        assert_eq!(state("nascosto.example", 22, EC), Changed { line: 4 });
        assert_eq!(state("altro.example", 22, EC), New);
        assert_eq!(state("vecchio.example", 22, ED2), Revoked { line: 5 });
        assert_eq!(state("vecchio.example", 22, ED), New);
        let missing = std::env::temp_dir().join("connsole-kh-assente");
        assert_eq!(host_key_state("srv.example", 22, &key(ED), &missing).unwrap(), New);
    }

    #[test]
    fn refuses_an_unreadable_line_of_the_server() {
        let path = file("rotto", "srv.example ssh-ed25519 %%%\naltro.example ssh-ed25519 %%%\n");
        assert!(host_key_state("srv.example", 22, &key(ED), &path).is_err());
    }

    #[test]
    fn prefers_recorded_algorithms_and_forgets_a_host() {
        let content = format!(
            "# commento\nsrv.example {EC}\naltro.example {ED}\n{} {ED}\n@revoked srv.example {ED2}\n",
            hashed("srv.example")
        );
        let path = file("ordine", &content);
        let ecdsa = key(EC).algorithm();
        let rsa = Algorithm::Rsa { hash: None };
        let defaults = [rsa.clone(), Algorithm::Ed25519, ecdsa.clone()];
        let ordered = order_algorithms(&defaults, "srv.example", 22, &path);
        assert_eq!(ordered, [Algorithm::Ed25519, ecdsa, rsa]);

        forget_host("srv.example", 22, &path).unwrap();
        let left = fs::read_to_string(&path).unwrap();
        assert_eq!(left, format!("# commento\naltro.example {ED}\n@revoked srv.example {ED2}\n"));
    }
}
