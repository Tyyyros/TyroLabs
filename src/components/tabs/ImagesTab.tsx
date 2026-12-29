import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useDraggable } from "@dnd-kit/core";
import type { ImageClip, ItemType, Theme } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";
import { resolveImageAsset, resolveImageThumb } from "../../lib/image-assets";

const GRID_PAD = 12;
const GRID_GAP = 10;
const MIN_COL_WIDTH = 150;
const CAPTION_HEIGHT = 36;

interface CtxArgs {
  e: React.MouseEvent;
  item: ImageClip;
  itemType: ItemType;
}

interface Props {
  images: ImageClip[];
  onCtx: (a: CtxArgs) => void;
  onDoubleClick: (id: number, type: ItemType, origin?: { x: number; y: number }) => void;
  selection: Set<number>;
  onSelect: (id: number, e: React.MouseEvent, list: ImageClip[]) => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
  activeNoteIds?: Set<string>;
}

export const ImagesTab = memo(function ImagesTab({
  images,
  onCtx,
  onDoubleClick,
  selection,
  onSelect,
  privacyBlur = false,
  privacyPeek = true,
  activeNoteIds,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(640);

  // Ref synchrone pour stabiliser `onSelect` et préserver `React.memo` sur chaque carte.
  const imagesRef = useRef(images);
  imagesRef.current = images;

  const handleCardSelect = useCallback(
    (id: number, e: React.MouseEvent) => onSelect(id, e, imagesRef.current),
    [onSelect],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateWidth = (w: number) => {
      if (w > 0) setContainerWidth((prev) => (Math.abs(prev - w) >= 2 ? w : prev));
    };
    updateWidth(el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) updateWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [images.length > 0]);

  const innerWidth = Math.max(MIN_COL_WIDTH, containerWidth - GRID_PAD * 2);
  const cols = Math.max(1, Math.floor((innerWidth + GRID_GAP) / (MIN_COL_WIDTH + GRID_GAP)));
  const cardWidth = (innerWidth - (cols - 1) * GRID_GAP) / cols;
  const thumbHeight = Math.round((cardWidth * 10) / 16);
  const rowHeight = thumbHeight + CAPTION_HEIGHT + GRID_GAP;
  const rowCount = Math.ceil(images.length / cols);

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 3,
  });

  // Recalcule les offsets lorsque le redimensionnement change le nombre de colonnes ou la hauteur.
  useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, cols, virtualizer]);

  if (!images.length) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          color: C.t3,
          padding: 20,
          textAlign: "center",
        }}
      >
        <Ic.Image width={32} height={32} style={{ opacity: 0.28 }} />
        <span style={{ fontSize: 14, color: C.t2 }}>{t("empty.no_images")}</span>
        <span style={{ fontSize: 11, fontFamily: theme.fontMono }}>
          {t("empty.copy_or_capture_image")}
        </span>
      </div>
    );
  }

  const virtualRows = virtualizer.getVirtualItems();

  return (
    <div
      ref={scrollRef}
      style={{
        flex: 1,
        overflowY: "auto",
        padding: `${GRID_PAD}px ${GRID_PAD}px 0`,
        contain: "strict",
      }}
    >
      <div
        style={{
          height: virtualizer.getTotalSize() + GRID_PAD,
          width: "100%",
          position: "relative",
        }}
      >
        {virtualRows.map((vRow) => {
          const startIdx = vRow.index * cols;
          const rowItems = images.slice(startIdx, startIdx + cols);
          return (
            <div
              key={vRow.key}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${vRow.start}px)`,
                display: "grid",
                gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                gap: GRID_GAP,
                paddingBottom: GRID_GAP,
              }}
            >
              {rowItems.map((img, colIdx) => (
                <ImgRow
                  key={img.id}
                  img={img}
                  index={startIdx + colIdx}
                  onCtx={onCtx}
                  onDoubleClick={onDoubleClick}
                  selected={selection.has(img.id)}
                  onSelect={handleCardSelect}
                  theme={theme}
                  privacyBlur={privacyBlur}
                  privacyPeek={privacyPeek}
                  linkedNoteCount={
                    activeNoteIds && img.linked_note_ids?.length
                      ? img.linked_note_ids.filter((id) => activeNoteIds.has(id)).length
                      : 0
                  }
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
});

const ImgRow = memo(function ImgRow({
  img,
  index,
  onCtx,
  onDoubleClick,
  selected,
  onSelect,
  theme,
  privacyBlur,
  privacyPeek,
  linkedNoteCount,
}: {
  img: ImageClip;
  index: number;
  onCtx: (a: CtxArgs) => void;
  onDoubleClick: (id: number, type: ItemType, origin?: { x: number; y: number }) => void;
  selected: boolean;
  onSelect: (id: number, e: React.MouseEvent) => void;
  theme: Theme;
  privacyBlur: boolean;
  privacyPeek: boolean;
  linkedNoteCount: number;
}) {
  const [hov, setHov] = useState(false);
  const isBlurred = privacyBlur && !(privacyPeek && hov);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: img.id.toString(),
    data: { clipId: img.id, type: "image" },
  });

  const displayName = img.text?.trim() || img.hash;

  const style: React.CSSProperties = {
    cursor: isDragging ? "grabbing" : "pointer",
    userSelect: "none",
    outline: img.pinned ? `2px solid ${theme.accent}` : "none",
    outlineOffset: 1,
    borderRadius: 8,
    transition: "opacity 0.14s ease, transform 0.14s ease",
    opacity: isDragging ? 0.3 : 1,
    transform: isDragging ? "scale(0.96)" : undefined,
    position: "relative",
    minWidth: 0,
  };

  return (
    <div
      ref={setNodeRef}
      data-keep-selection
      data-clip-id={img.id}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        onCtx({ e, item: img, itemType: "image" });
      }}
      onClick={(e) => onSelect(img.id, e)}
      onDoubleClick={(e) => onDoubleClick(img.id, "image", { x: e.clientX, y: e.clientY })}
      style={style}
      {...attributes}
      {...listeners}
    >
      <div
        style={{
          aspectRatio: "16/10",
          borderRadius: 7,
          border: `1px solid ${
            hov
              ? C.accent
              : img.pinned
                ? "rgba(var(--accent-rgb),0.4)"
                : C.border
          }`,
          position: "relative",
          overflow: "hidden",
          transition: "border-color 0.12s, box-shadow 0.12s",
          background: `linear-gradient(135deg, hsl(${img.hue},18%,${theme.light ? "92%" : "8%"}) 0%, hsl(${img.hue},12%,${theme.light ? "86%" : "12%"}) 100%)`,
          boxShadow: selected
            ? `0 0 0 2px ${hexToRgba(theme.accent, img.pinned ? 0.28 : 0.22)}`
            : "none",
        }}
      >
        <ImgView hash={img.hash} blurred={isBlurred} />
        {isBlurred && (
          <div
            aria-hidden
            style={{
              position: "absolute",
              inset: 0,
              background: "rgba(8, 10, 16, 0.28)",
              pointerEvents: "none",
            }}
          />
        )}
        {selected && (
          <div
            aria-hidden
            style={{
              position: "absolute",
              inset: 0,
              background: hexToRgba(theme.accent, img.pinned ? 0.22 : 0.18),
              pointerEvents: "none",
            }}
          />
        )}
        {img.pinned && (
          <div style={{ position: "absolute", top: 5, left: 5, color: theme.accent, zIndex: 1 }}>
            <Ic.PinFill width={11} height={11} />
          </div>
        )}
        <div
          style={{
            position: "absolute",
            bottom: 4,
            left: 5,
            fontSize: 9,
            color: "#fff",
            textShadow: "0 1px 3px rgba(0,0,0,0.8)",
            fontFamily: theme.fontMono,
            opacity: 0.78,
            userSelect: "none",
            zIndex: 1,
          }}
        >
          #{index + 1}
        </div>
        {img.source_app && (
          <div
            style={{
              position: "absolute",
              bottom: 4,
              right: 5,
              fontSize: 8.5,
              fontFamily: theme.fontMono,
              color: "#fff",
              background: "rgba(10, 12, 18, 0.78)",
              padding: "1px 5px",
              borderRadius: 4,
              maxWidth: 100,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              zIndex: 1,
              pointerEvents: "none",
              filter: isBlurred ? "blur(5px)" : "none",
              opacity: isBlurred ? 0.5 : 1,
              transition: "filter 0.14s ease, opacity 0.14s ease",
            }}
          >
            {img.source_app}
          </div>
        )}
      </div>
      <div style={{ marginTop: 5, padding: "0 2px", height: CAPTION_HEIGHT - 5 }}>
        <div
          title={isBlurred ? undefined : displayName}
          style={{
            fontSize: 10.5,
            color: C.t1,
            fontFamily: theme.fontMono,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            filter: isBlurred ? "blur(5px)" : "none",
            opacity: isBlurred ? 0.65 : 1,
            transition: "filter 0.14s ease, opacity 0.14s ease",
          }}
        >
          {displayName}
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: 9,
            color: C.t3,
            fontFamily: theme.fontMono,
            marginTop: 2,
            gap: 6,
          }}
        >
          <span>{img.dims}</span>
          {linkedNoteCount > 0 && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 2,
                color: theme.accent,
                fontWeight: 700,
              }}
            >
              <Ic.Note width={9} height={9} strokeWidth={2.2} />
              {linkedNoteCount}
            </span>
          )}
          <span>
            {img.date} {img.time}
          </span>
        </div>
      </div>
    </div>
  );
});

type ImageLoadState = "loading" | "ready" | "error";

const ImgView = memo(function ImgView({ hash, blurred }: { hash: string; blurred?: boolean }) {
  const { t } = useI18n();
  const [src, setSrc] = useState<string | null>(null);
  const [status, setStatus] = useState<ImageLoadState>("loading");
  const usedFallbackRef = useRef(false);

  useEffect(() => {
    let active = true;
    usedFallbackRef.current = false;
    setStatus("loading");
    resolveImageThumb(hash)
      .then((thumbUrl) => {
        if (active) setSrc(thumbUrl);
      })
      .catch(() => {
        usedFallbackRef.current = true;
        resolveImageAsset(hash)
          .then((fullUrl) => {
            if (active) setSrc(fullUrl);
          })
          .catch(() => {
            if (active) setStatus("error");
          });
      });
    return () => {
      active = false;
    };
  }, [hash]);

  const handleImgError = useCallback(() => {
    // Si la miniature n'est pas encore générée (backfill en cours), bascule sur le PNG original.
    if (!usedFallbackRef.current) {
      usedFallbackRef.current = true;
      resolveImageAsset(hash)
        .then((fullUrl) => setSrc(fullUrl))
        .catch(() => setStatus("error"));
      return;
    }
    setStatus("error");
  }, [hash]);

  if (status === "error") {
    return (
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "grid",
          placeItems: "center",
          gap: 6,
          color: C.t2,
          fontSize: 11,
          textAlign: "center",
          padding: 12,
        }}
      >
        <Ic.Image width={18} height={18} />
        <span>{t("empty.thumbnail_unavailable")}</span>
      </div>
    );
  }

  return (
    <>
      {src && (
        <img
          src={src}
          decoding="async"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            opacity: status === "ready" ? 1 : 0,
            filter: blurred ? "blur(16px) saturate(0.75)" : "none",
            transform: blurred ? "scale(1.08)" : "none",
            transition: "opacity 100ms ease, filter 0.16s ease, transform 0.16s ease",
          }}
          alt=""
          draggable={false}
          onLoad={() => setStatus("ready")}
          onError={handleImgError}
        />
      )}
      {status === "loading" && (
        <div
          aria-hidden
          style={{
            position: "absolute",
            inset: 0,
            background:
              "linear-gradient(135deg, rgba(128,128,128,0.08), rgba(128,128,128,0.02))",
          }}
        />
      )}
    </>
  );
});
