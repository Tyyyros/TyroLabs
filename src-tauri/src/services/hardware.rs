//! Inventaire matériel complet façon OCCT + télémétrie temps réel légère,
//! 100 % sans UAC ni pilote noyau (CIM/WMI lecture seule, DXGI natif 64 bits,
//! `GetLogicalProcessorInformationEx`, `screenshots`, `sysinfo` et NVML dynamique).

use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use sysinfo::{CpuRefreshKind, Disks, MemoryRefreshKind, RefreshKind, System};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::error::{ToolError, ToolResult};
use crate::services::system::{
    collect_javas, collect_local_ips, hidden_command, parse_dns, parse_macs, run_ipconfig,
    windows_system_binary, JavaInfo,
};

const MAX_EXPORT_BYTES: usize = 2 * 1024 * 1024;

// ─────────────────────────────── Modèles sérialisés ──────────────────────────

#[derive(Serialize, Clone, Debug)]
pub struct CpuCacheLevel {
    pub label: String,
    pub total_kb: u64,
    pub instances: u32,
    pub per_instance_kb: u64,
}

#[derive(Serialize, Clone, Debug)]
pub struct CpuReport {
    pub name: String,
    pub manufacturer: String,
    pub socket: String,
    pub architecture: String,
    pub physical_cores: u32,
    pub logical_threads: u32,
    pub base_clock_mhz: u64,
    pub max_clock_mhz: u64,
    pub caches: Vec<CpuCacheLevel>,
    pub instructions: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct MotherboardReport {
    pub manufacturer: String,
    pub product: String,
    pub version: String,
    pub serial: String,
    pub system_manufacturer: String,
    pub system_model: String,
    pub bios_vendor: String,
    pub bios_version: String,
    pub bios_date: String,
    pub bios_serial: String,
    pub boot_mode: String,
    pub secure_boot: Option<bool>,
}

#[derive(Serialize, Clone, Debug)]
pub struct RamModuleInfo {
    pub slot: String,
    pub bank: String,
    pub manufacturer: String,
    pub part_number: String,
    pub serial: String,
    pub capacity_gb: f64,
    pub memory_type: String,
    pub speed_mts: u32,
    pub configured_mts: u32,
    pub voltage_mv: Option<u32>,
}

#[derive(Serialize, Clone, Debug)]
pub struct MemoryReport {
    pub total_gb: f64,
    pub swap_total_gb: f64,
    pub slots_used: u32,
    pub slots_total: u32,
    pub memory_type: String,
    pub max_configured_mts: u32,
    pub modules: Vec<RamModuleInfo>,
}

#[derive(Serialize, Clone, Debug)]
pub struct GpuReport {
    pub name: String,
    pub vendor: String,
    pub vram_dedicated_mb: u64,
    pub vram_shared_mb: u64,
    pub driver_version: String,
    pub driver_date: String,
    pub video_processor: String,
    pub resolution: String,
    pub refresh_hz: Option<u32>,
}

#[derive(Serialize, Clone, Debug)]
pub struct MonitorInfo {
    pub index: u32,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f32,
    pub refresh_hz: f32,
    pub is_primary: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct PhysicalDiskReport {
    pub model: String,
    pub media_type: String,
    pub bus_type: String,
    pub size_gb: f64,
    pub firmware: String,
    pub health: String,
    pub serial: String,
    pub temperature_c: Option<i32>,
    pub wear_pct: Option<u32>,
    pub power_on_hours: Option<u64>,
}

#[derive(Serialize, Clone, Debug)]
pub struct PartitionReport {
    pub mount: String,
    pub volume_name: String,
    pub file_system: String,
    pub total_gb: f64,
    pub free_gb: f64,
    pub used_gb: f64,
    pub removable: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct StorageReport {
    pub physical_disks: Vec<PhysicalDiskReport>,
    pub partitions: Vec<PartitionReport>,
}

#[derive(Serialize, Clone, Debug)]
pub struct NetAdapterReport {
    pub name: String,
    pub description: String,
    pub link_speed: String,
    pub mac: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct NetworkOsReport {
    pub hostname: String,
    pub os_name: String,
    pub os_version: String,
    pub kernel_version: String,
    pub uptime_secs: u64,
    pub app_version: String,
    pub local_ips: Vec<String>,
    pub mac_addresses: Vec<String>,
    pub dns_servers: Vec<String>,
    pub adapters: Vec<NetAdapterReport>,
    pub javas: Vec<JavaInfo>,
}

#[derive(Serialize, Clone, Debug)]
pub struct SystemHardwareReport {
    pub collected_at_epoch: u64,
    pub cpu: CpuReport,
    pub motherboard: MotherboardReport,
    pub memory: MemoryReport,
    pub gpus: Vec<GpuReport>,
    pub monitors: Vec<MonitorInfo>,
    pub storage: StorageReport,
    pub network_os: NetworkOsReport,
}

#[derive(Serialize, Clone, Debug)]
pub struct GpuLiveSensor {
    pub name: String,
    pub temperature_c: Option<u32>,
    pub util_gpu_pct: Option<u32>,
    pub util_mem_pct: Option<u32>,
    pub vram_used_mb: Option<u64>,
    pub vram_total_mb: Option<u64>,
    pub clock_core_mhz: Option<u32>,
    pub clock_mem_mhz: Option<u32>,
    pub fan_pct: Option<u32>,
    pub power_watts: Option<f32>,
}

#[derive(Serialize, Clone, Debug)]
pub struct SystemLiveMetrics {
    pub cpu_total_percent: f32,
    pub cpu_per_core_percent: Vec<f32>,
    pub cpu_freq_mhz: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_temp_c: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub live_ping_ms: Option<u32>,
    pub ram_used_gb: f64,
    pub ram_total_gb: f64,
    pub ram_percent: f32,
    pub swap_used_gb: f64,
    pub swap_total_gb: f64,
    pub uptime_secs: u64,
    pub gpu_sensors: Vec<GpuLiveSensor>,
}

// ─────────────────────────────── État persistant ─────────────────────────────

pub struct SystemLiveState {
    #[cfg(windows)]
    prev_times: Mutex<Option<(u64, u64, u64)>>,
    #[cfg(not(windows))]
    sys: Mutex<Option<System>>,
    last_cpu_temp: Mutex<Option<(std::time::Instant, Option<f32>)>>,
    last_ping: Mutex<Option<(std::time::Instant, Option<u32>)>>,
}

impl Default for SystemLiveState {
    fn default() -> Self {
        Self {
            #[cfg(windows)]
            prev_times: Mutex::new(None),
            #[cfg(not(windows))]
            sys: Mutex::new(None),
            last_cpu_temp: Mutex::new(None),
            last_ping: Mutex::new(None),
        }
    }
}

#[cfg(windows)]
fn read_win32_system_times() -> Option<(u64, u64, u64)> {
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::System::Threading::GetSystemTimes;

    let mut idle = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    unsafe {
        GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)).ok()?;
    }
    let to_u64 = |ft: FILETIME| ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64);
    Some((to_u64(idle), to_u64(kernel), to_u64(user)))
}

fn compute_cpu_percent_from_times(prev: (u64, u64, u64), curr: (u64, u64, u64)) -> f32 {
    let d_idle = curr.0.saturating_sub(prev.0);
    let d_kernel = curr.1.saturating_sub(prev.1);
    let d_user = curr.2.saturating_sub(prev.2);
    // Sous Windows, `kernel` inclut déjà `idle`.
    let total = d_kernel.saturating_add(d_user);
    if total == 0 {
        return 0.0;
    }
    let busy = total.saturating_sub(d_idle);
    ((busy as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as f32
}

#[cfg(windows)]
fn read_win32_memory_status() -> Option<(f64, f64, f32, f64, f64)> {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    let mut st = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe {
        GlobalMemoryStatusEx(&mut st).ok()?;
    }
    let total_phys = st.ullTotalPhys;
    let used_phys = total_phys.saturating_sub(st.ullAvailPhys);
    let total_gb = bytes_to_gb(total_phys);
    let used_gb = bytes_to_gb(used_phys);
    let pct = if total_phys > 0 {
        ((used_phys as f64 / total_phys as f64) * 100.0).clamp(0.0, 100.0) as f32
    } else {
        0.0
    };
    // Pagefile total & utilisé (hors RAM physique)
    let swap_total = st.ullTotalPageFile.saturating_sub(total_phys);
    let swap_avail = st.ullAvailPageFile.saturating_sub(st.ullAvailPhys);
    let swap_used = swap_total.saturating_sub(swap_avail);
    Some((
        used_gb,
        total_gb,
        pct,
        bytes_to_gb(swap_used),
        bytes_to_gb(swap_total),
    ))
}

static REPORT_CACHE: OnceLock<Mutex<Option<SystemHardwareReport>>> = OnceLock::new();

fn report_cache() -> &'static Mutex<Option<SystemHardwareReport>> {
    REPORT_CACHE.get_or_init(|| Mutex::new(None))
}

// ─────────────────────────────── Commandes Tauri ─────────────────────────────

#[tauri::command]
pub async fn get_system_hardware_report(
    force_refresh: Option<bool>,
) -> ToolResult<SystemHardwareReport> {
    let force = force_refresh.unwrap_or(false);
    if !force {
        let guard = report_cache().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cached) = guard.as_ref() {
            return Ok(cached.clone());
        }
    }

    let report = tauri::async_runtime::spawn_blocking(collect_hardware_report)
        .await
        .map_err(|e| ToolError::Message(format!("hardware join: {e}")))?;

    {
        let mut guard = report_cache().lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some(report.clone());
    }
    Ok(report)
}

#[tauri::command]
pub async fn get_system_live_metrics(
    live: tauri::State<'_, SystemLiveState>,
) -> ToolResult<SystemLiveMetrics> {
    #[cfg(windows)]
    let (cpu_total, ram_used, ram_total, ram_percent, swap_used, swap_total) = {
        let prev = { *live.prev_times.lock().unwrap_or_else(|e| e.into_inner()) };
        let (sample_prev, sample_curr) = tauri::async_runtime::spawn_blocking(move || {
            if let Some(p) = prev {
                let c = read_win32_system_times().unwrap_or(p);
                (p, c)
            } else {
                let p = read_win32_system_times().unwrap_or((0, 0, 0));
                std::thread::sleep(std::time::Duration::from_millis(140));
                let c = read_win32_system_times().unwrap_or(p);
                (p, c)
            }
        })
        .await
        .map_err(|e| ToolError::Message(format!("cpu poll join: {e}")))?;

        {
            let mut guard = live.prev_times.lock().unwrap_or_else(|e| e.into_inner());
            *guard = Some(sample_curr);
        }

        let cpu_pct = compute_cpu_percent_from_times(sample_prev, sample_curr);
        let (r_used, r_total, r_pct, s_used, s_total) =
            read_win32_memory_status().unwrap_or((0.0, 0.0, 0.0, 0.0, 0.0));
        (cpu_pct, r_used, r_total, r_pct, s_used, s_total)
    };

    #[cfg(not(windows))]
    let (cpu_total, ram_used, ram_total, ram_percent, swap_used, swap_total) = {
        let mut guard = live.sys.lock().unwrap_or_else(|e| e.into_inner());
        let sys = guard.get_or_insert_with(|| {
            let mut s = System::new_with_specifics(
                RefreshKind::nothing()
                    .with_cpu(CpuRefreshKind::everything())
                    .with_memory(MemoryRefreshKind::everything()),
            );
            s.refresh_cpu_usage();
            s
        });
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        let r_used = bytes_to_gb(sys.used_memory());
        let r_total = bytes_to_gb(sys.total_memory());
        let r_pct = if r_total > 0.0 {
            ((r_used / r_total) * 100.0).clamp(0.0, 100.0) as f32
        } else {
            0.0
        };
        (
            sys.global_cpu_usage().clamp(0.0, 100.0),
            r_used,
            r_total,
            r_pct,
            bytes_to_gb(sys.used_swap()),
            bytes_to_gb(sys.total_swap()),
        )
    };

    let gpu_sensors = tauri::async_runtime::spawn_blocking(probe_nvml_sensors)
        .await
        .unwrap_or_default();

    // Température CPU (sonde sans UAC mise en cache 6 s si dispo, 60 s si non exposée)
    let cached_temp = {
        let g = live.last_cpu_temp.lock().unwrap_or_else(|e| e.into_inner());
        g.as_ref()
            .filter(|(ts, val)| {
                let ttl = if val.is_some() { 6 } else { 60 };
                ts.elapsed() < std::time::Duration::from_secs(ttl)
            })
            .map(|(_, v)| *v)
    };
    let cpu_temp_c = match cached_temp {
        Some(val) => val,
        None => {
            let probed = tauri::async_runtime::spawn_blocking(probe_cpu_temperature_c)
                .await
                .unwrap_or(None);
            *live.last_cpu_temp.lock().unwrap_or_else(|e| e.into_inner()) =
                Some((std::time::Instant::now(), probed));
            probed
        }
    };

    // Latence réseau live (TCP handshake léger vers 1.1.1.1:443, mis en cache 5 s)
    let cached_ping = {
        let g = live.last_ping.lock().unwrap_or_else(|e| e.into_inner());
        g.as_ref()
            .filter(|(ts, _)| ts.elapsed() < std::time::Duration::from_secs(5))
            .map(|(_, v)| *v)
    };
    let live_ping_ms = match cached_ping {
        Some(val) => val,
        None => {
            let probed = tauri::async_runtime::spawn_blocking(probe_live_ping_ms)
                .await
                .unwrap_or(None);
            *live.last_ping.lock().unwrap_or_else(|e| e.into_inner()) =
                Some((std::time::Instant::now(), probed));
            probed
        }
    };

    Ok(SystemLiveMetrics {
        cpu_total_percent: cpu_total,
        cpu_per_core_percent: Vec::new(),
        cpu_freq_mhz: 0,
        cpu_temp_c,
        live_ping_ms,
        ram_used_gb: ram_used,
        ram_total_gb: ram_total,
        ram_percent,
        swap_used_gb: swap_used,
        swap_total_gb: swap_total,
        uptime_secs: System::uptime(),
        gpu_sensors,
    })
}

/// Exporte un rapport système JSON via le dialogue natif Rust `Enregistrer sous`.
/// Aucun chemin arbitraire n'est accepté depuis le frontend.
#[tauri::command]
pub async fn export_system_report_json(
    app: AppHandle,
    window: tauri::WebviewWindow,
    content: String,
) -> ToolResult<bool> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    if content.len() > MAX_EXPORT_BYTES {
        return Err(ToolError::InvalidInput("rapport trop volumineux".into()));
    }

    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let default_name = format!("TyroLabs-System-Report-{today}.json");

    tauri::async_runtime::spawn_blocking(move || -> ToolResult<bool> {
        let Some(file_path) = app
            .dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter("JSON", &["json"])
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = file_path
            .into_path()
            .map_err(|_| ToolError::InvalidInput("chemin de destination invalide".into()))?;
        std::fs::write(&path, content.as_bytes()).map_err(ToolError::Io)?;
        Ok(true)
    })
    .await
    .map_err(|e| ToolError::Message(format!("export join: {e}")))?
}

// ─────────────────────────── Collecte statique globale ───────────────────────

fn collect_hardware_report() -> SystemHardwareReport {
    let sys = System::new_with_specifics(
        RefreshKind::nothing()
            .with_cpu(CpuRefreshKind::everything())
            .with_memory(MemoryRefreshKind::everything()),
    );

    let (cim, dxgi_gpus, win_caches, monitors, ipconfig_text, javas) = std::thread::scope(|s| {
        let h_cim = s.spawn(collect_cim_snapshot);
        let h_dxgi = s.spawn(collect_dxgi_gpus);
        let h_caches = s.spawn(collect_cpu_caches);
        let h_mon = s.spawn(collect_monitors);
        let h_ip = s.spawn(run_ipconfig);
        let h_java = s.spawn(collect_javas);
        (
            h_cim.join().ok().flatten().unwrap_or_default(),
            h_dxgi.join().unwrap_or_default(),
            h_caches.join().unwrap_or_default(),
            h_mon.join().unwrap_or_default(),
            h_ip.join().unwrap_or_default(),
            h_java.join().unwrap_or_default(),
        )
    });

    // CPU
    let cpu_brand_sys = sys
        .cpus()
        .first()
        .map(|c| c.brand().trim().to_string())
        .unwrap_or_default();
    let cpu_name = non_empty(&cim.cpu.name)
        .or_else(|| (!cpu_brand_sys.is_empty()).then_some(cpu_brand_sys))
        .unwrap_or_else(|| "Unknown CPU".into());
    let physical_cores = cim
        .cpu
        .cores
        .filter(|&c| c > 0)
        .or_else(|| System::physical_core_count().map(|c| c as u32))
        .unwrap_or(0);
    let logical_threads = cim
        .cpu
        .threads
        .filter(|&t| t > 0)
        .unwrap_or(sys.cpus().len() as u32);
    let sys_freq = sys.cpus().first().map(|c| c.frequency()).unwrap_or(0);
    let max_clock = cim.cpu.max_clock_mhz.unwrap_or(sys_freq);

    let mut caches = win_caches;
    if caches.is_empty() {
        if let Some(l2) = cim.cpu.l2_kb.filter(|&v| v > 0) {
            caches.push(CpuCacheLevel {
                label: "L2".into(),
                total_kb: l2,
                instances: 1,
                per_instance_kb: l2,
            });
        }
        if let Some(l3) = cim.cpu.l3_kb.filter(|&v| v > 0) {
            caches.push(CpuCacheLevel {
                label: "L3".into(),
                total_kb: l3,
                instances: 1,
                per_instance_kb: l3,
            });
        }
    }

    let cpu = CpuReport {
        name: cpu_name,
        manufacturer: clean_str(&cim.cpu.manufacturer),
        socket: clean_str(&cim.cpu.socket),
        architecture: std::env::consts::ARCH.to_uppercase(),
        physical_cores,
        logical_threads,
        base_clock_mhz: sys_freq,
        max_clock_mhz: max_clock,
        caches,
        instructions: detect_cpu_instructions(),
    };

    // Carte mère & BIOS
    let motherboard = MotherboardReport {
        manufacturer: clean_str(&cim.baseboard.manufacturer),
        product: clean_str(&cim.baseboard.product),
        version: clean_str(&cim.baseboard.version),
        serial: clean_str(&cim.baseboard.serial),
        system_manufacturer: clean_str(&cim.computer.manufacturer),
        system_model: clean_str(&cim.computer.model),
        bios_vendor: clean_str(&cim.bios.manufacturer),
        bios_version: clean_str(&cim.bios.version),
        bios_date: format_wmi_date(&cim.bios.release_date),
        bios_serial: clean_str(&cim.bios.serial),
        boot_mode: clean_str(&cim.boot_mode),
        secure_boot: cim.secure_boot,
    };

    // Mémoire vive (DIMMs)
    let modules: Vec<RamModuleInfo> = cim
        .ram_modules
        .into_iter()
        .map(|m| {
            let mem_type = decode_smbios_memory_type(m.smbios_type.unwrap_or(0));
            RamModuleInfo {
                slot: clean_str(&m.slot),
                bank: clean_str(&m.bank),
                manufacturer: clean_str(&m.manufacturer),
                part_number: clean_str(&m.part_number),
                serial: clean_str(&m.serial),
                capacity_gb: bytes_to_gb(m.capacity_bytes.unwrap_or(0)),
                memory_type: mem_type,
                speed_mts: m.speed_mts.unwrap_or(0),
                configured_mts: m.configured_mts.unwrap_or(m.speed_mts.unwrap_or(0)),
                voltage_mv: m.voltage_mv.filter(|&v| v > 0),
            }
        })
        .collect();

    let slots_used = modules.len() as u32;
    let slots_total = cim.ram_slots_total.unwrap_or(slots_used).max(slots_used);
    let dominant_mem_type = modules
        .iter()
        .find(|m| !m.memory_type.is_empty() && m.memory_type != "Unknown")
        .map(|m| m.memory_type.clone())
        .unwrap_or_default();
    let max_configured_mts = modules
        .iter()
        .map(|m| m.configured_mts.max(m.speed_mts))
        .max()
        .unwrap_or(0);

    let memory = MemoryReport {
        total_gb: bytes_to_gb(sys.total_memory()),
        swap_total_gb: bytes_to_gb(sys.total_swap()),
        slots_used,
        slots_total,
        memory_type: dominant_mem_type,
        max_configured_mts,
        modules,
    };

    // GPUs (fusion DXGI 64-bit VRAM + CIM Win32_VideoController)
    let gpus = merge_gpus(dxgi_gpus, cim.gpus);

    // Stockage : disques physiques + partitions logiques
    let physical_disks: Vec<PhysicalDiskReport> = cim
        .physical_disks
        .into_iter()
        .map(|d| PhysicalDiskReport {
            model: clean_str(&d.model),
            media_type: clean_str(&d.media_type),
            bus_type: clean_str(&d.bus_type),
            size_gb: bytes_to_gb(d.size_bytes.unwrap_or(0)),
            firmware: clean_str(&d.firmware),
            health: clean_str(&d.health),
            serial: clean_str(&d.serial),
            temperature_c: d.temperature_c.filter(|&t| t > 0 && t < 150),
            wear_pct: d.wear_pct.filter(|&w| w <= 100),
            power_on_hours: d.power_on_hours.filter(|&h| h > 0),
        })
        .collect();

    let partitions: Vec<PartitionReport> = Disks::new_with_refreshed_list()
        .iter()
        .map(|d| {
            let total = bytes_to_gb(d.total_space());
            let free = bytes_to_gb(d.available_space());
            PartitionReport {
                mount: d.mount_point().display().to_string(),
                volume_name: d.name().to_string_lossy().trim().to_string(),
                file_system: d.file_system().to_string_lossy().trim().to_string(),
                total_gb: total,
                free_gb: free,
                used_gb: (total - free).max(0.0),
                removable: d.is_removable(),
            }
        })
        .collect();

    let storage = StorageReport {
        physical_disks,
        partitions,
    };

    // Réseau & OS
    let adapters: Vec<NetAdapterReport> = cim
        .net_adapters
        .into_iter()
        .map(|a| NetAdapterReport {
            name: clean_str(&a.name),
            description: clean_str(&a.description),
            link_speed: clean_str(&a.link_speed),
            mac: clean_str(&a.mac),
        })
        .collect();

    let network_os = NetworkOsReport {
        hostname: System::host_name().unwrap_or_else(|| "Unknown".into()),
        os_name: System::long_os_version().unwrap_or_else(|| "Windows".into()),
        os_version: System::os_version().unwrap_or_default(),
        kernel_version: System::kernel_version().unwrap_or_default(),
        uptime_secs: System::uptime(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        local_ips: collect_local_ips(),
        mac_addresses: parse_macs(&ipconfig_text),
        dns_servers: parse_dns(&ipconfig_text),
        adapters,
        javas,
    };

    let collected_at_epoch = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    SystemHardwareReport {
        collected_at_epoch,
        cpu,
        motherboard,
        memory,
        gpus,
        monitors,
        storage,
        network_os,
    }
}

// ─────────────────────────── Sonde CIM PowerShell unique ─────────────────────

#[derive(Deserialize, Default)]
struct CimSnapshot {
    #[serde(default)]
    cpu: CimCpu,
    #[serde(default)]
    baseboard: CimBaseboard,
    #[serde(default)]
    bios: CimBios,
    #[serde(default)]
    computer: CimComputer,
    #[serde(default)]
    boot_mode: Option<String>,
    #[serde(default)]
    secure_boot: Option<bool>,
    #[serde(default)]
    ram_slots_total: Option<u32>,
    #[serde(default)]
    ram_modules: Vec<CimRamModule>,
    #[serde(default)]
    gpus: Vec<CimGpu>,
    #[serde(default)]
    physical_disks: Vec<CimPhysicalDisk>,
    #[serde(default)]
    net_adapters: Vec<CimNetAdapter>,
}

#[derive(Deserialize, Default)]
struct CimCpu {
    name: Option<String>,
    manufacturer: Option<String>,
    socket: Option<String>,
    cores: Option<u32>,
    threads: Option<u32>,
    max_clock_mhz: Option<u64>,
    l2_kb: Option<u64>,
    l3_kb: Option<u64>,
}

#[derive(Deserialize, Default)]
struct CimBaseboard {
    manufacturer: Option<String>,
    product: Option<String>,
    version: Option<String>,
    serial: Option<String>,
}

#[derive(Deserialize, Default)]
struct CimBios {
    manufacturer: Option<String>,
    version: Option<String>,
    release_date: Option<String>,
    serial: Option<String>,
}

#[derive(Deserialize, Default)]
struct CimComputer {
    manufacturer: Option<String>,
    model: Option<String>,
}

#[derive(Deserialize, Default)]
struct CimRamModule {
    slot: Option<String>,
    bank: Option<String>,
    manufacturer: Option<String>,
    part_number: Option<String>,
    serial: Option<String>,
    capacity_bytes: Option<u64>,
    speed_mts: Option<u32>,
    configured_mts: Option<u32>,
    voltage_mv: Option<u32>,
    smbios_type: Option<u32>,
}

#[derive(Deserialize, Default)]
struct CimGpu {
    name: Option<String>,
    driver_version: Option<String>,
    driver_date: Option<String>,
    video_processor: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    refresh_hz: Option<u32>,
}

#[derive(Deserialize, Default)]
struct CimPhysicalDisk {
    model: Option<String>,
    media_type: Option<String>,
    bus_type: Option<String>,
    size_bytes: Option<u64>,
    firmware: Option<String>,
    health: Option<String>,
    serial: Option<String>,
    temperature_c: Option<i32>,
    wear_pct: Option<u32>,
    power_on_hours: Option<u64>,
}

#[derive(Deserialize, Default)]
struct CimNetAdapter {
    name: Option<String>,
    description: Option<String>,
    link_speed: Option<String>,
    mac: Option<String>,
}

const CIM_PROBE_SCRIPT: &str = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

$cpuObj = Get-CimInstance Win32_Processor | Select-Object -First 1
$bbObj = Get-CimInstance Win32_BaseBoard | Select-Object -First 1
$biosObj = Get-CimInstance Win32_BIOS | Select-Object -First 1
$csObj = Get-CimInstance Win32_ComputerSystem | Select-Object -First 1

$sbVal = $null
$sbReg = Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State' -Name 'UEFISecureBootEnabled' -ErrorAction SilentlyContinue
if ($null -ne $sbReg -and $null -ne $sbReg.UEFISecureBootEnabled) {
  $sbVal = ([int]$sbReg.UEFISecureBootEnabled -eq 1)
}
$bootMode = if ($env:firmware_type) { [string]$env:firmware_type } elseif ($null -ne $sbVal) { 'UEFI' } else { 'Legacy' }

$arrSlots = 0
foreach ($arr in @(Get-CimInstance Win32_PhysicalMemoryArray)) {
  if ($arr.MemoryDevices) { $arrSlots += [int]$arr.MemoryDevices }
}

$ramList = @()
foreach ($m in @(Get-CimInstance Win32_PhysicalMemory)) {
  $ramList += [ordered]@{
    slot = [string]$m.DeviceLocator
    bank = [string]$m.BankLabel
    manufacturer = [string]$m.Manufacturer
    part_number = [string]$m.PartNumber
    serial = [string]$m.SerialNumber
    capacity_bytes = [uint64]($m.Capacity)
    speed_mts = if ($m.Speed) { [uint32]$m.Speed } else { $null }
    configured_mts = if ($m.ConfiguredClockSpeed) { [uint32]$m.ConfiguredClockSpeed } else { $null }
    voltage_mv = if ($m.ConfiguredVoltage) { [uint32]$m.ConfiguredVoltage } else { $null }
    smbios_type = if ($m.SMBIOSMemoryType) { [uint32]$m.SMBIOSMemoryType } else { $null }
  }
}

$gpuList = @()
foreach ($g in @(Get-CimInstance Win32_VideoController)) {
  $dDate = if ($g.DriverDate -is [datetime]) { $g.DriverDate.ToString('yyyy-MM-dd') } else { [string]$g.DriverDate }
  $gpuList += [ordered]@{
    name = [string]$g.Name
    driver_version = [string]$g.DriverVersion
    driver_date = $dDate
    video_processor = [string]$g.VideoProcessor
    width = if ($g.CurrentHorizontalResolution) { [uint32]$g.CurrentHorizontalResolution } else { $null }
    height = if ($g.CurrentVerticalResolution) { [uint32]$g.CurrentVerticalResolution } else { $null }
    refresh_hz = if ($g.CurrentRefreshRate) { [uint32]$g.CurrentRefreshRate } else { $null }
  }
}

$diskList = @()
$physDisks = @(Get-PhysicalDisk)
if ($physDisks.Count -gt 0) {
  foreach ($d in $physDisks) {
    $temp = $null; $wear = $null; $poh = $null
    try {
      $rel = Get-StorageReliabilityCounter -PhysicalDisk $d -ErrorAction Stop
      if ($rel) {
        if ($null -ne $rel.Temperature) { $temp = [int]$rel.Temperature }
        if ($null -ne $rel.Wear) { $wear = [uint32]$rel.Wear }
        if ($null -ne $rel.PowerOnHours) { $poh = [uint64]$rel.PowerOnHours }
      }
    } catch {}
    $diskList += [ordered]@{
      model = [string]$d.FriendlyName
      media_type = [string]$d.MediaType
      bus_type = [string]$d.BusType
      size_bytes = [uint64]($d.Size)
      firmware = [string]$d.FirmwareVersion
      health = [string]$d.HealthStatus
      serial = [string]$d.SerialNumber
      temperature_c = $temp
      wear_pct = $wear
      power_on_hours = $poh
    }
  }
} else {
  foreach ($d in @(Get-CimInstance Win32_DiskDrive)) {
    $diskList += [ordered]@{
      model = [string]$d.Model
      media_type = [string]$d.MediaType
      bus_type = [string]$d.InterfaceType
      size_bytes = [uint64]($d.Size)
      firmware = [string]$d.FirmwareRevision
      health = [string]$d.Status
      serial = [string]$d.SerialNumber
      temperature_c = $null
      wear_pct = $null
      power_on_hours = $null
    }
  }
}

$netList = @()
foreach ($n in @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' })) {
  $netList += [ordered]@{
    name = [string]$n.Name
    description = [string]$n.InterfaceDescription
    link_speed = [string]$n.LinkSpeed
    mac = [string]$n.MacAddress
  }
}

$biosDate = if ($biosObj.ReleaseDate -is [datetime]) { $biosObj.ReleaseDate.ToString('yyyy-MM-dd') } else { [string]$biosObj.ReleaseDate }

$out = [ordered]@{
  cpu = [ordered]@{
    name = [string]$cpuObj.Name
    manufacturer = [string]$cpuObj.Manufacturer
    socket = [string]$cpuObj.SocketDesignation
    cores = if ($cpuObj.NumberOfCores) { [uint32]$cpuObj.NumberOfCores } else { $null }
    threads = if ($cpuObj.NumberOfLogicalProcessors) { [uint32]$cpuObj.NumberOfLogicalProcessors } else { $null }
    max_clock_mhz = if ($cpuObj.MaxClockSpeed) { [uint64]$cpuObj.MaxClockSpeed } else { $null }
    l2_kb = if ($cpuObj.L2CacheSize) { [uint64]$cpuObj.L2CacheSize } else { $null }
    l3_kb = if ($cpuObj.L3CacheSize) { [uint64]$cpuObj.L3CacheSize } else { $null }
  }
  baseboard = [ordered]@{
    manufacturer = [string]$bbObj.Manufacturer
    product = [string]$bbObj.Product
    version = [string]$bbObj.Version
    serial = [string]$bbObj.SerialNumber
  }
  bios = [ordered]@{
    manufacturer = [string]$biosObj.Manufacturer
    version = [string]$biosObj.SMBIOSBIOSVersion
    release_date = $biosDate
    serial = [string]$biosObj.SerialNumber
  }
  computer = [ordered]@{
    manufacturer = [string]$csObj.Manufacturer
    model = [string]$csObj.Model
  }
  boot_mode = $bootMode
  secure_boot = $sbVal
  ram_slots_total = if ($arrSlots -gt 0) { [uint32]$arrSlots } else { $null }
  ram_modules = $ramList
  gpus = $gpuList
  physical_disks = $diskList
  net_adapters = $netList
}

$out | ConvertTo-Json -Depth 5 -Compress
"#;

fn collect_cim_snapshot() -> Option<CimSnapshot> {
    let ps_path = windows_system_binary(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let output = hidden_command(ps_path)
        .args(["-NoProfile", "-NonInteractive", "-Command", CIM_PROBE_SCRIPT])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    serde_json::from_str::<CimSnapshot>(trimmed).ok()
}

// ─────────────────────────── DXGI natif (VRAM 64 bits) ───────────────────────

#[derive(Clone, Debug)]
struct DxgiGpu {
    name: String,
    vendor_id: u32,
    dedicated_mb: u64,
    shared_mb: u64,
}

#[cfg(windows)]
fn collect_dxgi_gpus() -> Vec<DxgiGpu> {
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };

    let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else {
        return Vec::new();
    };

    let mut result = Vec::new();
    let mut idx = 0u32;
    while let Ok(adapter) = unsafe { factory.EnumAdapters1(idx) } {
        idx += 1;
        let Ok(desc) = (unsafe { adapter.GetDesc1() }) else {
            continue;
        };
        if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
            continue;
        }
        let end = desc
            .Description
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(desc.Description.len());
        let name = String::from_utf16_lossy(&desc.Description[..end])
            .trim()
            .to_string();
        if name.is_empty() || name.eq_ignore_ascii_case("Microsoft Basic Render Driver") {
            continue;
        }
        result.push(DxgiGpu {
            name,
            vendor_id: desc.VendorId,
            dedicated_mb: (desc.DedicatedVideoMemory as u64) / (1024 * 1024),
            shared_mb: (desc.SharedSystemMemory as u64) / (1024 * 1024),
        });
    }
    result
}

#[cfg(not(windows))]
fn collect_dxgi_gpus() -> Vec<DxgiGpu> {
    Vec::new()
}

fn merge_gpus(dxgi: Vec<DxgiGpu>, cim: Vec<CimGpu>) -> Vec<GpuReport> {
    let mut used_cim = vec![false; cim.len()];
    let mut out = Vec::new();

    for d in dxgi {
        let d_norm = d.name.to_lowercase();
        let match_idx = cim.iter().enumerate().position(|(i, c)| {
            if used_cim[i] {
                return false;
            }
            let c_name = clean_str(&c.name).to_lowercase();
            !c_name.is_empty() && (c_name == d_norm || c_name.contains(&d_norm) || d_norm.contains(&c_name))
        });

        let matched = match_idx.map(|i| {
            used_cim[i] = true;
            &cim[i]
        });

        let resolution = matched
            .and_then(|c| match (c.width, c.height) {
                (Some(w), Some(h)) if w > 0 && h > 0 => Some(format!("{w}×{h}")),
                _ => None,
            })
            .unwrap_or_default();

        out.push(GpuReport {
            name: d.name,
            vendor: vendor_name_from_pci_id(d.vendor_id),
            vram_dedicated_mb: d.dedicated_mb,
            vram_shared_mb: d.shared_mb,
            driver_version: matched.map(|c| clean_str(&c.driver_version)).unwrap_or_default(),
            driver_date: matched
                .map(|c| format_wmi_date(&c.driver_date))
                .unwrap_or_default(),
            video_processor: matched.map(|c| clean_str(&c.video_processor)).unwrap_or_default(),
            resolution,
            refresh_hz: matched.and_then(|c| c.refresh_hz).filter(|&r| r > 0),
        });
    }

    for (i, c) in cim.into_iter().enumerate() {
        if used_cim[i] {
            continue;
        }
        let name = clean_str(&c.name);
        if name.is_empty() {
            continue;
        }
        let resolution = match (c.width, c.height) {
            (Some(w), Some(h)) if w > 0 && h > 0 => format!("{w}×{h}"),
            _ => String::new(),
        };
        out.push(GpuReport {
            vendor: guess_vendor_from_name(&name),
            name,
            vram_dedicated_mb: 0,
            vram_shared_mb: 0,
            driver_version: clean_str(&c.driver_version),
            driver_date: format_wmi_date(&c.driver_date),
            video_processor: clean_str(&c.video_processor),
            resolution,
            refresh_hz: c.refresh_hz.filter(|&r| r > 0),
        });
    }

    out
}

// ─────────────────────────── Caches CPU & instructions ───────────────────────

#[cfg(windows)]
fn collect_cpu_caches() -> Vec<CpuCacheLevel> {
    use windows::Win32::System::SystemInformation::{
        CacheData, CacheInstruction, CacheUnified, GetLogicalProcessorInformationEx,
        RelationCache, SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX,
    };

    let mut len: u32 = 0;
    let _ = unsafe { GetLogicalProcessorInformationEx(RelationCache, None, &mut len) };
    if len == 0 {
        return Vec::new();
    }

    let mut buf = vec![0u8; len as usize];
    let ok = unsafe {
        GetLogicalProcessorInformationEx(
            RelationCache,
            Some(buf.as_mut_ptr() as *mut SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX),
            &mut len,
        )
    };
    if ok.is_err() {
        return Vec::new();
    }

    // Clé : (level, kind_order, label) -> (total_bytes, instances, per_instance_bytes)
    let mut agg: HashMap<(u8, u8, &'static str), (u64, u32, u64)> = HashMap::new();
    let mut offset = 0usize;
    let total_len = (len as usize).min(buf.len());

    while offset + std::mem::size_of::<u32>() * 2 <= total_len {
        let info = unsafe {
            std::ptr::read_unaligned(
                buf.as_ptr().add(offset) as *const SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX
            )
        };
        if info.Size == 0 {
            break;
        }
        let cache = unsafe { info.Anonymous.Cache };
        let level = cache.Level;
        let size_bytes = cache.CacheSize as u64;
        if (1..=3).contains(&level) && size_bytes > 0 {
            let (kind_order, label) = match (level, cache.Type) {
                (1, t) if t == CacheData => (0u8, "L1 Data"),
                (1, t) if t == CacheInstruction => (1u8, "L1 Inst"),
                (1, t) if t == CacheUnified => (2u8, "L1 Unified"),
                (2, _) => (0u8, "L2"),
                (3, _) => (0u8, "L3"),
                _ => (3u8, "Cache"),
            };
            let entry = agg.entry((level, kind_order, label)).or_insert((0, 0, size_bytes));
            entry.0 += size_bytes;
            entry.1 += 1;
            entry.2 = entry.2.max(size_bytes);
        }
        offset += info.Size as usize;
    }

    let mut keys: Vec<(u8, u8, &'static str)> = agg.keys().copied().collect();
    keys.sort_unstable();

    keys.into_iter()
        .filter_map(|k| {
            let (total_b, count, per_b) = agg.get(&k)?;
            Some(CpuCacheLevel {
                label: k.2.to_string(),
                total_kb: total_b / 1024,
                instances: *count,
                per_instance_kb: per_b / 1024,
            })
        })
        .collect()
}

#[cfg(not(windows))]
fn collect_cpu_caches() -> Vec<CpuCacheLevel> {
    Vec::new()
}

fn detect_cpu_instructions() -> Vec<String> {
    let mut flags = Vec::new();
    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        if std::arch::is_x86_feature_detected!("sse4.2") {
            flags.push("SSE4.2".into());
        }
        if std::arch::is_x86_feature_detected!("avx") {
            flags.push("AVX".into());
        }
        if std::arch::is_x86_feature_detected!("avx2") {
            flags.push("AVX2".into());
        }
        if std::arch::is_x86_feature_detected!("avx512f") {
            flags.push("AVX-512".into());
        }
        if std::arch::is_x86_feature_detected!("fma") {
            flags.push("FMA".into());
        }
        if std::arch::is_x86_feature_detected!("aes") {
            flags.push("AES-NI".into());
        }
        if std::arch::is_x86_feature_detected!("sha") {
            flags.push("SHA".into());
        }
        if std::arch::is_x86_feature_detected!("bmi2") {
            flags.push("BMI2".into());
        }
        if std::arch::is_x86_feature_detected!("f16c") {
            flags.push("F16C".into());
        }
        if std::arch::is_x86_feature_detected!("popcnt") {
            flags.push("POPCNT".into());
        }
        if std::arch::is_x86_feature_detected!("rdrand") {
            flags.push("RDRAND".into());
        }
    }
    flags
}

fn collect_monitors() -> Vec<MonitorInfo> {
    let screenshot_screens = screenshots::Screen::all().unwrap_or_default();

    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Graphics::Gdi::{
            EnumDisplayDevicesW, EnumDisplaySettingsW, DEVMODEW, DISPLAY_DEVICEW,
            DISPLAY_DEVICE_ACTIVE, DISPLAY_DEVICE_PRIMARY_DEVICE, ENUM_CURRENT_SETTINGS,
        };

        let mut monitors = Vec::new();
        let mut dev_idx: u32 = 0;

        loop {
            let mut dd = DISPLAY_DEVICEW {
                cb: std::mem::size_of::<DISPLAY_DEVICEW>() as u32,
                ..Default::default()
            };
            let ok = unsafe { EnumDisplayDevicesW(PCWSTR::null(), dev_idx, &mut dd, 0) };
            if !ok.as_bool() {
                break;
            }
            dev_idx += 1;

            if (dd.StateFlags & DISPLAY_DEVICE_ACTIVE).0 == 0 {
                continue;
            }

            let mut dm = DEVMODEW {
                dmSize: std::mem::size_of::<DEVMODEW>() as u16,
                ..Default::default()
            };
            let settings_ok = unsafe {
                EnumDisplaySettingsW(
                    PCWSTR(dd.DeviceName.as_ptr()),
                    ENUM_CURRENT_SETTINGS,
                    &mut dm,
                )
            };
            if !settings_ok.as_bool() || dm.dmPelsWidth == 0 || dm.dmPelsHeight == 0 {
                continue;
            }

            // Récupère le nom lisible du moniteur attaché si exposé
            let mut mon_dev = DISPLAY_DEVICEW {
                cb: std::mem::size_of::<DISPLAY_DEVICEW>() as u32,
                ..Default::default()
            };
            let mon_name = if unsafe {
                EnumDisplayDevicesW(PCWSTR(dd.DeviceName.as_ptr()), 0, &mut mon_dev, 0)
            }
            .as_bool()
            {
                let end = mon_dev
                    .DeviceString
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(mon_dev.DeviceString.len());
                String::from_utf16_lossy(&mon_dev.DeviceString[..end])
                    .trim()
                    .to_string()
            } else {
                String::new()
            };

            let is_primary = (dd.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE).0 != 0;
            let width = dm.dmPelsWidth;
            let height = dm.dmPelsHeight;
            let refresh_hz = dm.dmDisplayFrequency as f32;

            // Associe le scale_factor depuis screenshots si un écran correspond
            let matched = screenshot_screens.iter().find(|s| {
                s.display_info.is_primary == is_primary
                    || (s.display_info.width == width && s.display_info.height == height)
            });
            let scale_factor = matched.map(|s| s.display_info.scale_factor).unwrap_or(1.0);
            let final_hz = if refresh_hz > 1.0 {
                refresh_hz
            } else {
                matched.map(|s| s.display_info.frequency).unwrap_or(0.0)
            };

            monitors.push(MonitorInfo {
                index: (monitors.len() + 1) as u32,
                name: mon_name,
                width,
                height,
                scale_factor,
                refresh_hz: final_hz,
                is_primary,
            });
        }

        if !monitors.is_empty() {
            // Place l'écran principal en premier
            monitors.sort_by_key(|m| (!m.is_primary, m.index));
            for (i, m) in monitors.iter_mut().enumerate() {
                m.index = (i + 1) as u32;
            }
            return monitors;
        }
    }

    screenshot_screens
        .into_iter()
        .enumerate()
        .map(|(i, s)| MonitorInfo {
            index: (i + 1) as u32,
            name: String::new(),
            width: s.display_info.width,
            height: s.display_info.height,
            scale_factor: s.display_info.scale_factor,
            refresh_hz: s.display_info.frequency,
            is_primary: s.display_info.is_primary,
        })
        .collect()
}

/// Mesure une latence réseau réelle légère (handshake TCP vers 1.1.1.1:443 puis 8.8.8.8:53).
fn probe_live_ping_ms() -> Option<u32> {
    use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
    use std::time::{Duration, Instant};

    let targets = [
        SocketAddr::new(IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1)), 443),
        SocketAddr::new(IpAddr::V4(Ipv4Addr::new(8, 8, 8, 8)), 53),
    ];
    for addr in targets {
        let t0 = Instant::now();
        if TcpStream::connect_timeout(&addr, Duration::from_millis(1200)).is_ok() {
            let ms = t0.elapsed().as_millis().max(1) as u32;
            return Some(ms);
        }
    }
    None
}

/// Lit la température CPU (°C) sans UAC via les sources Windows compatibles :
/// 1) `root\LibreHardwareMonitor` / `root\OpenHardwareMonitor` (si actif en tâche de fond)
/// 2) `Win32_PerfFormattedData_Counters_ThermalZoneInformation` (sans élévation)
/// 3) `root\wmi` `MSAcpi_ThermalZoneTemperature` (si autorisé)
fn probe_cpu_temperature_c() -> Option<f32> {
    #[cfg(windows)]
    {
        const SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$val = $null
foreach ($ns in @('root\LibreHardwareMonitor', 'root\OpenHardwareMonitor')) {
  $sensors = Get-CimInstance -Namespace $ns -ClassName Sensor -Filter "SensorType='Temperature'"
  if ($sensors) {
    $pick = $sensors | Where-Object { $_.Name -match 'Package|Tctl|Tdie|CPU Core|Core Average|Core Max' } | Select-Object -First 1
    if (-not $pick) { $pick = $sensors | Where-Object { $_.Identifier -match 'cpu' } | Select-Object -First 1 }
    if ($pick -and $pick.Value -gt 5 -and $pick.Value -lt 125) { $val = [double]$pick.Value; break }
  }
}
if ($null -eq $val) {
  $tz = Get-CimInstance -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation
  if ($tz) {
    $best = $tz | Where-Object { $_.HighPrecisionTemperature -gt 2732 -or $_.Temperature -gt 273 } | Select-Object -First 1
    if ($best) {
      if ($best.HighPrecisionTemperature -gt 2732) { $val = ($best.HighPrecisionTemperature / 10.0) - 273.15 }
      elseif ($best.Temperature -gt 273) { $val = $best.Temperature - 273.15 }
    }
  }
}
if ($null -eq $val) {
  $acpi = Get-CimInstance -Namespace root\wmi -ClassName MSAcpi_ThermalZoneTemperature | Select-Object -First 1
  if ($acpi -and $acpi.CurrentTemperature -gt 2732) {
    $val = ($acpi.CurrentTemperature / 10.0) - 273.15
  }
}
if ($null -ne $val -and $val -gt 5 -and $val -lt 125) { [math]::Round($val, 1) }
"#;
        let ps = windows_system_binary(r"WindowsPowerShell\v1.0\powershell.exe");
        let output = hidden_command(ps)
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                SCRIPT,
            ])
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        let s = String::from_utf8_lossy(&output.stdout).trim().replace(',', ".");
        s.parse::<f32>().ok().filter(|&v| v > 5.0 && v < 125.0)
    }
    #[cfg(not(windows))]
    {
        None
    }
}

// ─────────────────────────── Sondes live NVIDIA NVML ─────────────────────────

#[cfg(windows)]
mod nvml {
    use super::*;
    use std::ffi::CStr;
    use std::os::raw::{c_char, c_int, c_uint, c_ulonglong};
    use windows::core::{PCSTR, PCWSTR};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

    const NVML_SUCCESS: c_int = 0;
    const NVML_TEMPERATURE_GPU: c_uint = 0;
    const NVML_CLOCK_GRAPHICS: c_uint = 0;
    const NVML_CLOCK_MEM: c_uint = 2;

    #[repr(C)]
    #[derive(Default)]
    struct NvmlUtilization {
        gpu: c_uint,
        memory: c_uint,
    }

    #[repr(C)]
    #[derive(Default)]
    struct NvmlMemory {
        total: c_ulonglong,
        free: c_ulonglong,
        used: c_ulonglong,
    }

    type FnInit = unsafe extern "C" fn() -> c_int;
    type FnGetCount = unsafe extern "C" fn(*mut c_uint) -> c_int;
    type FnGetHandle = unsafe extern "C" fn(c_uint, *mut *mut c_void) -> c_int;
    type FnGetName = unsafe extern "C" fn(*mut c_void, *mut c_char, c_uint) -> c_int;
    type FnGetTemp = unsafe extern "C" fn(*mut c_void, c_uint, *mut c_uint) -> c_int;
    type FnGetUtil = unsafe extern "C" fn(*mut c_void, *mut NvmlUtilization) -> c_int;
    type FnGetMem = unsafe extern "C" fn(*mut c_void, *mut NvmlMemory) -> c_int;
    type FnGetClock = unsafe extern "C" fn(*mut c_void, c_uint, *mut c_uint) -> c_int;
    type FnGetFan = unsafe extern "C" fn(*mut c_void, *mut c_uint) -> c_int;
    type FnGetPower = unsafe extern "C" fn(*mut c_void, *mut c_uint) -> c_int;

    struct NvmlApi {
        get_count: FnGetCount,
        get_handle: FnGetHandle,
        get_name: Option<FnGetName>,
        get_temp: Option<FnGetTemp>,
        get_util: Option<FnGetUtil>,
        get_mem: Option<FnGetMem>,
        get_clock: Option<FnGetClock>,
        get_fan: Option<FnGetFan>,
        get_power: Option<FnGetPower>,
    }

    // SAFETY: les pointeurs de fonctions C de `nvml.dll` sont immuables et thread-safe.
    unsafe impl Send for NvmlApi {}
    unsafe impl Sync for NvmlApi {}

    static NVML: OnceLock<Option<NvmlApi>> = OnceLock::new();

    fn load_symbol<T>(
        module: windows::Win32::Foundation::HMODULE,
        name: &[u8],
    ) -> Option<T> {
        let ptr = unsafe { GetProcAddress(module, PCSTR(name.as_ptr())) }?;
        Some(unsafe { std::mem::transmute_copy(&ptr) })
    }

    fn init_nvml() -> Option<NvmlApi> {
        let mut candidates = vec!["nvml.dll".to_string()];
        if let Ok(pf) = std::env::var("ProgramFiles") {
            candidates.push(format!(r"{pf}\NVIDIA Corporation\NVSMI\nvml.dll"));
        }

        let mut module = None;
        for path in candidates {
            let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
            if let Ok(h) = unsafe { LoadLibraryW(PCWSTR(wide.as_ptr())) } {
                if !h.is_invalid() {
                    module = Some(h);
                    break;
                }
            }
        }
        let hmod = module?;

        let init: FnInit = load_symbol(hmod, b"nvmlInit_v2\0")
            .or_else(|| load_symbol(hmod, b"nvmlInit\0"))?;
        if unsafe { init() } != NVML_SUCCESS {
            return None;
        }

        let get_count: FnGetCount = load_symbol(hmod, b"nvmlDeviceGetCount_v2\0")
            .or_else(|| load_symbol(hmod, b"nvmlDeviceGetCount\0"))?;
        let get_handle: FnGetHandle = load_symbol(hmod, b"nvmlDeviceGetHandleByIndex_v2\0")
            .or_else(|| load_symbol(hmod, b"nvmlDeviceGetHandleByIndex\0"))?;

        Some(NvmlApi {
            get_count,
            get_handle,
            get_name: load_symbol(hmod, b"nvmlDeviceGetName\0"),
            get_temp: load_symbol(hmod, b"nvmlDeviceGetTemperature\0"),
            get_util: load_symbol(hmod, b"nvmlDeviceGetUtilizationRates\0"),
            get_mem: load_symbol(hmod, b"nvmlDeviceGetMemoryInfo\0"),
            get_clock: load_symbol(hmod, b"nvmlDeviceGetClockInfo\0"),
            get_fan: load_symbol(hmod, b"nvmlDeviceGetFanSpeed\0"),
            get_power: load_symbol(hmod, b"nvmlDeviceGetPowerUsage\0"),
        })
    }

    pub fn probe() -> Vec<GpuLiveSensor> {
        let Some(api) = NVML.get_or_init(init_nvml).as_ref() else {
            return Vec::new();
        };

        let mut count: c_uint = 0;
        if unsafe { (api.get_count)(&mut count) } != NVML_SUCCESS || count == 0 {
            return Vec::new();
        }

        let mut sensors = Vec::with_capacity(count as usize);
        for i in 0..count.min(8) {
            let mut handle: *mut c_void = std::ptr::null_mut();
            if unsafe { (api.get_handle)(i, &mut handle) } != NVML_SUCCESS || handle.is_null() {
                continue;
            }

            let name = api
                .get_name
                .and_then(|f| {
                    let mut buf = [0u8; 96];
                    if unsafe { f(handle, buf.as_mut_ptr() as *mut c_char, buf.len() as c_uint) }
                        == NVML_SUCCESS
                    {
                        CStr::from_bytes_until_nul(&buf)
                            .ok()
                            .map(|s| s.to_string_lossy().trim().to_string())
                    } else {
                        None
                    }
                })
                .unwrap_or_else(|| format!("NVIDIA GPU #{i}"));

            let temperature_c = api.get_temp.and_then(|f| {
                let mut v: c_uint = 0;
                (unsafe { f(handle, NVML_TEMPERATURE_GPU, &mut v) } == NVML_SUCCESS).then_some(v)
            });

            let (util_gpu_pct, util_mem_pct) = api
                .get_util
                .and_then(|f| {
                    let mut u = NvmlUtilization::default();
                    (unsafe { f(handle, &mut u) } == NVML_SUCCESS)
                        .then_some((Some(u.gpu), Some(u.memory)))
                })
                .unwrap_or((None, None));

            let (vram_used_mb, vram_total_mb) = api
                .get_mem
                .and_then(|f| {
                    let mut m = NvmlMemory::default();
                    (unsafe { f(handle, &mut m) } == NVML_SUCCESS).then_some((
                        Some(m.used / (1024 * 1024)),
                        Some(m.total / (1024 * 1024)),
                    ))
                })
                .unwrap_or((None, None));

            let clock_core_mhz = api.get_clock.and_then(|f| {
                let mut v: c_uint = 0;
                (unsafe { f(handle, NVML_CLOCK_GRAPHICS, &mut v) } == NVML_SUCCESS).then_some(v)
            });

            let clock_mem_mhz = api.get_clock.and_then(|f| {
                let mut v: c_uint = 0;
                (unsafe { f(handle, NVML_CLOCK_MEM, &mut v) } == NVML_SUCCESS).then_some(v)
            });

            let fan_pct = api.get_fan.and_then(|f| {
                let mut v: c_uint = 0;
                (unsafe { f(handle, &mut v) } == NVML_SUCCESS).then_some(v)
            });

            let power_watts = api.get_power.and_then(|f| {
                let mut mw: c_uint = 0;
                (unsafe { f(handle, &mut mw) } == NVML_SUCCESS).then_some(mw as f32 / 1000.0)
            });

            sensors.push(GpuLiveSensor {
                name,
                temperature_c,
                util_gpu_pct,
                util_mem_pct,
                vram_used_mb,
                vram_total_mb,
                clock_core_mhz,
                clock_mem_mhz,
                fan_pct,
                power_watts,
            });
        }
        sensors
    }
}

fn probe_nvml_sensors() -> Vec<GpuLiveSensor> {
    #[cfg(windows)]
    {
        nvml::probe()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

// ─────────────────────────────── Helpers purs ────────────────────────────────

fn bytes_to_gb(bytes: u64) -> f64 {
    bytes as f64 / (1024.0 * 1024.0 * 1024.0)
}

fn clean_str(opt: &Option<String>) -> String {
    opt.as_deref().unwrap_or("").trim().to_string()
}

fn non_empty(opt: &Option<String>) -> Option<String> {
    let s = opt.as_deref()?.trim();
    (!s.is_empty()).then(|| s.to_string())
}

fn decode_smbios_memory_type(code: u32) -> String {
    match code {
        20 => "DDR".into(),
        21 => "DDR2".into(),
        22 => "DDR2 FB-DIMM".into(),
        24 => "DDR3".into(),
        26 => "DDR4".into(),
        27 => "LPDDR".into(),
        28 => "LPDDR2".into(),
        29 => "LPDDR3".into(),
        30 => "LPDDR4".into(),
        34 => "DDR5".into(),
        35 => "LPDDR5".into(),
        _ => String::new(),
    }
}

fn vendor_name_from_pci_id(vendor_id: u32) -> String {
    match vendor_id {
        0x10DE => "NVIDIA".into(),
        0x1002 => "AMD".into(),
        0x8086 => "Intel".into(),
        0x5143 => "Qualcomm".into(),
        0x1414 => "Microsoft".into(),
        _ => format!("0x{vendor_id:04X}"),
    }
}

fn guess_vendor_from_name(name: &str) -> String {
    let low = name.to_lowercase();
    if low.contains("nvidia") || low.contains("geforce") || low.contains("rtx") || low.contains("gtx") {
        "NVIDIA".into()
    } else if low.contains("amd") || low.contains("radeon") {
        "AMD".into()
    } else if low.contains("intel") || low.contains("uhd") || low.contains("iris") || low.contains("arc") {
        "Intel".into()
    } else {
        String::new()
    }
}

fn format_wmi_date(raw: &Option<String>) -> String {
    let s = clean_str(raw);
    if s.is_empty() {
        return String::new();
    }
    // Déjà au format YYYY-MM-DD
    if s.len() >= 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-' {
        return s[..10].to_string();
    }
    // Format WMI classique : YYYYMMDDHHMMSS.ffffff+000
    if s.len() >= 8 && s[..8].bytes().all(|b| b.is_ascii_digit()) {
        return format!("{}-{}-{}", &s[0..4], &s[4..6], &s[6..8]);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_smbios_memory_types() {
        assert_eq!(decode_smbios_memory_type(24), "DDR3");
        assert_eq!(decode_smbios_memory_type(26), "DDR4");
        assert_eq!(decode_smbios_memory_type(30), "LPDDR4");
        assert_eq!(decode_smbios_memory_type(34), "DDR5");
        assert_eq!(decode_smbios_memory_type(35), "LPDDR5");
        assert_eq!(decode_smbios_memory_type(0), "");
    }

    #[test]
    fn formats_wmi_and_iso_dates() {
        assert_eq!(
            format_wmi_date(&Some("20240512000000.000000+000".into())),
            "2024-05-12"
        );
        assert_eq!(format_wmi_date(&Some("2025-11-03".into())), "2025-11-03");
        assert_eq!(format_wmi_date(&None), "");
    }

    #[test]
    fn computes_accurate_cpu_percent_from_windows_system_times() {
        // kernel inclut idle : d_kernel=1000, d_idle=900, d_user=0 => 10% busy
        let pct = compute_cpu_percent_from_times((100, 200, 50), (1000, 1200, 50));
        assert!((pct - 10.0).abs() < 0.01);
        // 0% busy quand tout est idle
        let idle = compute_cpu_percent_from_times((0, 0, 0), (500, 500, 0));
        assert!((idle - 0.0).abs() < 0.01);
        // 25% busy : d_kernel=800 (dont 750 idle => 50 kernel busy) + d_user=200 => 250/1000
        let mixed = compute_cpu_percent_from_times((0, 0, 0), (750, 800, 200));
        assert!((mixed - 25.0).abs() < 0.01);
    }

    #[test]
    fn merges_dxgi_vram_with_cim_driver_metadata() {
        let dxgi = vec![DxgiGpu {
            name: "NVIDIA GeForce RTX 4080".into(),
            vendor_id: 0x10DE,
            dedicated_mb: 16376,
            shared_mb: 16384,
        }];
        let cim = vec![CimGpu {
            name: Some("NVIDIA GeForce RTX 4080".into()),
            driver_version: Some("32.0.15.6636".into()),
            driver_date: Some("2025-01-14".into()),
            video_processor: Some("NVIDIA GeForce RTX 4080".into()),
            width: Some(2560),
            height: Some(1440),
            refresh_hz: Some(165),
        }];

        let merged = merge_gpus(dxgi, cim);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].vendor, "NVIDIA");
        assert_eq!(merged[0].vram_dedicated_mb, 16376);
        assert_eq!(merged[0].driver_version, "32.0.15.6636");
        assert_eq!(merged[0].resolution, "2560×1440");
        assert_eq!(merged[0].refresh_hz, Some(165));
    }

    #[test]
    fn validates_diagnostic_hosts_strictly() {
        assert!(validate_diag_host("1.1.1.1").is_ok());
        assert!(validate_diag_host("github.com").is_ok());
        assert!(validate_diag_host("sub.domain-1.example.org").is_ok());
        assert!(validate_diag_host("2606:4700:4700::1111").is_ok());
        assert!(validate_diag_host("").is_err());
        assert!(validate_diag_host("-n 100").is_err());
        assert!(validate_diag_host("google.com && calc").is_err());
        assert!(validate_diag_host("host;rm -rf /").is_err());
    }
}

// ───────────────────── Diagnostics réseau à la demande ─────────────────────

#[derive(Clone, Debug, Serialize)]
pub struct DnsLookupResult {
    pub host: String,
    pub addresses: Vec<String>,
    pub elapsed_ms: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct TcpCheckResult {
    pub host: String,
    pub port: u16,
    pub reachable: bool,
    pub resolved_ip: Option<String>,
    pub latency_ms: u64,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct PingResult {
    pub host: String,
    pub reachable: bool,
    pub avg_ms: Option<u64>,
    pub summary: String,
}

fn validate_diag_host(raw: &str) -> ToolResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return Err(ToolError::InvalidInput("hôte invalide".into()));
    }
    if trimmed.starts_with('-') {
        return Err(ToolError::InvalidInput("hôte invalide".into()));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':'))
    {
        return Err(ToolError::InvalidInput(
            "caractères non autorisés dans l'hôte".into(),
        ));
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub async fn net_dns_lookup(host: String) -> ToolResult<DnsLookupResult> {
    let clean = validate_diag_host(&host)?;
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<DnsLookupResult> {
        use std::net::ToSocketAddrs;
        let t0 = std::time::Instant::now();
        let addrs_iter = (clean.as_str(), 80u16)
            .to_socket_addrs()
            .map_err(|e| ToolError::Message(format!("DNS: {e}")))?;
        let mut unique: Vec<String> = Vec::new();
        for sa in addrs_iter {
            let ip = sa.ip().to_string();
            if !unique.contains(&ip) {
                unique.push(ip);
            }
        }
        Ok(DnsLookupResult {
            host: clean,
            addresses: unique,
            elapsed_ms: t0.elapsed().as_millis() as u64,
        })
    })
    .await
    .map_err(|e| ToolError::Message(format!("dns join: {e}")))?
}

#[tauri::command]
pub async fn net_tcp_check(host: String, port: u16) -> ToolResult<TcpCheckResult> {
    let clean = validate_diag_host(&host)?;
    if port == 0 {
        return Err(ToolError::InvalidInput("port invalide (1–65535)".into()));
    }
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<TcpCheckResult> {
        use std::net::{TcpStream, ToSocketAddrs};
        use std::time::Duration;

        let t0 = std::time::Instant::now();
        let mut addrs = match (clean.as_str(), port).to_socket_addrs() {
            Ok(it) => it,
            Err(e) => {
                return Ok(TcpCheckResult {
                    host: clean,
                    port,
                    reachable: false,
                    resolved_ip: None,
                    latency_ms: t0.elapsed().as_millis() as u64,
                    error: Some(format!("DNS: {e}")),
                });
            }
        };
        let Some(first) = addrs.next() else {
            return Ok(TcpCheckResult {
                host: clean,
                port,
                reachable: false,
                resolved_ip: None,
                latency_ms: t0.elapsed().as_millis() as u64,
                error: Some("aucune adresse résolue".into()),
            });
        };

        let resolved_ip = Some(first.ip().to_string());
        match TcpStream::connect_timeout(&first, Duration::from_millis(2500)) {
            Ok(_) => Ok(TcpCheckResult {
                host: clean,
                port,
                reachable: true,
                resolved_ip,
                latency_ms: t0.elapsed().as_millis() as u64,
                error: None,
            }),
            Err(e) => Ok(TcpCheckResult {
                host: clean,
                port,
                reachable: false,
                resolved_ip,
                latency_ms: t0.elapsed().as_millis() as u64,
                error: Some(e.to_string()),
            }),
        }
    })
    .await
    .map_err(|e| ToolError::Message(format!("tcp join: {e}")))?
}

#[tauri::command]
pub async fn net_ping_host(host: String) -> ToolResult<PingResult> {
    let clean = validate_diag_host(&host)?;
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<PingResult> {
        let mut cmd = std::process::Command::new("ping");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
            cmd.args(["-n", "3", "-w", "1500", &clean]);
        }
        #[cfg(not(windows))]
        {
            cmd.args(["-c", "3", "-W", "2", &clean]);
        }
        let output = cmd
            .output()
            .map_err(|e| ToolError::Message(format!("ping: {e}")))?;
        let text = String::from_utf8_lossy(&output.stdout).to_string();
        let mut samples_ms: Vec<u64> = Vec::new();
        for token in text.split_whitespace() {
            let low = token.to_ascii_lowercase();
            let stripped = low
                .strip_prefix("temps=")
                .or_else(|| low.strip_prefix("temps<"))
                .or_else(|| low.strip_prefix("time="))
                .or_else(|| low.strip_prefix("time<"));
            if let Some(rest) = stripped {
                let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
                if let Ok(ms) = digits.parse::<u64>() {
                    samples_ms.push(ms);
                }
            }
        }
        let avg_ms = if samples_ms.is_empty() {
            None
        } else {
            Some(samples_ms.iter().sum::<u64>() / samples_ms.len() as u64)
        };
        let reachable = output.status.success() && !samples_ms.is_empty();
        let summary = if reachable {
            format!(
                "{}/3 paquets reçus · moy. {} ms",
                samples_ms.len().min(3),
                avg_ms.unwrap_or(0)
            )
        } else {
            "Hôte injoignable ou délai dépassé".into()
        };
        Ok(PingResult {
            host: clean,
            reachable,
            avg_ms,
            summary,
        })
    })
    .await
    .map_err(|e| ToolError::Message(format!("ping join: {e}")))?
}
