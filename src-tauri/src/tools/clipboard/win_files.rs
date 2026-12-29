//! Helpers Windows pour combler les lacunes d'`arboard` :
//!
//! - **CF_HDROP** : liste de fichiers (Ctrl+C dans l'Explorateur).
//! - **Formats custom `PNG` / `image/png`** : utilisés par les apps modernes.
//! - **Copie sensible** : écrit `CF_UNICODETEXT` accompagné des marqueurs
//!   Windows `ExcludeClipboardContentFromMonitorProcessing`,
//!   `CanIncludeInClipboardHistory = 0` et `CanUploadClipboardDataToCloud = 0`
//!   pour empêcher Windows `Win+V` et la synchro cloud de capturer les mots de passe.
//! - **Gardes RAII** (`ClipboardGuard`, `GlobalLockGuard`) garantissant que le
//!   presse-papiers OS n'est jamais laissé verrouillé en cas d'erreur ou panic.

#![cfg(windows)]

use std::os::windows::ffi::OsStrExt;
use std::path::PathBuf;

use windows::core::{w, BOOL, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, GlobalFree, HANDLE, HGLOBAL, HWND, POINT};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardOwner,
    GetClipboardSequenceNumber, IsClipboardFormatAvailable, OpenClipboard,
    RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
};
use windows::Win32::System::Ole::{CF_HDROP, CF_UNICODETEXT};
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

const MAX_CLIPBOARD_IMAGE_BYTES: usize = 25 * 1024 * 1024;
const MAX_CLIPBOARD_FLAG_BYTES: usize = 64;
const MAX_HDROP_FILES: u32 = 256;

/// Garde RAII : appelle `CloseClipboard()` automatiquement au drop.
struct ClipboardGuard;

impl ClipboardGuard {
    unsafe fn open() -> Result<Self, String> {
        OpenClipboard(Some(HWND::default()))
            .map(|_| Self)
            .map_err(|e| format!("OpenClipboard: {e}"))
    }
}

impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

/// Garde RAII : appelle `GlobalUnlock()` automatiquement au drop.
struct GlobalLockGuard(HGLOBAL);

impl Drop for GlobalLockGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = GlobalUnlock(self.0);
        }
    }
}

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
/// (CF_HDROP), plafonné à `MAX_HDROP_FILES`.
pub fn get_clipboard_image_files() -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = Vec::new();

    unsafe {
        if IsClipboardFormatAvailable(CF_HDROP.0 as u32).is_err() {
            return paths;
        }
        let Ok(_cb) = ClipboardGuard::open() else {
            return paths;
        };
        let Ok(handle) = GetClipboardData(CF_HDROP.0 as u32) else {
            return paths;
        };

        let hdrop = HDROP(handle.0);
        let count = DragQueryFileW(hdrop, 0xFFFFFFFF, None).min(MAX_HDROP_FILES);
        for i in 0..count {
            let len = DragQueryFileW(hdrop, i, None);
            if len == 0 || len > 4096 {
                continue;
            }
            let mut buf = vec![0u16; (len as usize) + 1];
            let written = DragQueryFileW(hdrop, i, Some(&mut buf));
            if written == 0 {
                continue;
            }
            let safe_len = (written as usize).min(buf.len());
            buf.truncate(safe_len);
            let path_str = String::from_utf16_lossy(&buf);
            paths.push(PathBuf::from(path_str));
        }
    }

    paths.into_iter().filter(|p| has_image_ext(p)).collect()
}

/// Tente de lire les bytes d'une image encodée sur le presse-papier via
/// l'un des formats custom courants (PNG, JPEG, GIF, WebP, BMP, TIFF).
pub fn get_clipboard_image_bytes() -> Option<Vec<u8>> {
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
        if unsafe { IsClipboardFormatAvailable(id) }.is_err() {
            continue;
        }
        if let Some(bytes) = unsafe { read_clipboard_format_bytes(id, MAX_CLIPBOARD_IMAGE_BYTES) } {
            if !bytes.is_empty() {
                return Some(bytes);
            }
        }
    }

    None
}

/// Lit le contenu brut d'un format clipboard borné à `max_bytes`.
unsafe fn read_clipboard_format_bytes(format_id: u32, max_bytes: usize) -> Option<Vec<u8>> {
    let _cb = ClipboardGuard::open().ok()?;
    let handle = GetClipboardData(format_id).ok()?;

    let hglobal = HGLOBAL(handle.0);
    let size = GlobalSize(hglobal);
    if size == 0 || size > max_bytes {
        return None;
    }

    let ptr = GlobalLock(hglobal) as *const u8;
    if ptr.is_null() {
        return None;
    }
    let _lock = GlobalLockGuard(hglobal);

    Some(std::slice::from_raw_parts(ptr, size).to_vec())
}

/// Alloue un bloc `GMEM_MOVEABLE`, y copie `data` et le transfère au presse-papiers.
/// En cas d'échec, libère proprement `HGLOBAL`.
unsafe fn set_clipboard_bytes(format_id: u32, data: &[u8]) -> Result<(), String> {
    let alloc_len = data.len().max(1);
    let hmem = GlobalAlloc(GMEM_MOVEABLE, alloc_len).map_err(|e| format!("GlobalAlloc: {e}"))?;
    let ptr = GlobalLock(hmem) as *mut u8;
    if ptr.is_null() {
        let _ = GlobalFree(Some(hmem));
        return Err("GlobalLock returned null".into());
    }
    if !data.is_empty() {
        std::ptr::copy_nonoverlapping(data.as_ptr(), ptr, data.len());
    } else {
        *ptr = 0;
    }
    let _ = GlobalUnlock(hmem);

    if let Err(e) = SetClipboardData(format_id, Some(HANDLE(hmem.0))) {
        let _ = GlobalFree(Some(hmem));
        return Err(format!("SetClipboardData: {e}"));
    }
    Ok(())
}

/// Écrit un texte sensible (ex. mot de passe généré) dans le presse-papiers
/// Windows avec les formats d'exclusion officiels afin que ni Windows `Win+V`,
/// ni la synchro Cloud Microsoft, ni les moniteurs tiers ne l'historisent.
pub fn write_sensitive_clipboard_text(text: &str) -> Result<(), String> {
    let mut wide: Vec<u16> = text.encode_utf16().collect();
    wide.push(0);
    let byte_len = wide
        .len()
        .checked_mul(std::mem::size_of::<u16>())
        .ok_or_else(|| "text too large".to_string())?;
    let raw_bytes = unsafe { std::slice::from_raw_parts(wide.as_ptr() as *const u8, byte_len) };

    unsafe {
        let _cb = ClipboardGuard::open()?;
        EmptyClipboard().map_err(|e| format!("EmptyClipboard: {e}"))?;
        set_clipboard_bytes(CF_UNICODETEXT.0 as u32, raw_bytes)?;

        // Marqueurs d'exclusion Windows 10/11 et conventions tierces.
        let excl_monitor =
            RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing"));
        if excl_monitor != 0 {
            let _ = set_clipboard_bytes(excl_monitor, &[]);
        }
        let can_history = RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory"));
        if can_history != 0 {
            let _ = set_clipboard_bytes(can_history, &0u32.to_le_bytes());
        }
        let can_cloud = RegisterClipboardFormatW(w!("CanUploadClipboardDataToCloud"));
        if can_cloud != 0 {
            let _ = set_clipboard_bytes(can_cloud, &0u32.to_le_bytes());
        }
    }
    Ok(())
}

/// Fallback Windows : écrit directement des bytes PNG bruts dans le format `"PNG"`.
pub fn write_clipboard_png_fallback(png_bytes: &[u8]) -> Result<(), String> {
    if png_bytes.is_empty() {
        return Err("empty png bytes".into());
    }
    unsafe {
        let format_id = RegisterClipboardFormatW(w!("PNG"));
        if format_id == 0 {
            return Err("RegisterClipboardFormatW(PNG) failed".into());
        }
        let _cb = ClipboardGuard::open()?;
        EmptyClipboard().map_err(|e| format!("EmptyClipboard: {e}"))?;
        set_clipboard_bytes(format_id, png_bytes)?;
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
/// natif `CF_HDROP` (+ `Preferred DropEffect = DROPEFFECT_COPY`).
pub fn write_clipboard_image_files(paths: &[PathBuf]) -> Result<(), String> {
    if paths.is_empty() {
        return Err("empty file list".into());
    }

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
    let list_bytes_len = wide_list
        .len()
        .checked_mul(std::mem::size_of::<u16>())
        .ok_or_else(|| "file list overflow".to_string())?;
    let total_size = header_size
        .checked_add(list_bytes_len)
        .ok_or_else(|| "CF_HDROP size overflow".to_string())?;

    let mut buf = Vec::with_capacity(total_size);
    unsafe {
        buf.extend_from_slice(std::slice::from_raw_parts(
            &header as *const DROPFILES as *const u8,
            header_size,
        ));
        buf.extend_from_slice(std::slice::from_raw_parts(
            wide_list.as_ptr() as *const u8,
            list_bytes_len,
        ));

        let _cb = ClipboardGuard::open()?;
        EmptyClipboard().map_err(|e| format!("EmptyClipboard: {e}"))?;
        set_clipboard_bytes(CF_HDROP.0 as u32, &buf)?;

        let drop_effect_fmt = RegisterClipboardFormatW(w!("Preferred DropEffect"));
        if drop_effect_fmt != 0 {
            let _ = set_clipboard_bytes(drop_effect_fmt, &1u32.to_le_bytes());
        }
    }
    Ok(())
}

/// Informations sur une fenêtre / application source d'une copie.
pub struct ForegroundAppInfo {
    /// Nom d'exécutable normalisé en minuscules sans `.exe` (vide si accès refusé).
    pub exe_lower: String,
    /// Nom lisible pour l'UI (ex. `"Chrome"`, `"VS Code"`, `"Antigravity"`, `"TyroLabs"`).
    pub display_name: String,
    /// Titre brut de la fenêtre (utile pour les hôtes UWP / `ApplicationFrameHost`).
    pub title_raw: String,
    /// Titre de la fenêtre en minuscules (pour détecter les coffres web/extensions).
    pub title_lower: String,
}

/// Processus hôtes/runtime génériques (WebView2, UWP FrameHost, console host…)
/// qui possèdent souvent le presse-papiers à la place de la vraie application parente.
pub fn is_generic_host_process(exe_lower: &str) -> bool {
    matches!(
        exe_lower,
        "msedgewebview2"
            | "webview2"
            | "applicationframehost"
            | "conhost"
            | "dllhost"
            | "rundll32"
            | "runtimebroker"
            | "searchhost"
            | "shellexperiencehost"
            | "startmenuexperiencehost"
            | "textinputhost"
            | "electron"
            | "cef"
            | "cefsharp.browsersubprocess"
            | "qtwebengineprocess"
            | "wwahost"
    )
}

/// Choisit le meilleur nom d'application source à afficher à partir du propriétaire
/// du presse-papiers (`GetClipboardOwner`) et de la fenêtre au premier plan (`GetForegroundWindow`).
pub fn resolve_source_app_display_name(
    owner: Option<&ForegroundAppInfo>,
    fg: Option<&ForegroundAppInfo>,
) -> Option<String> {
    let pick_concrete = |info: Option<&ForegroundAppInfo>| -> Option<String> {
        let info = info?;
        if info.display_name.is_empty() || is_generic_host_process(&info.exe_lower) {
            return None;
        }
        Some(info.display_name.clone())
    };

    if let Some(name) = pick_concrete(owner) {
        return Some(name);
    }
    if let Some(name) = pick_concrete(fg) {
        return Some(name);
    }

    // Fallback UWP / hôte générique : extrait un nom propre depuis le titre de la fenêtre active
    // (ex. "WhatsApp", "Calculatrice", "Document - AppName").
    if let Some(fg_info) = fg {
        let title = fg_info.title_raw.trim();
        if !title.is_empty() {
            let candidate = title
                .rsplit(" - ")
                .next()
                .or_else(|| title.rsplit(" — ").next())
                .unwrap_or(title)
                .trim();
            if !candidate.is_empty() && candidate.chars().count() <= 32 {
                return Some(candidate.to_string());
            }
        }
    }

    None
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

        let can_history = RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory"));
        if can_history != 0 && IsClipboardFormatAvailable(can_history).is_ok() {
            if let Some(bytes) = read_clipboard_format_bytes(can_history, MAX_CLIPBOARD_FLAG_BYTES)
            {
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
    if !info.exe_lower.is_empty()
        && PASSWORD_MANAGER_EXES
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

/// Vérifie si une application appartient à la liste personnalisée d'applications exclues
/// configurée par l'utilisateur (`discord.exe`, `signal`, nom convivial ou titre).
pub fn is_custom_excluded_app(info: &ForegroundAppInfo, excluded: &[String]) -> bool {
    if excluded.is_empty() {
        return false;
    }
    let exe_stem = info.exe_lower.strip_suffix(".exe").unwrap_or(&info.exe_lower);
    let friendly = friendly_app_name(exe_stem).to_ascii_lowercase();
    for raw in excluded {
        let entry = raw.trim().to_ascii_lowercase();
        if entry.is_empty() {
            continue;
        }
        let entry_stem = entry.strip_suffix(".exe").unwrap_or(&entry);
        if !info.exe_lower.is_empty()
            && (info.exe_lower == entry
                || exe_stem == entry_stem
                || (!friendly.is_empty() && friendly == entry_stem))
        {
            return true;
        }
        if !info.title_lower.is_empty() && info.title_lower.contains(entry_stem) {
            return true;
        }
    }
    false
}

fn friendly_app_name(exe_stem: &str) -> String {
    match exe_stem.to_ascii_lowercase().as_str() {
        "tyrolabs" | "tyrolabs-toolbox" => "TyroLabs".into(),
        "antigravity" => "Antigravity".into(),
        "chrome" => "Chrome".into(),
        "msedge" => "Edge".into(),
        "firefox" => "Firefox".into(),
        "brave" => "Brave".into(),
        "opera" | "opera_gx" => "Opera".into(),
        "vivaldi" => "Vivaldi".into(),
        "arc" => "Arc".into(),
        "zen" => "Zen".into(),
        "code" | "code - insiders" => "VS Code".into(),
        "vscodium" => "VSCodium".into(),
        "cursor" => "Cursor".into(),
        "windsurf" => "Windsurf".into(),
        "zed" => "Zed".into(),
        "sublime_text" => "Sublime".into(),
        "discord" | "discordptb" | "discordcanary" => "Discord".into(),
        "slack" => "Slack".into(),
        "teams" | "ms-teams" => "Teams".into(),
        "explorer" => "Explorer".into(),
        "windowsterminal" => "Terminal".into(),
        "powershell" | "pwsh" => "PowerShell".into(),
        "cmd" => "CMD".into(),
        "mintty" | "git-bash" => "Git Bash".into(),
        "alacritty" => "Alacritty".into(),
        "wezterm-gui" => "WezTerm".into(),
        "notion" => "Notion".into(),
        "obsidian" => "Obsidian".into(),
        "winword" => "Word".into(),
        "excel" => "Excel".into(),
        "powerpnt" => "PowerPoint".into(),
        "outlook" | "olk" => "Outlook".into(),
        "onenote" => "OneNote".into(),
        "thunderbird" => "Thunderbird".into(),
        "notepad" => "Notepad".into(),
        "notepad++" => "Notepad++".into(),
        "figma" => "Figma".into(),
        "spotify" => "Spotify".into(),
        "whatsapp" => "WhatsApp".into(),
        "telegram" => "Telegram".into(),
        "signal" => "Signal".into(),
        "zoom" => "Zoom".into(),
        "claude" => "Claude".into(),
        "chatgpt" => "ChatGPT".into(),
        "mspaint" => "Paint".into(),
        "photoshop" => "Photoshop".into(),
        "blender" => "Blender".into(),
        "obs64" => "OBS".into(),
        "vlc" => "VLC".into(),
        "steam" | "steamwebhelper" => "Steam".into(),
        "screenpresso" => "Screenpresso".into(),
        "snippingtool" => "Snipping Tool".into(),
        "sharex" => "ShareX".into(),
        "postman" => "Postman".into(),
        "insomnia" => "Insomnia".into(),
        "dbeaver" => "DBeaver".into(),
        "docker desktop" => "Docker".into(),
        "idea64" => "IntelliJ".into(),
        "pycharm64" => "PyCharm".into(),
        "webstorm64" => "WebStorm".into(),
        "rider64" => "Rider".into(),
        "rustrover64" => "RustRover".into(),
        "clion64" => "CLion".into(),
        "goland64" => "GoLand".into(),
        "phpstorm64" => "PhpStorm".into(),
        "datagrip64" => "DataGrip".into(),
        "studio64" => "Android Studio".into(),
        "devenv" => "Visual Studio".into(),
        "acrobat" | "acrord32" => "Acrobat".into(),
        "7zfm" => "7-Zip".into(),
        "winrar" => "WinRAR".into(),
        "filezilla" => "FileZilla".into(),
        "putty" => "PuTTY".into(),
        other => {
            let mut chars = other.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                None => String::new(),
            }
        }
    }
}

unsafe fn app_info_for_hwnd(hwnd: HWND) -> Option<ForegroundAppInfo> {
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
    let title_raw = if title_len > 0 {
        let len = (title_len as usize).min(title_buf.len());
        String::from_utf16_lossy(&title_buf[..len])
    } else {
        String::new()
    };
    let title_lower = title_raw.to_lowercase();

    // Même si `OpenProcess` échoue (processus élevé / protégé), on retourne
    // `title_lower` pour ne jamais contourner la détection par titre de fenêtre.
    let (exe_lower, display_name) =
        match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            Ok(proc_handle) => {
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
                if ok && size > 0 {
                    let safe_len = (size as usize).min(path_buf.len());
                    let full_path = String::from_utf16_lossy(&path_buf[..safe_len]);
                    if let Some(stem) = std::path::Path::new(&full_path)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        (stem.to_ascii_lowercase(), friendly_app_name(stem))
                    } else {
                        (String::new(), String::new())
                    }
                } else {
                    (String::new(), String::new())
                }
            }
            Err(_) => (String::new(), String::new()),
        };

    if exe_lower.is_empty() && title_lower.is_empty() {
        return None;
    }

    Some(ForegroundAppInfo {
        exe_lower,
        display_name,
        title_raw,
        title_lower,
    })
}

/// Récupère le processus et le titre de la fenêtre actuellement au premier plan.
pub fn get_foreground_app_info() -> Option<ForegroundAppInfo> {
    unsafe { app_info_for_hwnd(GetForegroundWindow()) }
}

/// Récupère le processus et le titre de la fenêtre propriétaire du presse-papiers
/// (`GetClipboardOwner`), résistant aux bascules `Alt+Tab` rapides.
pub fn get_clipboard_owner_app_info() -> Option<ForegroundAppInfo> {
    unsafe {
        let hwnd = GetClipboardOwner().ok()?;
        app_info_for_hwnd(hwnd)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_webview2_owner_and_resolves_parent_app_or_tyrolabs() {
        let webview = ForegroundAppInfo {
            exe_lower: "msedgewebview2".into(),
            display_name: "Msedgewebview2".into(),
            title_raw: String::new(),
            title_lower: String::new(),
        };
        let antigravity = ForegroundAppInfo {
            exe_lower: "antigravity".into(),
            display_name: friendly_app_name("antigravity"),
            title_raw: "TyroLabs - Antigravity".into(),
            title_lower: "tyrolabs - antigravity".into(),
        };
        assert_eq!(
            resolve_source_app_display_name(Some(&webview), Some(&antigravity)).as_deref(),
            Some("Antigravity")
        );

        let tyrolabs = ForegroundAppInfo {
            exe_lower: "tyrolabs-toolbox".into(),
            display_name: friendly_app_name("tyrolabs-toolbox"),
            title_raw: "TyroLabs".into(),
            title_lower: "tyrolabs".into(),
        };
        assert_eq!(
            resolve_source_app_display_name(Some(&webview), Some(&tyrolabs)).as_deref(),
            Some("TyroLabs")
        );

        let uwp_host = ForegroundAppInfo {
            exe_lower: "applicationframehost".into(),
            display_name: "Applicationframehost".into(),
            title_raw: "Photos".into(),
            title_lower: "photos".into(),
        };
        assert_eq!(
            resolve_source_app_display_name(Some(&uwp_host), Some(&uwp_host)).as_deref(),
            Some("Photos")
        );
    }

    #[test]
    fn custom_excluded_apps_matches_exe_friendly_and_title() {
        let discord = ForegroundAppInfo {
            exe_lower: "discord".into(),
            display_name: "Discord".into(),
            title_raw: "General - Discord".into(),
            title_lower: "general - discord".into(),
        };
        let vscode = ForegroundAppInfo {
            exe_lower: "code".into(),
            display_name: "VS Code".into(),
            title_raw: "main.rs - Visual Studio Code".into(),
            title_lower: "main.rs - visual studio code".into(),
        };

        assert!(is_custom_excluded_app(&discord, &["discord.exe".into()]));
        assert!(is_custom_excluded_app(&discord, &["Discord".into()]));
        assert!(is_custom_excluded_app(&vscode, &["VS Code".into()]));
        assert!(!is_custom_excluded_app(&vscode, &["signal.exe".into()]));
        assert!(!is_custom_excluded_app(&vscode, &[]));
    }
}
