//! Helpers Windows pour combler les lacunes d'`arboard` :
//!
//! - **CF_HDROP** : liste de fichiers (Ctrl+C dans l'Explorateur).
//! - **Formats custom `PNG` / `image/png`** : utilisés par les apps modernes
//!   (browsers, Notion, Claude, Slack, Discord, web apps) qui mettent un
//!   PNG-stream brut au lieu de — ou en plus de — CF_DIB. arboard ne lit
//!   que CF_DIB/CF_DIBV5 ; on lit ces formats à la main et on retombe sur
//!   le pipeline image standard via `image::load_from_memory`.

#![cfg(windows)]

use std::os::windows::ffi::OsStrExt;
use std::path::PathBuf;

use windows::core::{w, BOOL, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, GlobalFree, HANDLE, HGLOBAL, HWND, POINT};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
    IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
};
use windows::Win32::System::Ole::CF_HDROP;
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Shell::{DragQueryFileW, DROPFILES, HDROP};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
};

const IMAGE_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "jfif", "gif", "webp", "bmp", "tif", "tiff",
];

/// Renvoie le compteur système Windows incrémenté à chaque modification réelle
/// du presse-papiers. Appel O(1) sans verrouiller le presse-papiers.
pub fn clipboard_sequence_number() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

fn has_image_ext(path: &std::path::Path) -> bool {
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => IMAGE_EXTS
            .iter()
            .any(|known| known.eq_ignore_ascii_case(ext)),
        None => false,
    }
}

/// Renvoie les chemins de fichiers image actuellement dans le presse-papier
/// (CF_HDROP). Vide si le format n'est pas présent ou si aucun fichier n'est
/// une image. Sans IO disque — on ne fait que parser la liste.
pub fn get_clipboard_image_files() -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = Vec::new();

    unsafe {
        // Vérification rapide : le format CF_HDROP est-il présent ?
        if IsClipboardFormatAvailable(CF_HDROP.0 as u32).is_err() {
            return paths;
        }

        // OpenClipboard avec HWND null = on prend ownership "libre".
        // Si une autre app détient le presse-papier, ça échoue silencieusement.
        if OpenClipboard(Some(HWND::default())).is_err() {
            return paths;
        }

        let handle = match GetClipboardData(CF_HDROP.0 as u32) {
            Ok(h) => h,
            Err(_) => {
                let _ = CloseClipboard();
                return paths;
            }
        };

        let hdrop = HDROP(handle.0);

        // 0xFFFFFFFF demande le nombre total de fichiers.
        let count = DragQueryFileW(hdrop, 0xFFFFFFFF, None);
        for i in 0..count {
            // Premier appel : longueur (sans le \0 final).
            let len = DragQueryFileW(hdrop, i, None);
            if len == 0 {
                continue;
            }
            // Buffer de longueur len+1 pour le \0.
            let mut buf = vec![0u16; (len as usize) + 1];
            let written = DragQueryFileW(hdrop, i, Some(&mut buf));
            if written == 0 {
                continue;
            }
            buf.truncate(written as usize);
            let path_str = String::from_utf16_lossy(&buf);
            paths.push(PathBuf::from(path_str));
        }

        let _ = CloseClipboard();
    }

    paths.into_iter().filter(|p| has_image_ext(p)).collect()
}

/// Tente de lire les bytes d'une image encodée sur le presse-papier via
/// l'un des formats custom courants (PNG, JPEG, GIF, WebP, BMP, TIFF).
/// Renvoie `None` si aucun n'est présent ou si la lecture échoue. Les
/// bytes sont le contenu binaire prêt à passer à `image::load_from_memory`,
/// qui détecte le format réel via les magic bytes — l'ordre des candidats
/// privilégie juste les formats les plus courants en premier.
///
/// Pourquoi ce détour : les apps modernes (browsers, Notion, Claude,
/// Slack, Discord, web apps via HTML5 Clipboard API) écrivent souvent
/// l'image sous un format custom au lieu de — ou en plus de — CF_DIB.
/// `arboard::get_image()` ne lit que CF_DIB/CF_DIBV5 et rate ces cas.
pub fn get_clipboard_image_bytes() -> Option<Vec<u8>> {
    // PNG et image/png en tête : c'est ce que la majorité des apps Web et
    // Electron mettent. Les autres sont des fallbacks pour apps legacy ou
    // apps qui copient directement le format source (JPEG photo, GIF…).
    let candidates: &[PCWSTR] = &[
        w!("PNG"),
        w!("image/png"),
        w!("image/jpeg"),
        w!("JFIF"),
        w!("image/gif"),
        w!("GIF"),
        w!("image/webp"),
        w!("image/bmp"),
        w!("image/tiff"),
    ];

    for &name in candidates {
        let id = unsafe { RegisterClipboardFormatW(name) };
        if id == 0 {
            continue;
        }
        let available = unsafe { IsClipboardFormatAvailable(id) }.is_ok();
        if !available {
            continue;
        }
        if let Some(bytes) = unsafe { read_clipboard_format_bytes(id) } {
            if !bytes.is_empty() {
                return Some(bytes);
            }
        }
    }

    None
}

/// Lit le contenu brut d'un format clipboard arbitraire (par id). La
/// fonction gère ouverture/fermeture du presse-papier et le verrouillage
/// global. Doit rester `unsafe` car elle interagit avec des handles et
/// pointeurs Windows.
unsafe fn read_clipboard_format_bytes(format_id: u32) -> Option<Vec<u8>> {
    if OpenClipboard(Some(HWND::default())).is_err() {
        return None;
    }

    let handle = match GetClipboardData(format_id) {
        Ok(h) => h,
        Err(_) => {
            let _ = CloseClipboard();
            return None;
        }
    };

    let hglobal = HGLOBAL(handle.0);
    let size = GlobalSize(hglobal);
    if size == 0 {
        let _ = CloseClipboard();
        return None;
    }

    let ptr = GlobalLock(hglobal) as *const u8;
    if ptr.is_null() {
        let _ = CloseClipboard();
        return None;
    }

    let bytes = std::slice::from_raw_parts(ptr, size).to_vec();
    let _ = GlobalUnlock(hglobal);
    let _ = CloseClipboard();
    Some(bytes)
}

/// Fallback Windows : écrit directement des bytes PNG bruts dans le format presse-papiers `"PNG"`.
/// Utilisé si `arboard::set_image` échoue pour une raison quelconque.
pub fn write_clipboard_png_fallback(png_bytes: &[u8]) -> Result<(), String> {
    if png_bytes.is_empty() {
        return Err("empty png bytes".into());
    }
    unsafe {
        let format_id = RegisterClipboardFormatW(w!("PNG"));
        if format_id == 0 {
            return Err("RegisterClipboardFormatW(PNG) failed".into());
        }
        OpenClipboard(Some(HWND::default())).map_err(|e| format!("OpenClipboard: {e}"))?;
        if let Err(e) = EmptyClipboard() {
            let _ = CloseClipboard();
            return Err(format!("EmptyClipboard: {e}"));
        }

        let hmem = match GlobalAlloc(GMEM_MOVEABLE, png_bytes.len()) {
            Ok(h) => h,
            Err(e) => {
                let _ = CloseClipboard();
                return Err(format!("GlobalAlloc: {e}"));
            }
        };

        let ptr = GlobalLock(hmem) as *mut u8;
        if ptr.is_null() {
            let _ = GlobalFree(Some(hmem));
            let _ = CloseClipboard();
            return Err("GlobalLock returned null".into());
        }
        std::ptr::copy_nonoverlapping(png_bytes.as_ptr(), ptr, png_bytes.len());
        let _ = GlobalUnlock(hmem);

        if let Err(e) = SetClipboardData(format_id, Some(HANDLE(hmem.0))) {
            let _ = GlobalFree(Some(hmem));
            let _ = CloseClipboard();
            return Err(format!("SetClipboardData: {e}"));
        }

        let _ = CloseClipboard();
    }
    Ok(())
}

/// Normalise un chemin Windows pour CF_HDROP (retire le préfixe étendu `\\?\` si présent).
pub fn normalize_hdrop_path(path: &std::path::Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        path.to_path_buf()
    }
}

/// Écrit une liste de fichiers image dans le presse-papiers Windows au format
/// natif `CF_HDROP` (+ `Preferred DropEffect = DROPEFFECT_COPY`), identique à
/// un Ctrl+C de plusieurs fichiers dans l'Explorateur Windows.
pub fn write_clipboard_image_files(paths: &[PathBuf]) -> Result<(), String> {
    if paths.is_empty() {
        return Err("empty file list".into());
    }

    // Construit le buffer UTF-16LE : chaque chemin terminé par \0 + \0 final.
    let mut wide_list: Vec<u16> = Vec::new();
    for p in paths {
        let normalized = normalize_hdrop_path(p);
        wide_list.extend(normalized.as_os_str().encode_wide());
        wide_list.push(0);
    }
    wide_list.push(0);

    let header = DROPFILES {
        pFiles: std::mem::size_of::<DROPFILES>() as u32,
        pt: POINT { x: 0, y: 0 },
        fNC: BOOL(0),
        fWide: BOOL(1),
    };
    let header_size = std::mem::size_of::<DROPFILES>();
    let list_bytes_len = wide_list.len() * std::mem::size_of::<u16>();
    let total_size = header_size + list_bytes_len;

    unsafe {
        OpenClipboard(Some(HWND::default())).map_err(|e| format!("OpenClipboard: {e}"))?;
        if let Err(e) = EmptyClipboard() {
            let _ = CloseClipboard();
            return Err(format!("EmptyClipboard: {e}"));
        }

        let hmem = match GlobalAlloc(GMEM_MOVEABLE, total_size) {
            Ok(h) => h,
            Err(e) => {
                let _ = CloseClipboard();
                return Err(format!("GlobalAlloc(CF_HDROP): {e}"));
            }
        };

        let ptr = GlobalLock(hmem) as *mut u8;
        if ptr.is_null() {
            let _ = GlobalFree(Some(hmem));
            let _ = CloseClipboard();
            return Err("GlobalLock(CF_HDROP) returned null".into());
        }

        std::ptr::copy_nonoverlapping(
            &header as *const DROPFILES as *const u8,
            ptr,
            header_size,
        );
        std::ptr::copy_nonoverlapping(
            wide_list.as_ptr() as *const u8,
            ptr.add(header_size),
            list_bytes_len,
        );
        let _ = GlobalUnlock(hmem);

        if let Err(e) = SetClipboardData(CF_HDROP.0 as u32, Some(HANDLE(hmem.0))) {
            let _ = GlobalFree(Some(hmem));
            let _ = CloseClipboard();
            return Err(format!("SetClipboardData(CF_HDROP): {e}"));
        }

        // Indique explicitement DROPEFFECT_COPY (1) pour l'Explorateur et les apps tierces.
        let drop_effect_fmt = RegisterClipboardFormatW(w!("Preferred DropEffect"));
        if drop_effect_fmt != 0 {
            if let Ok(heff) = GlobalAlloc(GMEM_MOVEABLE, 4) {
                let eptr = GlobalLock(heff) as *mut u8;
                if !eptr.is_null() {
                    let copy_effect = 1u32.to_le_bytes();
                    std::ptr::copy_nonoverlapping(copy_effect.as_ptr(), eptr, 4);
                    let _ = GlobalUnlock(heff);
                    if SetClipboardData(drop_effect_fmt, Some(HANDLE(heff.0))).is_err() {
                        let _ = GlobalFree(Some(heff));
                    }
                } else {
                    let _ = GlobalFree(Some(heff));
                }
            }
        }

        let _ = CloseClipboard();
    }
    Ok(())
}

/// Informations sur l'application au premier plan au moment d'une copie.
pub struct ForegroundAppInfo {
    /// Nom d'exécutable normalisé en minuscules sans `.exe` (ex. `"keepassxc"`, `"chrome"`).
    pub exe_lower: String,
    /// Nom lisible pour l'UI (ex. `"Chrome"`, `"VS Code"`).
    pub display_name: String,
    /// Titre de la fenêtre active en minuscules (pour détecter les coffres web/extensions).
    pub title_lower: String,
}

/// Retourne `true` si le contenu du presse-papiers porte un marqueur standard
/// d'exclusion (utilisé par les gestionnaires de mots de passe et Windows).
pub fn is_clipboard_excluded_by_format() -> bool {
    let exclude_presence: &[PCWSTR] = &[
        w!("ExcludeClipboardContentFromMonitorProcessing"),
        w!("Clipboard Viewer Ignore"),
        w!("org.nspasteboard.ConcealedType"),
        w!("org.nspasteboard.AutoGeneratedType"),
        w!("AutoHotkey_Clipboard_Ignore"),
    ];

    unsafe {
        for &name in exclude_presence {
            let id = RegisterClipboardFormatW(name);
            if id != 0 && IsClipboardFormatAvailable(id).is_ok() {
                return true;
            }
        }

        // Format officiel Windows 10/11 : DWORD == 0 signifie "ne pas historiser".
        let can_history = RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory"));
        if can_history != 0 && IsClipboardFormatAvailable(can_history).is_ok() {
            if let Some(bytes) = read_clipboard_format_bytes(can_history) {
                if bytes.len() >= 4 {
                    let val = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
                    if val == 0 {
                        return true;
                    }
                }
            }
        }
    }

    false
}

/// Liste des exécutables de gestionnaires de mots de passe connus (minuscules, sans `.exe`).
const PASSWORD_MANAGER_EXES: &[&str] = &[
    "keepass",
    "keepassxc",
    "keepassx",
    "bitwarden",
    "1password",
    "1password-browser-support",
    "dashlane",
    "lastpass",
    "lastapp",
    "nordpass",
    "protonpass",
    "proton-pass",
    "enpass",
    "roboform",
    "keeper",
    "keeperpasswordmanager",
    "pwsafe",
    "passwordsafe",
    "passbolt",
    "stickypassword",
    "msecure",
    "truekey",
    "vaultwarden",
    "authy",
    "ente_auth",
    "credentialuibroker",
    "consent",
];

/// Signatures de fenêtres (coffres web ou popups d'extensions navigateur) de
/// gestionnaires de mots de passe.
const PASSWORD_MANAGER_TITLE_HINTS: &[&str] = &[
    "bitwarden",
    "1password",
    "dashlane",
    "lastpass",
    "keepass",
    "nordpass",
    "proton pass",
    "keeper vault",
    "keeper password",
    "enpass",
    "roboform",
    "vaultwarden",
];

pub fn is_password_manager(info: &ForegroundAppInfo) -> bool {
    if PASSWORD_MANAGER_EXES
        .iter()
        .any(|pm| info.exe_lower == *pm || info.exe_lower.contains(pm))
    {
        return true;
    }
    if !info.title_lower.is_empty()
        && PASSWORD_MANAGER_TITLE_HINTS
            .iter()
            .any(|hint| info.title_lower.contains(hint))
    {
        return true;
    }
    false
}

fn friendly_app_name(exe_stem: &str) -> String {
    match exe_stem.to_ascii_lowercase().as_str() {
        "chrome" => "Chrome".into(),
        "msedge" => "Edge".into(),
        "firefox" => "Firefox".into(),
        "brave" => "Brave".into(),
        "opera" | "opera_gx" => "Opera".into(),
        "vivaldi" => "Vivaldi".into(),
        "arc" => "Arc".into(),
        "code" | "code - insiders" => "VS Code".into(),
        "cursor" => "Cursor".into(),
        "discord" | "discordptb" | "discordcanary" => "Discord".into(),
        "slack" => "Slack".into(),
        "teams" | "ms-teams" => "Teams".into(),
        "explorer" => "Explorer".into(),
        "windowsterminal" => "Terminal".into(),
        "powershell" | "pwsh" => "PowerShell".into(),
        "cmd" => "CMD".into(),
        "notion" => "Notion".into(),
        "obsidian" => "Obsidian".into(),
        "winword" => "Word".into(),
        "excel" => "Excel".into(),
        "powerpnt" => "PowerPoint".into(),
        "outlook" | "olk" => "Outlook".into(),
        "notepad" => "Notepad".into(),
        "notepad++" => "Notepad++".into(),
        "figma" => "Figma".into(),
        "spotify" => "Spotify".into(),
        "whatsapp" => "WhatsApp".into(),
        "telegram" => "Telegram".into(),
        "mspaint" => "Paint".into(),
        "photoshop" => "Photoshop".into(),
        "screenpresso" => "Screenpresso".into(),
        "snippingtool" => "Snipping Tool".into(),
        "postman" => "Postman".into(),
        "docker desktop" => "Docker".into(),
        "idea64" => "IntelliJ".into(),
        "pycharm64" => "PyCharm".into(),
        "webstorm64" => "WebStorm".into(),
        "rider64" => "Rider".into(),
        "rustrover64" => "RustRover".into(),
        "devenv" => "Visual Studio".into(),
        other => {
            let mut chars = other.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                None => String::new(),
            }
        }
    }
}

/// Récupère le processus et le titre de la fenêtre actuellement au premier plan.
pub fn get_foreground_app_info() -> Option<ForegroundAppInfo> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return None;
        }

        let mut title_buf = [0u16; 256];
        let title_len = GetWindowTextW(hwnd, &mut title_buf);
        let title_lower = if title_len > 0 {
            String::from_utf16_lossy(&title_buf[..title_len as usize]).to_lowercase()
        } else {
            String::new()
        };

        let proc_handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut path_buf = [0u16; 1024];
        let mut size = path_buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            proc_handle,
            PROCESS_NAME_WIN32,
            PWSTR(path_buf.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(proc_handle);
        if !ok || size == 0 {
            return None;
        }

        let full_path = String::from_utf16_lossy(&path_buf[..size as usize]);
        let stem = std::path::Path::new(&full_path)
            .file_stem()
            .and_then(|s| s.to_str())?
            .trim();
        if stem.is_empty() {
            return None;
        }

        let exe_lower = stem.to_ascii_lowercase();
        let display_name = friendly_app_name(stem);
        Some(ForegroundAppInfo {
            exe_lower,
            display_name,
            title_lower,
        })
    }
}
