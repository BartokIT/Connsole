// Nasconde la finestra console extra di Windows nelle build release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // DEVE essere eseguito prima di inizializzare WebView2 per isolare la cache
    // in %LOCALAPPDATA%\Connsole\WebView2 e disabilitare la GPU su Citrix/RDSH.
    let _profile = connsole_lib::platform::citrix::configure_windows_multiuser_env();
    connsole_lib::run();
}
