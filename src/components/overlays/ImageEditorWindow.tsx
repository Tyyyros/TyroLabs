import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type { AnyClip, AppSettings, ImageClip, ThemeId } from "../../types";
import { isImageClip } from "../../types";
import { THEMES } from "../../themes";
import { ThemeProvider, useTheme } from "../../lib/theme";
import { I18nProvider, useI18n } from "../../lib/i18n";
import type { Lang } from "../../lib/strings";
import { C, hexToRgba } from "../../lib/colors";
import { resolveImageAsset } from "../../lib/image-assets";
import { copyTextSilently } from "../../lib/clipboard-store";
import { useToast } from "../../hooks/useToast";
import { Toast } from "../ui/Toast";
import { Ic } from "../icons";
import { WinBtn } from "../layout/WinBtn";

type Tool = "select" | "crop" | "arrow" | "rect" | "highlight" | "blur" | "text";
type CanvasBg = "transparent" | "#ffffff" | "#111318";
type ResizeHandle = "nw" | "ne" | "sw" | "se";

interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PhotoLayer {
  id: string;
  src: string;
  x: number;
  y: number;
  w: number;
  h: number;
  naturalW: number;
  naturalH: number;
}

type Annotation =
  | { kind: "arrow"; x1: number; y1: number; x2: number; y2: number; color: string; size: number }
  | { kind: "rect"; x: number; y: number; w: number; h: number; color: string; size: number }
  | { kind: "highlight"; x: number; y: number; w: number; h: number; color: string }
  | { kind: "blur"; x: number; y: number; w: number; h: number; blockSize: number }
  | { kind: "text"; x: number; y: number; text: string; color: string; fontSize: number };

interface EditorSnapshot {
  /** Visible canvas rect in base-image coordinates (can expand beyond base image for collages!) */
  canvas: RectBox;
  layers: PhotoLayer[];
  annotations: Annotation[];
}

const SWATCHES = [
  "#ef4444",
  "#f59e0b",
  "#facc15",
  "#10b981",
  "#38bdf8",
  "#a855f7",
  "#ffffff",
  "#111827",
];

const STROKE_SIZES = [2, 4, 7];

function normalizeRect(x1: number, y1: number, x2: number, y2: number): RectBox {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  };
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  size: number,
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 2) return;
  const angle = Math.atan2(dy, dx);
  const headLen = Math.max(12, size * 4.2);
  const headAngle = Math.PI / 7;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = size;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 4;

  const shaftEndX = x2 - Math.cos(angle) * (headLen * 0.65);
  const shaftEndY = y2 - Math.sin(angle) * (headLen * 0.65);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(shaftEndX, shaftEndY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(
    x2 - headLen * Math.cos(angle - headAngle),
    y2 - headLen * Math.sin(angle - headAngle),
  );
  ctx.lineTo(
    x2 - headLen * Math.cos(angle + headAngle),
    y2 - headLen * Math.sin(angle + headAngle),
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPixelate(ctx: CanvasRenderingContext2D, box: RectBox, blockSize: number) {
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const w = Math.min(ctx.canvas.width - x, Math.ceil(box.w));
  const h = Math.min(ctx.canvas.height - y, Math.ceil(box.h));
  if (w < 2 || h < 2) return;

  const bs = Math.max(6, blockSize);
  const smallW = Math.max(1, Math.ceil(w / bs));
  const smallH = Math.max(1, Math.ceil(h / bs));

  const tmp = document.createElement("canvas");
  tmp.width = smallW;
  tmp.height = smallH;
  const tctx = tmp.getContext("2d");
  if (!tctx) return;

  tctx.imageSmoothingEnabled = true;
  tctx.drawImage(ctx.canvas, x, y, w, h, 0, 0, smallW, smallH);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, smallW, smallH, x, y, w, h);
  ctx.restore();
}

function drawAnnotation(ctx: CanvasRenderingContext2D, ann: Annotation, origin: RectBox) {
  const ox = -origin.x;
  const oy = -origin.y;

  if (ann.kind === "blur") {
    drawPixelate(
      ctx,
      { x: ann.x + ox, y: ann.y + oy, w: ann.w, h: ann.h },
      ann.blockSize,
    );
    return;
  }
  if (ann.kind === "highlight") {
    ctx.save();
    ctx.fillStyle = hexToRgba(ann.color, 0.36);
    ctx.fillRect(ann.x + ox, ann.y + oy, ann.w, ann.h);
    ctx.restore();
    return;
  }
  if (ann.kind === "rect") {
    ctx.save();
    ctx.strokeStyle = ann.color;
    ctx.lineWidth = ann.size;
    ctx.lineJoin = "round";
    ctx.shadowColor = "rgba(0,0,0,0.32)";
    ctx.shadowBlur = 4;
    ctx.strokeRect(ann.x + ox, ann.y + oy, ann.w, ann.h);
    ctx.restore();
    return;
  }
  if (ann.kind === "arrow") {
    drawArrow(ctx, ann.x1 + ox, ann.y1 + oy, ann.x2 + ox, ann.y2 + oy, ann.color, ann.size);
    return;
  }
  if (ann.kind === "text") {
    ctx.save();
    ctx.font = `700 ${ann.fontSize}px "Space Grotesk", "Segoe UI", sans-serif`;
    ctx.textBaseline = "top";
    const lines = ann.text.split("\n");
    const lineHeight = ann.fontSize * 1.22;
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, ann.fontSize * 0.16);
    ctx.strokeStyle = ann.color === "#111827" ? "rgba(255,255,255,0.9)" : "rgba(0,0,0,0.78)";
    ctx.fillStyle = ann.color;
    lines.forEach((line, idx) => {
      const ly = ann.y + oy + idx * lineHeight;
      ctx.strokeText(line, ann.x + ox, ly);
      ctx.fillText(line, ann.x + ox, ly);
    });
    ctx.restore();
  }
}

function bytesToObjectUrl(bytes: Uint8Array, mime = "image/png"): string {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  return URL.createObjectURL(blob);
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image load failed"));
    img.src = src;
  });
}

export function ImageEditorWindowRoot() {
  const [boot, setBoot] = useState<{ lang: Lang; theme: ThemeId } | null>(null);

  useEffect(() => {
    invoke<AppSettings>("get_app_settings")
      .then((s) => {
        const lang: Lang = s.language === "en" ? "en" : "fr";
        const theme: ThemeId =
          s.theme && s.theme in THEMES ? (s.theme as ThemeId) : "command";
        setBoot({ lang, theme });
      })
      .catch(() => setBoot({ lang: "fr", theme: "command" }));
  }, []);

  if (!boot) return null;

  return (
    <I18nProvider initialLang={boot.lang}>
      <ThemeProvider theme={THEMES[boot.theme]}>
        <ImageEditorWorkspace />
      </ThemeProvider>
    </I18nProvider>
  );
}

const win = getCurrentWindow();

function ImageEditorWorkspace() {
  const theme = useTheme();
  const { t } = useI18n();
  const { toast, fire } = useToast();

  const [clipId, setClipId] = useState<number>(0);
  const [clip, setClip] = useState<ImageClip | null>(null);
  const [baseImg, setBaseImg] = useState<HTMLImageElement | null>(null);
  const [loadError, setLoadError] = useState(false);

  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState<string>("#ef4444");
  const [strokeSize, setStrokeSize] = useState<number>(4);
  const [canvasBg, setCanvasBg] = useState<CanvasBg>("transparent");
  const [zoom, setZoom] = useState<number>(1);
  const [fitMode, setFitMode] = useState<boolean>(true);
  const [busy, setBusy] = useState<"copy" | "save" | "saveCopy" | "ocr" | "paste" | null>(null);
  const [dropActive, setDropActive] = useState(false);

  const [history, setHistory] = useState<EditorSnapshot[]>([]);
  const [histIdx, setHistIdx] = useState<number>(0);

  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [draftAnn, setDraftAnn] = useState<Annotation | null>(null);
  const [cropDraft, setCropDraft] = useState<RectBox | null>(null);
  const [textDraft, setTextDraft] = useState<{ imgX: number; imgY: number; value: string } | null>(
    null,
  );

  // Cache HTMLImageElement par URL de calque pour rendu 60fps synchrone
  const layerImgCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const objectUrlsRef = useRef<string[]>([]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const layerDragRef = useRef<{
    mode: "move" | ResizeHandle;
    layerId: string;
    startPt: { x: number; y: number };
    orig: PhotoLayer;
    working: PhotoLayer;
  } | null>(null);
  const [liveLayerOverride, setLiveLayerOverride] = useState<PhotoLayer | null>(null);

  const current: EditorSnapshot | null = history[histIdx] ?? null;
  const isDirty = histIdx > 0;
  const canUndo = histIdx > 0;
  const canRedo = histIdx < history.length - 1;

  // Nettoyage des Object URLs créées pour les photos collées
  useEffect(() => {
    return () => {
      for (const u of objectUrlsRef.current) URL.revokeObjectURL(u);
    };
  }, []);

  // Hydrate le clipId initial depuis l'état Rust + écoute les changements live
  useEffect(() => {
    let cancelled = false;
    invoke<number>("get_editor_clip_id")
      .then((id) => {
        if (!cancelled && id > 0) setClipId(id);
      })
      .catch((err) => console.error("[get_editor_clip_id] failed:", err));

    let unlisten: (() => void) | undefined;
    listen<number>("editor://load-clip", (e) => {
      if (!cancelled && typeof e.payload === "number" && e.payload > 0) {
        setClipId(e.payload);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Charge les métadonnées + l'image de base du clip sélectionné (IPC O(1) via `get_clip`)
  useEffect(() => {
    if (!clipId) return;
    let alive = true;
    // Libère les Blob URLs & cache de calques du clip précédent pour éviter toute fuite mémoire.
    for (const u of objectUrlsRef.current) URL.revokeObjectURL(u);
    objectUrlsRef.current = [];
    layerImgCacheRef.current.clear();

    setLoadError(false);
    setBaseImg(null);
    setSelectedLayerId(null);
    setCropDraft(null);
    setTextDraft(null);

    invoke<AnyClip>("get_clip", { id: clipId })
      .then(async (found) => {
        if (!alive) return;
        if (!found || !isImageClip(found)) {
          setLoadError(true);
          return;
        }
        setClip(found);
        const url = await resolveImageAsset(found.hash);
        if (!alive) return;
        const img = await loadImageElement(url);
        if (!alive) return;
        setBaseImg(img);
        const init: EditorSnapshot = {
          canvas: { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight },
          layers: [],
          annotations: [],
        };
        setHistory([init]);
        setHistIdx(0);
        setFitMode(true);
      })
      .catch(() => {
        if (alive) setLoadError(true);
      });

    return () => {
      alive = false;
    };
  }, [clipId]);

  const computeFitZoom = useCallback(() => {
    if (!stageRef.current || !current) return 1;
    const rect = stageRef.current.getBoundingClientRect();
    const pad = 44;
    const availW = Math.max(120, rect.width - pad);
    const availH = Math.max(120, rect.height - pad);
    const ratio = Math.min(availW / current.canvas.w, availH / current.canvas.h, 1);
    return Math.max(0.12, Math.round(ratio * 100) / 100);
  }, [current]);

  useEffect(() => {
    if (!fitMode || !current) return;
    const update = () => setZoom(computeFitZoom());
    update();
    const ro = new ResizeObserver(update);
    if (stageRef.current) ro.observe(stageRef.current);
    return () => ro.disconnect();
  }, [fitMode, current, computeFitZoom]);

  const pushSnapshot = useCallback(
    (next: EditorSnapshot) => {
      const MAX_UNDO = 50;
      setHistory((prev) => {
        const sliced = prev.slice(0, histIdx + 1);
        sliced.push(next);
        return sliced.length > MAX_UNDO ? sliced.slice(sliced.length - MAX_UNDO) : sliced;
      });
      setHistIdx((i) => Math.min(MAX_UNDO - 1, i + 1));
    },
    [histIdx],
  );

  const handleUndo = useCallback(() => {
    setHistIdx((i) => Math.max(0, i - 1));
    setCropDraft(null);
  }, []);

  const handleRedo = useCallback(() => {
    setHistIdx((i) => Math.min(history.length - 1, i + 1));
    setCropDraft(null);
  }, [history.length]);

  const renderScene = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      snap: EditorSnapshot,
      includeOverlays: boolean,
    ) => {
      const { canvas: box, layers, annotations } = snap;
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

      if (canvasBg !== "transparent") {
        ctx.fillStyle = canvasBg;
        ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      }

      if (baseImg) {
        ctx.drawImage(baseImg, -box.x, -box.y);
      }

      // Calques photo collés (collages)
      for (const layer of layers) {
        const effective =
          includeOverlays && liveLayerOverride && liveLayerOverride.id === layer.id
            ? liveLayerOverride
            : layer;
        const el = layerImgCacheRef.current.get(effective.src);
        if (el) {
          ctx.drawImage(
            el,
            effective.x - box.x,
            effective.y - box.y,
            effective.w,
            effective.h,
          );
        }
      }

      // Annotations au-dessus de tout
      for (const ann of annotations) {
        drawAnnotation(ctx, ann, box);
      }
      if (includeOverlays && draftAnn) {
        drawAnnotation(ctx, draftAnn, box);
      }

      // Cadre de sélection du calque photo actif
      if (includeOverlays && tool === "select" && selectedLayerId) {
        const layer =
          liveLayerOverride && liveLayerOverride.id === selectedLayerId
            ? liveLayerOverride
            : layers.find((l) => l.id === selectedLayerId);
        if (layer) {
          const lx = layer.x - box.x;
          const ly = layer.y - box.y;
          const inv = 1 / zoom;
          ctx.save();
          ctx.strokeStyle = theme.accent;
          ctx.lineWidth = Math.max(1.5, 2 * inv);
          ctx.setLineDash([5 * inv, 3 * inv]);
          ctx.strokeRect(lx, ly, layer.w, layer.h);
          ctx.setLineDash([]);

          // 4 poignées de redimensionnement aux coins
          const hs = Math.max(8, 10 * inv);
          const handles: Array<[number, number]> = [
            [lx, ly],
            [lx + layer.w, ly],
            [lx, ly + layer.h],
            [lx + layer.w, ly + layer.h],
          ];
          for (const [hx, hy] of handles) {
            ctx.fillStyle = "#ffffff";
            ctx.strokeStyle = theme.accent;
            ctx.lineWidth = Math.max(1.5, 2 * inv);
            ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
            ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
          }
          ctx.restore();
        }
      }

      // Overlay de recadrage
      if (includeOverlays && tool === "crop" && cropDraft && cropDraft.w > 2 && cropDraft.h > 2) {
        const rx = cropDraft.x - box.x;
        const ry = cropDraft.y - box.y;
        ctx.save();
        ctx.fillStyle = "rgba(0,0,0,0.48)";
        ctx.fillRect(0, 0, ctx.canvas.width, ry);
        ctx.fillRect(0, ry + cropDraft.h, ctx.canvas.width, ctx.canvas.height - (ry + cropDraft.h));
        ctx.fillRect(0, ry, rx, cropDraft.h);
        ctx.fillRect(rx + cropDraft.w, ry, ctx.canvas.width - (rx + cropDraft.w), cropDraft.h);

        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = Math.max(2, 2 / zoom);
        ctx.setLineDash([6 / zoom, 4 / zoom]);
        ctx.strokeRect(rx, ry, cropDraft.w, cropDraft.h);
        ctx.restore();
      }
    },
    [baseImg, canvasBg, cropDraft, draftAnn, liveLayerOverride, selectedLayerId, theme.accent, tool, zoom],
  );

  // Rendu canvas principal : ne réalloue le backing store GPU QUE si les dimensions changent.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !baseImg || !current) return;
    const nextW = Math.max(1, Math.round(current.canvas.w));
    const nextH = Math.max(1, Math.round(current.canvas.h));
    if (canvas.width !== nextW) canvas.width = nextW;
    if (canvas.height !== nextH) canvas.height = nextH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, nextW, nextH);
    renderScene(ctx, current, true);
  }, [baseImg, current, renderScene]);

  // Ajoute une image collée ou déposée en tant que calque photo déplaçable/redimensionnable
  const insertPhotoLayer = useCallback(
    async (
      src: string,
      placement: "auto" | "right" | "bottom" | { x: number; y: number } = "auto",
    ) => {
      if (!current) return;
      const img = await loadImageElement(src);
      layerImgCacheRef.current.set(src, img);

      const id = `layer_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const natW = img.naturalWidth;
      const natH = img.naturalHeight;
      let nextCanvas = { ...current.canvas };
      let x = current.canvas.x;
      let y = current.canvas.y;
      let w = natW;
      let h = natH;

      if (placement === "right") {
        // Ajoute proprement à droite (collage côte à côte) avec même hauteur si souhaité
        const targetH = Math.min(natH, current.canvas.h);
        const scale = targetH / natH;
        w = Math.round(natW * scale);
        h = Math.round(natH * scale);
        const gap = 12;
        x = current.canvas.x + current.canvas.w + gap;
        y = current.canvas.y + Math.round((current.canvas.h - h) / 2);
        nextCanvas = {
          ...nextCanvas,
          w: nextCanvas.w + gap + w,
        };
      } else if (placement === "bottom") {
        const targetW = Math.min(natW, current.canvas.w);
        const scale = targetW / natW;
        w = Math.round(natW * scale);
        h = Math.round(natH * scale);
        const gap = 12;
        x = current.canvas.x + Math.round((current.canvas.w - w) / 2);
        y = current.canvas.y + current.canvas.h + gap;
        nextCanvas = {
          ...nextCanvas,
          h: nextCanvas.h + gap + h,
        };
      } else {
        // Centre dans le canevas (redimensionné à max 65% si plus grand que le canevas)
        const maxW = current.canvas.w * 0.68;
        const maxH = current.canvas.h * 0.68;
        const scale = Math.min(1, maxW / natW, maxH / natH);
        w = Math.max(32, Math.round(natW * scale));
        h = Math.max(32, Math.round(natH * scale));
        if (typeof placement === "object") {
          x = Math.round(placement.x - w / 2);
          y = Math.round(placement.y - h / 2);
        } else {
          const offset = (current.layers.length % 5) * 18;
          x = Math.round(current.canvas.x + (current.canvas.w - w) / 2 + offset);
          y = Math.round(current.canvas.y + (current.canvas.h - h) / 2 + offset);
        }
      }

      const newLayer: PhotoLayer = { id, src, x, y, w, h, naturalW: natW, naturalH: natH };
      pushSnapshot({
        canvas: nextCanvas,
        layers: [...current.layers, newLayer],
        annotations: current.annotations,
      });
      setSelectedLayerId(id);
      setTool("select");
      if (placement === "right" || placement === "bottom") {
        setFitMode(true);
      }
      fire(t("viewer.collage.added"));
    },
    [current, fire, pushSnapshot, t],
  );

  // Coller une photo depuis le presse-papiers OS (via Rust CF_DIB/PNG/CF_HDROP)
  const handlePastePhoto = useCallback(
    async (placement: "auto" | "right" | "bottom" = "auto") => {
      if (busy || !current) return;
      setBusy("paste");
      try {
        const bytes = await invoke<number[]>("read_clipboard_image_png");
        const url = bytesToObjectUrl(new Uint8Array(bytes), "image/png");
        objectUrlsRef.current.push(url);
        await insertPhotoLayer(url, placement);
      } catch (e) {
        console.error("[read_clipboard_image_png] failed:", e);
        fire(t("viewer.collage.no_image"));
      } finally {
        setBusy(null);
      }
    },
    [busy, current, fire, insertPhotoLayer, t],
  );

  // Étendre le canevas (+Droite / +Bas) ou ajuster automatiquement à tous les calques
  const expandCanvas = useCallback(
    (dir: "right" | "bottom" | "fit") => {
      if (!current || !baseImg) return;
      if (dir === "right") {
        const addW = Math.max(240, Math.round(current.canvas.w * 0.45));
        pushSnapshot({
          ...current,
          canvas: { ...current.canvas, w: current.canvas.w + addW },
        });
        setFitMode(true);
        return;
      }
      if (dir === "bottom") {
        const addH = Math.max(200, Math.round(current.canvas.h * 0.45));
        pushSnapshot({
          ...current,
          canvas: { ...current.canvas, h: current.canvas.h + addH },
        });
        setFitMode(true);
        return;
      }
      // Fit : englobe l'image de base (dans la zone courante) + tous les calques photo
      let minX = current.canvas.x;
      let minY = current.canvas.y;
      let maxX = current.canvas.x + current.canvas.w;
      let maxY = current.canvas.y + current.canvas.h;
      for (const l of current.layers) {
        minX = Math.min(minX, Math.floor(l.x));
        minY = Math.min(minY, Math.floor(l.y));
        maxX = Math.max(maxX, Math.ceil(l.x + l.w));
        maxY = Math.max(maxY, Math.ceil(l.y + l.h));
      }
      pushSnapshot({
        ...current,
        canvas: { x: minX, y: minY, w: Math.max(10, maxX - minX), h: Math.max(10, maxY - minY) },
      });
      setFitMode(true);
    },
    [baseImg, current, pushSnapshot],
  );

  const deleteSelectedLayer = useCallback(() => {
    if (!current || !selectedLayerId) return;
    pushSnapshot({
      ...current,
      layers: current.layers.filter((l) => l.id !== selectedLayerId),
    });
    setSelectedLayerId(null);
  }, [current, pushSnapshot, selectedLayerId]);

  const bringSelectedToFront = useCallback(() => {
    if (!current || !selectedLayerId) return;
    const target = current.layers.find((l) => l.id === selectedLayerId);
    if (!target) return;
    pushSnapshot({
      ...current,
      layers: [...current.layers.filter((l) => l.id !== selectedLayerId), target],
    });
  }, [current, pushSnapshot, selectedLayerId]);

  // Export PNG aplati (sans poignées ni overlay de crop)
  const exportCanvasPngBytes = useCallback(async (): Promise<number[]> => {
    if (!baseImg || !current) throw new Error("canvas not ready");
    const clean = document.createElement("canvas");
    clean.width = Math.max(1, Math.round(current.canvas.w));
    clean.height = Math.max(1, Math.round(current.canvas.h));
    const ctx = clean.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    renderScene(ctx, current, false);

    const blob = await new Promise<Blob>((resolve, reject) => {
      clean.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
        "image/png",
      );
    });
    const buf = await blob.arrayBuffer();
    return Array.from(new Uint8Array(buf));
  }, [baseImg, current, renderScene]);

  const handleCopy = useCallback(async () => {
    if (busy) return;
    setBusy("copy");
    try {
      const pngBytes = await exportCanvasPngBytes();
      await invoke("copy_png_bytes_to_clipboard", { pngBytes });
      fire(t("toast.image_copied"));
    } catch (e) {
      console.error("[editor copy] failed:", e);
      fire(t("toast.copy.failed"));
    } finally {
      setBusy(null);
    }
  }, [busy, exportCanvasPngBytes, fire, t]);

  const handleSave = useCallback(
    async (mode: "replace" | "copy") => {
      if (busy || !clip) return;
      setBusy(mode === "replace" ? "save" : "saveCopy");
      try {
        const pngBytes = await exportCanvasPngBytes();
        const saved = await invoke<ImageClip>("save_edited_image", {
          clipId: clip.id,
          pngBytes,
          mode,
        });
        if (mode === "replace") {
          setClip(saved);
          fire(t("viewer.saved.replace"));
        } else {
          fire(t("viewer.saved.copy"));
        }
      } catch (e) {
        console.error("[save_edited_image] failed:", e);
        fire(t("toast.save.failed"));
      } finally {
        setBusy(null);
      }
    },
    [busy, clip, exportCanvasPngBytes, fire, t],
  );

  const handleOcr = useCallback(async () => {
    if (busy || !clip) return;
    setBusy("ocr");
    try {
      const text = await invoke<string>("ocr_image_clip", { hash: clip.hash });
      if (!text || !text.trim()) {
        fire(t("capture.ocr.empty"));
      } else {
        await copyTextSilently(text);
        fire(t("capture.ocr.success", { count: text.trim().length }));
      }
    } catch (e) {
      console.error("[ocr_image_clip] failed:", e);
      fire(t("capture.ocr.failed", { error: String(e) }));
    } finally {
      setBusy(null);
    }
  }, [busy, clip, fire, t]);

  const handleOpenPaint = useCallback(() => {
    if (!clip) return;
    invoke("open_in_paint", { hash: clip.hash }).catch(console.error);
  }, [clip]);

  const applyCrop = useCallback(() => {
    if (!current || !cropDraft || cropDraft.w < 10 || cropDraft.h < 10) {
      setCropDraft(null);
      return;
    }
    const clamped: RectBox = {
      x: Math.round(cropDraft.x),
      y: Math.round(cropDraft.y),
      w: Math.max(10, Math.round(cropDraft.w)),
      h: Math.max(10, Math.round(cropDraft.h)),
    };
    pushSnapshot({ ...current, canvas: clamped });
    setCropDraft(null);
    setTool("select");
    setFitMode(true);
  }, [cropDraft, current, pushSnapshot]);

  // Raccourcis clavier (Ctrl+V coller photo, Ctrl+C copier résultat, Ctrl+Z/Y, Suppr calque)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (textDraft) {
        if (e.key === "Escape") {
          e.preventDefault();
          setTextDraft(null);
        }
        return;
      }
      if (e.key === "Escape") {
        if (cropDraft) {
          setCropDraft(null);
          return;
        }
        if (selectedLayerId) {
          setSelectedLayerId(null);
          return;
        }
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedLayerId) {
        e.preventDefault();
        deleteSelectedLayer();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        e.preventDefault();
        handleCopy();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
        e.preventDefault();
        handlePastePhoto("auto");
        return;
      }
      if (e.key === "Enter" && tool === "crop" && cropDraft) {
        e.preventDefault();
        applyCrop();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    applyCrop,
    cropDraft,
    deleteSelectedLayer,
    handleCopy,
    handlePastePhoto,
    handleRedo,
    handleUndo,
    selectedLayerId,
    textDraft,
    tool,
  ]);

  // Drag & drop direct d'images externes (depuis TyroLabs, Explorateur, navigateur) sur le canevas
  const onStageDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    if (!dropActive) setDropActive(true);
  };

  const onStageDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setDropActive(false);
  };

  const onStageDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDropActive(false);
    if (!current) return;

    const files = Array.from(e.dataTransfer?.files || []).filter(
      (f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name),
    );
    if (files.length === 0) return;

    // Positionner à l'endroit du drop si sur le canvas
    let dropPt: { x: number; y: number } | "auto" = "auto";
    if (canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        const scaleX = canvasRef.current.width / rect.width;
        const scaleY = canvasRef.current.height / rect.height;
        dropPt = {
          x: current.canvas.x + (e.clientX - rect.left) * scaleX,
          y: current.canvas.y + (e.clientY - rect.top) * scaleY,
        };
      }
    }

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const url = URL.createObjectURL(f);
      objectUrlsRef.current.push(url);
      await insertPhotoLayer(url, i === 0 ? dropPt : "auto");
    }
  };

  const toImagePoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !current) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: current.canvas.x + (e.clientX - rect.left) * scaleX,
      y: current.canvas.y + (e.clientY - rect.top) * scaleY,
    };
  };

  const hitTestHandle = (pt: { x: number; y: number }, layer: PhotoLayer): ResizeHandle | null => {
    const tol = Math.max(10, 12 / zoom);
    const corners: Array<{ handle: ResizeHandle; x: number; y: number }> = [
      { handle: "nw", x: layer.x, y: layer.y },
      { handle: "ne", x: layer.x + layer.w, y: layer.y },
      { handle: "sw", x: layer.x, y: layer.y + layer.h },
      { handle: "se", x: layer.x + layer.w, y: layer.y + layer.h },
    ];
    for (const c of corners) {
      if (Math.abs(pt.x - c.x) <= tol && Math.abs(pt.y - c.y) <= tol) {
        return c.handle;
      }
    }
    return null;
  };

  const onCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!current) return;
    const pt = toImagePoint(e);

    if (tool === "select") {
      // 1) Vérifier d'abord les poignées du calque sélectionné
      if (selectedLayerId) {
        const sel = current.layers.find((l) => l.id === selectedLayerId);
        if (sel) {
          const handle = hitTestHandle(pt, sel);
          if (handle) {
            e.currentTarget.setPointerCapture(e.pointerId);
            layerDragRef.current = {
              mode: handle,
              layerId: sel.id,
              startPt: pt,
              orig: { ...sel },
              working: { ...sel },
            };
            return;
          }
        }
      }

      // 2) Hit-test des calques photo (du haut vers le bas)
      for (let i = current.layers.length - 1; i >= 0; i--) {
        const l = current.layers[i];
        if (pt.x >= l.x && pt.x <= l.x + l.w && pt.y >= l.y && pt.y <= l.y + l.h) {
          setSelectedLayerId(l.id);
          e.currentTarget.setPointerCapture(e.pointerId);
          layerDragRef.current = {
            mode: "move",
            layerId: l.id,
            startPt: pt,
            orig: { ...l },
            working: { ...l },
          };
          return;
        }
      }

      setSelectedLayerId(null);
      return;
    }

    if (tool === "text") {
      setTextDraft({ imgX: pt.x, imgY: pt.y, value: "" });
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = pt;
    if (tool === "crop") {
      setCropDraft({ x: pt.x, y: pt.y, w: 0, h: 0 });
    }
  };

  const onCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!current) return;
    const pt = toImagePoint(e);

    if (layerDragRef.current) {
      const drag = layerDragRef.current;
      const dx = pt.x - drag.startPt.x;
      const dy = pt.y - drag.startPt.y;
      const next = { ...drag.orig };

      if (drag.mode === "move") {
        next.x = Math.round(drag.orig.x + dx);
        next.y = Math.round(drag.orig.y + dy);
      } else {
        const aspect = drag.orig.naturalW / Math.max(1, drag.orig.naturalH);
        const keepRatio = !e.shiftKey;

        if (drag.mode === "se") {
          next.w = Math.max(24, Math.round(drag.orig.w + dx));
          next.h = keepRatio ? Math.max(24, Math.round(next.w / aspect)) : Math.max(24, Math.round(drag.orig.h + dy));
        } else if (drag.mode === "sw") {
          const newW = Math.max(24, Math.round(drag.orig.w - dx));
          next.x = drag.orig.x + (drag.orig.w - newW);
          next.w = newW;
          next.h = keepRatio ? Math.max(24, Math.round(newW / aspect)) : Math.max(24, Math.round(drag.orig.h + dy));
        } else if (drag.mode === "ne") {
          const newW = Math.max(24, Math.round(drag.orig.w + dx));
          const newH = keepRatio ? Math.max(24, Math.round(newW / aspect)) : Math.max(24, Math.round(drag.orig.h - dy));
          next.w = newW;
          next.y = drag.orig.y + (drag.orig.h - newH);
          next.h = newH;
        } else if (drag.mode === "nw") {
          const newW = Math.max(24, Math.round(drag.orig.w - dx));
          const newH = keepRatio ? Math.max(24, Math.round(newW / aspect)) : Math.max(24, Math.round(drag.orig.h - dy));
          next.x = drag.orig.x + (drag.orig.w - newW);
          next.y = drag.orig.y + (drag.orig.h - newH);
          next.w = newW;
          next.h = newH;
        }
      }

      drag.working = next;
      setLiveLayerOverride(next);
      return;
    }

    const start = dragStartRef.current;
    if (!start) return;

    if (tool === "crop") {
      setCropDraft(normalizeRect(start.x, start.y, pt.x, pt.y));
      return;
    }

    if (tool === "arrow") {
      setDraftAnn({ kind: "arrow", x1: start.x, y1: start.y, x2: pt.x, y2: pt.y, color, size: strokeSize });
    } else if (tool === "rect") {
      setDraftAnn({ kind: "rect", ...normalizeRect(start.x, start.y, pt.x, pt.y), color, size: strokeSize });
    } else if (tool === "highlight") {
      setDraftAnn({ kind: "highlight", ...normalizeRect(start.x, start.y, pt.x, pt.y), color });
    } else if (tool === "blur") {
      const box = normalizeRect(start.x, start.y, pt.x, pt.y);
      const blockSize = Math.max(8, Math.round(Math.min(current.canvas.w, current.canvas.h) / 55));
      setDraftAnn({ kind: "blur", ...box, blockSize });
    }
  };

  const onCanvasPointerUp = () => {
    if (!current) return;

    if (layerDragRef.current) {
      const { layerId, orig, working } = layerDragRef.current;
      layerDragRef.current = null;
      setLiveLayerOverride(null);
      if (working.x !== orig.x || working.y !== orig.y || working.w !== orig.w || working.h !== orig.h) {
        pushSnapshot({
          ...current,
          layers: current.layers.map((l) => (l.id === layerId ? working : l)),
        });
      }
      return;
    }

    if (!dragStartRef.current) return;
    dragStartRef.current = null;

    if (tool === "crop") return;

    if (draftAnn) {
      const valid =
        draftAnn.kind === "arrow"
          ? Math.hypot(draftAnn.x2 - draftAnn.x1, draftAnn.y2 - draftAnn.y1) > 6
          : draftAnn.kind === "text"
            ? true
            : draftAnn.w > 4 && draftAnn.h > 4;
      if (valid) {
        pushSnapshot({
          ...current,
          annotations: [...current.annotations, draftAnn],
        });
      }
      setDraftAnn(null);
    }
  };

  const commitText = () => {
    if (!textDraft || !current) return;
    const trimmed = textDraft.value.trim();
    if (trimmed) {
      const fontSize = Math.max(16, strokeSize * 6);
      pushSnapshot({
        ...current,
        annotations: [
          ...current.annotations,
          { kind: "text", x: textDraft.imgX, y: textDraft.imgY, text: trimmed, color, fontSize },
        ],
      });
    }
    setTextDraft(null);
  };

  const displayName = clip?.text?.trim() || clip?.hash || "Image";

  const toolItems: Array<{ id: Tool; icon: React.ReactNode; label: string }> = [
    { id: "select", icon: <Ic.Eye width={15} height={15} strokeWidth={1.8} />, label: t("viewer.tool.select") },
    { id: "crop", icon: <Ic.Crop width={15} height={15} strokeWidth={1.8} />, label: t("viewer.tool.crop") },
    { id: "arrow", icon: <Ic.ArrowUpRight width={15} height={15} strokeWidth={1.9} />, label: t("viewer.tool.arrow") },
    { id: "rect", icon: <Ic.Square width={15} height={15} strokeWidth={1.8} />, label: t("viewer.tool.rect") },
    { id: "highlight", icon: <Ic.Highlighter width={15} height={15} strokeWidth={1.8} />, label: t("viewer.tool.highlight") },
    { id: "blur", icon: <Ic.EyeOff width={15} height={15} strokeWidth={1.8} />, label: t("viewer.tool.blur") },
    { id: "text", icon: <Ic.Text width={15} height={15} strokeWidth={1.9} />, label: t("viewer.tool.text") },
  ];

  const selectedLayer = current?.layers.find((l) => l.id === selectedLayerId) ?? null;

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        background: C.bg,
        color: C.t1,
        fontFamily: theme.fontUI,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        userSelect: "none",
      }}
    >
      {/* Custom native window title bar */}
      <div
        data-tauri-drag-region
        style={{
          height: 40,
          background: C.surface1,
          borderBottom: `1px solid ${C.border}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 0 0 12px",
          flexShrink: 0,
        }}
      >
        <div
          data-tauri-drag-region
          style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}
        >
          <Ic.Image width={15} height={15} style={{ color: theme.accent, flexShrink: 0 }} />
          <span
            data-tauri-drag-region
            style={{
              fontSize: 12.5,
              fontWeight: 600,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              maxWidth: 280,
            }}
          >
            {displayName}
          </span>
          {current && (
            <span
              data-tauri-drag-region
              style={{
                fontSize: 10.5,
                fontFamily: theme.fontMono,
                color: C.t3,
                padding: "1px 6px",
                borderRadius: 4,
                background: C.surface2,
                border: `1px solid ${C.borderDim}`,
              }}
            >
              {Math.round(current.canvas.w)}×{Math.round(current.canvas.h)}
            </span>
          )}
          {current && current.layers.length > 0 && (
            <span
              data-tauri-drag-region
              style={{
                fontSize: 10,
                fontFamily: theme.fontMono,
                color: theme.accent,
                padding: "1px 6px",
                borderRadius: 4,
                background: hexToRgba(theme.accent, 0.14),
              }}
            >
              +{current.layers.length} {t("viewer.collage.layers")}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "stretch", height: "100%" }}>
          <WinBtn isWinCtrl onClick={() => win.minimize()} title={t("titlebar.minimize")}>
            <Ic.Min width={14} height={14} strokeWidth={2.2} />
          </WinBtn>
          <WinBtn isWinCtrl onClick={() => win.toggleMaximize()} title={t("titlebar.maximize")}>
            <Ic.Max width={12} height={12} strokeWidth={2.2} />
          </WinBtn>
          <WinBtn isWinCtrl danger onClick={() => win.close()} title={t("titlebar.close")}>
            <Ic.X width={14} height={14} strokeWidth={2.2} />
          </WinBtn>
        </div>
      </div>

      {/* Main editing & collage toolbar */}
      <div
        style={{
          padding: "7px 12px",
          background: C.surface1,
          borderBottom: `1px solid ${C.border}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
          flexShrink: 0,
        }}
      >
        {/* Drawing tools */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 2,
            padding: 3,
            background: C.surface2,
            border: `1px solid ${C.borderDim}`,
            borderRadius: 8,
          }}
        >
          {toolItems.map((it) => {
            const active = tool === it.id;
            return (
              <button
                key={it.id}
                type="button"
                title={it.label}
                onClick={() => {
                  setTool(it.id);
                  if (it.id !== "crop") setCropDraft(null);
                  if (it.id !== "select") setSelectedLayerId(null);
                  if (it.id === "highlight" && color === "#ef4444") setColor("#facc15");
                }}
                style={{
                  height: 28,
                  padding: "0 8px",
                  borderRadius: 6,
                  border: "none",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  background: active ? theme.accent : "transparent",
                  color: active ? "#fff" : C.t2,
                  transition: "all 0.12s ease",
                }}
              >
                {it.icon}
              </button>
            );
          })}
        </div>

        {/* Collage & Canvas controls */}
        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => handlePastePhoto("auto")}
            title={t("viewer.collage.paste.tip")}
            style={smallToolBtn(theme.accent, true)}
          >
            <Ic.Plus width={13} height={13} strokeWidth={2.2} />
            <span>{t("viewer.collage.paste")}</span>
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => handlePastePhoto("right")}
            title={t("viewer.collage.side.tip")}
            style={smallToolBtn(theme.accent, false)}
          >
            <span>+→</span>
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => handlePastePhoto("bottom")}
            title={t("viewer.collage.stack.tip")}
            style={smallToolBtn(theme.accent, false)}
          >
            <span>+↓</span>
          </button>

          <div style={{ width: 1, height: 16, background: C.border, margin: "0 2px" }} />

          <button
            type="button"
            onClick={() => expandCanvas("right")}
            title={t("viewer.canvas.expandRight")}
            style={smallToolBtn(theme.accent, false)}
          >
            {t("viewer.canvas.shortRight")}
          </button>
          <button
            type="button"
            onClick={() => expandCanvas("bottom")}
            title={t("viewer.canvas.expandBottom")}
            style={smallToolBtn(theme.accent, false)}
          >
            {t("viewer.canvas.shortBottom")}
          </button>
          {current && current.layers.length > 0 && (
            <button
              type="button"
              onClick={() => expandCanvas("fit")}
              title={t("viewer.canvas.fitLayers")}
              style={smallToolBtn(theme.accent, false)}
            >
              {t("viewer.canvas.fit")}
            </button>
          )}
        </div>

        {/* Colors + Stroke + Undo/Redo */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            {SWATCHES.map((sw) => (
              <button
                key={sw}
                type="button"
                onClick={() => setColor(sw)}
                title={sw}
                style={{
                  width: 15,
                  height: 15,
                  borderRadius: "50%",
                  background: sw,
                  border: color === sw ? `2px solid ${theme.accent}` : `1px solid ${C.border}`,
                  boxShadow: color === sw ? `0 0 0 2px ${hexToRgba(theme.accent, 0.3)}` : "none",
                  cursor: "pointer",
                  padding: 0,
                }}
              />
            ))}
          </div>

          <div style={{ width: 1, height: 16, background: C.border }} />

          <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
            {STROKE_SIZES.map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setStrokeSize(sz)}
                title={`${sz}px`}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 5,
                  border: `1px solid ${strokeSize === sz ? theme.accent : "transparent"}`,
                  background: strokeSize === sz ? hexToRgba(theme.accent, 0.16) : "transparent",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  padding: 0,
                }}
              >
                <span
                  style={{
                    width: sz + 3,
                    height: sz + 3,
                    borderRadius: "50%",
                    background: strokeSize === sz ? theme.accent : C.t2,
                  }}
                />
              </button>
            ))}
          </div>

          <div style={{ width: 1, height: 16, background: C.border }} />

          <button type="button" disabled={!canUndo} onClick={handleUndo} title={t("viewer.undo")} style={iconBtnStyle(canUndo)}>
            <Ic.Undo width={14} height={14} strokeWidth={1.9} />
          </button>
          <button type="button" disabled={!canRedo} onClick={handleRedo} title={t("viewer.redo")} style={iconBtnStyle(canRedo)}>
            <Ic.Redo width={14} height={14} strokeWidth={1.9} />
          </button>
        </div>
      </div>

      {/* Canvas stage (supports Drag & Drop of images directly onto the collage) */}
      <div
        ref={stageRef}
        onDragOver={onStageDragOver}
        onDragLeave={onStageDragLeave}
        onDrop={onStageDrop}
        style={{
          flex: 1,
          minHeight: 0,
          overflow: "auto",
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 22,
          backgroundImage: theme.light
            ? "repeating-conic-gradient(#e5e7eb 0% 25%, #f3f4f6 0% 50%)"
            : "repeating-conic-gradient(#14171f 0% 25%, #1b1f2a 0% 50%)",
          backgroundSize: "18px 18px",
        }}
      >
        {loadError ? (
          <span style={{ color: C.t3, fontSize: 13 }}>{t("empty.thumbnail_unavailable")}</span>
        ) : !baseImg || !current ? (
          <span style={{ color: C.t3, fontSize: 12, fontFamily: theme.fontMono }}>…</span>
        ) : (
          <div style={{ position: "relative", display: "inline-block", lineHeight: 0 }}>
            <canvas
              ref={canvasRef}
              onPointerDown={onCanvasPointerDown}
              onPointerMove={onCanvasPointerMove}
              onPointerUp={onCanvasPointerUp}
              style={{
                width: Math.max(1, Math.round(current.canvas.w * zoom)),
                height: Math.max(1, Math.round(current.canvas.h * zoom)),
                display: "block",
                borderRadius: 4,
                boxShadow: "0 10px 36px rgba(0,0,0,0.45)",
                cursor:
                  tool === "select"
                    ? selectedLayer
                      ? "move"
                      : "default"
                    : tool === "text"
                      ? "text"
                      : "crosshair",
              }}
            />

            {/* Floating mini controls for selected pasted photo layer */}
            {tool === "select" && selectedLayer && (
              <div
                style={{
                  position: "absolute",
                  left: Math.max(0, (selectedLayer.x - current.canvas.x) * zoom),
                  top: Math.max(0, (selectedLayer.y - current.canvas.y) * zoom - 34),
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  padding: "3px 6px",
                  borderRadius: 7,
                  background: C.surface3,
                  border: `1px solid ${C.border}`,
                  boxShadow: C.shadowElevated,
                  zIndex: 12,
                }}
              >
                <span style={{ fontSize: 10, fontFamily: theme.fontMono, color: C.t3, paddingRight: 3 }}>
                  {Math.round(selectedLayer.w)}×{Math.round(selectedLayer.h)}
                </span>
                <button
                  type="button"
                  onClick={bringSelectedToFront}
                  title={t("viewer.collage.front")}
                  style={layerMiniBtn(false)}
                >
                  <Ic.Layers width={12} height={12} strokeWidth={2} />
                </button>
                <button
                  type="button"
                  onClick={deleteSelectedLayer}
                  title={t("ctx.delete")}
                  style={layerMiniBtn(true)}
                >
                  <Ic.Trash width={12} height={12} strokeWidth={2} />
                </button>
              </div>
            )}

            {/* Inline floating text input */}
            {textDraft && (
              <div
                style={{
                  position: "absolute",
                  left: Math.max(4, (textDraft.imgX - current.canvas.x) * zoom),
                  top: Math.max(4, (textDraft.imgY - current.canvas.y) * zoom),
                  zIndex: 10,
                }}
              >
                <input
                  autoFocus
                  value={textDraft.value}
                  onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitText();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setTextDraft(null);
                    }
                  }}
                  onBlur={commitText}
                  placeholder={t("viewer.text.placeholder")}
                  style={{
                    minWidth: 130,
                    padding: "4px 8px",
                    fontSize: Math.max(13, Math.round(strokeSize * 6 * zoom)),
                    fontWeight: 700,
                    color,
                    background: "rgba(15,18,26,0.82)",
                    border: `1.5px solid ${theme.accent}`,
                    borderRadius: 6,
                    outline: "none",
                    boxShadow: "0 4px 14px rgba(0,0,0,0.4)",
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* Drag-drop collage target frame */}
        {dropActive && (
          <div
            style={{
              position: "absolute",
              inset: 12,
              borderRadius: 12,
              border: `2px dashed ${theme.accent}`,
              background: hexToRgba(theme.accent, 0.12),
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              pointerEvents: "none",
              zIndex: 25,
            }}
          >
            <div
              style={{
                padding: "10px 18px",
                borderRadius: 10,
                background: C.surface3,
                border: `1px solid ${theme.accent}`,
                fontSize: 13,
                fontWeight: 600,
                color: C.t1,
                boxShadow: C.shadowElevated,
              }}
            >
              {t("viewer.collage.drop")}
            </div>
          </div>
        )}

        {/* Crop apply bar */}
        {tool === "crop" && cropDraft && cropDraft.w >= 10 && cropDraft.h >= 10 && (
          <div
            style={{
              position: "fixed",
              bottom: 58,
              left: "50%",
              transform: "translateX(-50%)",
              background: C.surface3,
              border: `1px solid ${C.border}`,
              borderRadius: 9,
              padding: "6px 8px",
              display: "flex",
              alignItems: "center",
              gap: 6,
              boxShadow: C.shadowElevated,
              zIndex: 20,
            }}
          >
            <span style={{ fontSize: 11, fontFamily: theme.fontMono, color: C.t2, padding: "0 4px" }}>
              {Math.round(cropDraft.w)}×{Math.round(cropDraft.h)}
            </span>
            <button type="button" onClick={() => setCropDraft(null)} style={actionBtnStyle(false, theme.accent)}>
              {t("editor.cancel")}
            </button>
            <button type="button" onClick={applyCrop} style={actionBtnStyle(true, theme.accent)}>
              {t("viewer.crop.apply")}
            </button>
          </div>
        )}
      </div>

      {/* Bottom status & export bar */}
      <div
        style={{
          padding: "8px 14px",
          background: C.surface1,
          borderTop: `1px solid ${C.border}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          flexShrink: 0,
        }}
      >
        {/* Left: zoom + canvas bg + OCR + Paint */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 2,
              background: C.surface2,
              border: `1px solid ${C.borderDim}`,
              borderRadius: 6,
              padding: "2px 4px",
            }}
          >
            <button
              type="button"
              onClick={() => {
                setFitMode(false);
                setZoom((z) => Math.max(0.15, Math.round((z - 0.15) * 100) / 100));
              }}
              style={iconBtnStyle(true)}
              title="-"
            >
              <Ic.ZoomOut width={13} height={13} />
            </button>
            <button
              type="button"
              onClick={() => setFitMode(true)}
              title={t("viewer.zoom.fit")}
              style={{
                border: "none",
                background: "transparent",
                color: fitMode ? theme.accent : C.t2,
                fontSize: 10.5,
                fontFamily: theme.fontMono,
                cursor: "pointer",
                padding: "0 5px",
                minWidth: 42,
              }}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => {
                setFitMode(false);
                setZoom((z) => Math.min(3, Math.round((z + 0.15) * 100) / 100));
              }}
              style={iconBtnStyle(true)}
              title="+"
            >
              <Ic.ZoomIn width={13} height={13} />
            </button>
          </div>

          {/* Fond du canevas (utile pour les collages) */}
          <div style={{ display: "flex", alignItems: "center", gap: 3 }} title={t("viewer.canvas.bg")}>
            {(["transparent", "#ffffff", "#111318"] as CanvasBg[]).map((bg) => (
              <button
                key={bg}
                type="button"
                onClick={() => setCanvasBg(bg)}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 4,
                  cursor: "pointer",
                  padding: 0,
                  border: canvasBg === bg ? `2px solid ${theme.accent}` : `1px solid ${C.border}`,
                  background:
                    bg === "transparent"
                      ? "repeating-conic-gradient(#9ca3af 0% 25%, #e5e7eb 0% 50%) 0 0 / 8px 8px"
                      : bg,
                }}
              />
            ))}
          </div>

          <button type="button" disabled={busy !== null} onClick={handleOcr} style={actionBtnStyle(false, theme.accent)}>
            <Ic.ScanText width={13} height={13} strokeWidth={1.8} />
            <span>{busy === "ocr" ? t("viewer.ocr.running") : t("viewer.ocr")}</span>
          </button>

          <button type="button" onClick={handleOpenPaint} style={actionBtnStyle(false, theme.accent)}>
            <Ic.Paint width={13} height={13} strokeWidth={1.8} />
            <span>Paint</span>
          </button>
        </div>

        {/* Right: Copy, Save Copy, Save */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button type="button" disabled={busy !== null} onClick={handleCopy} style={actionBtnStyle(!isDirty, theme.accent)}>
            <Ic.Copy width={13} height={13} strokeWidth={1.9} />
            <span>{t("ctx.copy")}</span>
          </button>
          {isDirty && (
            <>
              <button type="button" disabled={busy !== null} onClick={() => handleSave("copy")} style={actionBtnStyle(false, theme.accent)}>
                <Ic.Plus width={13} height={13} strokeWidth={2} />
                <span>{t("viewer.save.copy")}</span>
              </button>
              <button type="button" disabled={busy !== null} onClick={() => handleSave("replace")} style={actionBtnStyle(true, theme.accent)}>
                <Ic.Save width={13} height={13} strokeWidth={1.9} />
                <span>{t("editor.save")}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {toast && <Toast msg={toast} />}
    </div>
  );
}

function smallToolBtn(accent: string, highlight: boolean): React.CSSProperties {
  return {
    height: 28,
    padding: "0 8px",
    borderRadius: 6,
    border: `1px solid ${highlight ? hexToRgba(accent, 0.55) : C.border}`,
    background: highlight ? hexToRgba(accent, 0.14) : C.surface2,
    color: highlight ? accent : C.t2,
    cursor: "pointer",
    fontSize: 11,
    fontWeight: 600,
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
  };
}

function layerMiniBtn(danger: boolean): React.CSSProperties {
  return {
    width: 22,
    height: 22,
    borderRadius: 5,
    border: "none",
    background: "transparent",
    color: danger ? C.danger : C.t1,
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
  };
}

function iconBtnStyle(enabled: boolean): React.CSSProperties {
  return {
    width: 24,
    height: 24,
    borderRadius: 5,
    border: "none",
    background: "transparent",
    color: enabled ? C.t2 : C.t3,
    opacity: enabled ? 1 : 0.35,
    cursor: enabled ? "pointer" : "default",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
  };
}

function actionBtnStyle(primary: boolean, accent: string): React.CSSProperties {
  return {
    height: 30,
    padding: "0 11px",
    borderRadius: 7,
    border: `1px solid ${primary ? accent : C.border}`,
    background: primary ? accent : C.surface2,
    color: primary ? "#fff" : C.t1,
    cursor: "pointer",
    fontSize: 12,
    fontWeight: primary ? 600 : 500,
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    transition: "all 0.12s ease",
  };
}
