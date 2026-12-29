import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { copyTextSilently } from "../../lib/clipboard-store";
import { C, hexToRgba } from "../../lib/colors";
import { useI18n } from "../../lib/i18n";
import {
  buildSystemReportMarkdown,
  buildSystemReportText,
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
import { Ic } from "../icons";

type PublicIpStatus = "loading" | "ok" | "error";

interface SystemTabProps {
  active: boolean;
  fire: (msg: string) => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

const SysPrivacyContext = createContext({ blur: false, peek: true });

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

function pingColor(ms: number): string {
  if (ms >= 90) return "#EF4444";
  if (ms >= 40) return "#F59E0B";
  return "#10B981";
}

export function SystemTab({ active, fire, privacyBlur = false, privacyPeek = true }: SystemTabProps) {
  const theme = useTheme();
  const { t, lang } = useI18n();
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
  const [liveFps, setLiveFps] = useState<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  // Mesure FPS temps réel (requestAnimationFrame uniquement quand l'onglet Système est visible & focus)
  useEffect(() => {
    if (!active || !windowFocused) {
      setLiveFps(null);
      return;
    }
    let rafId = 0;
    let frames = 0;
    let startTs = performance.now();
    const tick = (now: number) => {
      frames += 1;
      const elapsed = now - startTs;
      if (elapsed >= 750) {
        setLiveFps(Math.round((frames * 1000) / elapsed));
        frames = 0;
        startTs = now;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [active, windowFocused]);

  // 0 % CPU dès qu'on quitte l'onglet ou que la fenêtre perd le focus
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

  // Polling télémétrie live (1,5 s) strictement actif quand onglet visible & fenêtre focus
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

  const matchSensor = (gpuName: string): GpuLiveSensor | undefined => {
    if (!live || live.gpu_sensors.length === 0) return undefined;
    const norm = gpuName.toLowerCase();
    return (
      live.gpu_sensors.find((s) => {
        const sn = s.name.toLowerCase();
        return sn === norm || norm.includes(sn) || sn.includes(norm);
      }) ?? (report && report.gpus.length === 1 ? live.gpu_sensors[0] : undefined)
    );
  };

  const cpuPct = live?.cpu_total_percent ?? 0;
  const ramPct = live?.ram_percent ?? 0;
  const primarySensor = live?.gpu_sensors[0] ?? null;
  const [hostHov, setHostHov] = useState(false);
  const hostBlurred = privacyBlur && !(privacyPeek && hostHov);
  const sysPrivacy = useMemo(
    () => ({ blur: privacyBlur, peek: privacyPeek }),
    [privacyBlur, privacyPeek],
  );

  return (
    <SysPrivacyContext.Provider value={sysPrivacy}>
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      {/* En-tête supérieur */}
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
          <span style={{ fontSize: 13.5, fontWeight: 600, color: C.t1, whiteSpace: "nowrap" }}>
            {t("sys.title")}
          </span>
          {report?.network_os.hostname && (
            <span
              onMouseEnter={() => setHostHov(true)}
              onMouseLeave={() => setHostHov(false)}
              style={{
                fontFamily: theme.fontMono,
                fontSize: 10.5,
                color: C.t3,
                padding: "2px 6px",
                borderRadius: 5,
                background: C.surface2,
                border: `1px solid ${C.borderDim}`,
                whiteSpace: "nowrap",
                filter: hostBlurred ? "blur(5px)" : "none",
                opacity: hostBlurred ? 0.6 : 1,
                transition: "filter 0.14s ease, opacity 0.14s ease",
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
            <span>{revealSerials ? t("sys.serials.shown") : t("sys.serials.masked")}</span>
          </HeaderBtn>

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

      {/* Bandeau Diagnostic réseau (juste sous le bandeau Informations système) */}
      <NetworkDiagBanner livePingMs={live?.live_ping_ms ?? null} />

      {/* Vue d'ensemble harmonisée : grille 6 cartes alignées */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "12px 14px 18px",
        }}
      >
        {!report ? (
          <div
            style={{
              height: "100%",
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
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
              gap: 10,
              alignItems: "stretch",
            }}
          >
            {/* 1. PROCESSEUR */}
            <Card
              icon={<Ic.Cpu width={14} height={14} />}
              title={t("sys.nav.cpu")}
              right={
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span
                    style={{
                      fontFamily: theme.fontMono,
                      fontSize: 12.5,
                      fontWeight: 700,
                      color: loadColor(cpuPct, theme.accent),
                    }}
                  >
                    {live ? `${Math.round(cpuPct)}%` : "…"}
                  </span>
                  {live?.cpu_temp_c != null ? (
                    <span
                      style={{
                        fontFamily: theme.fontMono,
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: tempColor(live.cpu_temp_c, theme.accent),
                        padding: "1px 5px",
                        borderRadius: 5,
                        background: hexToRgba(tempColor(live.cpu_temp_c, theme.accent), 0.14),
                        border: `1px solid ${hexToRgba(tempColor(live.cpu_temp_c, theme.accent), 0.35)}`,
                      }}
                    >
                      {Math.round(live.cpu_temp_c)}°C
                    </span>
                  ) : (
                    <span
                      title={t("sys.cpu.tempUnavailable")}
                      style={{
                        fontFamily: theme.fontMono,
                        fontSize: 10,
                        fontWeight: 600,
                        color: C.t3,
                        padding: "1px 5px",
                        borderRadius: 5,
                        background: C.surface1,
                        border: `1px solid ${C.borderDim}`,
                      }}
                    >
                      {t("sys.cpu.tempNa")}
                    </span>
                  )}
                </div>
              }
            >
              <CopyHeadline
                text={report.cpu.name}
                copyKey="cpu.name"
                copiedKey={copiedKey}
                onCopy={handleCopyField}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 10 }}>
                <Pill
                  text={`${report.cpu.physical_cores} ${t("sys.cpu.cores")} / ${report.cpu.logical_threads} ${t("sys.cpu.threads")}`}
                  accent
                />
                {report.cpu.socket && <Pill text={report.cpu.socket} />}
                {report.cpu.base_clock_mhz > 0 && (
                  <Pill text={`${t("sys.cpu.base")} ${formatFreq(report.cpu.base_clock_mhz)}`} />
                )}
              </div>
              <div style={{ marginTop: "auto" }}>
                <Sparkline samples={cpuHistory} color={loadColor(cpuPct, theme.accent)} height={44} />
              </div>
            </Card>

            {/* 2. CARTE(S) GRAPHIQUE(S), FPS & ÉCRANS */}
            <Card
              icon={<Ic.Monitor width={14} height={14} />}
              title={t("sys.nav.gpu")}
              right={
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {liveFps != null && (
                    <span
                      style={{
                        fontFamily: theme.fontMono,
                        fontSize: 10.5,
                        fontWeight: 700,
                        color: "#10B981",
                        padding: "1px 5px",
                        borderRadius: 5,
                        background: "rgba(16,185,129,0.12)",
                        border: "1px solid rgba(16,185,129,0.35)",
                      }}
                    >
                      {liveFps} {t("sys.gpu.fps")}
                    </span>
                  )}
                  {primarySensor?.util_gpu_pct != null && (
                    <span
                      style={{
                        fontFamily: theme.fontMono,
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: loadColor(primarySensor.util_gpu_pct, theme.accent),
                      }}
                    >
                      {primarySensor.util_gpu_pct}%
                    </span>
                  )}
                  {primarySensor?.temperature_c != null && (
                    <span
                      style={{
                        fontFamily: theme.fontMono,
                        fontSize: 12,
                        fontWeight: 700,
                        color: tempColor(primarySensor.temperature_c, theme.accent),
                      }}
                    >
                      {primarySensor.temperature_c}°C
                    </span>
                  )}
                </div>
              }
            >
              {report.gpus.length === 0 ? (
                <div style={{ fontSize: 12, color: C.t3 }}>—</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
                  {report.gpus.map((gpu, idx) => {
                    const sensor = matchSensor(gpu.name);
                    const vramPct =
                      sensor?.vram_used_mb != null && sensor?.vram_total_mb
                        ? (sensor.vram_used_mb / sensor.vram_total_mb) * 100
                        : null;
                    return (
                      <div key={`${gpu.name}-${idx}`} style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                        <CopyHeadline
                          text={gpu.name}
                          copyKey={`gpu-${idx}`}
                          copiedKey={copiedKey}
                          onCopy={handleCopyField}
                        />
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                          {gpu.vram_dedicated_mb > 0 && (
                            <Pill text={`VRAM ${formatVram(gpu.vram_dedicated_mb)}`} accent />
                          )}
                          {gpu.driver_version && (
                            <Pill
                              text={`v${gpu.driver_version}${gpu.driver_date ? ` (${gpu.driver_date})` : ""}`}
                            />
                          )}
                          {sensor?.clock_core_mhz != null && (
                            <Pill text={`${sensor.clock_core_mhz} MHz`} />
                          )}
                          {sensor?.power_watts != null && (
                            <Pill text={`${Math.round(sensor.power_watts)} W`} />
                          )}
                          {sensor?.fan_pct != null && (
                            <Pill text={`${t("sys.gpu.fan")} ${sensor.fan_pct}%`} />
                          )}
                        </div>
                        {vramPct != null &&
                          sensor?.vram_used_mb != null &&
                          sensor?.vram_total_mb != null && (
                            <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 2 }}>
                              <div
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  fontFamily: theme.fontMono,
                                  fontSize: 10,
                                  color: C.t3,
                                }}
                              >
                                <span>VRAM</span>
                                <span>
                                  {(sensor.vram_used_mb / 1024).toFixed(1)} /{" "}
                                  {(sensor.vram_total_mb / 1024).toFixed(1)} GB ({Math.round(vramPct)}%)
                                </span>
                              </div>
                              <ProgressBar pct={vramPct} color={loadColor(vramPct, theme.accent)} height={5} />
                            </div>
                          )}
                      </div>
                    );
                  })}

                  {report.monitors.length > 0 && (
                    <div
                      style={{
                        marginTop: "auto",
                        borderTop: `1px solid ${C.borderDim}`,
                        paddingTop: 7,
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                      }}
                    >
                      <div
                        style={{
                          fontSize: 9,
                          fontFamily: theme.fontMono,
                          color: C.t3,
                          textTransform: "uppercase",
                          letterSpacing: "0.06em",
                        }}
                      >
                        {t("sys.gpu.displays")}
                      </div>
                      {report.monitors.map((m) => (
                        <div
                          key={m.index}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 6,
                            padding: "4px 7px",
                            borderRadius: 6,
                            background: C.surface1,
                            border: `1px solid ${C.borderDim}`,
                            fontSize: 10.5,
                            fontFamily: theme.fontMono,
                          }}
                        >
                          <span
                            style={{
                              color: C.t1,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            <strong style={{ color: theme.accent }}>#{m.index}</strong>{" "}
                            {m.width}×{m.height}
                            {m.is_primary ? ` · ${t("sys.gpu.primary")}` : ""}
                            {m.scale_factor > 1.01 ? ` (${Math.round(m.scale_factor * 100)}%)` : ""}
                          </span>
                          <span
                            style={{
                              color: m.refresh_hz >= 100 ? "#10B981" : theme.accent,
                              fontWeight: 700,
                              flexShrink: 0,
                            }}
                          >
                            {m.refresh_hz > 0 ? `${Math.round(m.refresh_hz)} Hz` : "—"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Card>

            {/* 3. MÉMOIRE (RAM) */}
            <Card
              icon={<Ic.Memory width={14} height={14} />}
              title={t("sys.nav.memory")}
              right={
                <span
                  style={{
                    fontFamily: theme.fontMono,
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: loadColor(ramPct, theme.accent),
                  }}
                >
                  {live ? `${Math.round(ramPct)}%` : "…"}
                </span>
              }
            >
              <CopyHeadline
                text={formatRamHeadline(report)}
                copyKey="ram.headline"
                copiedKey={copiedKey}
                onCopy={handleCopyField}
              />
              <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 8 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontFamily: theme.fontMono,
                    fontSize: 10.5,
                    color: C.t2,
                  }}
                >
                  <span>
                    {live
                      ? `${live.ram_used_gb.toFixed(1)} / ${live.ram_total_gb.toFixed(1)} GB`
                      : `${report.memory.total_gb.toFixed(1)} GB`}
                  </span>
                  {live && live.swap_total_gb > 0 && (
                    <span style={{ color: C.t3 }}>
                      Swap {live.swap_used_gb.toFixed(1)} / {live.swap_total_gb.toFixed(1)} GB
                    </span>
                  )}
                </div>
                <ProgressBar pct={ramPct} color={loadColor(ramPct, theme.accent)} height={6} />
              </div>

              {report.memory.modules.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {report.memory.modules.map((m, idx) => (
                    <div
                      key={`${m.slot}-${idx}`}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                        padding: "4px 7px",
                        borderRadius: 6,
                        background: C.surface1,
                        border: `1px solid ${C.borderDim}`,
                        fontSize: 10.5,
                        fontFamily: theme.fontMono,
                      }}
                    >
                      <span
                        title={[m.slot, m.manufacturer, m.part_number].filter(Boolean).join(" • ")}
                        style={{
                          color: C.t1,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        <strong style={{ color: theme.accent }}>{m.slot || `DIMM #${idx + 1}`}</strong>{" "}
                        {Math.round(m.capacity_gb)} GB {m.memory_type}
                        {m.manufacturer ? ` • ${m.manufacturer}` : ""}
                      </span>
                      <span style={{ color: C.t3, flexShrink: 0 }}>
                        {m.configured_mts || m.speed_mts ? `${m.configured_mts || m.speed_mts} MT/s` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* 4. CARTE MÈRE & BIOS */}
            <Card
              icon={<Ic.CircuitBoard width={14} height={14} />}
              title={t("sys.nav.motherboard")}
              right={
                report.motherboard.boot_mode ? (
                  <Pill text={report.motherboard.boot_mode} accent />
                ) : undefined
              }
            >
              <CopyHeadline
                text={
                  [report.motherboard.manufacturer, report.motherboard.product]
                    .filter(Boolean)
                    .join(" ") || "—"
                }
                copyKey="mb.name"
                copiedKey={copiedKey}
                onCopy={handleCopyField}
              />
              <FieldRow
                label="BIOS"
                value={
                  [report.motherboard.bios_version, report.motherboard.bios_date]
                    .filter(Boolean)
                    .join(" • ") || "—"
                }
                copyKey="mb.bios"
                copiedKey={copiedKey}
                onCopy={handleCopyField}
              />
              <FieldRow
                label="Secure Boot"
                value={
                  report.motherboard.secure_boot === null
                    ? t("common.unknown")
                    : report.motherboard.secure_boot
                      ? t("sys.enabled")
                      : t("sys.disabled")
                }
                copyKey="mb.sb"
                copiedKey={copiedKey}
                onCopy={handleCopyField}
              />
              {report.motherboard.serial && (
                <FieldRow
                  label={t("sys.serial")}
                  value={maskSerial(report.motherboard.serial, revealSerials)}
                  copyKey="mb.serial"
                  copiedKey={copiedKey}
                  onCopy={(k) => handleCopyField(k, revealSerials ? report.motherboard.serial : "")}
                  disableCopy={!revealSerials}
                />
              )}
            </Card>

            {/* 5. STOCKAGE */}
            <Card
              icon={<Ic.HardDrive width={14} height={14} />}
              title={t("sys.nav.storage")}
              right={
                <span style={{ fontFamily: theme.fontMono, fontSize: 10.5, color: C.t3 }}>
                  {report.storage.physical_disks.length} {t("sys.storage.drives").toLowerCase()}
                </span>
              }
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {report.storage.physical_disks.map((d, idx) => {
                  const healthy =
                    d.health.toLowerCase() === "healthy" || d.health.toLowerCase() === "ok";
                  return (
                    <div
                      key={`${d.model}-${idx}`}
                      style={{
                        padding: "5px 8px",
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
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                        }}
                      >
                        <span
                          title={d.model}
                          style={{
                            fontSize: 11.5,
                            fontWeight: 600,
                            color: C.t1,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {d.model}
                        </span>
                        <span style={{ fontFamily: theme.fontMono, fontSize: 10.5, color: C.t2, flexShrink: 0 }}>
                          {d.size_gb.toFixed(0)} GB
                        </span>
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                        {d.bus_type && <Pill text={d.bus_type} accent />}
                        {d.media_type && d.media_type !== "Unspecified" && <Pill text={d.media_type} />}
                        {d.health && (
                          <Pill text={d.health} customColor={healthy ? "#10B981" : "#F59E0B"} />
                        )}
                        {d.temperature_c != null && <Pill text={`${d.temperature_c}°C`} />}
                        {d.wear_pct != null && <Pill text={`${t("sys.storage.wear")} ${d.wear_pct}%`} />}
                      </div>
                    </div>
                  );
                })}

                {report.storage.partitions.map((p, idx) => {
                  const pct = p.total_gb > 0 ? (p.used_gb / p.total_gb) * 100 : 0;
                  const col = pct >= 92 ? "#EF4444" : pct >= 80 ? "#F59E0B" : theme.accent;
                  return (
                    <div key={`${p.mount}-${idx}`} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          fontFamily: theme.fontMono,
                          fontSize: 10.5,
                        }}
                      >
                        <span style={{ color: C.t1, fontWeight: 600 }}>
                          {p.mount} {p.file_system ? `(${p.file_system})` : ""}
                        </span>
                        <span style={{ color: C.t3 }}>
                          {p.free_gb.toFixed(0)} GB {t("sys.storage.free")} / {p.total_gb.toFixed(0)} GB
                        </span>
                      </div>
                      <ProgressBar pct={pct} color={col} height={5} />
                    </div>
                  );
                })}
              </div>
            </Card>

            {/* 6. RÉSEAU, SYSTÈME & RUNTIMES */}
            <Card
              icon={<Ic.Wifi width={14} height={14} />}
              title={t("sys.nav.network")}
              right={
                <span
                  title={t("sys.net.uptimeTip")}
                  style={{
                    fontFamily: theme.fontMono,
                    fontSize: 10,
                    color: C.t2,
                    padding: "1px 6px",
                    borderRadius: 5,
                    background: C.surface1,
                    border: `1px solid ${C.borderDim}`,
                  }}
                >
                  {t("sys.net.uptime")} · {formatUptime(live?.uptime_secs ?? report.network_os.uptime_secs, lang)}
                </span>
              }
            >
              <FieldRow
                label={t("sys.field.os")}
                value={report.network_os.os_name}
                copyKey="net.os"
                copiedKey={copiedKey}
                onCopy={handleCopyField}
              />
              {report.network_os.local_ips.slice(0, 2).map((ip, i) => (
                <FieldRow
                  key={`lip-${i}`}
                  label={i === 0 ? t("sys.field.local_ip") : ""}
                  value={ip}
                  copyKey={`lip-${i}`}
                  copiedKey={copiedKey}
                  onCopy={handleCopyField}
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
                copyKey="net.pubip"
                copiedKey={copiedKey}
                onCopy={handleCopyField}
                disableCopy={publicIp.status !== "ok"}
              />
              {report.network_os.adapters[0] && (
                <FieldRow
                  label={report.network_os.adapters[0].name}
                  value={[
                    report.network_os.adapters[0].link_speed,
                    report.network_os.adapters[0].mac,
                  ]
                    .filter(Boolean)
                    .join(" • ")}
                  copyKey="net.adapter0"
                  copiedKey={copiedKey}
                  onCopy={handleCopyField}
                />
              )}
              {report.network_os.dns_servers.length > 0 && (
                <FieldRow
                  label="DNS"
                  value={report.network_os.dns_servers.slice(0, 2).join(", ")}
                  copyKey="net.dns"
                  copiedKey={copiedKey}
                  onCopy={handleCopyField}
                />
              )}
              {report.network_os.javas.length > 0 && (
                <FieldRow
                  label="Java"
                  value={report.network_os.javas.map((j) => j.version).join(", ")}
                  copyKey="net.java"
                  copiedKey={copiedKey}
                  onCopy={handleCopyField}
                />
              )}
            </Card>
          </div>
        )}
      </div>
    </div>
    </SysPrivacyContext.Provider>
  );
}

// ─────────────────────────── Composants UI atomiques ─────────────────────────

function NetworkDiagBanner({ livePingMs }: { livePingMs: number | null }) {
  const theme = useTheme();
  const { t } = useI18n();
  const [host, setHost] = useState("1.1.1.1");
  const [port, setPort] = useState("443");
  const [busy, setBusy] = useState<"ping" | "dns" | "tcp" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const runPing = () => {
    if (!host.trim() || busy) return;
    setBusy("ping");
    setResult(null);
    invoke<{ host: string; reachable: boolean; avg_ms: number | null; summary: string }>(
      "net_ping_host",
      { host: host.trim() },
    )
      .then((res) => setResult({ ok: res.reachable, text: `Ping ${res.host} → ${res.summary}` }))
      .catch((e) => setResult({ ok: false, text: String(e) }))
      .finally(() => setBusy(null));
  };

  const runDns = () => {
    if (!host.trim() || busy) return;
    setBusy("dns");
    setResult(null);
    invoke<{ host: string; addresses: string[]; elapsed_ms: number }>("net_dns_lookup", {
      host: host.trim(),
    })
      .then((res) =>
        setResult({
          ok: res.addresses.length > 0,
          text: `DNS ${res.host} (${res.elapsed_ms} ms) → ${res.addresses.slice(0, 4).join(", ") || "—"}`,
        }),
      )
      .catch((e) => setResult({ ok: false, text: String(e) }))
      .finally(() => setBusy(null));
  };

  const runTcp = () => {
    const p = Number(port);
    if (!host.trim() || !Number.isInteger(p) || p < 1 || p > 65535 || busy) return;
    setBusy("tcp");
    setResult(null);
    invoke<{
      host: string;
      port: number;
      reachable: boolean;
      resolved_ip: string | null;
      latency_ms: number;
      error: string | null;
    }>("net_tcp_check", { host: host.trim(), port: p })
      .then((res) =>
        setResult({
          ok: res.reachable,
          text: res.reachable
            ? `Port ${res.host}:${res.port} (${res.resolved_ip ?? ""}) → ${t("sys.diag.open")} (${res.latency_ms} ms)`
            : `Port ${res.host}:${res.port} → ${t("sys.diag.closed")} (${res.error ?? "timeout"})`,
        }),
      )
      .catch((e) => setResult({ ok: false, text: String(e) }))
      .finally(() => setBusy(null));
  };

  const inpStyle: React.CSSProperties = {
    height: 25,
    padding: "0 8px",
    borderRadius: 6,
    border: `1px solid ${C.border}`,
    background: C.surface1,
    color: C.t1,
    fontSize: 11,
    fontFamily: theme.fontMono,
    outline: "none",
    minWidth: 0,
  };

  const btnStyle = (active: boolean): React.CSSProperties => ({
    height: 25,
    padding: "0 9px",
    borderRadius: 6,
    border: `1px solid ${active ? theme.accent : C.border}`,
    background: active ? hexToRgba(theme.accent, 0.16) : C.surface1,
    color: active ? theme.accent : C.t1,
    fontSize: 11,
    fontWeight: 600,
    cursor: busy ? "wait" : "pointer",
    flexShrink: 0,
  });

  return (
    <div
      style={{
        padding: "7px 12px",
        borderBottom: `1px solid ${C.border}`,
        background: C.surface2,
        display: "flex",
        flexDirection: "column",
        gap: 6,
        flexShrink: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 7, flexShrink: 0 }}>
          <Ic.Wifi width={13} height={13} style={{ color: theme.accent }} />
          <span
            style={{
              fontSize: 10.5,
              fontFamily: theme.fontMono,
              fontWeight: 700,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              color: C.t2,
            }}
          >
            {t("sys.diag.title")}
          </span>
          {livePingMs != null && (
            <span
              style={{
                fontFamily: theme.fontMono,
                fontSize: 10,
                fontWeight: 700,
                color: pingColor(livePingMs),
                padding: "1px 6px",
                borderRadius: 99,
                background: hexToRgba(pingColor(livePingMs), 0.12),
                border: `1px solid ${hexToRgba(pingColor(livePingMs), 0.35)}`,
              }}
            >
              {t("sys.net.latency")} {livePingMs} ms
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flex: "1 1 280px", justifyContent: "flex-end", flexWrap: "wrap" }}>
          <input
            value={host}
            onChange={(e) => setHost(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") runPing();
            }}
            placeholder="1.1.1.1 / google.com"
            style={{ ...inpStyle, flex: "1 1 130px", maxWidth: 230 }}
          />
          <input
            value={port}
            onChange={(e) => setPort(e.target.value.replace(/\D/g, "").slice(0, 5))}
            placeholder="443"
            title="Port TCP"
            style={{ ...inpStyle, width: 54, textAlign: "center" }}
          />
          <button type="button" disabled={busy !== null} onClick={runPing} style={btnStyle(busy === "ping")}>
            {busy === "ping" ? "…" : "Ping"}
          </button>
          <button type="button" disabled={busy !== null} onClick={runDns} style={btnStyle(busy === "dns")}>
            {busy === "dns" ? "…" : "DNS"}
          </button>
          <button type="button" disabled={busy !== null} onClick={runTcp} style={btnStyle(busy === "tcp")}>
            {busy === "tcp" ? "…" : t("sys.diag.port")}
          </button>
        </div>
      </div>

      {result && (
        <div
          style={{
            padding: "5px 8px",
            borderRadius: 6,
            background: result.ok ? "rgba(16,185,129,0.12)" : "rgba(239,68,68,0.12)",
            border: `1px solid ${result.ok ? "rgba(16,185,129,0.35)" : "rgba(239,68,68,0.35)"}`,
            color: result.ok ? "#10b981" : "#ef4444",
            fontFamily: theme.fontMono,
            fontSize: 11,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <span style={{ wordBreak: "break-word" }}>{result.text}</span>
          <button
            type="button"
            onClick={() => setResult(null)}
            style={{
              background: "transparent",
              border: "none",
              color: "inherit",
              cursor: "pointer",
              padding: 2,
              display: "flex",
              flexShrink: 0,
            }}
          >
            <Ic.X width={12} height={12} />
          </button>
        </div>
      )}
    </div>
  );
}

function Card({
  icon,
  title,
  right,
  children,
}: {
  icon: ReactNode;
  title: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  const theme = useTheme();
  const { blur, peek } = useContext(SysPrivacyContext);
  const [hov, setHov] = useState(false);
  const isBlurred = blur && !(peek && hov);
  return (
    <div
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        background: C.surface2,
        border: `1px solid ${C.border}`,
        borderRadius: 10,
        padding: "11px 12px 12px",
        minWidth: 0,
        height: "100%",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 8,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, color: theme.accent }}>
          {icon}
          <span
            style={{
              fontSize: 10,
              fontFamily: theme.fontMono,
              fontWeight: 700,
              letterSpacing: "0.07em",
              textTransform: "uppercase",
              color: C.t3,
            }}
          >
            {title}
          </span>
        </div>
        {right && (
          <div
            style={{
              filter: isBlurred ? "blur(5px)" : "none",
              opacity: isBlurred ? 0.6 : 1,
              transition: "filter 0.14s ease, opacity 0.14s ease",
            }}
          >
            {right}
          </div>
        )}
      </div>
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          filter: isBlurred ? "blur(7px)" : "none",
          opacity: isBlurred ? 0.62 : 1,
          transition: "filter 0.14s ease, opacity 0.14s ease",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function CopyHeadline({
  text,
  copyKey,
  copiedKey,
  onCopy,
}: {
  text: string;
  copyKey: string;
  copiedKey: string | null;
  onCopy: (k: string, v: string) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const copied = copiedKey === copyKey;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 6,
        marginBottom: 6,
      }}
    >
      <span
        title={text}
        style={{
          fontSize: 12.5,
          fontWeight: 600,
          color: C.t1,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {text}
      </span>
      <button
        type="button"
        onClick={() => onCopy(copyKey, text)}
        title={t("common.copy")}
        style={{
          background: copied ? hexToRgba(theme.accent, 0.18) : "transparent",
          border: "none",
          padding: 3,
          borderRadius: 4,
          color: copied ? theme.accent : C.t3,
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          flexShrink: 0,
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
        gridTemplateColumns: "minmax(76px, 98px) 1fr auto",
        alignItems: "center",
        gap: 6,
        padding: "4px 0",
        borderBottom: `1px solid ${C.borderDim}`,
      }}
    >
      <span
        style={{
          fontSize: 9.5,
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
          fontSize: 11,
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
          padding: 3,
          borderRadius: 4,
          color: copied ? theme.accent : C.t3,
          opacity: disableCopy ? 0.25 : 1,
          cursor: disableCopy ? "default" : "pointer",
          display: "flex",
          alignItems: "center",
        }}
      >
        {copied ? (
          <Ic.Check width={11} height={11} strokeWidth={2.4} />
        ) : (
          <Ic.Copy width={11} height={11} strokeWidth={2} />
        )}
      </button>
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
        fontSize: 9.5,
        fontWeight: 600,
        color: col,
        padding: "2px 6px",
        borderRadius: 5,
        background: customColor
          ? `${customColor}20`
          : accent
            ? hexToRgba(theme.accent, 0.14)
            : C.surface1,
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
