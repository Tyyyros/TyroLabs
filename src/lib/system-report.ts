import type { SystemHardwareReport, SystemLiveMetrics } from "../types";

export function formatUptime(totalSecs: number, lang: "fr" | "en"): string {
  const days = Math.floor(totalSecs / 86400);
  const hours = Math.floor((totalSecs % 86400) / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const dUnit = lang === "fr" ? "j" : "d";
  if (days > 0) return `${days}${dUnit} ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function formatCacheSize(kb: number): string {
  if (kb >= 1024) {
    const mb = kb / 1024;
    return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(1)} MB`;
  }
  return `${kb} KB`;
}

export function formatVram(mb: number): string {
  if (mb >= 1024) {
    const gb = mb / 1024;
    return gb >= 10 || Number.isInteger(gb) ? `${Math.round(gb)} GB` : `${gb.toFixed(1)} GB`;
  }
  return `${mb} MB`;
}

export function formatFreq(mhz: number): string {
  if (!mhz) return "—";
  if (mhz >= 1000) return `${(mhz / 1000).toFixed(2)} GHz`;
  return `${mhz} MHz`;
}

export function maskSerial(serial: string, reveal: boolean): string {
  const s = serial.trim();
  if (!s) return "—";
  if (reveal) return s;
  if (s.length <= 4) return "••••";
  return `${"•".repeat(Math.min(10, s.length - 3))}${s.slice(-3)}`;
}

export function formatRamHeadline(report: SystemHardwareReport): string {
  const parts: string[] = [`${Math.round(report.memory.total_gb)} GB`];
  if (report.memory.memory_type) parts.push(report.memory.memory_type);
  if (report.memory.max_configured_mts > 0) parts.push(`@ ${report.memory.max_configured_mts} MT/s`);
  if (report.memory.slots_total > 0) {
    parts.push(`(${report.memory.slots_used}/${report.memory.slots_total} slots)`);
  }
  return parts.join(" ");
}

export function buildSystemReportText(
  report: SystemHardwareReport,
  live: SystemLiveMetrics | null,
  publicIp: string | null,
  includeSerials: boolean,
): string {
  const lines: string[] = [];
  const push = (s = "") => lines.push(s);

  push(`=== TyroLabs Hardware & System Report (v${report.network_os.app_version}) ===`);
  push(`Host: ${report.network_os.hostname}`);
  push(`OS: ${report.network_os.os_name} (Kernel ${report.network_os.kernel_version || "?"})`);
  push(`Uptime: ${formatUptime(live?.uptime_secs ?? report.network_os.uptime_secs, "en")}`);
  push();

  push("[CPU]");
  push(`  Model: ${report.cpu.name}`);
  if (report.cpu.socket) push(`  Socket: ${report.cpu.socket}`);
  push(`  Cores / Threads: ${report.cpu.physical_cores}C / ${report.cpu.logical_threads}T (${report.cpu.architecture})`);
  push(`  Clock: Base ${formatFreq(report.cpu.base_clock_mhz)} | Max ${formatFreq(report.cpu.max_clock_mhz)}`);
  if (report.cpu.caches.length) {
    push(
      `  Caches: ${report.cpu.caches
        .map((c) => `${c.label} ${formatCacheSize(c.total_kb)}`)
        .join(", ")}`,
    );
  }
  if (report.cpu.instructions.length) {
    push(`  Instructions: ${report.cpu.instructions.join(", ")}`);
  }
  push();

  push("[Motherboard & BIOS]");
  push(`  Board: ${[report.motherboard.manufacturer, report.motherboard.product].filter(Boolean).join(" ") || "—"}`);
  if (report.motherboard.version) push(`  Revision: ${report.motherboard.version}`);
  if (includeSerials && report.motherboard.serial) push(`  Serial: ${report.motherboard.serial}`);
  push(`  BIOS: ${[report.motherboard.bios_vendor, report.motherboard.bios_version, report.motherboard.bios_date].filter(Boolean).join(" • ") || "—"}`);
  push(
    `  Boot: ${report.motherboard.boot_mode || "—"} | Secure Boot: ${
      report.motherboard.secure_boot === null
        ? "Unknown"
        : report.motherboard.secure_boot
          ? "Enabled"
          : "Disabled"
    }`,
  );
  push();

  push("[Memory]");
  push(`  Summary: ${formatRamHeadline(report)}`);
  for (const m of report.memory.modules) {
    const speed = m.configured_mts || m.speed_mts;
    const volt = m.voltage_mv ? ` | ${m.voltage_mv} mV` : "";
    const sn = includeSerials && m.serial ? ` | SN: ${m.serial}` : "";
    push(
      `  - ${m.slot || m.bank || "DIMM"}: ${Math.round(m.capacity_gb)} GB ${m.memory_type} @ ${speed} MT/s | ${m.manufacturer} ${m.part_number}${volt}${sn}`,
    );
  }
  push();

  push("[GPU & Displays]");
  for (const g of report.gpus) {
    const vram = g.vram_dedicated_mb > 0 ? ` | VRAM ${formatVram(g.vram_dedicated_mb)}` : "";
    const drv = g.driver_version ? ` | Driver ${g.driver_version}` : "";
    push(`  - ${g.name}${vram}${drv}`);
  }
  for (const mon of report.monitors) {
    push(
      `  - Display #${mon.index}${mon.is_primary ? " (Primary)" : ""}: ${mon.width}x${mon.height} @ ${Math.round(mon.refresh_hz)} Hz (Scale ${Math.round(mon.scale_factor * 100)}%)`,
    );
  }
  push();

  push("[Storage]");
  for (const d of report.storage.physical_disks) {
    const health = d.health ? ` | ${d.health}` : "";
    const temp = d.temperature_c !== null ? ` | ${d.temperature_c}°C` : "";
    const wear = d.wear_pct !== null ? ` | Wear ${d.wear_pct}%` : "";
    push(`  - ${d.model} (${d.bus_type} ${d.media_type}) — ${d.size_gb.toFixed(0)} GB${health}${temp}${wear}`);
  }
  for (const p of report.storage.partitions) {
    push(
      `  - ${p.mount} ${p.volume_name ? `(${p.volume_name})` : ""} [${p.file_system}]: ${p.free_gb.toFixed(1)} GB free / ${p.total_gb.toFixed(1)} GB`,
    );
  }
  push();

  push("[Network]");
  if (report.network_os.local_ips.length) push(`  Local IP: ${report.network_os.local_ips.join(", ")}`);
  if (publicIp) push(`  Public IP: ${publicIp}`);
  if (report.network_os.dns_servers.length) push(`  DNS: ${report.network_os.dns_servers.join(", ")}`);
  for (const a of report.network_os.adapters) {
    push(`  - ${a.name}: ${a.description} (${a.link_speed}) [${a.mac}]`);
  }

  return lines.join("\n");
}

export function buildSystemReportMarkdown(
  report: SystemHardwareReport,
  live: SystemLiveMetrics | null,
  publicIp: string | null,
  includeSerials: boolean,
): string {
  const lines: string[] = [];
  const push = (s = "") => lines.push(s);

  push(`# TyroLabs Hardware Report — \`${report.network_os.hostname}\``);
  push();
  push(`- **OS**: ${report.network_os.os_name}`);
  push(`- **CPU**: ${report.cpu.name} (${report.cpu.physical_cores}C / ${report.cpu.logical_threads}T)`);
  push(
    `- **Motherboard**: ${[report.motherboard.manufacturer, report.motherboard.product].filter(Boolean).join(" ") || "—"} (BIOS ${report.motherboard.bios_version || "—"})`,
  );
  push(`- **Memory**: ${formatRamHeadline(report)}`);
  push(
    `- **GPU**: ${
      report.gpus
        .map((g) => `${g.name}${g.vram_dedicated_mb > 0 ? ` (${formatVram(g.vram_dedicated_mb)})` : ""}`)
        .join(", ") || "—"
    }`,
  );
  push(`- **Uptime**: ${formatUptime(live?.uptime_secs ?? report.network_os.uptime_secs, "en")}`);
  push();

  if (report.memory.modules.length > 0) {
    push(`## Memory Modules (${report.memory.slots_used}/${report.memory.slots_total})`);
    push("| Slot | Capacity | Type | Speed | Manufacturer | Part Number | Voltage |");
    push("|---|---|---|---|---|---|---|");
    for (const m of report.memory.modules) {
      push(
        `| ${m.slot || m.bank || "—"} | ${Math.round(m.capacity_gb)} GB | ${m.memory_type || "—"} | ${m.configured_mts || m.speed_mts || "—"} MT/s | ${m.manufacturer || "—"} | ${m.part_number || "—"} | ${m.voltage_mv ? `${m.voltage_mv} mV` : "—"} |`,
      );
    }
    push();
  }

  if (report.storage.physical_disks.length > 0) {
    push("## Storage");
    push("| Drive | Bus | Type | Size | Health | Firmware | Temp |");
    push("|---|---|---|---|---|---|---|");
    for (const d of report.storage.physical_disks) {
      push(
        `| ${d.model} | ${d.bus_type || "—"} | ${d.media_type || "—"} | ${d.size_gb.toFixed(0)} GB | ${d.health || "—"} | ${d.firmware || "—"} | ${d.temperature_c !== null ? `${d.temperature_c}°C` : "—"} |`,
      );
    }
    push();
  }

  push("## Network");
  push(`- **Local IP**: ${report.network_os.local_ips.join(", ") || "—"}`);
  if (publicIp) push(`- **Public IP**: ${publicIp}`);
  push(`- **DNS**: ${report.network_os.dns_servers.join(", ") || "—"}`);
  if (includeSerials && report.motherboard.serial) {
    push(`- **Board Serial**: \`${report.motherboard.serial}\``);
  }

  return lines.join("\n");
}
