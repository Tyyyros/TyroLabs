import { memo, useState, useEffect } from "react";
import type { ImageClip, ItemType, Theme } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";
import { useDraggable } from "@dnd-kit/core";
import { resolveImageAsset } from "../../lib/image-assets";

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
}

export const ImagesTab = memo(function ImagesTab({
  images,
  onCtx,
  onDoubleClick,
  selection,
  onSelect,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const sorted = images;

  if (!sorted.length) {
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

  return (
    <div style={{ flex: 1, overflowY: "auto", padding: 12 }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
          gap: 10,
        }}
      >
        {sorted.map((img, i) => (
          <ImgRow
            key={img.id}
            img={img}
            index={i}
            sortedImages={sorted}
            onCtx={onCtx}
            onDoubleClick={onDoubleClick}
            selected={selection.has(img.id)}
            onSelect={onSelect}
            theme={theme}
          />
        ))}
      </div>
    </div>
  );
});

const ImgRow = memo(function ImgRow({
  img,
  index,
  sortedImages,
  onCtx,
  onDoubleClick,
  selected,
  onSelect,
  theme,
}: {
  img: ImageClip;
  index: number;
  sortedImages: ImageClip[];
  onCtx: (a: CtxArgs) => void;
  onDoubleClick: (id: number, type: ItemType, origin?: { x: number; y: number }) => void;
  selected: boolean;
  onSelect: (id: number, e: React.MouseEvent, list: ImageClip[]) => void;
  theme: Theme;
}) {
  const [hov, setHov] = useState(false);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: img.id.toString(),
    data: { clipId: img.id, type: "image" },
  });

  const displayName = img.text?.trim() || img.hash;

  const style = {
    cursor: isDragging ? "grabbing" : "pointer",
    userSelect: "none" as const,
    outline: img.pinned ? `2px solid ${theme.accent}` : "none",
    outlineOffset: 1,
    borderRadius: 8,
    transition: "opacity 0.14s ease, transform 0.14s ease",
    opacity: isDragging ? 0.3 : 1,
    transform: isDragging ? "scale(0.96)" : undefined,
    position: "relative" as const,
    minWidth: 0,
    contentVisibility: "auto" as const,
    containIntrinsicSize: "150px 140px",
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
      onClick={(e) => onSelect(img.id, e, sortedImages)}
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
          boxShadow: selected ? `0 0 0 2px ${hexToRgba(theme.accent, img.pinned ? 0.28 : 0.22)}` : "none",
        }}
      >
        <ImgView hash={img.hash} />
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
            opacity: 0.75,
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
              background: "rgba(0,0,0,0.58)",
              backdropFilter: "blur(4px)",
              padding: "1px 5px",
              borderRadius: 4,
              maxWidth: 82,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              zIndex: 1,
              pointerEvents: "none",
            }}
          >
            {img.source_app}
          </div>
        )}
      </div>
      <div style={{ marginTop: 5, padding: "0 2px" }}>
        <div
          title={displayName}
          style={{
            fontSize: 10.5,
            color: C.t1,
            fontFamily: theme.fontMono,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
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
          <span>
            {img.date} {img.time}
          </span>
        </div>
      </div>
    </div>
  );
});

type ImageLoadState = "loading" | "ready" | "error";

function ImgView({ hash }: { hash: string }) {
  const { t } = useI18n();
  const [src, setSrc] = useState<string | null>(null);
  const [status, setStatus] = useState<ImageLoadState>("loading");

  useEffect(() => {
    let active = true;
    setStatus("loading");
    setSrc(null);
    resolveImageAsset(hash)
      .then((assetUrl) => {
        if (!active) return;
        setSrc(assetUrl);
      })
      .catch((e) => {
        if (!active) return;
        console.error("Failed to resolve image path:", e);
        setStatus("error");
      });
    return () => {
      active = false;
    };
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
          loading="lazy"
          decoding="async"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            opacity: status === "ready" ? 1 : 0,
            transition: "opacity 120ms ease",
          }}
          alt=""
          draggable={false}
          onLoad={() => setStatus("ready")}
          onError={(event) => {
            console.error("Failed to load thumbnail asset:", event.currentTarget.src);
            setStatus("error");
          }}
        />
      )}
      {status === "loading" && (
        <div
          aria-hidden
          style={{
            position: "absolute",
            inset: 0,
            background: "linear-gradient(135deg, rgba(128,128,128,0.08), rgba(128,128,128,0.02))",
          }}
        />
      )}
    </>
  );
}
