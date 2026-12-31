//! Nomi dei file scaricati: arrivano dal server e non devono poter uscire dalla cartella scelta.

/// Il nome con cui salvare in locale un file remoto, senza separatori né altri caratteri o nomi
/// che Windows interpreta (`..`, `C:`, `CON`, flussi alternativi `nome:flusso`).
pub fn safe_local_file_name(remote_path: &str) -> String {
    let name = remote_path.rsplit('/').next().unwrap_or_default();
    let mut clean: String = name
        .chars()
        .map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '_' } else { c })
        .collect();
    // Windows ignora punti e spazi finali
    clean.truncate(clean.trim_end_matches(['.', ' ']).len());

    let stem = clean.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
    let numbered = |prefix: &str| {
        stem.strip_prefix(prefix).is_some_and(|rest| rest.len() == 1 && rest != "0" && rest.as_bytes()[0].is_ascii_digit())
    };
    let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") || numbered("COM") || numbered("LPT");
    if clean.is_empty() || device {
        clean.insert(0, '_');
    }
    clean
}

#[cfg(test)]
mod tests {
    use super::safe_local_file_name as name;

    #[test]
    fn keeps_downloads_inside_the_chosen_folder() {
        assert_eq!(name("/var/log/app.log"), "app.log");
        assert_eq!(name("relazione finale.v2.pdf"), "relazione finale.v2.pdf");
        assert_eq!(name(r"/home/u/..\..\Startup\x.bat"), ".._.._Startup_x.bat");
        assert_eq!(name("/home/u/.."), "_");
        assert_eq!(name("/home/u/"), "_");
        assert_eq!(name("C:evil.txt"), "C_evil.txt");
        assert_eq!(name("nota.txt:flusso"), "nota.txt_flusso");
        assert_eq!(name("con.txt"), "_con.txt");
        assert_eq!(name("LPT1"), "_LPT1");
        assert_eq!(name("common.txt"), "common.txt");
        assert_eq!(name("a\tb\u{0}c. ."), "a_b_c");
    }
}
