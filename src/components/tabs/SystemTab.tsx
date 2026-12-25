import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { copyTextSilently } from "../../lib/clipboard-store";
import { C, hexToRgba } from "../../lib/colors";
import { useI18n } from "../../lib/i18n";
import type { StringKey } from "../../lib/strings";
import {
  buildSystemReportMarkdown,
  buildSystemReportText,
  formatCacheSize,
  formatFreq,
  formatRamHeadline,
  formatUptime,
  formatVram,
  maskSerial,
} from "../../lib/system-report";
import { useTheme } from "../../lib/theme";
import type {
  GpuLiveSensor,
  SystemHardwareReport,
  SystemLiveMetrics,
} from "../../types";
import { Ic, type IcProps } from "../icons";

type SectionId =
  | "summary"
  | "cpu"
  | "motherboard"
  | "memory"
  | "gpu"
  | "storage"
  | "network";

type PublicIpStatus = "loading" | "ok" | "error";

interface SystemTabProps {
  active: boolean;
  fire: (msg: string) => void;
}

const SECTIONS: Array<{
  id: SectionId;
  Icon: ComponentType<IcProps>;
  labelKey: StringKey;
}> = [
  { id: "summary", Icon: Ic.Activity, labelKey: "sys.nav.summary" },
  { id: "cpu", Icon: Ic.Cpu, labelKey: "sys.nav.cpu" },
  { id: "motherboard", Icon: Ic.CircuitBoard, labelKey: "sys.nav.motherboard" },
  { id: "memory", Icon: Ic.Memory, labelKey: "sys.nav.memory" },
  { id: "gpu", Icon: Ic.Monitor, labelKey: "sys.nav.gpu" },
  { id: "storage", Icon: Ic.HardDrive, labelKey: "sys.nav.storage" },
  { id: "network", Icon: Ic.Wifi, labelKey: "sys.nav.network" },
];

const MAX_HISTORY_SAMPLES = 30;
const LIVE_POLL_MS = 1500;

function loadColor(pct: number, accent: string): string {
  if (pct >= 90) return "#EF4444";
  if (pct >= 72) return "#F59E0B";
  return accent;
}

function tempColor(c: number, accent: string): string {
  if (c >= 82) return "#EF4444";
  if (c >= 68) return "#F59E0B";
  return accent;
}

export function SystemTab({ active, fire }: SystemTabProps) {
  const theme = useTheme();
  const { t, lang } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(false);
  const [section, setSection] = useState<SectionId>("summary");
  const [report, setReport] = useState<SystemHardwareReport | null>(null);
  const [live, setLive] = useState<SystemLiveMetrics | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [revealSerials, setRevealSerials] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [publicIp, setPublicIp] = useState<{ status: PublicIpStatus; value?: string }>({
    status: "loading",
  });
  const [windowFocused, setWindowFocused] = useState(() =>
    typeof document !== "undefined" ? document.hasFocus() : true,
  );
  const copyTimerRef = useRef<number | null>(null);

  // Adaptation layout OCCT (rail latéral vs barre horizontale sur fenêtres étroites)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 800;
      setCompact(w < 640);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Suivi focus/visibilité pour 0 % CPU dès qu'on quitte l'onglet ou la fenêtre
  useEffect(() => {
    const onFocus = () => setWindowFocused(true);
    const onBlur = () => setWindowFocused(false);
    const onVis = () => setWindowFocused(!document.hidden && document.hasFocus());
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const loadStaticReport = useCallback((forceRefresh: boolean) => {
    setLoading(true);
    setPublicIp({ status: "loading" });
    Promise.all([
      invoke<SystemHardwareReport>("get_system_hardware_report", {
        forceRefresh,
      })
        .then(setReport)
        .catch((e) => console.error("[get_system_hardware_report] failed:", e)),
      invoke<string>("get_public_ip")
        .then((value) => setPublicIp({ status: "ok", value }))
        .catch(() => setPublicIp({ status: "error" })),
    ]).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadStaticReport(false);
  }, [loadStaticReport]);

  // Polling télémétrie live léger (1,5 s) strictement actif quand onglet visible & fenêtre focus
  useEffect(() => {
    if (!active || !windowFocused) return;
    let alive = true;
    let inFlight = false;

    const poll = () => {
      if (inFlight || !alive) return;
      inFlight = true;
      invoke<SystemLiveMetrics>("get_system_live_metrics")
        .then((m) => {
          if (!alive) return;
          setLive(m);
          setCpuHistory((prev) => [...prev.slice(-(MAX_HISTORY_SAMPLES - 1)), m.cpu_total_percent]);
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false;
        });
    };

    poll();
    const timer = window.setInterval(poll, LIVE_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [active, windowFocused]);

  // Ferme le menu Export sur clic extérieur
  useEffect(() => {
    if (!exportOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target && target.closest("[data-sys-export]")) return;
      setExportOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [exportOpen]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopyField = useCallback((key: string, value: string) => {
    if (!value || value === "—") return;
    copyTextSilently(value)
      .then(() => {
        setCopiedKey(key);
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(
          () => setCopiedKey((cur) => (cur === key ? null : cur)),
          1200,
        );
      })
      .catch((e) => console.error("[copyTextSilently] failed:", e));
  }, []);

  const handleExportText = () => {
    setExportOpen(false);
    if (!report) return;
    const txt = buildSystemReportText(
      report,
      live,
      publicIp.status === "ok" ? publicIp.value ?? null : null,
      revealSerials,
    );
    copyTextSilently(txt)
      .then(() => fire(t("sys.export.copiedText")))
      .catch(() => fire(t("toast.copy.failed")));
  };

  const handleExportMarkdown = () => {
    setExportOpen(false);
    if (!report) return;
    const md = buildSystemReportMarkdown(
      report,
      live,
      publicIp.status === "ok" ? publicIp.value ?? null : null,
      revealSerials,
    );
    copyTextSilently(md)
      .then(() => fire(t("sys.export.copiedMd")))
      .catch(() => fire(t("toast.copy.failed")));
  };

  const handleExportJson = () => {
    setExportOpen(false);
    if (!report) return;
    // Masque les numéros de série dans le JSON exporté si le mode confidentiel est actif
    const sanitized: SystemHardwareReport = revealSerials
      ? report
      : {
          ...report,
          motherboard: {
            ...report.motherboard,
            serial: report.motherboard.serial ? maskSerial(report.motherboard.serial, false) : "",
            bios_serial: report.motherboard.bios_serial
              ? maskSerial(report.motherboard.bios_serial, false)
              : "",
          },
          memory: {
            ...report.memory,
            modules: report.memory.modules.map((m) => ({
              ...m,
              serial: m.serial ? maskSerial(m.serial, false) : "",
            })),
          },
          storage: {
            ...report.storage,
            physical_disks: report.storage.physical_disks.map((d) => ({
              ...d,
              serial: d.serial ? maskSerial(d.serial, false) : "",
            })),
          },
        };
    const payload = JSON.stringify(
      {
        report: sanitized,
        live_snapshot: live,
        public_ip: publicIp.status === "ok" ? publicIp.value : null,
      },
      null,
      2,
    );
    invoke<boolean>("export_system_report_json", { content: payload })
      .then((saved) => {
        if (saved) fire(t("sys.export.savedJson"));
      })
      .catch((e) => {
        console.error("[export_system_report_json] failed:", e);
        fire(t("sys.export.failed"));
      });
  };

  const primaryGpuSensor = live?.gpu_sensors[0] ?? null;

  const navBadge = useMemo<Partial<Record<SectionId, string>>>(() => {
    const out: Partial<Record<SectionId, string>> = {};
    if (live) {
      out.cpu = `${Math.round(live.cpu_total_percent)}%`;
      out.memory = `${Math.round(live.ram_percent)}%`;
      if (primaryGpuSensor?.temperature_c != null) {
        out.gpu = `${primaryGpuSensor.temperature_c}°C`;
      }
    }
    return out;
  }, [live, primaryGpuSensor]);

  return (
    <div
      ref={containerRef}
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      {/* En-tête supérieur OCCT */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "8px 12px",
          borderBottom: `1px solid ${C.border}`,
          background: C.surface1,
          flexShrink: 0,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <Ic.Cpu width={16} height={16} style={{ color: theme.accent, flexShrink: 0 }} strokeWidth={2} />
          <span
            style={{
              fontSize: 13.5,
              fontWeight: 600,
              color: C.t1,
              whiteSpace: "nowrap",
            }}
          >
            {t("sys.title")}
          </span>
          {report?.network_os.hostname && (
            <span
              style={{
                fontFamily: theme.fontMono,
                fontSize: 10.5,
                color: C.t3,
                padding: "2px 6px",
                borderRadius: 5,
                background: C.surface2,
                border: `1px solid ${C.borderDim}`,
                whiteSpace: "nowrap",
              }}
            >
              {report.network_os.hostname}
            </span>
          )}
          <span
            title={t("sys.live.badge")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              fontFamily: theme.fontMono,
              fontSize: 9.5,
              fontWeight: 600,
              letterSpacing: "0.04em",
              color: active && windowFocused ? "#10B981" : C.t3,
              padding: "2px 6px",
              borderRadius: 99,
              background: active && windowFocused ? "rgba(16,185,129,0.12)" : C.surface2,
              border: `1px solid ${active && windowFocused ? "rgba(16,185,129,0.35)" : C.borderDim}`,
            }}
          >
            <span
              style={{
                width: 5,
                height: 5,
                borderRadius: "50%",
                background: active && windowFocused ? "#10B981" : C.t3,
              }}
            />
            LIVE
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {/* Masquer / Révéler les numéros de série */}
          <HeaderBtn
            active={revealSerials}
            title={revealSerials ? t("sys.serials.hide") : t("sys.serials.show")}
            onClick={() => setRevealSerials((v) => !v)}
          >
            {revealSerials ? (
              <Ic.Eye width={13} height={13} strokeWidth={2} />
            ) : (
              <Ic.EyeOff width={13} height={13} strokeWidth={2} />
            )}
            {!compact && <span>{revealSerials ? t("sys.serials.shown") : t("sys.serials.masked")}</span>}
          </HeaderBtn>

          {/* Menu Exporter */}
          <div style={{ position: "relative" }} data-sys-export="">
            <HeaderBtn
              active={exportOpen}
              title={t("sys.export.title")}
              onClick={() => setExportOpen((v) => !v)}
              disabled={!report}
            >
              <Ic.Download width={13} height={13} strokeWidth={2} />
              <span>{t("sys.export.btn")}</span>
              <Ic.ChevD width={11} height={11} strokeWidth={2.2} />
            </HeaderBtn>

            {exportOpen && (
              <div
                style={{
                  position: "absolute",
                  right: 0,
                  top: "calc(100% + 4px)",
                  width: 196,
                  background: C.surface3,
                  border: `1px solid ${C.border}`,
                  borderRadius: 9,
                  padding: 4,
                  zIndex: 500,
                  boxShadow: C.shadowElevated,
                  backdropFilter: "blur(12px)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 1,
                }}
              >
                <DropdownRow label={t("sys.export.text")} onClick={handleExportText} />
                <DropdownRow label={t("sys.export.markdown")} onClick={handleExportMarkdown} />
                <div style={{ height: 1, background: C.borderDim, margin: "3px 6px" }} />
                <DropdownRow label={t("sys.export.json")} onClick={handleExportJson} />
              </div>
            )}
          </div>

          {/* Refresh matériel complet */}
          <HeaderBtn
            title={t("sys.refresh")}
            onClick={() => loadStaticReport(true)}
            disabled={loading}
          >
            <Ic.RefreshCw
              width={13}
              height={13}
              strokeWidth={2}
              style={{ animation: loading ? "spin 0.8s linear infinite" : undefined }}
            />
          </HeaderBtn>
        </div>
      </div>

      {/* Corps principal : Sous-navigation OCCT + Panneau actif */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          display: "flex",
          flexDirection: compact ? "column" : "row",
          overflow: "hidden",
        }}
      >
        {/* Sous-navigation */}
        <nav
          style={
            compact
              ? {
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  padding: "6px 10px",
                  borderBottom: `1px solid ${C.border}`,
                  background: C.surface1,
                  overflowX: "auto",
                  flexShrink: 0,
                  scrollbarWidth: "none",
                }
              : {
                  width: 152,
                  flexShrink: 0,
                  borderRight: `1px solid ${C.border}`,
                  background: C.surface1,
                  padding: "8px 6px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                  overflowY: "auto",
                }
          }
        >
          {SECTIONS.map((item) => {
            const isActive = section === item.id;
            const badge = navBadge[item.id];
            const Icon = item.Icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 7,
                  padding: compact ? "5px 9px" : "7px 9px",
                  borderRadius: 7,
                  border: `1px solid ${isActive ? hexToRgba(theme.accent, 0.5) : "transparent"}`,
                  background: isActive ? hexToRgba(theme.accent, 0.14) : "transparent",
                  color: isActive ? theme.accent : C.t2,
                  fontSize: 11.5,
                  fontWeight: isActive ? 600 : 500,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  textAlign: "left",
                  transition: "all 0.12s ease",
                }}
              >
                <Icon width={14} height={14} strokeWidth={theme.iconStroke} style={{ flexShrink: 0 }} />
                <span style={{ flex: compact ? undefined : 1, overflow: "hidden", textOverflow: "ellipsis" }}>
                  {t(item.labelKey)}
                </span>
                {badge && (
                  <span
                    style={{
                      fontFamily: theme.fontMono,
                      fontSize: 9.5,
                      color: isActive ? theme.accent : C.t3,
                      padding: "1px 4px",
                      borderRadius: 4,
                      background: isActive ? hexToRgba(theme.accent, 0.16) : C.surface2,
                    }}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Contenu détaillé de la section active */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            overflowY: "auto",
            padding: "12px 14px 18px",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          {!report ? (
            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                color: C.t3,
                padding: 32,
                fontSize: 12,
              }}
            >
              <Ic.RefreshCw
                width={20}
                height={20}
                style={{ color: theme.accent, animation: "spin 0.9s linear infinite" }}
              />
              <span>{t("sys.loading")}</span>
            </div>
          ) : (
            <>
              {section === "summary" && (
                <SummarySection
                  report={report}
                  live={live}
                  cpuHistory={cpuHistory}
                  publicIp={publicIp}
                  onNavigate={setSection}
                  lang={lang}
                />
              )}
              {section === "cpu" && (
                <CpuSection
                  report={report}
                  live={live}
                  cpuHistory={cpuHistory}
                  copiedKey={copiedKey}
                  onCopy={handleCopyField}
                />
              )}
              {section === "motherboard" && (
                <MotherboardSection
                  report={report}
                  revealSerials={revealSerials}
                  copiedKey={copiedKey}
                  onCopy={handleCopyField}
                />
              )}
              {section === "memory" && (
                <MemorySection
                  report={report}
                  live={live}
                  revealSerials={revealSerials}
                  copiedKey={copiedKey}
                  onCopy={handleCopyField}
                />
              )}
              {section === "gpu" && (
                <GpuSection
                  report={report}
                  live={live}
                  copiedKey={copiedKey}
                  onCopy={handleCopyField}
                />
              )}
              {section === "storage" && (
                <StorageSection
                  report={report}
                  revealSerials={revealSerials}
                  copiedKey={copiedKey}
                  onCopy={handleCopyField}
                />
              )}
              {section === "network" && (
                <NetworkSection
                  report={report}
                  live={live}
                  publicIp={publicIp}
                  copiedKey={copiedKey}
                  onCopy={handleCopyField}
                  lang={lang}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────── Section 1 : Summary ─────────────────────────

function SummarySection({
  report,
  live,
  cpuHistory,
  publicIp,
  onNavigate,
  lang,
}: {
  report: SystemHardwareReport;
  live: SystemLiveMetrics | null;
  cpuHistory: number[];
  publicIp: { status: PublicIpStatus; value?: string };
  onNavigate: (s: SectionId) => void;
  lang: "fr" | "en";
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const cpuPct = live?.cpu_total_percent ?? 0;
  const ramPct = live?.ram_percent ?? 0;
  const primaryGpu = report.gpus[0];
  const primarySensor = live?.gpu_sensors[0];
  const totalStorageGb = report.storage.partitions.reduce((acc, p) => acc + p.total_gb, 0);
  const freeStorageGb = report.storage.partitions.reduce((acc, p) => acc + p.free_gb, 0);
  const boardName =
    [report.motherboard.manufacturer, report.motherboard.product].filter(Boolean).join(" ") || "—";

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(225px, 1fr))",
        gap: 10,
      }}
    >
      <SummaryCard
        icon={<Ic.Cpu width={15} height={15} />}
        title={t("sys.nav.cpu")}
        headline={report.cpu.name}
        sub={`${report.cpu.physical_cores}C / ${report.cpu.logical_threads}T • ${formatFreq(live?.cpu_freq_mhz || report.cpu.max_clock_mhz)}`}
        metric={live ? `${Math.round(cpuPct)}%` : undefined}
        metricColor={loadColor(cpuPct, theme.accent)}
        onClick={() => onNavigate("cpu")}
      >
        <Sparkline samples={cpuHistory} color={loadColor(cpuPct, theme.accent)} height={34} />
      </SummaryCard>

      <SummaryCard
        icon={<Ic.Memory width={15} height={15} />}
        title={t("sys.nav.memory")}
        headline={formatRamHeadline(report)}
        sub={
          live
            ? `${live.ram_used_gb.toFixed(1)} / ${live.ram_total_gb.toFixed(1)} GB`
            : `${report.memory.total_gb.toFixed(1)} GB`
        }
        metric={live ? `${Math.round(ramPct)}%` : undefined}
        metricColor={loadColor(ramPct, theme.accent)}
        onClick={() => onNavigate("memory")}
      >
        <ProgressBar pct={ramPct} color={loadColor(ramPct, theme.accent)} />
      </SummaryCard>

      <SummaryCard
        icon={<Ic.Monitor width={15} height={15} />}
        title={t("sys.nav.gpu")}
        headline={primaryGpu?.name ?? "—"}
        sub={
          primaryGpu
            ? [
                primaryGpu.vram_dedicated_mb > 0 ? formatVram(primaryGpu.vram_dedicated_mb) : null,
                primaryGpu.driver_version ? `v${primaryGpu.driver_version}` : null,
              ]
                .filter(Boolean)
                .join(" • ") || "—"
            : "—"
        }
        metric={
          primarySensor?.temperature_c != null
            ? `${primarySensor.temperature_c}°C`
            : primarySensor?.util_gpu_pct != null
              ? `${primarySensor.util_gpu_pct}%`
              : undefined
        }
        metricColor={
          primarySensor?.temperature_c != null
            ? tempColor(primarySensor.temperature_c, theme.accent)
            : theme.accent
        }
        onClick={() => onNavigate("gpu")}
      >
        {primarySensor?.util_gpu_pct != null ? (
          <ProgressBar
            pct={primarySensor.util_gpu_pct}
            color={loadColor(primarySensor.util_gpu_pct, theme.accent)}
          />
        ) : (
          <div style={{ fontSize: 10.5, color: C.t3, fontFamily: theme.fontMono }}>
            {report.monitors.length > 0
              ? `${report.monitors.length} ${t("sys.gpu.displays").toLowerCase()}`
              : "—"}
          </div>
        )}
      </SummaryCard>

      <SummaryCard
        icon={<Ic.CircuitBoard width={15} height={15} />}
        title={t("sys.nav.motherboard")}
        headline={boardName}
        sub={`BIOS ${report.motherboard.bios_version || "—"} ${report.motherboard.bios_date ? `(${report.motherboard.bios_date})` : ""}`}
        metric={report.motherboard.boot_mode || undefined}
        metricColor={theme.accent}
        onClick={() => onNavigate("motherboard")}
      >
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Pill
            text={
              report.motherboard.secure_boot === true
                ? `Secure Boot: ${t("sys.enabled")}`
                : report.motherboard.secure_boot === false
                  ? `Secure Boot: ${t("sys.disabled")}`
                  : "Secure Boot: ?"
            }
            accent={report.motherboard.secure_boot === true}
          />
        </div>
      </SummaryCard>

      <SummaryCard
        icon={<Ic.HardDrive width={15} height={15} />}
        title={t("sys.nav.storage")}
        headline={`${report.storage.physical_disks.length} ${t("sys.storage.drives").toLowerCase()} • ${report.storage.partitions.length} ${t("sys.storage.volumes").toLowerCase()}`}
        sub={`${freeStorageGb.toFixed(0)} GB ${t("sys.storage.free")} / ${totalStorageGb.toFixed(0)} GB`}
        metric={
          totalStorageGb > 0
            ? `${Math.round(((totalStorageGb - freeStorageGb) / totalStorageGb) * 100)}%`
            : undefined
        }
        metricColor={theme.accent}
        onClick={() => onNavigate("storage")}
      >
        <ProgressBar
          pct={totalStorageGb > 0 ? ((totalStorageGb - freeStorageGb) / totalStorageGb) * 100 : 0}
          color={theme.accent}
        />
      </SummaryCard>

      <SummaryCard
        icon={<Ic.Wifi width={15} height={15} />}
        title={t("sys.nav.network")}
        headline={report.network_os.os_name}
        sub={`${report.network_os.local_ips[0] ?? "—"} • ${
          publicIp.status === "ok"
            ? publicIp.value
            : publicIp.status === "loading"
              ? t("sys.public_ip.loading")
              : t("sys.public_ip.unavailable")
        }`}
        metric={formatUptime(live?.uptime_secs ?? report.network_os.uptime_secs, lang)}
        metricColor={C.t2}
        onClick={() => onNavigate("network")}
      >
        <div style={{ fontSize: 10.5, color: C.t3, fontFamily: theme.fontMono }}>
          {report.network_os.adapters[0]
            ? `${report.network_os.adapters[0].name} • ${report.network_os.adapters[0].link_speed}`
            : `TyroLabs v${report.network_os.app_version}`}
        </div>
      </SummaryCard>
    </div>
  );
}

// ─────────────────────────────── Section 2 : CPU ─────────────────────────────

function CpuSection({
  report,
  live,
  cpuHistory,
  copiedKey,
  onCopy,
}: {
  report: SystemHardwareReport;
  live: SystemLiveMetrics | null;
  cpuHistory: number[];
  copiedKey: string | null;
  onCopy: (k: string, v: string) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const { cpu } = report;
  const totalPct = live?.cpu_total_percent ?? 0;

  return (
    <>
      <Card title={t("sys.cpu.specs")}>
        <FieldRow label={t("sys.cpu.model")} value={cpu.name} copyKey="cpu.name" copiedKey={copiedKey} onCopy={onCopy} />
        {cpu.manufacturer && (
          <FieldRow label={t("sys.cpu.vendor")} value={cpu.manufacturer} copyKey="cpu.vendor" copiedKey={copiedKey} onCopy={onCopy} />
        )}
        {cpu.socket && (
          <FieldRow label={t("sys.cpu.socket")} value={cpu.socket} copyKey="cpu.socket" copiedKey={copiedKey} onCopy={onCopy} />
        )}
        <FieldRow
          label={t("sys.cpu.topology")}
          value={`${cpu.physical_cores} ${t("sys.cpu.cores")} / ${cpu.logical_threads} ${t("sys.cpu.threads")} (${cpu.architecture})`}
          copyKey="cpu.topo"
          copiedKey={copiedKey}
          onCopy={onCopy}
        />
        <FieldRow
          label={t("sys.cpu.clocks")}
          value={`${t("sys.cpu.base")} ${formatFreq(cpu.base_clock_mhz)} • ${t("sys.cpu.max")} ${formatFreq(cpu.max_clock_mhz)}${live?.cpu_freq_mhz ? ` • Live ${formatFreq(live.cpu_freq_mhz)}` : ""}`}
          copyKey="cpu.clocks"
          copiedKey={copiedKey}
          onCopy={onCopy}
        />
      </Card>

      {/* Charge globale + Sparkline + Grille par cœur */}
      <Card
        title={t("sys.cpu.liveLoad")}
        right={
          <span
            style={{
              fontFamily: theme.fontMono,
              fontSize: 13,
              fontWeight: 700,
              color: loadColor(totalPct, theme.accent),
            }}
          >
            {live ? `${totalPct.toFixed(1)}%` : "…"}
          </span>
        }
      >
        <Sparkline samples={cpuHistory} color={loadColor(totalPct, theme.accent)} height={46} />
        {live && live.cpu_per_core_percent.length > 0 && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))",
              gap: 6,
              marginTop: 10,
            }}
          >
            {live.cpu_per_core_percent.map((pct, idx) => {
              const col = loadColor(pct, theme.accent);
              return (
                <div
                  key={idx}
                  style={{
                    padding: "5px 7px",
                    borderRadius: 6,
                    background: C.surface1,
                    border: `1px solid ${C.borderDim}`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontFamily: theme.fontMono,
                      fontSize: 10,
                    }}
                  >
                    <span style={{ color: C.t3 }}>#{idx}</span>
                    <span style={{ color: col, fontWeight: 600 }}>{Math.round(pct)}%</span>
                  </div>
                  <ProgressBar pct={pct} color={col} height={4} />
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Caches L1/L2/L3 */}
      {cpu.caches.length > 0 && (
        <Card title={t("sys.cpu.caches")}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))",
              gap: 8,
            }}
          >
            {cpu.caches.map((c) => (
              <div
                key={c.label}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: C.surface1,
                  border: `1px solid ${C.borderDim}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                }}
              >
                <span style={{ fontSize: 10, fontFamily: theme.fontMono, color: C.t3, textTransform: "uppercase" }}>
                  {c.label}
                </span>
                <span style={{ fontSize: 14, fontFamily: theme.fontMono, fontWeight: 700, color: C.t1 }}>
                  {formatCacheSize(c.total_kb)}
                </span>
                {c.instances > 1 && (
                  <span style={{ fontSize: 10, fontFamily: theme.fontMono, color: C.t3 }}>
                    {c.instances} × {formatCacheSize(c.per_instance_kb)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Jeux d'instructions */}
      {cpu.instructions.length > 0 && (
        <Card title={t("sys.cpu.instructions")}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {cpu.instructions.map((flag) => (
              <Pill key={flag} text={flag} accent />
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

// ───────────────────────── Section 3 : Motherboard & BIOS ────────────────────

function MotherboardSection({
  report,
  revealSerials,
  copiedKey,
  onCopy,
}: {
  report: SystemHardwareReport;
  revealSerials: boolean;
  copiedKey: string | null;
  onCopy: (k: string, v: string) => void;
}) {
  const { t } = useI18n();
  const mb = report.motherboard;

  return (
    <>
      <Card title={t("sys.mb.board")}>
        <FieldRow label={t("sys.mb.manufacturer")} value={mb.manufacturer || "—"} copyKey="mb.mfg" copiedKey={copiedKey} onCopy={onCopy} />
        <FieldRow label={t("sys.mb.product")} value={mb.product || "—"} copyKey="mb.prod" copiedKey={copiedKey} onCopy={onCopy} />
        <FieldRow label={t("sys.mb.version")} value={mb.version || "—"} copyKey="mb.ver" copiedKey={copiedKey} onCopy={onCopy} />
        {(mb.system_manufacturer || mb.system_model) && (
          <FieldRow
            label={t("sys.mb.system")}
            value={[mb.system_manufacturer, mb.system_model].filter(Boolean).join(" ")}
            copyKey="mb.sys"
            copiedKey={copiedKey}
            onCopy={onCopy}
          />
        )}
        <FieldRow
          label={t("sys.serial")}
          value={maskSerial(mb.serial, revealSerials)}
          copyKey="mb.serial"
          copiedKey={copiedKey}
          onCopy={(k) => onCopy(k, revealSerials ? mb.serial : "")}
          disableCopy={!revealSerials || !mb.serial}
        />
      </Card>

      <Card title={t("sys.mb.bios")}>
        <FieldRow label={t("sys.mb.biosVendor")} value={mb.bios_vendor || "—"} copyKey="bios.mfg" copiedKey={copiedKey} onCopy={onCopy} />
        <FieldRow label={t("sys.mb.biosVersion")} value={mb.bios_version || "—"} copyKey="bios.ver" copiedKey={copiedKey} onCopy={onCopy} />
        <FieldRow label={t("sys.mb.biosDate")} value={mb.bios_date || "—"} copyKey="bios.date" copiedKey={copiedKey} onCopy={onCopy} />
        <FieldRow label={t("sys.mb.bootMode")} value={mb.boot_mode || "—"} copyKey="bios.boot" copiedKey={copiedKey} onCopy={onCopy} />
        <FieldRow
          label="Secure Boot"
          value={
            mb.secure_boot === null
              ? t("common.unknown")
              : mb.secure_boot
                ? t("sys.enabled")
                : t("sys.disabled")
          }
          copyKey="bios.sb"
          copiedKey={copiedKey}
          onCopy={onCopy}
        />
        <FieldRow
          label={t("sys.serial")}
          value={maskSerial(mb.bios_serial, revealSerials)}
          copyKey="bios.serial"
          copiedKey={copiedKey}
          onCopy={(k) => onCopy(k, revealSerials ? mb.bios_serial : "")}
          disableCopy={!revealSerials || !mb.bios_serial}
        />
      </Card>
    </>
  );
}

// ───────────────────────────── Section 4 : Memory ────────────────────────────

function MemorySection({
  report,
  live,
  revealSerials,
  copiedKey,
  onCopy,
}: {
  report: SystemHardwareReport;
  live: SystemLiveMetrics | null;
  revealSerials: boolean;
  copiedKey: string | null;
  onCopy: (k: string, v: string) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const { memory } = report;
  const ramPct = live?.ram_percent ?? 0;
  const swapPct =
    live && live.swap_total_gb > 0 ? (live.swap_used_gb / live.swap_total_gb) * 100 : 0;

  return (
    <>
      <Card
        title={t("sys.mem.overview")}
        right={
          <span style={{ fontFamily: theme.fontMono, fontSize: 11, color: theme.accent, fontWeight: 600 }}>
            {formatRamHeadline(report)}
          </span>
        }
      >
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, fontFamily: theme.fontMono }}>
              <span style={{ color: C.t2 }}>RAM</span>
              <span style={{ color: loadColor(ramPct, theme.accent), fontWeight: 600 }}>
                {live
                  ? `${live.ram_used_gb.toFixed(1)} / ${live.ram_total_gb.toFixed(1)} GB (${Math.round(ramPct)}%)`
                  : `${memory.total_gb.toFixed(1)} GB`}
              </span>
            </div>
            <ProgressBar pct={ramPct} color={loadColor(ramPct, theme.accent)} height={7} />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, fontFamily: theme.fontMono }}>
              <span style={{ color: C.t2 }}>{t("sys.mem.swap")}</span>
              <span style={{ color: C.t2 }}>
                {live
                  ? `${live.swap_used_gb.toFixed(1)} / ${live.swap_total_gb.toFixed(1)} GB`
                  : `${memory.swap_total_gb.toFixed(1)} GB`}
              </span>
            </div>
            <ProgressBar pct={swapPct} color={theme.accent} height={7} />
          </div>
        </div>
      </Card>

      <Card
        title={`${t("sys.mem.modules")} (${memory.slots_used}/${memory.slots_total})`}
      >
        {memory.modules.length === 0 ? (
          <div style={{ fontSize: 12, color: C.t3 }}>—</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {memory.modules.map((m, idx) => (
              <div
                key={`${m.slot}-${idx}`}
                style={{
                  padding: "9px 11px",
                  borderRadius: 8,
                  background: C.surface1,
                  border: `1px solid ${C.borderDim}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <Pill text={m.slot || m.bank || `DIMM #${idx + 1}`} accent />
                    <span style={{ fontSize: 12.5, fontWeight: 600, color: C.t1 }}>
                      {Math.round(m.capacity_gb)} GB {m.memory_type}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {(m.configured_mts || m.speed_mts) > 0 && (
                      <Pill text={`${m.configured_mts || m.speed_mts} MT/s`} />
                    )}
                    {m.voltage_mv && <Pill text={`${m.voltage_mv} mV`} />}
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 4 }}>
                  <MiniKv label={t("sys.mb.manufacturer")} value={m.manufacturer || "—"} />
                  <MiniKv
                    label={t("sys.mem.partNumber")}
                    value={m.part_number || "—"}
                    onCopy={m.part_number ? () => onCopy(`ram-pn-${idx}`, m.part_number) : undefined}
                    copied={copiedKey === `ram-pn-${idx}`}
                  />
                  <MiniKv
                    label={t("sys.serial")}
                    value={maskSerial(m.serial, revealSerials)}
                    onCopy={revealSerials && m.serial ? () => onCopy(`ram-sn-${idx}`, m.serial) : undefined}
                    copied={copiedKey === `ram-sn-${idx}`}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

// ─────────────────────────────── Section 5 : GPU ─────────────────────────────

function GpuSection({
  report,
  live,
  copiedKey,
  onCopy,
}: {
  report: SystemHardwareReport;
  live: SystemLiveMetrics | null;
  copiedKey: string | null;
  onCopy: (k: string, v: string) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();

  const matchSensor = (gpuName: string): GpuLiveSensor | undefined => {
    if (!live || live.gpu_sensors.length === 0) return undefined;
    const norm = gpuName.toLowerCase();
    return (
      live.gpu_sensors.find((s) => {
        const sn = s.name.toLowerCase();
        return sn === norm || norm.includes(sn) || sn.includes(norm);
      }) ?? (report.gpus.length === 1 ? live.gpu_sensors[0] : undefined)
    );
  };

  return (
    <>
      {report.gpus.length === 0 ? (
        <Card title={t("sys.nav.gpu")}>
          <div style={{ fontSize: 12, color: C.t3 }}>—</div>
        </Card>
      ) : (
        report.gpus.map((gpu, idx) => {
          const sensor = matchSensor(gpu.name);
          const vramPct =
            sensor?.vram_used_mb != null && sensor?.vram_total_mb
              ? (sensor.vram_used_mb / sensor.vram_total_mb) * 100
              : null;

          return (
            <Card
              key={`${gpu.name}-${idx}`}
              title={gpu.name}
              right={gpu.vendor ? <Pill text={gpu.vendor} accent /> : undefined}
            >
              <FieldRow
                label={t("sys.gpu.vram")}
                value={
                  gpu.vram_dedicated_mb > 0
                    ? `${formatVram(gpu.vram_dedicated_mb)} ${t("sys.gpu.dedicated")}${gpu.vram_shared_mb > 0 ? ` • ${formatVram(gpu.vram_shared_mb)} ${t("sys.gpu.shared")}` : ""}`
                    : "—"
                }
                copyKey={`gpu-vram-${idx}`}
                copiedKey={copiedKey}
                onCopy={onCopy}
              />
              <FieldRow
                label={t("sys.gpu.driver")}
                value={
                  gpu.driver_version
                    ? `${gpu.driver_version}${gpu.driver_date ? ` (${gpu.driver_date})` : ""}`
                    : "—"
                }
                copyKey={`gpu-drv-${idx}`}
                copiedKey={copiedKey}
                onCopy={onCopy}
              />
              {gpu.video_processor && (
                <FieldRow
                  label={t("sys.gpu.processor")}
                  value={gpu.video_processor}
                  copyKey={`gpu-proc-${idx}`}
                  copiedKey={copiedKey}
                  onCopy={onCopy}
                />
              )}
              {gpu.resolution && (
                <FieldRow
                  label={t("sys.gpu.mode")}
                  value={`${gpu.resolution}${gpu.refresh_hz ? ` @ ${gpu.refresh_hz} Hz` : ""}`}
                  copyKey={`gpu-res-${idx}`}
                  copiedKey={copiedKey}
                  onCopy={onCopy}
                />
              )}

              {/* Sondes NVML live sans UAC */}
              {sensor && (
                <div
                  style={{
                    marginTop: 10,
                    padding: "9px 11px",
                    borderRadius: 8,
                    background: C.surface1,
                    border: `1px solid ${hexToRgba(theme.accent, 0.28)}`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      fontSize: 10,
                      fontFamily: theme.fontMono,
                      fontWeight: 700,
                      letterSpacing: "0.06em",
                      textTransform: "uppercase",
                      color: theme.accent,
                    }}
                  >
                    {t("sys.gpu.liveSensors")} (NVML)
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(100px, 1fr))",
                      gap: 8,
                    }}
                  >
                    {sensor.temperature_c != null && (
                      <SensorTile
                        label={t("sys.gpu.temp")}
                        value={`${sensor.temperature_c} °C`}
                        color={tempColor(sensor.temperature_c, theme.accent)}
                      />
                    )}
                    {sensor.util_gpu_pct != null && (
                      <SensorTile
                        label={t("sys.gpu.load")}
                        value={`${sensor.util_gpu_pct}%`}
                        color={loadColor(sensor.util_gpu_pct, theme.accent)}
                      />
                    )}
                    {sensor.clock_core_mhz != null && (
                      <SensorTile
                        label={t("sys.gpu.clockCore")}
                        value={`${sensor.clock_core_mhz} MHz`}
                      />
                    )}
                    {sensor.clock_mem_mhz != null && (
                      <SensorTile
                        label={t("sys.gpu.clockMem")}
                        value={`${sensor.clock_mem_mhz} MHz`}
                      />
                    )}
                    {sensor.fan_pct != null && (
                      <SensorTile label={t("sys.gpu.fan")} value={`${sensor.fan_pct}%`} />
                    )}
                    {sensor.power_watts != null && (
                      <SensorTile
                        label={t("sys.gpu.power")}
                        value={`${sensor.power_watts.toFixed(1)} W`}
                      />
                    )}
                  </div>

                  {vramPct != null && sensor.vram_used_mb != null && sensor.vram_total_mb != null && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, fontFamily: theme.fontMono }}>
                        <span style={{ color: C.t3 }}>VRAM</span>
                        <span style={{ color: C.t1 }}>
                          {formatVram(sensor.vram_used_mb)} / {formatVram(sensor.vram_total_mb)} ({Math.round(vramPct)}%)
                        </span>
                      </div>
                      <ProgressBar pct={vramPct} color={loadColor(vramPct, theme.accent)} height={5} />
                    </div>
                  )}
                </div>
              )}
            </Card>
          );
        })
      )}

      {/* Écrans connectés */}
      {report.monitors.length > 0 && (
        <Card title={t("sys.gpu.displays")}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 8 }}>
            {report.monitors.map((m) => (
              <div
                key={m.index}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: C.surface1,
                  border: `1px solid ${m.is_primary ? hexToRgba(theme.accent, 0.45) : C.borderDim}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 3,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: C.t1 }}>
                    #{m.index}
                  </span>
                  {m.is_primary && <Pill text={t("sys.gpu.primary")} accent />}
                </div>
                <span style={{ fontSize: 13, fontFamily: theme.fontMono, fontWeight: 700, color: C.t1 }}>
                  {m.width} × {m.height}
                </span>
                <span style={{ fontSize: 10.5, fontFamily: theme.fontMono, color: C.t3 }}>
                  {m.refresh_hz > 0 ? `${Math.round(m.refresh_hz)} Hz • ` : ""}
                  DPI {Math.round(m.scale_factor * 100)}%
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

// ───────────────────────────── Section 6 : Storage ───────────────────────────

function StorageSection({
  report,
  revealSerials,
  copiedKey,
  onCopy,
}: {
  report: SystemHardwareReport;
  revealSerials: boolean;
  copiedKey: string | null;
  onCopy: (k: string, v: string) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();

  return (
    <>
      <Card title={t("sys.storage.drives")}>
        {report.storage.physical_disks.length === 0 ? (
          <div style={{ fontSize: 12, color: C.t3 }}>—</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {report.storage.physical_disks.map((d, idx) => {
              const healthy = d.health.toLowerCase() === "healthy" || d.health.toLowerCase() === "ok";
              return (
                <div
                  key={`${d.model}-${idx}`}
                  style={{
                    padding: "9px 11px",
                    borderRadius: 8,
                    background: C.surface1,
                    border: `1px solid ${C.borderDim}`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600, color: C.t1 }}>
                      {d.model || `Drive #${idx + 1}`}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                      {d.bus_type && <Pill text={d.bus_type} accent />}
                      {d.media_type && d.media_type !== "Unspecified" && <Pill text={d.media_type} />}
                      <Pill text={`${d.size_gb.toFixed(0)} GB`} />
                      {d.health && (
                        <Pill
                          text={d.health}
                          customColor={healthy ? "#10B981" : "#F59E0B"}
                        />
                      )}
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 4 }}>
                    <MiniKv label="Firmware" value={d.firmware || "—"} />
                    <MiniKv
                      label={t("sys.serial")}
                      value={maskSerial(d.serial, revealSerials)}
                      onCopy={revealSerials && d.serial ? () => onCopy(`disk-sn-${idx}`, d.serial) : undefined}
                      copied={copiedKey === `disk-sn-${idx}`}
                    />
                    {d.temperature_c != null && (
                      <MiniKv label={t("sys.gpu.temp")} value={`${d.temperature_c} °C`} />
                    )}
                    {d.wear_pct != null && (
                      <MiniKv label={t("sys.storage.wear")} value={`${d.wear_pct}%`} />
                    )}
                    {d.power_on_hours != null && (
                      <MiniKv label={t("sys.storage.hours")} value={`${d.power_on_hours.toLocaleString()} h`} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card title={t("sys.storage.volumes")}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {report.storage.partitions.map((p, idx) => {
            const pct = p.total_gb > 0 ? (p.used_gb / p.total_gb) * 100 : 0;
            const col = pct >= 92 ? "#EF4444" : pct >= 80 ? "#F59E0B" : theme.accent;
            return (
              <div
                key={`${p.mount}-${idx}`}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: C.surface1,
                  border: `1px solid ${C.borderDim}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 5,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontFamily: theme.fontMono, fontWeight: 700, fontSize: 12, color: C.t1 }}>
                      {p.mount}
                    </span>
                    {p.volume_name && (
                      <span style={{ fontSize: 11.5, color: C.t2 }}>{p.volume_name}</span>
                    )}
                    {p.file_system && <Pill text={p.file_system} />}
                  </div>
                  <span style={{ fontFamily: theme.fontMono, fontSize: 11, color: C.t2 }}>
                    {p.free_gb.toFixed(1)} GB {t("sys.storage.free")} / {p.total_gb.toFixed(1)} GB
                  </span>
                </div>
                <ProgressBar pct={pct} color={col} height={6} />
              </div>
            );
          })}
        </div>
      </Card>
    </>
  );
}

// ─────────────────────────── Section 7 : Network & OS ────────────────────────

function NetworkSection({
  report,
  live,
  publicIp,
  copiedKey,
  onCopy,
  lang,
}: {
  report: SystemHardwareReport;
  live: SystemLiveMetrics | null;
  publicIp: { status: PublicIpStatus; value?: string };
  copiedKey: string | null;
  onCopy: (k: string, v: string) => void;
  lang: "fr" | "en";
}) {
  const { t } = useI18n();
  const net = report.network_os;

  return (
    <>
      <Card title={t("sys.section.system")}>
        <FieldRow label={t("sys.field.hostname")} value={net.hostname} copyKey="net.host" copiedKey={copiedKey} onCopy={onCopy} />
        <FieldRow label={t("sys.field.os")} value={net.os_name} copyKey="net.os" copiedKey={copiedKey} onCopy={onCopy} />
        {net.kernel_version && (
          <FieldRow label={t("sys.os.kernel")} value={net.kernel_version} copyKey="net.kernel" copiedKey={copiedKey} onCopy={onCopy} />
        )}
        <FieldRow
          label={t("sys.os.uptime")}
          value={formatUptime(live?.uptime_secs ?? net.uptime_secs, lang)}
          copyKey="net.uptime"
          copiedKey={copiedKey}
          onCopy={onCopy}
        />
        <FieldRow
          label={t("sys.field.version")}
          value={t("sys.field.app_version", { version: net.app_version })}
          copyKey="net.app"
          copiedKey={copiedKey}
          onCopy={onCopy}
        />
      </Card>

      <Card title={t("sys.section.network")}>
        {net.local_ips.map((ip, i) => (
          <FieldRow
            key={`lip-${i}`}
            label={i === 0 ? t("sys.field.local_ip") : ""}
            value={ip}
            copyKey={`lip-${i}`}
            copiedKey={copiedKey}
            onCopy={onCopy}
          />
        ))}
        <FieldRow
          label={t("sys.field.public_ip")}
          value={
            publicIp.status === "loading"
              ? t("sys.public_ip.loading")
              : publicIp.status === "error"
                ? t("sys.public_ip.unavailable")
                : publicIp.value ?? ""
          }
          copyKey="pubip"
          copiedKey={copiedKey}
          onCopy={onCopy}
          disableCopy={publicIp.status !== "ok"}
        />
        {net.dns_servers.map((dns, i) => (
          <FieldRow
            key={`dns-${i}`}
            label={i === 0 ? t("sys.field.dns") : ""}
            value={dns}
            copyKey={`dns-${i}`}
            copiedKey={copiedKey}
            onCopy={onCopy}
          />
        ))}
        {net.adapters.length > 0 && (
          <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ fontSize: 10, color: C.t3, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              {t("sys.net.adapters")}
            </div>
            {net.adapters.map((a, idx) => (
              <div
                key={`${a.name}-${idx}`}
                style={{
                  padding: "7px 9px",
                  borderRadius: 7,
                  background: C.surface1,
                  border: `1px solid ${C.borderDim}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: C.t1 }}>{a.name}</span>
                  <span style={{ fontSize: 10.5, color: C.t3 }}>{a.description}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                  {a.link_speed && <Pill text={a.link_speed} accent />}
                  {a.mac && <Pill text={a.mac} />}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title={t("sys.section.runtimes")}>
        {net.javas.length === 0 ? (
          <div style={{ fontSize: 11.5, color: C.t3 }}>—</div>
        ) : (
          net.javas.map((j, i) => (
            <FieldRow
              key={`java-${i}`}
              label={i === 0 ? t("sys.field.java") : ""}
              value={`${j.version} — ${j.path}`}
              copyKey={`java-${i}`}
              copiedKey={copiedKey}
              onCopy={onCopy}
            />
          ))
        )}
      </Card>
    </>
  );
}

// ─────────────────────────── Composants UI atomiques ─────────────────────────

function Card({
  title,
  right,
  children,
}: {
  title: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <div
      style={{
        background: C.surface2,
        border: `1px solid ${C.border}`,
        borderRadius: 10,
        padding: "10px 13px 12px",
        minWidth: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 8,
        }}
      >
        <span
          style={{
            fontSize: 10.5,
            fontFamily: theme.fontMono,
            fontWeight: 700,
            letterSpacing: "0.07em",
            textTransform: "uppercase",
            color: C.t3,
          }}
        >
          {title}
        </span>
        {right}
      </div>
      {children}
    </div>
  );
}

function SummaryCard({
  icon,
  title,
  headline,
  sub,
  metric,
  metricColor,
  onClick,
  children,
}: {
  icon: ReactNode;
  title: string;
  headline: string;
  sub: string;
  metric?: string;
  metricColor?: string;
  onClick: () => void;
  children?: ReactNode;
}) {
  const [hov, setHov] = useState(false);
  const theme = useTheme();
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        background: C.surface2,
        border: `1px solid ${hov ? hexToRgba(theme.accent, 0.55) : C.border}`,
        borderRadius: 10,
        padding: "11px 13px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        textAlign: "left",
        cursor: "pointer",
        minWidth: 0,
        transition: "border-color 0.14s ease, transform 0.14s ease",
        transform: hov ? "translateY(-1px)" : "none",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, color: theme.accent }}>
          {icon}
          <span
            style={{
              fontSize: 10,
              fontFamily: theme.fontMono,
              fontWeight: 700,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              color: C.t3,
            }}
          >
            {title}
          </span>
        </div>
        {metric && (
          <span
            style={{
              fontFamily: theme.fontMono,
              fontSize: 12,
              fontWeight: 700,
              color: metricColor ?? theme.accent,
            }}
          >
            {metric}
          </span>
        )}
      </div>

      <div
        title={headline}
        style={{
          fontSize: 12.5,
          fontWeight: 600,
          color: C.t1,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {headline}
      </div>

      <div
        title={sub}
        style={{
          fontSize: 11,
          fontFamily: theme.fontMono,
          color: C.t3,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {sub}
      </div>

      {children && <div style={{ marginTop: 2 }}>{children}</div>}
    </button>
  );
}

function FieldRow({
  label,
  value,
  copyKey,
  copiedKey,
  onCopy,
  disableCopy,
}: {
  label: string;
  value: string;
  copyKey: string;
  copiedKey: string | null;
  onCopy: (k: string, v: string) => void;
  disableCopy?: boolean;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const copied = copiedKey === copyKey;
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(92px, 128px) 1fr auto",
        alignItems: "center",
        gap: 8,
        padding: "5px 0",
        borderBottom: `1px solid ${C.borderDim}`,
      }}
    >
      <span
        style={{
          fontSize: 10,
          color: C.t3,
          fontFamily: theme.fontMono,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {label}
      </span>
      <span
        title={value}
        style={{
          fontSize: 11.5,
          color: disableCopy ? C.t3 : C.t1,
          fontFamily: theme.fontMono,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {value}
      </span>
      <button
        type="button"
        disabled={disableCopy}
        onClick={() => onCopy(copyKey, value)}
        title={t("common.copy")}
        style={{
          background: copied ? hexToRgba(theme.accent, 0.18) : "transparent",
          border: "none",
          padding: 4,
          borderRadius: 4,
          color: copied ? theme.accent : C.t3,
          opacity: disableCopy ? 0.25 : 1,
          cursor: disableCopy ? "default" : "pointer",
          display: "flex",
          alignItems: "center",
        }}
      >
        {copied ? (
          <Ic.Check width={12} height={12} strokeWidth={2.4} />
        ) : (
          <Ic.Copy width={12} height={12} strokeWidth={2} />
        )}
      </button>
    </div>
  );
}

function MiniKv({
  label,
  value,
  onCopy,
  copied,
}: {
  label: string;
  value: string;
  onCopy?: () => void;
  copied?: boolean;
}) {
  const theme = useTheme();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
      <span style={{ fontSize: 10, color: C.t3, flexShrink: 0 }}>{label}:</span>
      <span
        title={value}
        style={{
          fontSize: 10.5,
          fontFamily: theme.fontMono,
          color: C.t2,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {value}
      </span>
      {onCopy && (
        <button
          type="button"
          onClick={onCopy}
          style={{
            background: "transparent",
            border: "none",
            padding: 2,
            color: copied ? theme.accent : C.t3,
            cursor: "pointer",
            display: "flex",
            flexShrink: 0,
          }}
        >
          {copied ? <Ic.Check width={10} height={10} /> : <Ic.Copy width={10} height={10} />}
        </button>
      )}
    </div>
  );
}

function SensorTile({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color?: string;
}) {
  const theme = useTheme();
  return (
    <div
      style={{
        padding: "6px 8px",
        borderRadius: 6,
        background: C.surface2,
        border: `1px solid ${C.borderDim}`,
        display: "flex",
        flexDirection: "column",
        gap: 2,
      }}
    >
      <span style={{ fontSize: 9.5, color: C.t3, textTransform: "uppercase" }}>{label}</span>
      <span
        style={{
          fontSize: 13,
          fontFamily: theme.fontMono,
          fontWeight: 700,
          color: color ?? C.t1,
        }}
      >
        {value}
      </span>
    </div>
  );
}

function Pill({
  text,
  accent,
  customColor,
}: {
  text: string;
  accent?: boolean;
  customColor?: string;
}) {
  const theme = useTheme();
  const col = customColor ?? (accent ? theme.accent : C.t2);
  return (
    <span
      style={{
        fontFamily: theme.fontMono,
        fontSize: 10,
        fontWeight: 600,
        color: col,
        padding: "2px 6px",
        borderRadius: 5,
        background: customColor
          ? `${customColor}20`
          : accent
            ? hexToRgba(theme.accent, 0.14)
            : C.surface2,
        border: `1px solid ${
          customColor
            ? `${customColor}55`
            : accent
              ? hexToRgba(theme.accent, 0.4)
              : C.borderDim
        }`,
        whiteSpace: "nowrap",
      }}
    >
      {text}
    </span>
  );
}

function ProgressBar({
  pct,
  color,
  height = 6,
}: {
  pct: number;
  color: string;
  height?: number;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div
      style={{
        width: "100%",
        height,
        borderRadius: 99,
        background: C.surface1,
        border: `1px solid ${C.borderDim}`,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          width: `${clamped}%`,
          height: "100%",
          background: color,
          borderRadius: 99,
          transition: "width 0.35s ease",
        }}
      />
    </div>
  );
}

function Sparkline({
  samples,
  color,
  height = 36,
}: {
  samples: number[];
  color: string;
  height?: number;
}) {
  const width = 200;
  const pts = useMemo(() => {
    const data = samples.length >= 2 ? samples : [0, samples[0] ?? 0];
    const step = width / Math.max(1, data.length - 1);
    return data.map((v, i) => {
      const x = +(i * step).toFixed(1);
      const y = +(height - (Math.max(0, Math.min(100, v)) / 100) * (height - 4) - 2).toFixed(1);
      return `${x},${y}`;
    });
  }, [samples, height]);

  const linePath = `M ${pts.join(" L ")}`;
  const areaPath = `${linePath} L ${width},${height} L 0,${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      style={{
        width: "100%",
        height,
        display: "block",
        borderRadius: 6,
        background: C.surface1,
        border: `1px solid ${C.borderDim}`,
      }}
    >
      <path d={areaPath} fill={color} fillOpacity={0.16} />
      <path d={linePath} fill="none" stroke={color} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function HeaderBtn({
  children,
  onClick,
  title,
  active,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  title: string;
  active?: boolean;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      style={{
        height: 26,
        padding: "0 8px",
        borderRadius: 6,
        border: `1px solid ${active ? hexToRgba(theme.accent, 0.55) : C.border}`,
        background: active ? hexToRgba(theme.accent, 0.14) : C.surface2,
        color: active ? theme.accent : C.t2,
        fontSize: 11,
        fontWeight: 500,
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? 0.5 : 1,
        transition: "all 0.12s ease",
      }}
    >
      {children}
    </button>
  );
}

function DropdownRow({ label, onClick }: { label: string; onClick: () => void }) {
  const [hov, setHov] = useState(false);
  const theme = useTheme();
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        width: "100%",
        padding: "6px 9px",
        border: "none",
        borderRadius: 6,
        background: hov ? C.rowHov : "transparent",
        color: hov ? theme.accent : C.t1,
        fontSize: 12,
        textAlign: "left",
        cursor: "pointer",
      }}
    >
      {label}
    </button>
  );
}
