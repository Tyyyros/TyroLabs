import { useEffect, useMemo, useRef, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useI18n } from "../../lib/i18n";
import { Ic } from "../icons";
import type { WindowRect } from "../../types";

type CaptureMode = "image" | "ocr" | "eyedropper";
type ColorFormat = "hex" | "rgb" | "hsl" | "oklch";

interface CaptureData {
  image_path: string;
  windows: WindowRect[];
  monitor: { x: number; y: number; width: number; height: number; scale: number };
  mode: CaptureMode;
}

type Rect = { x: number; y: number; width: number; height: number; title?: string };

const DIM = "rgba(0,0,0,0.46)";
const DRAG_THRESHOLD_CSS = 4;
const LOUPE_GRID = 15; // 15×15 pixels
const LOUPE_SCALE = 8; // ×8 zoom → 120×120 px
const LOUPE_SIZE = LOUPE_GRID * LOUPE_SCALE;
export const PICKED_COLORS_STORAGE_KEY = "tyrolabs_picked_colors";

function preloadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("preload failed"));
    img.src = url;
  });
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function formatRgb(r: number, g: number, b: number, fmt: ColorFormat): string {
  const hex =
    "#" +
    [r, g, b]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  if (fmt === "hex") return hex;
  if (fmt === "rgb") return `rgb(${r}, ${g}, ${b})`;

  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  if (fmt === "hsl") {
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h *= 60;
    }
    return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
  }

  // sRGB -> linear sRGB -> OKLab -> OKLCH (CSS Color 4)
  const toLin = (c: number) =>
    c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  const lr = toLin(rn);
  const lg = toLin(gn);
  const lb = toLin(bn);
  const l_ = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m_ = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s_ = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const b2 = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  const C = Math.hypot(a, b2);
  let H = (Math.atan2(b2, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return `oklch(${(L * 100).toFixed(1)}% ${C.toFixed(3)} ${C < 0.0005 ? 0 : Math.round(H)})`;
}

function rememberPickedColor(hex: string) {
  try {
    const raw = localStorage.getItem(PICKED_COLORS_STORAGE_KEY);
    const list: string[] = raw ? JSON.parse(raw) : [];
    const next = [hex, ...list.filter((c) => c.toUpperCase() !== hex.toUpperCase())].slice(0, 10);
    localStorage.setItem(PICKED_COLORS_STORAGE_KEY, JSON.stringify(next));
  } catch {}
}

export function CaptureOverlay() {
  const { t } = useI18n();
  const [data, setData] = useState<CaptureData | null>(null);
  const [bgUrl, setBgUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));

  const [hovered, setHovered] = useState<Rect | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragEnd, setDragEnd] = useState<{ x: number; y: number } | null>(null);

  // État Pipette couleur
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cursorCss, setCursorCss] = useState<{ x: number; y: number } | null>(null);
  const [pickedRgb, setPickedRgb] = useState<[number, number, number]>([59, 130, 246]);
  const [colorFormat, setColorFormat] = useState<ColorFormat>("hex");

  useEffect(() => {
    const syncViewport = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, []);

  const cssScale = useMemo(() => {
    if (!data || viewport.w <= 0 || viewport.h <= 0) return { x: 1, y: 1 };
    return {
      x: viewport.w / data.monitor.width,
      y: viewport.h / data.monitor.height,
    };
  }, [data, viewport.w, viewport.h]);

  const reset = () => {
    setData(null);
    setBgUrl(null);
    setHovered(null);
    setDragStart(null);
    setDragEnd(null);
    setCursorCss(null);
    setError(null);
    sourceCanvasRef.current = null;
  };

  const closeOverlay = async () => {
    try {
      await invoke("cancel_capture");
    } catch {}
    reset();
    await getCurrentWindow().hide();
  };

  useEffect(() => {
    let cancelled = false;
    let unlistenFn: (() => void) | null = null;

    listen<void>("capture-ready", async () => {
      if (cancelled) return;
      reset();
      try {
        const d = await invoke<CaptureData>("get_capture_data");
        if (cancelled) return;
        const url = `${convertFileSrc(d.image_path)}?v=${Date.now()}`;
        const loadedImg = await preloadImage(url);
        if (cancelled) return;

        if (d.mode === "eyedropper") {
          const c = document.createElement("canvas");
          c.width = loadedImg.naturalWidth || d.monitor.width;
          c.height = loadedImg.naturalHeight || d.monitor.height;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(loadedImg, 0, 0, c.width, c.height);
          }
          sourceCanvasRef.current = c;
        }

        setViewport({ w: window.innerWidth, h: window.innerHeight });
        setData(d);
        setBgUrl(url);
        await nextPaint();
        await getCurrentWindow().show();
        await getCurrentWindow().setFocus();
        requestAnimationFrame(() => {
          if (!cancelled) {
            setViewport({ w: window.innerWidth, h: window.innerHeight });
          }
        });
      } catch (e) {
        if (!cancelled) {
          setError(String(e));
          await getCurrentWindow().show();
        }
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenFn = fn;
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void closeOverlay();
      } else if (e.key === "1") {
        setColorFormat("hex");
      } else if (e.key === "2") {
        setColorFormat("rgb");
      } else if (e.key === "3") {
        setColorFormat("hsl");
      } else if (e.key === "4") {
        setColorFormat("oklch");
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKey);
      unlistenFn?.();
    };
  }, []);

  const updateEyedropperAt = (clientX: number, clientY: number) => {
    setCursorCss({ x: clientX, y: clientY });
    const src = sourceCanvasRef.current;
    if (!src || !data) return;
    const sctx = src.getContext("2d", { willReadFrequently: true });
    if (!sctx) return;

    const px = Math.max(0, Math.min(src.width - 1, Math.floor((clientX / Math.max(1, viewport.w)) * src.width)));
    const py = Math.max(0, Math.min(src.height - 1, Math.floor((clientY / Math.max(1, viewport.h)) * src.height)));
    const pixel = sctx.getImageData(px, py, 1, 1).data;
    setPickedRgb([pixel[0], pixel[1], pixel[2]]);

    const loupe = loupeCanvasRef.current;
    if (!loupe) return;
    const lctx = loupe.getContext("2d");
    if (!lctx) return;
    const half = Math.floor(LOUPE_GRID / 2);
    lctx.clearRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
    lctx.fillStyle = "#111318";
    lctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
    lctx.imageSmoothingEnabled = false;
    lctx.drawImage(
      src,
      px - half,
      py - half,
      LOUPE_GRID,
      LOUPE_GRID,
      0,
      0,
      LOUPE_SIZE,
      LOUPE_SIZE,
    );

    // Grille pixel légère
    lctx.strokeStyle = "rgba(255,255,255,0.12)";
    lctx.lineWidth = 1;
    for (let i = 1; i < LOUPE_GRID; i++) {
      const pos = i * LOUPE_SCALE + 0.5;
      lctx.beginPath();
      lctx.moveTo(pos, 0);
      lctx.lineTo(pos, LOUPE_SIZE);
      lctx.stroke();
      lctx.beginPath();
      lctx.moveTo(0, pos);
      lctx.lineTo(LOUPE_SIZE, pos);
      lctx.stroke();
    }

    // Réticule pixel central
    const cx = half * LOUPE_SCALE;
    lctx.strokeStyle = "#ffffff";
    lctx.lineWidth = 2;
    lctx.strokeRect(cx + 0.5, cx + 0.5, LOUPE_SCALE - 1, LOUPE_SCALE - 1);
    lctx.strokeStyle = "#000000";
    lctx.lineWidth = 1;
    lctx.strokeRect(cx - 0.5, cx - 0.5, LOUPE_SCALE + 1, LOUPE_SCALE + 1);
  };

  const commitEyedropper = () => {
    const [r, g, b] = pickedRgb;
    const hex = formatRgb(r, g, b, "hex");
    const formatted = formatRgb(r, g, b, colorFormat);
    rememberPickedColor(hex);
    invoke("complete_eyedropper", { colorText: formatted })
      .catch((e) => console.error("[complete_eyedropper] failed:", e))
      .finally(async () => {
        reset();
        await getCurrentWindow().hide();
      });
  };

  const dragRect: Rect | null = useMemo(() => {
    if (!dragStart || !dragEnd) return null;
    const x = Math.min(dragStart.x, dragEnd.x);
    const y = Math.min(dragStart.y, dragEnd.y);
    const w = Math.abs(dragEnd.x - dragStart.x);
    const h = Math.abs(dragEnd.y - dragStart.y);
    const tx = DRAG_THRESHOLD_CSS / cssScale.x;
    const ty = DRAG_THRESHOLD_CSS / cssScale.y;
    if (w < tx || h < ty) return null;
    return { x, y, width: w, height: h };
  }, [dragStart, dragEnd, cssScale]);

  const selection: Rect | null = dragRect ?? hovered;

  const physOf = (e: React.MouseEvent) => ({
    x: e.clientX / cssScale.x,
    y: e.clientY / cssScale.y,
  });

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button === 2) {
      e.preventDefault();
      void closeOverlay();
      return;
    }
    if (e.button !== 0) return;
    if (data?.mode === "eyedropper") {
      updateEyedropperAt(e.clientX, e.clientY);
      commitEyedropper();
      return;
    }
    const p = physOf(e);
    setDragStart(p);
    setDragEnd(p);
    setHovered(null);
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (data?.mode === "eyedropper") {
      updateEyedropperAt(e.clientX, e.clientY);
      return;
    }
    const p = physOf(e);
    if (dragStart) {
      setDragEnd(p);
      return;
    }
    if (!data) {
      setHovered(null);
      return;
    }
    const found = data.windows.find(
      (w) => p.x >= w.x && p.x <= w.x + w.width && p.y >= w.y && p.y <= w.y + w.height,
    );
    setHovered(found ?? null);
  };

  const onMouseUp = (e: React.MouseEvent) => {
    if (data?.mode === "eyedropper") return;
    if (!dragStart) return;
    const end = physOf(e);
    setDragEnd(end);
    const x = Math.min(dragStart.x, end.x);
    const y = Math.min(dragStart.y, end.y);
    const w = Math.abs(end.x - dragStart.x);
    const h = Math.abs(end.y - dragStart.y);
    setDragStart(null);

    const tx = DRAG_THRESHOLD_CSS / cssScale.x;
    const ty = DRAG_THRESHOLD_CSS / cssScale.y;
    if (w >= tx && h >= ty) {
      commit({ x, y, width: w, height: h });
      return;
    }
    if (!data) return;
    const win = data.windows.find(
      (wd) =>
        end.x >= wd.x &&
        end.x <= wd.x + wd.width &&
        end.y >= wd.y &&
        end.y <= wd.y + wd.height,
    );
    if (win) {
      commit({
        x: win.x,
        y: win.y,
        width: win.width,
        height: win.height,
        title: win.title,
      });
    } else {
      commit({ x: 0, y: 0, width: data.monitor.width, height: data.monitor.height });
    }
  };

  const commit = (rect: Rect) => {
    const mode = data?.mode ?? "image";
    if (mode === "ocr") {
      runOcr(rect);
      return;
    }
    invoke("save_capture_area", {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    })
      .then(async () => {
        reset();
        await getCurrentWindow().hide();
      })
      .catch((e) => {
        console.error(e);
        setError(String(e));
      });
  };

  const runOcr = (rect: Rect) => {
    invoke("ocr_capture_area", {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    })
      .catch((e) => {
        console.error("[ocr_capture_area] failed:", e);
      })
      .finally(async () => {
        reset();
        await getCurrentWindow().hide();
      });
  };

  if (!data && !error) return null;

  if (error) {
    return (
      <div
        style={{
          width: "100vw",
          height: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "rgba(0,0,0,0.85)",
          color: "#ef4444",
          flexDirection: "column",
          gap: 10,
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <div style={{ fontSize: 16, fontWeight: 600 }}>{t("capture.error.title")}</div>
        <div style={{ fontSize: 13, opacity: 0.8 }}>{error}</div>
        <button
          onClick={closeOverlay}
          style={{
            marginTop: 16,
            padding: "8px 18px",
            background: "#ef4444",
            color: "#fff",
            border: "none",
            borderRadius: 7,
            cursor: "pointer",
            fontWeight: 600,
          }}
        >
          {t("common.close")}
        </button>
      </div>
    );
  }

  if (!data || !bgUrl) return null;

  // Mode Pipette couleur plein écran avec loupe ×8
  if (data.mode === "eyedropper") {
    const [r, g, b] = pickedRgb;
    const hex = formatRgb(r, g, b, "hex");
    const activeFormatted = formatRgb(r, g, b, colorFormat);
    const lx = cursorCss
      ? cursorCss.x + 22 + 190 > viewport.w
        ? cursorCss.x - 196
        : cursorCss.x + 22
      : 40;
    const ly = cursorCss
      ? cursorCss.y + 22 + 172 > viewport.h
        ? cursorCss.y - 176
        : cursorCss.y + 22
      : 40;

    return (
      <div
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onContextMenu={(e) => {
          e.preventDefault();
          void closeOverlay();
        }}
        style={{
          position: "fixed",
          inset: 0,
          cursor: "crosshair",
          userSelect: "none",
          overflow: "hidden",
        }}
      >
        <img
          src={bgUrl}
          alt=""
          draggable={false}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: "100%",
            height: "100%",
            objectFit: "fill",
            display: "block",
            pointerEvents: "none",
          }}
        />

        {/* Loupe ×8 + valeurs couleur */}
        {cursorCss && (
          <div
            style={{
              position: "fixed",
              left: Math.max(8, lx),
              top: Math.max(8, ly),
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 7,
              padding: 8,
              borderRadius: 14,
              background: "rgba(12, 13, 18, 0.9)",
              border: `1.5px solid ${hex}`,
              boxShadow: "0 14px 36px rgba(0,0,0,0.55)",
              pointerEvents: "none",
              zIndex: 25,
            }}
          >
            <canvas
              ref={loupeCanvasRef}
              width={LOUPE_SIZE}
              height={LOUPE_SIZE}
              style={{
                width: LOUPE_SIZE,
                height: LOUPE_SIZE,
                borderRadius: "50%",
                border: "2px solid rgba(255,255,255,0.28)",
                display: "block",
              }}
            />
            <div style={{ display: "flex", alignItems: "center", gap: 7, width: "100%" }}>
              <span
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 5,
                  background: hex,
                  border: "1.5px solid rgba(255,255,255,0.45)",
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: "#F8FAFC",
                  whiteSpace: "nowrap",
                }}
              >
                {activeFormatted}
              </span>
            </div>
          </div>
        )}

        {/* Bandeau d'aide supérieur */}
        <div
          style={{
            position: "fixed",
            top: 16,
            left: "50%",
            transform: "translateX(-50%)",
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "7px 14px",
            borderRadius: 99,
            background: "rgba(12, 12, 16, 0.86)",
            border: `1px solid ${hex}`,
            color: "#F4F4F5",
            fontSize: 12,
            fontFamily: "system-ui, sans-serif",
            boxShadow: "0 8px 28px rgba(0,0,0,0.45)",
            pointerEvents: "none",
            zIndex: 20,
            whiteSpace: "nowrap",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#38BDF8", fontWeight: 700 }}>
            <Ic.Pipette width={14} height={14} strokeWidth={2.2} />
            {t("capture.mode.eyedropper")}
          </span>
          <span style={{ opacity: 0.35 }}>|</span>
          <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: 11, opacity: 0.9 }}>
            [1] HEX · [2] RGB · [3] HSL · [4] OKLCH
          </span>
          <span style={{ opacity: 0.35 }}>|</span>
          <span style={{ opacity: 0.82, fontSize: 11.5 }}>{t("capture.hint.esc")}</span>
        </div>
      </div>
    );
  }

  const isOcr = data.mode === "ocr";
  const highlight = isOcr ? "#F59E0B" : "#3B82F6";

  const cssSel = selection
    ? {
        x: selection.x * cssScale.x,
        y: selection.y * cssScale.y,
        width: selection.width * cssScale.x,
        height: selection.height * cssScale.y,
        title: selection.title,
      }
    : null;

  return (
    <div
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onContextMenu={(e) => {
        e.preventDefault();
        void closeOverlay();
      }}
      style={{
        position: "fixed",
        inset: 0,
        cursor: "crosshair",
        userSelect: "none",
        overflow: "hidden",
      }}
    >
      <img
        src={bgUrl}
        alt=""
        draggable={false}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: "100%",
          height: "100%",
          objectFit: "fill",
          display: "block",
          pointerEvents: "none",
          userSelect: "none",
        }}
      />
      {cssSel ? (
        <>
          <div style={{ position: "absolute", left: 0, top: 0, width: "100%", height: cssSel.y, background: DIM, pointerEvents: "none" }} />
          <div style={{ position: "absolute", left: 0, top: cssSel.y + cssSel.height, width: "100%", height: `calc(100% - ${cssSel.y + cssSel.height}px)`, background: DIM, pointerEvents: "none" }} />
          <div style={{ position: "absolute", left: 0, top: cssSel.y, width: cssSel.x, height: cssSel.height, background: DIM, pointerEvents: "none" }} />
          <div style={{ position: "absolute", left: cssSel.x + cssSel.width, top: cssSel.y, width: `calc(100% - ${cssSel.x + cssSel.width}px)`, height: cssSel.height, background: DIM, pointerEvents: "none" }} />
          <div
            style={{
              position: "absolute",
              left: cssSel.x,
              top: cssSel.y,
              width: cssSel.width,
              height: cssSel.height,
              border: `2px solid ${highlight}`,
              boxShadow: "0 0 0 1px rgba(0,0,0,0.4)",
              boxSizing: "border-box",
              pointerEvents: "none",
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-end",
            }}
          >
            <div
              style={{
                background: highlight,
                color: "#fff",
                fontSize: 10.5,
                padding: "2px 8px",
                borderRadius: "0 0 0 5px",
                fontWeight: 600,
                maxWidth: "100%",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                fontFamily: "system-ui, sans-serif",
              }}
            >
              {dragRect
                ? `${Math.round(selection!.width)} × ${Math.round(selection!.height)}`
                : selection!.title || t("capture.window.fallback")}
            </div>
          </div>
        </>
      ) : (
        <div style={{ position: "absolute", inset: 0, background: DIM, pointerEvents: "none" }} />
      )}

      {/* Mode badge & hint pill */}
      <div
        style={{
          position: "fixed",
          top: 16,
          left: "50%",
          transform: "translateX(-50%)",
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "7px 14px",
          borderRadius: 99,
          background: "rgba(12, 12, 16, 0.82)",
          backdropFilter: "blur(10px)",
          border: `1px solid ${highlight}`,
          color: "#F4F4F5",
          fontSize: 12,
          fontFamily: "system-ui, sans-serif",
          boxShadow: "0 8px 28px rgba(0,0,0,0.45)",
          pointerEvents: "none",
          zIndex: 20,
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: highlight, fontWeight: 700 }}>
          {isOcr ? <Ic.ScanText width={14} height={14} strokeWidth={2.2} /> : <Ic.Camera width={14} height={14} strokeWidth={2.2} />}
          {isOcr ? t("capture.mode.ocr") : t("capture.mode.image")}
        </span>
        <span style={{ opacity: 0.35 }}>|</span>
        <span style={{ opacity: 0.85, fontSize: 11.5 }}>{t("capture.hint.esc")}</span>
      </div>
    </div>
  );
}
