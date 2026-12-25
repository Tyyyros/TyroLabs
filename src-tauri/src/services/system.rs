//! Commandes système transverses (info OS, ouverture de fichiers, fenêtre,
//! diagnostics réseau / hardware / runtimes). Réutilisables par tous les
//! outils.

use serde::Serialize;
use std::collections::HashSet;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::time::Duration;
use sysinfo::System;
use tauri::{AppHandle, Manager};

use crate::error::{ToolError, ToolResult};

/// Mémorise le HWND de la dernière fenêtre externe active avant l'invocation
/// rapide de TyroLabs (via raccourci global) pour le collage instantané.
pub struct LastExternalWindow(pub AtomicIsize);

impl Default for LastExternalWindow {
    fn default() -> Self {
        Self(AtomicIsize::new(0))
    }
}

/// Affiche ou masque la fenêtre principale via le raccourci global.
/// Retourne `"shown"` si la fenêtre vient d'être ouverte (session quick-paste)
/// ou `"hidden"` si elle vient d'être masquée.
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
        restore_hwnd(last_ext.0.load(Ordering::SeqCst));
        return Ok("hidden".into());
    }

    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        let fg = unsafe { GetForegroundWindow() };
        let main_ptr = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
        let fg_ptr = fg.0 as isize;
        if fg_ptr != 0 && fg_ptr != main_ptr {
            last_ext.0.store(fg_ptr, Ordering::SeqCst);
        }
    }

    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    Ok("shown".into())
}

/// Masque TyroLabs, rend le focus à la fenêtre précédente et simule `Ctrl+V`.
#[tauri::command]
pub async fn paste_to_previous_window(
    app: AppHandle,
    last_ext: tauri::State<'_, LastExternalWindow>,
) -> ToolResult<bool> {
    let target_hwnd = last_ext.0.load(Ordering::SeqCst);
    if target_hwnd == 0 {
        return Ok(false);
    }

    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }

    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        {
            std::thread::sleep(Duration::from_millis(65));
            if !restore_hwnd(target_hwnd) {
                return false;
            }
            std::thread::sleep(Duration::from_millis(45));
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
fn restore_hwnd(raw: isize) -> bool {
    if raw == 0 {
        return false;
    }
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        IsIconic, IsWindow, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };
    unsafe {
        let hwnd = HWND(raw as *mut std::ffi::c_void);
        if !IsWindow(Some(hwnd)).as_bool() {
            return false;
        }
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        let _ = SetForegroundWindow(hwnd);
        true
    }
}

#[cfg(windows)]
fn send_ctrl_v() {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
        VK_CONTROL, VK_MENU, VK_SHIFT, VK_V,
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

    // Relâche d'abord Alt/Shift au cas où un modificateur serait encore enfoncé,
    // puis envoie Ctrl+V proprement.
    let inputs = [
        make_key(VK_MENU, true),
        make_key(VK_SHIFT, true),
        make_key(VK_CONTROL, false),
        make_key(VK_V, false),
        make_key(VK_V, true),
        make_key(VK_CONTROL, true),
    ];

    unsafe {
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

const MAX_NETWORK_ITEMS: usize = 2;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Construit une `Command` sans fenêtre console sur Windows (`CREATE_NO_WINDOW`).
fn hidden_command<S: AsRef<std::ffi::OsStr>>(program: S) -> Command {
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

#[tauri::command]
pub fn set_always_on_top(window: tauri::WebviewWindow, value: bool) -> ToolResult<()> {
    window
        .set_always_on_top(value)
        .map_err(|e| ToolError::Message(e.to_string()))
}

#[tauri::command]
pub fn open_file_or_url(path: String) -> ToolResult<()> {
    if path.trim().is_empty() || path.contains('\0') {
        return Err(ToolError::InvalidInput("chemin invalide".into()));
    }
    Command::new("explorer")
        .arg(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn open_in_paint(path: String) -> ToolResult<()> {
    if !path.ends_with(".png") && !path.ends_with(".jpg") && !path.ends_with(".bmp") {
        return Err(ToolError::InvalidInput(
            "format d'image non supporté".into(),
        ));
    }
    Command::new("mspaint")
        .arg(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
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

#[derive(Serialize)]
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
    let mut sys = System::new_all();
    sys.refresh_all();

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
    let ipconfig_text = run_ipconfig();
    let mac_addresses = parse_macs(&ipconfig_text);
    let dns_servers = parse_dns(&ipconfig_text);
    let gpus = collect_gpus();
    let javas = collect_javas();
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

fn collect_local_ips() -> Vec<String> {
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

fn run_ipconfig() -> String {
    let output = hidden_command("ipconfig").arg("/all").output().ok();
    match output {
        Some(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).into_owned(),
        _ => String::new(),
    }
}

fn parse_macs(ipconfig: &str) -> Vec<String> {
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
                if val.len() == 17 && val.chars().filter(|c| *c == '-' || *c == ':').count() == 5 {
                    if seen.insert(val.clone()) {
                        macs.push(val);
                    }
                }
            }
        }
    }
    macs
}

fn parse_dns(ipconfig: &str) -> Vec<String> {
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

/// Récupère les GPUs via PowerShell CIM (compatible Windows 10 et Windows 11 24H2+
/// où `wmic` a été retiré), avec fallback `wmic` si PowerShell échoue.
fn collect_gpus() -> Vec<GpuInfo> {
    if let Some(gpus) = collect_gpus_cim() {
        if !gpus.is_empty() {
            return gpus;
        }
    }
    collect_gpus_wmic()
}

fn collect_gpus_cim() -> Option<Vec<GpuInfo>> {
    let output = hidden_command("powershell")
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
    let Ok(output) = hidden_command("wmic")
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

fn collect_javas() -> Vec<JavaInfo> {
    let mut found: Vec<JavaInfo> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(java_home) = std::env::var("JAVA_HOME") {
        candidates.push(PathBuf::from(java_home).join("bin").join("java.exe"));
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
                        let path = entry.path().join("bin").join("java.exe");
                        if path.exists() {
                            candidates.push(path);
                        }
                    }
                }
            }
        }
    }

    for path in candidates {
        let key = path.display().to_string();
        if !seen.insert(key.clone()) {
            continue;
        }
        let version = run_java_version(&path).unwrap_or_else(|| "?".into());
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

#[tauri::command]
pub async fn get_public_ip() -> ToolResult<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(4))
            .build();
        let resp = agent
            .get("https://api.ipify.org")
            .call()
            .map_err(|e| ToolError::Message(format!("public ip lookup failed: {e}")))?;
        let text = resp
            .into_string()
            .map_err(|e| ToolError::Message(format!("public ip read failed: {e}")))?
            .trim()
            .to_string();
        if text.is_empty() {
            return Err(ToolError::Message("empty response".into()));
        }
        Ok(text)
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
}
