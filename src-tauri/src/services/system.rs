//! Commandes système transverses (info OS, ouverture sécurisée d'URLs,
//! fenêtre, diagnostics réseau / hardware / runtimes).

use serde::Serialize;
use std::collections::HashSet;
use std::io::Read;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicIsize, AtomicU32, Ordering};
use std::sync::OnceLock;
use std::time::Duration;
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, RefreshKind, System};
use tauri::{AppHandle, Manager};

use crate::error::{ToolError, ToolResult};

/// Mémorise le HWND et le PID de la dernière fenêtre externe active avant
/// l'invocation rapide de TyroLabs (via raccourci global) pour le collage instantané.
pub struct LastExternalWindow {
    pub hwnd: AtomicIsize,
    pub pid: AtomicU32,
}

impl Default for LastExternalWindow {
    fn default() -> Self {
        Self {
            hwnd: AtomicIsize::new(0),
            pid: AtomicU32::new(0),
        }
    }
}

/// Résout un binaire système Windows via `%SystemRoot%` pour empêcher tout
/// détournement par le `PATH` ou le répertoire courant.
pub(crate) fn windows_system_binary(relative: &str) -> PathBuf {
    let root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join(relative)
}

/// Affiche ou masque la fenêtre principale via le raccourci global.
#[tauri::command]
pub fn toggle_main_window(
    app: AppHandle,
    last_ext: tauri::State<'_, LastExternalWindow>,
) -> ToolResult<String> {
    let Some(window) = app.get_webview_window("main") else {
        return Err(ToolError::NotFound("fenêtre principale introuvable".into()));
    };

    let visible = window.is_visible().unwrap_or(false);
    let focused = window.is_focused().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);

    if visible && focused && !minimized {
        let _ = window.hide();
        #[cfg(windows)]
        {
            let h = last_ext.hwnd.load(Ordering::SeqCst);
            let p = last_ext.pid.load(Ordering::SeqCst);
            let _ = restore_hwnd(h, p);
        }
        return Ok("hidden".into());
    }

    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, GetWindowThreadProcessId,
        };
        let fg = unsafe { GetForegroundWindow() };
        let main_ptr = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
        let fg_ptr = fg.0 as isize;
        if fg_ptr != 0 && fg_ptr != main_ptr {
            let mut pid: u32 = 0;
            unsafe {
                GetWindowThreadProcessId(fg, Some(&mut pid));
            }
            if pid != 0 {
                last_ext.hwnd.store(fg_ptr, Ordering::SeqCst);
                last_ext.pid.store(pid, Ordering::SeqCst);
            }
        }
    }

    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    Ok("shown".into())
}

/// Masque TyroLabs, rend le focus à la fenêtre précédente (après vérification
/// stricte HWND + PID + `GetForegroundWindow()`) et simule `Ctrl+V`.
#[tauri::command]
pub async fn paste_to_previous_window(
    app: AppHandle,
    window: tauri::WebviewWindow,
    last_ext: tauri::State<'_, LastExternalWindow>,
) -> ToolResult<bool> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }

    let target_hwnd = last_ext.hwnd.swap(0, Ordering::SeqCst);
    let target_pid = last_ext.pid.swap(0, Ordering::SeqCst);
    if target_hwnd == 0 || target_pid == 0 {
        return Ok(false);
    }

    let _ = window.hide();

    let _ = app;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        {
            std::thread::sleep(Duration::from_millis(65));
            if !restore_hwnd(target_hwnd, target_pid) {
                return false;
            }
            std::thread::sleep(Duration::from_millis(45));
            if !is_expected_foreground(target_hwnd, target_pid) {
                return false;
            }
            send_ctrl_v();
            true
        }
        #[cfg(not(windows))]
        {
            false
        }
    })
    .await
    .map_err(|e| ToolError::Message(format!("paste join: {e}")))
}

#[cfg(windows)]
fn restore_hwnd(raw: isize, expected_pid: u32) -> bool {
    if raw == 0 || expected_pid == 0 {
        return false;
    }
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowThreadProcessId, IsIconic, IsWindow, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };
    unsafe {
        let hwnd = HWND(raw as *mut std::ffi::c_void);
        if !IsWindow(Some(hwnd)).as_bool() {
            return false;
        }
        let mut current_pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut current_pid));
        if current_pid != expected_pid {
            return false;
        }
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        SetForegroundWindow(hwnd).as_bool()
    }
}

#[cfg(windows)]
fn is_expected_foreground(raw: isize, expected_pid: u32) -> bool {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    unsafe {
        let fg = GetForegroundWindow();
        let target = HWND(raw as *mut std::ffi::c_void);
        if fg != target {
            return false;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        pid == expected_pid
    }
}

#[cfg(windows)]
pub(crate) fn wait_for_hotkey_release(max_wait_ms: u64) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_MENU, VK_RCONTROL,
        VK_RMENU, VK_RSHIFT, VK_SHIFT, VK_V,
    };

    let keys = [
        VK_MENU,
        VK_LMENU,
        VK_RMENU,
        VK_SHIFT,
        VK_LSHIFT,
        VK_RSHIFT,
        VK_CONTROL,
        VK_LCONTROL,
        VK_RCONTROL,
        VK_V,
    ];

    let start = std::time::Instant::now();
    let deadline = Duration::from_millis(max_wait_ms);
    while start.elapsed() < deadline {
        let any_down = keys
            .iter()
            .any(|vk| (unsafe { GetAsyncKeyState(vk.0 as i32) } as u16 & 0x8000) != 0);
        if !any_down {
            break;
        }
        std::thread::sleep(Duration::from_millis(12));
    }
}

#[cfg(windows)]
pub(crate) fn send_ctrl_v() {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
        VK_CONTROL, VK_LMENU, VK_LSHIFT, VK_RMENU, VK_RSHIFT, VK_V,
    };

    let make_key = |vk: VIRTUAL_KEY, key_up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: if key_up {
                    KEYEVENTF_KEYUP
                } else {
                    Default::default()
                },
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };

    let send_one = |input: INPUT| unsafe {
        SendInput(&[input], std::mem::size_of::<INPUT>() as i32);
    };

    // Relâche explicitement Alt/Maj résiduels avant de synthétiser Ctrl+V.
    let release_mods = [
        make_key(VK_LMENU, true),
        make_key(VK_RMENU, true),
        make_key(VK_LSHIFT, true),
        make_key(VK_RSHIFT, true),
    ];
    unsafe {
        SendInput(&release_mods, std::mem::size_of::<INPUT>() as i32);
    }
    std::thread::sleep(Duration::from_millis(15));

    // Envoie Ctrl+V séquentiellement pour une compatibilité fiable (Notepad, Chrome, Discord, VS Code…).
    send_one(make_key(VK_CONTROL, false));
    std::thread::sleep(Duration::from_millis(15));
    send_one(make_key(VK_V, false));
    std::thread::sleep(Duration::from_millis(15));
    send_one(make_key(VK_V, true));
    std::thread::sleep(Duration::from_millis(15));
    send_one(make_key(VK_CONTROL, true));
}

#[cfg(windows)]
pub(crate) fn focus_last_external_window(last_ext: &LastExternalWindow) -> bool {
    let target_hwnd = last_ext.hwnd.load(Ordering::SeqCst);
    let target_pid = last_ext.pid.load(Ordering::SeqCst);
    if target_hwnd == 0 || target_pid == 0 {
        return false;
    }
    if !restore_hwnd(target_hwnd, target_pid) {
        return false;
    }
    std::thread::sleep(Duration::from_millis(55));
    is_expected_foreground(target_hwnd, target_pid)
}

const MAX_NETWORK_ITEMS: usize = 2;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Construit une `Command` sans fenêtre console sur Windows (`CREATE_NO_WINDOW`).
pub(crate) fn hidden_command<S: AsRef<std::ffi::OsStr>>(program: S) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[tauri::command]
pub fn is_production_build() -> bool {
    !cfg!(debug_assertions)
}

/// Valide qu'une URL appartient strictement à la liste blanche (`https`, `http`, `mailto`).
fn validate_external_url(raw: &str) -> ToolResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 4096
        || trimmed.chars().any(|c| c.is_control())
        || trimmed.starts_with('/')
        || trimmed.starts_with('\\')
    {
        return Err(ToolError::InvalidInput("URL invalide".into()));
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| ToolError::InvalidInput("URL non reconnue".into()))?;
    match parsed.scheme() {
        "https" | "http" | "mailto" => Ok(parsed.as_str().to_string()),
        _ => Err(ToolError::InvalidInput(
            "protocole d'URL non autorisé (seuls http, https et mailto sont permis)".into(),
        )),
    }
}

/// Ouvre strictement une URL externe (`http://`, `https://`, `mailto:`) dans
/// l'application par défaut. Refuse tout fichier local, exécutable, chemin UNC
/// ou schéma URI dangereux (`file:`, `ms-msdt:`, `shell:`, etc.).
#[tauri::command]
pub fn open_file_or_url(window: tauri::WebviewWindow, path: String) -> ToolResult<()> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    let safe_url = validate_external_url(&path)?;
    Command::new(windows_system_binary("explorer.exe"))
        .arg(&safe_url)
        .spawn()
        .map_err(|e| ToolError::Message(e.to_string()))?;
    Ok(())
}

/// Révèle un fichier ou dossier **local existant** dans l'Explorateur Windows
/// via `/select,<chemin>` sans jamais exécuter le fichier. Refuse UNC et chemins invalides.
#[tauri::command]
pub fn reveal_in_explorer(window: tauri::WebviewWindow, path: String) -> ToolResult<()> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    let trimmed = path.trim();
    if trimmed.is_empty()
        || trimmed.chars().any(|c| c.is_control())
        || trimmed.starts_with(r"\\")
        || trimmed.starts_with("//")
        || trimmed.to_ascii_lowercase().starts_with("file:")
    {
        return Err(ToolError::InvalidInput("chemin local invalide".into()));
    }
    let target = Path::new(trimmed);
    if !target.exists() {
        return Err(ToolError::NotFound("fichier ou dossier introuvable".into()));
    }
    let canonical = std::fs::canonicalize(target)?;
    let raw = canonical.to_string_lossy();
    let clean = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    if clean.starts_with(r"\\") || clean.starts_with("UNC\\") {
        return Err(ToolError::InvalidInput(
            "les chemins réseau UNC ne sont pas autorisés".into(),
        ));
    }
    let explorer = windows_system_binary("explorer.exe");
    if canonical.is_dir() {
        Command::new(explorer)
            .arg(clean)
            .spawn()
            .map_err(|e| ToolError::Message(e.to_string()))?;
    } else {
        Command::new(explorer)
            .arg(format!("/select,{clean}"))
            .spawn()
            .map_err(|e| ToolError::Message(e.to_string()))?;
    }
    Ok(())
}

/// Ouvre une image **de l'historique TyroLabs** (par son `hash` validé) dans MS Paint.
#[tauri::command]
pub fn open_in_paint(app: AppHandle, hash: String) -> ToolResult<()> {
    let file_path = crate::tools::clipboard::commands::resolve_image_path(&app, &hash)?;
    Command::new(windows_system_binary(r"System32\mspaint.exe"))
        .arg(&file_path)
        .spawn()
        .map_err(|e| ToolError::Message(e.to_string()))?;
    Ok(())
}

#[derive(Serialize)]
pub struct DiskInfo {
    pub name: String,
    pub total_gb: f64,
    pub free_gb: f64,
}

#[derive(Serialize)]
pub struct GpuInfo {
    pub name: String,
    pub driver: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct JavaInfo {
    pub path: String,
    pub version: String,
}

#[derive(Serialize)]
pub struct SysInfoResult {
    pub hostname: String,
    pub os: String,
    pub cpu: String,
    pub ram_gb: f64,
    pub disks: Vec<DiskInfo>,
    pub local_ips: Vec<String>,
    pub mac_addresses: Vec<String>,
    pub dns_servers: Vec<String>,
    pub gpus: Vec<GpuInfo>,
    pub javas: Vec<JavaInfo>,
    pub app_version: String,
}

#[tauri::command]
pub async fn get_system_info() -> SysInfoResult {
    tauri::async_runtime::spawn_blocking(collect_system_info)
        .await
        .unwrap_or_else(|_| SysInfoResult {
            hostname: "Unknown".into(),
            os: "Unknown OS".into(),
            cpu: "Unknown CPU".into(),
            ram_gb: 0.0,
            disks: Vec::new(),
            local_ips: Vec::new(),
            mac_addresses: Vec::new(),
            dns_servers: Vec::new(),
            gpus: Vec::new(),
            javas: Vec::new(),
            app_version: env!("CARGO_PKG_VERSION").to_string(),
        })
}

fn collect_system_info() -> SysInfoResult {
    // Rafraîchit uniquement CPU + RAM (sans énumérer les processus Windows : 10-20× plus rapide).
    let sys = System::new_with_specifics(
        RefreshKind::nothing()
            .with_cpu(CpuRefreshKind::everything())
            .with_memory(MemoryRefreshKind::nothing().with_ram()),
    );

    let cpu_brand = sys
        .cpus()
        .first()
        .map(|c| c.brand().to_string())
        .unwrap_or_else(|| "Unknown CPU".into());
    let cpu_cores = sys.cpus().len();
    let cpu_freq = sys.cpus().first().map(|c| c.frequency()).unwrap_or(0);
    let cpu = format!("{} ({} cores, {} MHz)", cpu_brand, cpu_cores, cpu_freq);

    let ram_gb = sys.total_memory() as f64 / 1024.0 / 1024.0 / 1024.0;
    let os = System::long_os_version().unwrap_or_else(|| "Unknown OS".into());
    let hostname = System::host_name().unwrap_or_else(|| "Unknown".into());

    let disks = sysinfo::Disks::new_with_refreshed_list()
        .iter()
        .map(|d| DiskInfo {
            name: d.mount_point().display().to_string(),
            total_gb: d.total_space() as f64 / 1024.0 / 1024.0 / 1024.0,
            free_gb: d.available_space() as f64 / 1024.0 / 1024.0 / 1024.0,
        })
        .collect();

    let local_ips = collect_local_ips();

    // Exécute les sondes externes en parallèle pour réduire la latence totale.
    let (ipconfig_text, gpus, javas) = std::thread::scope(|s| {
        let h_ip = s.spawn(run_ipconfig);
        let h_gpu = s.spawn(collect_gpus);
        let h_java = s.spawn(collect_javas);
        (
            h_ip.join().unwrap_or_default(),
            h_gpu.join().unwrap_or_default(),
            h_java.join().unwrap_or_default(),
        )
    });

    let mac_addresses = parse_macs(&ipconfig_text);
    let dns_servers = parse_dns(&ipconfig_text);
    let app_version = env!("CARGO_PKG_VERSION").to_string();

    SysInfoResult {
        hostname,
        os,
        cpu,
        ram_gb,
        disks,
        local_ips,
        mac_addresses,
        dns_servers,
        gpus,
        javas,
        app_version,
    }
}

pub(crate) fn collect_local_ips() -> Vec<String> {
    let mut ips: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    if let Ok(primary) = local_ip_address::local_ip() {
        if !primary.is_loopback() {
            let s = primary.to_string();
            seen.insert(s.clone());
            ips.push(s);
        }
    }

    if let Ok(list) = local_ip_address::list_afinet_netifas() {
        for (_iface, ip) in list {
            if ips.len() >= MAX_NETWORK_ITEMS {
                break;
            }
            if ip.is_loopback() {
                continue;
            }
            let s = ip.to_string();
            if seen.insert(s.clone()) {
                ips.push(s);
            }
        }
    }
    ips
}

pub(crate) fn run_ipconfig() -> String {
    let output = hidden_command(windows_system_binary(r"System32\ipconfig.exe"))
        .arg("/all")
        .output()
        .ok();
    match output {
        Some(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).into_owned(),
        _ => String::new(),
    }
}

pub(crate) fn parse_macs(ipconfig: &str) -> Vec<String> {
    let mut macs: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for raw in ipconfig.lines() {
        if macs.len() >= MAX_NETWORK_ITEMS {
            break;
        }
        let line = raw.trim();
        if line.contains("Physical Address") || line.contains("Adresse physique") {
            if let Some(idx) = line.find(':') {
                let val = line[idx + 1..].trim().to_string();
                if val.len() == 17
                    && val.chars().filter(|c| *c == '-' || *c == ':').count() == 5
                    && seen.insert(val.clone())
                {
                    macs.push(val);
                }
            }
        }
    }
    macs
}

pub(crate) fn parse_dns(ipconfig: &str) -> Vec<String> {
    let mut dns: Vec<String> = Vec::new();
    let mut in_dns = false;
    for raw in ipconfig.lines() {
        let line = raw.trim();
        if line.contains("DNS Servers") || line.contains("Serveurs DNS") {
            if let Some(idx) = line.find(':') {
                let val = line[idx + 1..].trim().to_string();
                if looks_like_ip(&val) {
                    dns.push(val);
                }
            }
            in_dns = true;
            continue;
        }
        if in_dns {
            if (raw.starts_with(' ') || raw.starts_with('\t')) && looks_like_ip(line) {
                dns.push(line.to_string());
                continue;
            }
            in_dns = false;
        }
    }
    dns.sort();
    dns.dedup();
    dns
}

fn looks_like_ip(s: &str) -> bool {
    if s.is_empty() {
        return false;
    }
    let dots = s.chars().filter(|&c| c == '.').count();
    let colons = s.chars().filter(|&c| c == ':').count();
    (dots >= 3 || colons >= 2)
        && s.chars()
            .all(|c| c.is_ascii_hexdigit() || c == '.' || c == ':' || c == '%')
}

fn collect_gpus() -> Vec<GpuInfo> {
    if let Some(gpus) = collect_gpus_cim() {
        if !gpus.is_empty() {
            return gpus;
        }
    }
    collect_gpus_wmic()
}

fn collect_gpus_cim() -> Option<Vec<GpuInfo>> {
    let ps_path = windows_system_binary(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let output = hidden_command(ps_path)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-CimInstance Win32_VideoController | ForEach-Object { \"$($_.Name)|$($_.DriverVersion)\" }",
        ])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut gpus = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let mut parts = line.splitn(2, '|');
        let name = parts.next().unwrap_or("").trim();
        let driver = parts.next().unwrap_or("").trim();
        if !name.is_empty() {
            gpus.push(GpuInfo {
                name: name.to_string(),
                driver: driver.to_string(),
            });
        }
    }
    Some(gpus)
}

fn collect_gpus_wmic() -> Vec<GpuInfo> {
    let wmic_path = windows_system_binary(r"System32\wbem\WMIC.exe");
    let Ok(output) = hidden_command(wmic_path)
        .args([
            "path",
            "Win32_VideoController",
            "get",
            "Name,DriverVersion",
            "/format:csv",
        ])
        .output()
    else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut headers: Vec<String> = Vec::new();
    let mut gpus: Vec<GpuInfo> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let cols: Vec<&str> = line.split(',').map(|c| c.trim()).collect();
        if headers.is_empty() {
            headers = cols.iter().map(|s| s.to_lowercase()).collect();
            continue;
        }
        let driver_idx = headers.iter().position(|h| h == "driverversion");
        let name_idx = headers.iter().position(|h| h == "name");
        let name = name_idx.and_then(|i| cols.get(i)).copied().unwrap_or("");
        let driver = driver_idx.and_then(|i| cols.get(i)).copied().unwrap_or("");
        if !name.is_empty() {
            gpus.push(GpuInfo {
                name: name.to_string(),
                driver: driver.to_string(),
            });
        }
    }
    gpus
}

/// Lit la version Java depuis le fichier `<jdk_root>/release` (`JAVA_VERSION="..."`)
/// sans exécuter `java.exe` (instantané et immunisé contre l'exécution de binaires
/// pointés par un `JAVA_HOME` non fiable).
fn read_java_release_version(jdk_root: &Path) -> Option<String> {
    let content = std::fs::read_to_string(jdk_root.join("release")).ok()?;
    for line in content.lines() {
        if let Some(rest) = line.trim().strip_prefix("JAVA_VERSION=") {
            let clean = rest.trim().trim_matches('"').trim();
            if !clean.is_empty() {
                return Some(clean.to_string());
            }
        }
    }
    None
}

pub(crate) fn collect_javas() -> Vec<JavaInfo> {
    let mut found: Vec<JavaInfo> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    // (jdk_root, trusted_program_files)
    let mut candidates: Vec<(PathBuf, bool)> = Vec::new();

    if let Ok(java_home) = std::env::var("JAVA_HOME") {
        let root = PathBuf::from(java_home);
        if root.join("bin").join("java.exe").exists() {
            candidates.push((root, false));
        }
    }
    for env in ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"] {
        if let Ok(base) = std::env::var(env) {
            for vendor in [
                "Java",
                "Eclipse Adoptium",
                "Eclipse Foundation",
                "Microsoft",
                "Zulu",
            ] {
                let dir = PathBuf::from(&base).join(vendor);
                if let Ok(entries) = std::fs::read_dir(&dir) {
                    for entry in entries.flatten() {
                        let root = entry.path();
                        if root.join("bin").join("java.exe").exists() {
                            candidates.push((root, true));
                        }
                    }
                }
            }
        }
    }

    for (root, trusted_dir) in candidates {
        let java_exe = root.join("bin").join("java.exe");
        let key = java_exe.display().to_string();
        if !seen.insert(key.clone()) {
            continue;
        }
        let version = read_java_release_version(&root)
            .or_else(|| {
                if trusted_dir {
                    run_java_version(&java_exe)
                } else {
                    None
                }
            })
            .unwrap_or_else(|| "?".into());
        found.push(JavaInfo {
            path: key,
            version,
        });
    }

    found
}

fn run_java_version(path: &PathBuf) -> Option<String> {
    let output = hidden_command(path).arg("-version").output().ok()?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    for line in combined.lines() {
        if let Some(start) = line.find('"') {
            if let Some(end) = line[start + 1..].find('"') {
                return Some(line[start + 1..start + 1 + end].to_string());
            }
        }
    }
    None
}

static IP_AGENT: OnceLock<ureq::Agent> = OnceLock::new();

#[tauri::command]
pub async fn get_public_ip() -> ToolResult<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let agent = IP_AGENT.get_or_init(|| {
            ureq::AgentBuilder::new()
                .timeout(Duration::from_secs(4))
                .redirects(0)
                .build()
        });
        let resp = agent
            .get("https://api.ipify.org")
            .call()
            .map_err(|e| ToolError::Message(format!("public ip lookup failed: {e}")))?;
        let mut buf = Vec::new();
        resp.into_reader()
            .take(128)
            .read_to_end(&mut buf)
            .map_err(|e| ToolError::Message(format!("public ip read failed: {e}")))?;
        let text = String::from_utf8_lossy(&buf).trim().to_string();
        let parsed: IpAddr = text
            .parse()
            .map_err(|_| ToolError::Message("invalid ip response".into()))?;
        Ok(parsed.to_string())
    })
    .await
    .map_err(|e| ToolError::Message(format!("join error: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn looks_like_ip_accepts_ipv4_ipv6() {
        assert!(looks_like_ip("192.168.1.1"));
        assert!(looks_like_ip("8.8.8.8"));
        assert!(looks_like_ip("fe80::1"));
        assert!(!looks_like_ip("hello"));
        assert!(!looks_like_ip(""));
    }

    #[test]
    fn validate_external_url_enforces_strict_allowlist() {
        assert!(validate_external_url("https://github.com/Tyyyros/tyrolabs").is_ok());
        assert!(validate_external_url("http://example.com").is_ok());
        assert!(validate_external_url("mailto:test@example.com").is_ok());
        assert!(validate_external_url(r"C:\Windows\System32\calc.exe").is_err());
        assert!(validate_external_url(r"\\attacker\share\evil.exe").is_err());
        assert!(validate_external_url("file:///C:/Windows/win.ini").is_err());
        assert!(validate_external_url("ms-msdt:/id").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("/e,/root,C:\\").is_err());
    }
}
