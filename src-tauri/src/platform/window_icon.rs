//! Icona della finestra, e quindi della barra delle applicazioni, nella versione
//! adatta al tema della barra. L'icona del file .exe resta unica.
#![cfg(windows)]

use std::sync::atomic::{AtomicU8, Ordering};
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::System::Registry::{
    RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateIconFromResourceEx, GetSystemMetrics, SendMessageW, ICON_BIG, ICON_SMALL,
    LR_DEFAULTCOLOR, SM_CXICON, SM_CXSMICON, WM_SETICON,
};

macro_rules! icons {
    ($theme:literal) => {
        [
            (16, include_bytes!(concat!("../../icons/window/", $theme, "-16.png"))),
            (20, include_bytes!(concat!("../../icons/window/", $theme, "-20.png"))),
            (24, include_bytes!(concat!("../../icons/window/", $theme, "-24.png"))),
            (32, include_bytes!(concat!("../../icons/window/", $theme, "-32.png"))),
            (40, include_bytes!(concat!("../../icons/window/", $theme, "-40.png"))),
            (48, include_bytes!(concat!("../../icons/window/", $theme, "-48.png"))),
            (64, include_bytes!(concat!("../../icons/window/", $theme, "-64.png"))),
        ]
    };
}

type IconSet = [(i32, &'static [u8]); 7];
const LIGHT: IconSet = icons!("light");
const DARK: IconSet = icons!("dark");

const NOT_SET: u8 = u8::MAX;
static CURRENT: AtomicU8 = AtomicU8::new(NOT_SET);

/// Tema della barra delle applicazioni: può essere diverso da quello delle app.
fn taskbar_is_light() -> bool {
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let key = wide(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
    let name = wide("SystemUsesLightTheme");
    let mut value = 0u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_DWORD,
            std::ptr::null_mut(),
            &mut value as *mut u32 as *mut _,
            &mut size,
        )
    };
    status == 0 && value != 0
}

fn set_icon(hwnd: isize, set: &IconSet, kind: u32, wanted: i32) {
    let (_, png) = set
        .iter()
        .find(|(size, _)| *size >= wanted)
        .unwrap_or(&set[set.len() - 1]);
    unsafe {
        let icon = CreateIconFromResourceEx(
            png.as_ptr(),
            png.len() as u32,
            1,
            0x0003_0000,
            wanted,
            wanted,
            LR_DEFAULTCOLOR,
        );
        if !icon.is_null() {
            SendMessageW(hwnd as HWND, WM_SETICON, kind as usize, icon as isize);
        }
    }
}

/// Applica l'icona giusta; non fa nulla se il tema della barra non è cambiato.
pub fn follow_taskbar_theme(hwnd: isize) {
    let light = taskbar_is_light();
    if CURRENT.swap(light as u8, Ordering::SeqCst) == light as u8 {
        return;
    }
    let set = if light { &LIGHT } else { &DARK };
    unsafe {
        set_icon(hwnd, set, ICON_SMALL, GetSystemMetrics(SM_CXSMICON));
        set_icon(hwnd, set, ICON_BIG, GetSystemMetrics(SM_CXICON));
    }
}
