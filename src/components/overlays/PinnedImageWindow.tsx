import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import type { AnyClip, AppSettings, ImageClip, Theme } from "../../types";
import { isImageClip } from "../../types";
import { resolveTheme, THEMES } from "../../themes";
import { ThemeProvider, useTheme } from "../../lib/theme";
import { I18nProvider, useI18n } from "../../lib/i18n";
import type { Lang } from "../../lib/strings";
import { resolveImageAsset } from "../../lib/image-assets";
import { Ic } from "../icons";

const win = getCurrentWindow();

export function PinnedImageWindowRoot() {
  const [boot, setBoot] = useState<{ lang: Lang; theme: Theme } | null>(null);

  useEffect(() => {
    invoke<AppSettings>("get_app_settings")
      .then((s) => {
        const lang: Lang = s.language === "en" ? "en" : "fr";
        setBoot({ lang, theme: resolveTheme(s.theme ?? "command", s.custom_themes ?? []) });
      })
      .catch(() => setBoot({ lang: "fr", theme: THEMES.command }));
  }, []);

  if (!boot) return null;

  return (
    <I18nProvider initialLang={boot.lang}>
      <ThemeProvider theme={boot.theme}>
        <PinnedImageWorkspace />
      </ThemeProvider>
    </I18nProvider>
  );
}

function PinnedImageWorkspace() {
  const theme = useTheme();
  const { t } = useI18n();
  const [clip, setClip] = useState<ImageClip | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [opacity, setOpacity] = useState(1);
  const [zoomPct, setZoomPct] = useState(100);
  const [hov, setHov] = useState(false);
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [baseSize, setBaseSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const labelId = win.label.startsWith("pin-") ? win.label.slice("pin-".length) : "";
    const clipId = Number(params.get("clipId") || labelId || 0);
    if (!clipId) return;
    let alive = true;
    invoke<AnyClip | null>("get_clip", { id: clipId })
      .then(async (found) => {
        if (!alive || !found || !isImageClip(found)) return;
        setClip(found);
        const url = await resolveImageAsset(found.hash);
        if (alive) setImgUrl(url);
      })
      .catch(() => {});

    win.innerSize().then((s) => {
      if (alive) {
        const dpr = window.devicePixelRatio || 1;
        setBaseSize({ w: Math.round(s.width / dpr), h: Math.round(s.height / dpr) });
      }
    }).catch(() => {});

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void win.close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const applyZoom = useCallback(
    (nextPct: number) => {
      const clamped = Math.max(30, Math.min(280, Math.round(nextPct)));
      setZoomPct(clamped);
      if (baseSize) {
        const w = Math.max(140, Math.round((baseSize.w * clamped) / 100));
        const h = Math.max(100, Math.round((baseSize.h * clamped) / 100));
        void win.setSize(new LogicalSize(w, h));
      }
    },
    [baseSize],
  );

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    if (e.altKey) {
      setOpacity((prev) => {
        const next = prev + (e.deltaY < 0 ? 0.1 : -0.1);
        return Math.max(0.25, Math.min(1, Number(next.toFixed(2))));
      });
    } else {
      applyZoom(zoomPct + (e.deltaY < 0 ? 12 : -12));
    }
  };

  const handleCopy = () => {
    if (!clip) return;
    invoke("copy_image_to_clipboard", { hash: clip.hash })
      .then(() => {
        setCopiedFlash(true);
        setTimeout(() => setCopiedFlash(false), 1200);
      })
      .catch(() => {});
  };

  const handleCycleOpacity = () => {
    setOpacity((prev) => (prev > 0.85 ? 0.7 : prev > 0.55 ? 0.45 : 1));
  };

  return (
    <div
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onWheel={handleWheel}
      onDoubleClick={() => {
        setOpacity(1);
        applyZoom(100);
      }}
      style={{
        width: "100vw",
        height: "100vh",
        position: "relative",
        overflow: "hidden",
        background: "#0b0d12",
        border: `1.5px solid ${hov ? theme.accent : "rgba(255,255,255,0.2)"}`,
        boxSizing: "border-box",
        opacity,
        transition: "opacity 0.12s ease, border-color 0.15s ease",
        userSelect: "none",
      }}
    >
      {/* Surface entièrement déplaçable à la souris */}
      <div
        data-tauri-drag-region
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "grab",
        }}
      >
        {imgUrl ? (
          <img
            src={imgUrl}
            alt=""
            draggable={false}
            data-tauri-drag-region
            style={{
              width: "100%",
              height: "100%",
              objectFit: "contain",
              display: "block",
            }}
          />
        ) : (
          <span style={{ fontSize: 11, color: "#9ca3af", fontFamily: theme.fontUI }}>
            {t("common.loading")}
          </span>
        )}
      </div>

      {/* HUD flottant au survol */}
      <div
        style={{
          position: "absolute",
          top: 6,
          right: 6,
          display: "flex",
          alignItems: "center",
          gap: 4,
          padding: "3px 5px",
          borderRadius: 8,
          background: "rgba(12, 13, 18, 0.82)",
          border: "1px solid rgba(255,255,255,0.14)",
          opacity: hov ? 1 : 0,
          pointerEvents: hov ? "auto" : "none",
          transition: "opacity 0.14s ease",
        }}
      >
        <span
          style={{
            fontSize: 9.5,
            fontFamily: theme.fontMono,
            color: "#d4d4d8",
            padding: "0 4px",
          }}
        >
          {zoomPct}%
        </span>
        <HudBtn title={t("pin.opacity")} onClick={handleCycleOpacity}>
          <span style={{ fontSize: 9.5, fontFamily: theme.fontMono }}>
            {Math.round(opacity * 100)}%
          </span>
        </HudBtn>
        <HudBtn title={t("ctx.copyImage")} onClick={handleCopy}>
          {copiedFlash ? (
            <Ic.Check width={12} height={12} style={{ color: "#10b981" }} />
          ) : (
            <Ic.Copy width={12} height={12} />
          )}
        </HudBtn>
        {clip && (
          <HudBtn
            title={t("ctx.openViewer")}
            onClick={() => invoke("open_image_editor", { clipId: clip.id }).catch(() => {})}
          >
            <Ic.Edit width={12} height={12} />
          </HudBtn>
        )}
        <HudBtn title={t("common.close")} onClick={() => void win.close()} danger>
          <Ic.X width={12} height={12} strokeWidth={2.4} />
        </HudBtn>
      </div>

      {/* Indication discrète en bas au survol */}
      <div
        style={{
          position: "absolute",
          left: 6,
          bottom: 6,
          padding: "2px 7px",
          borderRadius: 6,
          background: "rgba(12, 13, 18, 0.78)",
          color: "#cbd5e1",
          fontSize: 9.5,
          fontFamily: theme.fontUI,
          opacity: hov ? 0.92 : 0,
          pointerEvents: "none",
          transition: "opacity 0.14s ease",
        }}
      >
        {t("pin.hint")}
      </div>
    </div>
  );
}

function HudBtn({
  title,
  onClick,
  danger,
  children,
}: {
  title: string;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  const [hov, setHov] = useState(false);
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        minWidth: 22,
        height: 22,
        padding: "0 4px",
        borderRadius: 5,
        border: "none",
        background: hov ? (danger ? "#ef4444" : "rgba(255,255,255,0.16)") : "transparent",
        color: "#f4f4f5",
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {children}
    </button>
  );
}
