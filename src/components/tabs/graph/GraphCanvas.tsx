import { useCallback, useEffect, useRef, useState } from "react";

import type { GraphEdge, GraphNode } from "../../../lib/knowledge-graph";
import {
  computeFitTransform,
  hitTestNode,
  initSimNodes,
  stepForceSimulation,
  type CameraTransform,
  type GraphLayoutMode,
  type SimNode,
} from "../../../lib/graph-layout";
import { resolveImageThumb } from "../../../lib/image-assets";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import { C, hexToRgba } from "../../../lib/colors";
import { Ic } from "../../icons";

interface Props {
  nodes: GraphNode[];
  edges: GraphEdge[];
  layout: GraphLayoutMode;
  selectedId: string | null;
  focusNodeId: string | null;
  hasSearch: boolean;
  privacyBlur: boolean;
  privacyPeek: boolean;
  onSelect: (nodeId: string | null) => void;
  onDoubleClickNode: (node: GraphNode) => void;
  onContextMenuNode: (e: React.MouseEvent, node: GraphNode) => void;
}

export function GraphCanvas({
  nodes,
  edges,
  layout,
  selectedId,
  focusNodeId,
  hasSearch,
  privacyBlur,
  privacyPeek,
  onSelect,
  onDoubleClickNode,
  onContextMenuNode,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const simMapRef = useRef<Map<string, SimNode>>(new Map());
  const simListRef = useRef<SimNode[]>([]);
  const nodeMetaRef = useRef<Map<string, GraphNode>>(new Map());
  const adjRef = useRef<Map<string, Set<string>>>(new Map());
  const alphaRef = useRef(0);
  const cameraRef = useRef<CameraTransform>({ x: 300, y: 200, scale: 1 });
  const sizeRef = useRef({ w: 600, h: 400 });
  const hoverIdRef = useRef<string | null>(null);
  const dragNodeRef = useRef<string | null>(null);
  const panStartRef = useRef<{ x: number; y: number; camX: number; camY: number } | null>(null);
  const pointerMovedRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const needsFitRef = useRef(true);
  const imgCacheRef = useRef<Map<string, HTMLImageElement | "loading" | "error">>(new Map());
  const [cursorMode, setCursorMode] = useState<"grab" | "grabbing" | "pointer">("grab");

  const drawRef = useRef<() => void>(() => {});

  const requestDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      drawRef.current();
    });
  }, []);

  // Reconstruit la simulation quand le jeu de nœuds / arêtes / layout change
  useEffect(() => {
    const meta = new Map<string, GraphNode>();
    for (const n of nodes) meta.set(n.id, n);
    nodeMetaRef.current = meta;

    const adj = new Map<string, Set<string>>();
    for (const e of edges) {
      if (!adj.has(e.source)) adj.set(e.source, new Set());
      if (!adj.has(e.target)) adj.set(e.target, new Set());
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    }
    adjRef.current = adj;

    const nextMap = initSimNodes(nodes, edges, simMapRef.current, layout, focusNodeId);
    simMapRef.current = nextMap;
    simListRef.current = Array.from(nextMap.values());
    alphaRef.current = layout === "radial" ? 0 : 1;
    needsFitRef.current = true;

    // Pré-chauffe rapide (28 pas sync) pour éviter un « saut » initial
    if (layout !== "radial" && simListRef.current.length > 1) {
      for (let i = 0; i < 28; i++) {
        alphaRef.current = stepForceSimulation(
          simListRef.current,
          simMapRef.current,
          edges,
          layout,
          alphaRef.current,
          null,
        );
      }
    }

    if (sizeRef.current.w > 0 && sizeRef.current.h > 0) {
      cameraRef.current = computeFitTransform(
        simListRef.current,
        sizeRef.current.w,
        sizeRef.current.h,
      );
      needsFitRef.current = false;
    }
    requestDraw();
  }, [nodes, edges, layout, focusNodeId, requestDraw]);

  // ResizeObserver pour HiDPI net
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const syncSize = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w <= 0 || h <= 0) return;
      sizeRef.current = { w, h };
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      if (needsFitRef.current && simListRef.current.length > 0) {
        cameraRef.current = computeFitTransform(simListRef.current, w, h);
        needsFitRef.current = false;
      }
      requestDraw();
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [requestDraw]);

  // Boucle de dessin Canvas 2D (s'arrête automatiquement dès que alpha === 0)
  useEffect(() => {
    drawRef.current = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const { w, h } = sizeRef.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      if (alphaRef.current > 0) {
        alphaRef.current = stepForceSimulation(
          simListRef.current,
          simMapRef.current,
          edges,
          layout,
          alphaRef.current,
          dragNodeRef.current,
        );
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const cam = cameraRef.current;
      ctx.translate(cam.x, cam.y);
      ctx.scale(cam.scale, cam.scale);

      const activeFocus = hoverIdRef.current ?? selectedId;
      const activeNeighbors = activeFocus ? adjRef.current.get(activeFocus) ?? new Set<string>() : null;
      const isNodeEmphasized = (id: string) =>
        !activeFocus || id === activeFocus || Boolean(activeNeighbors?.has(id));

      // 1. Arêtes
      for (const e of edges) {
        const a = simMapRef.current.get(e.source);
        const b = simMapRef.current.get(e.target);
        if (!a || !b) continue;

        const highlighted =
          !activeFocus || e.source === activeFocus || e.target === activeFocus;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);

        if (e.kind === "note_link") {
          ctx.strokeStyle = hexToRgba(theme.accent, highlighted ? 0.72 : 0.14);
          ctx.lineWidth = (highlighted ? 1.8 : 1.1) / Math.sqrt(cam.scale);
        } else if (e.kind === "note_clip") {
          ctx.strokeStyle = hexToRgba("#10b981", highlighted ? 0.68 : 0.13);
          ctx.lineWidth = (highlighted ? 1.5 : 1) / Math.sqrt(cam.scale);
        } else if (e.kind === "ocr_origin") {
          ctx.setLineDash([4 / cam.scale, 3 / cam.scale]);
          ctx.strokeStyle = hexToRgba("#10b981", highlighted ? 0.78 : 0.15);
          ctx.lineWidth = 1.4 / Math.sqrt(cam.scale);
        } else if (e.kind === "item_collection") {
          ctx.setLineDash([6 / cam.scale, 4 / cam.scale]);
          ctx.strokeStyle = hexToRgba(e.color ?? "#f59e0b", highlighted ? 0.55 : 0.12);
          ctx.lineWidth = 1.2 / Math.sqrt(cam.scale);
        } else {
          ctx.setLineDash([3 / cam.scale, 4 / cam.scale]);
          ctx.strokeStyle = hexToRgba(theme.t3 ?? "#71717a", highlighted ? 0.45 : 0.1);
          ctx.lineWidth = 1 / Math.sqrt(cam.scale);
        }
        ctx.stroke();

        // Petite flèche directionnelle sur `note_link`
        if (e.kind === "note_link" && highlighted && cam.scale > 0.42) {
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy);
          if (len > b.radius + 10) {
            const ang = Math.atan2(dy, dx);
            const tipX = b.x - Math.cos(ang) * (b.radius + 3);
            const tipY = b.y - Math.sin(ang) * (b.radius + 3);
            const sz = 5.5 / Math.sqrt(cam.scale);
            ctx.beginPath();
            ctx.moveTo(tipX, tipY);
            ctx.lineTo(tipX - Math.cos(ang - 0.45) * sz, tipY - Math.sin(ang - 0.45) * sz);
            ctx.lineTo(tipX - Math.cos(ang + 0.45) * sz, tipY - Math.sin(ang + 0.45) * sz);
            ctx.closePath();
            ctx.fillStyle = hexToRgba(theme.accent, 0.85);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      // 2. Nœuds
      const viewLeft = -cam.x / cam.scale - 40;
      const viewRight = (w - cam.x) / cam.scale + 40;
      const viewTop = -cam.y / cam.scale - 40;
      const viewBottom = (h - cam.y) / cam.scale + 40;

      const labelBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];

      for (const sn of simListRef.current) {
        if (sn.x < viewLeft || sn.x > viewRight || sn.y < viewTop || sn.y > viewBottom) {
          continue;
        }
        const meta = nodeMetaRef.current.get(sn.id);
        if (!meta) continue;

        const emphasized = isNodeEmphasized(sn.id);
        const isSelected = sn.id === selectedId;
        const isHovered = sn.id === hoverIdRef.current;
        const alpha = emphasized ? 1 : 0.22;
        const baseColor =
          meta.color ??
          (meta.kind === "note"
            ? theme.accent
            : meta.kind === "tag"
              ? "#a855f7"
              : meta.kind === "clip_link"
                ? "#06b6d4"
                : meta.kind === "clip_ocr"
                  ? "#10b981"
                  : meta.kind === "clip_image"
                    ? "#ec4899"
                    : "#64748b");

        ctx.save();
        ctx.globalAlpha = alpha;

        // Halo recherche / sélection / survol
        if (meta.searchMatched || isSelected || isHovered) {
          ctx.beginPath();
          ctx.arc(sn.x, sn.y, sn.radius + 4.5, 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(
            meta.searchMatched && hasSearch ? "#f59e0b" : theme.accent,
            isSelected || isHovered ? 0.3 : 0.22,
          );
          ctx.fill();
        }

        // Forme selon le type de nœud
        if (meta.kind === "tag") {
          // Losange doux
          const r = sn.radius;
          ctx.beginPath();
          ctx.moveTo(sn.x, sn.y - r);
          ctx.lineTo(sn.x + r, sn.y);
          ctx.lineTo(sn.x, sn.y + r);
          ctx.lineTo(sn.x - r, sn.y);
          ctx.closePath();
          ctx.fillStyle = hexToRgba(baseColor, 0.85);
          ctx.fill();
        } else if (meta.kind === "collection") {
          // Hexagone
          const r = sn.radius;
          ctx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (Math.PI / 3) * k - Math.PI / 6;
            const px = sn.x + Math.cos(a) * r;
            const py = sn.y + Math.sin(a) * r;
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = hexToRgba(baseColor, 0.22);
          ctx.fill();
          ctx.lineWidth = 2;
          if (meta.collectionScope && meta.collectionScope !== "notes") {
            ctx.setLineDash([4, 2.5]);
          }
          ctx.strokeStyle = baseColor;
          ctx.stroke();
        } else if (meta.kind === "clip_image") {
          const s = sn.radius * 1.9;
          const rx = sn.x - s / 2;
          const ry = sn.y - s / 2;
          ctx.beginPath();
          ctx.roundRect(rx, ry, s, s, 4);
          if (!privacyBlur && cam.scale > 0.75 && meta.imageHash) {
            const cached = imgCacheRef.current.get(meta.imageHash);
            if (!cached) {
              imgCacheRef.current.set(meta.imageHash, "loading");
              const hKey = meta.imageHash;
              resolveImageThumb(hKey)
                .then((url) => {
                  const im = new Image();
                  im.onload = () => {
                    imgCacheRef.current.set(hKey, im);
                    requestDraw();
                  };
                  im.onerror = () => imgCacheRef.current.set(hKey, "error");
                  im.src = url;
                })
                .catch(() => imgCacheRef.current.set(hKey, "error"));
              ctx.fillStyle = hexToRgba(baseColor, 0.35);
              ctx.fill();
            } else if (cached instanceof HTMLImageElement) {
              ctx.save();
              ctx.clip();
              ctx.drawImage(cached, rx, ry, s, s);
              ctx.restore();
            } else {
              ctx.fillStyle = hexToRgba(baseColor, 0.35);
              ctx.fill();
            }
          } else {
            ctx.fillStyle = hexToRgba(baseColor, 0.42);
            ctx.fill();
          }
          ctx.lineWidth = isSelected ? 2 : 1.3;
          ctx.strokeStyle = isSelected ? theme.accent : baseColor;
          ctx.stroke();
        } else if (meta.kind === "clip_text" || meta.kind === "clip_ocr") {
          const s = sn.radius * 1.65;
          ctx.beginPath();
          ctx.roundRect(sn.x - s / 2, sn.y - s / 2, s, s, 3.5);
          ctx.fillStyle = hexToRgba(baseColor, meta.kind === "clip_ocr" ? 0.85 : 0.65);
          ctx.fill();
          if (isSelected) {
            ctx.lineWidth = 2;
            ctx.strokeStyle = theme.accent;
            ctx.stroke();
          }
        } else {
          // Note ou Lien web : cercle net
          ctx.beginPath();
          ctx.arc(sn.x, sn.y, sn.radius, 0, Math.PI * 2);
          ctx.fillStyle = baseColor;
          ctx.fill();
          if (isSelected || meta.pinned || meta.isDaily) {
            ctx.lineWidth = 2;
            ctx.strokeStyle = theme.light ? "#111827" : "#ffffff";
            ctx.stroke();
          }
        }

        // 3. Libellé avec LOD + anti-collision + respect strict `privacyBlur`
        const shouldDrawLabel =
          isHovered ||
          isSelected ||
          meta.searchMatched ||
          (cam.scale >= 0.82 && emphasized) ||
          (cam.scale >= 0.45 && (meta.kind === "note" || meta.kind === "collection" || meta.degree >= 2)) ||
          (cam.scale < 0.45 && (meta.pinned || meta.degree >= 4));

        if (shouldDrawLabel) {
          const revealed = !privacyBlur || (privacyPeek && isHovered);
          const rawText = revealed ? meta.label : "•••••";
          const maxChars = cam.scale > 0.9 ? 28 : 20;
          const text = rawText.length > maxChars ? rawText.slice(0, maxChars - 1) + "…" : rawText;

          const fontSize = Math.max(9, Math.min(12.5, 11 / Math.sqrt(cam.scale)));
          ctx.font = `${isSelected || isHovered ? 700 : 500} ${fontSize}px "Space Grotesk", "Segoe UI", sans-serif`;
          const tw = ctx.measureText(text).width;
          const boxW = tw + 8;
          const boxH = fontSize + 5;
          const bx = sn.x - boxW / 2;
          const by = sn.y + sn.radius + 4;

          const collides =
            !isHovered &&
            !isSelected &&
            labelBoxes.some(
              (o) => bx < o.x + o.w && bx + boxW > o.x && by < o.y + o.h && by + boxH > o.y,
            );

          if (!collides) {
            labelBoxes.push({ x: bx, y: by, w: boxW, h: boxH });
            ctx.fillStyle = theme.light
              ? "rgba(255,255,255,0.86)"
              : "rgba(15,18,26,0.78)";
            ctx.beginPath();
            ctx.roundRect(bx, by, boxW, boxH, 4);
            ctx.fill();

            ctx.fillStyle = isSelected || isHovered ? theme.accent : theme.t1 ?? (theme.light ? "#111827" : "#f4f4f5");
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.fillText(text, sn.x, by + 2.5);
          }
        }

        ctx.restore();
      }

      ctx.restore();

      if (alphaRef.current > 0) {
        requestDraw();
      }
    };
    requestDraw();
  }, [edges, hasSearch, layout, privacyBlur, privacyPeek, requestDraw, selectedId, theme]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = cameraRef.current;
    return { x: (sx - cam.x) / cam.scale, y: (sy - cam.y) / cam.scale };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    pointerMovedRef.current = false;
    const world = screenToWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y, simListRef.current, cameraRef.current.scale);
    if (hit) {
      dragNodeRef.current = hit.id;
      hit.pinned = true;
      setCursorMode("grabbing");
    } else {
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        camX: cameraRef.current.x,
        camY: cameraRef.current.y,
      };
      setCursorMode("grabbing");
    }
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragNodeRef.current) {
      pointerMovedRef.current = true;
      const world = screenToWorld(e.clientX, e.clientY);
      const sn = simMapRef.current.get(dragNodeRef.current);
      if (sn) {
        sn.x = world.x;
        sn.y = world.y;
        alphaRef.current = Math.max(alphaRef.current, 0.25);
        requestDraw();
      }
      return;
    }

    if (panStartRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      if (Math.hypot(dx, dy) > 3) pointerMovedRef.current = true;
      cameraRef.current = {
        ...cameraRef.current,
        x: panStartRef.current.camX + dx,
        y: panStartRef.current.camY + dy,
      };
      requestDraw();
      return;
    }

    const world = screenToWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y, simListRef.current, cameraRef.current.scale);
    const nextHover = hit?.id ?? null;
    if (nextHover !== hoverIdRef.current) {
      hoverIdRef.current = nextHover;
      setCursorMode(nextHover ? "pointer" : "grab");
      requestDraw();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasDraggingNode = dragNodeRef.current;
    dragNodeRef.current = null;
    panStartRef.current = null;
    setCursorMode(hoverIdRef.current ? "pointer" : "grab");

    if (!pointerMovedRef.current) {
      const world = screenToWorld(e.clientX, e.clientY);
      const hit = hitTestNode(world.x, world.y, simListRef.current, cameraRef.current.scale);
      onSelect(hit?.id ?? null);
    } else if (wasDraggingNode) {
      const sn = simMapRef.current.get(wasDraggingNode);
      if (sn && layout !== "radial") sn.pinned = false;
    }
    requestDraw();
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const cam = cameraRef.current;
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    const nextScale = Math.max(0.2, Math.min(3.0, cam.scale * factor));
    const ratio = nextScale / cam.scale;
    cameraRef.current = {
      scale: nextScale,
      x: sx - (sx - cam.x) * ratio,
      y: sy - (sy - cam.y) * ratio,
    };
    requestDraw();
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const world = screenToWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y, simListRef.current, cameraRef.current.scale);
    if (!hit) return;
    const meta = nodeMetaRef.current.get(hit.id);
    if (meta) onDoubleClickNode(meta);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const world = screenToWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y, simListRef.current, cameraRef.current.scale);
    if (!hit) return;
    const meta = nodeMetaRef.current.get(hit.id);
    if (meta) onContextMenuNode(e, meta);
  };

  const zoomBy = (factor: number) => {
    const { w, h } = sizeRef.current;
    const cam = cameraRef.current;
    const nextScale = Math.max(0.2, Math.min(3.0, cam.scale * factor));
    const ratio = nextScale / cam.scale;
    cameraRef.current = {
      scale: nextScale,
      x: w / 2 - (w / 2 - cam.x) * ratio,
      y: h / 2 - (h / 2 - cam.y) * ratio,
    };
    requestDraw();
  };

  const resetView = () => {
    const { w, h } = sizeRef.current;
    cameraRef.current = computeFitTransform(simListRef.current, w, h);
    requestDraw();
  };

  return (
    <div ref={wrapRef} style={{ flex: 1, minHeight: 0, minWidth: 0, position: "relative", overflow: "hidden" }}>
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        style={{
          width: "100%",
          height: "100%",
          display: "block",
          cursor: cursorMode,
          touchAction: "none",
        }}
      />

      {/* Contrôles Zoom & Recentrer */}
      <div
        style={{
          position: "absolute",
          right: 12,
          bottom: 12,
          display: "flex",
          flexDirection: "column",
          gap: 4,
          background: C.surface3,
          border: `1px solid ${C.border}`,
          borderRadius: 9,
          padding: 4,
          boxShadow: C.shadowElevated,
        }}
      >
        <button
          type="button"
          onClick={() => zoomBy(1.22)}
          title={t("graph.controls.zoomIn")}
          style={ctrlBtnStyle}
        >
          <Ic.ZoomIn width={14} height={14} />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1 / 1.22)}
          title={t("graph.controls.zoomOut")}
          style={ctrlBtnStyle}
        >
          <Ic.ZoomOut width={14} height={14} />
        </button>
        <button
          type="button"
          onClick={resetView}
          title={t("graph.controls.reset")}
          style={ctrlBtnStyle}
        >
          <Ic.Compass width={14} height={14} />
        </button>
      </div>
    </div>
  );
}

const ctrlBtnStyle: React.CSSProperties = {
  width: 26,
  height: 26,
  borderRadius: 6,
  border: "none",
  background: "transparent",
  color: C.t2,
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};
