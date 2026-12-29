import { memo, useCallback, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { TextClip, ItemType, Theme } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { getLinkInfo, type LinkInfo } from "../../lib/clips";
import { Ic } from "../icons";
import { HighlightedText } from "../ui/HighlightedText";
import { useDraggable } from "@dnd-kit/core";

interface CtxArgs {
  e: React.MouseEvent;
  item: TextClip;
  itemType: ItemType;
}

interface Props {
  links: TextClip[];
  onCtx: (a: CtxArgs) => void;
  onDoubleClick: (id: number, type: ItemType, origin?: { x: number; y: number }) => void;
  selection: Set<number>;
  onSelect: (id: number, e: React.MouseEvent, list: TextClip[]) => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
  highlightTerms?: string[];
  activeNoteIds?: Set<string>;
}

export function LinksTab({
  links,
  onCtx,
  onDoubleClick,
  selection,
  onSelect,
  privacyBlur = false,
  privacyPeek = true,
  highlightTerms,
  activeNoteIds,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const linksRef = useRef(links);
  linksRef.current = links;
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const virtualizer = useVirtualizer({
    count: links.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 62,
    overscan: 8,
    getItemKey: (idx) => links[idx]?.id ?? idx,
  });

  const handleRowSelect = useCallback(
    (id: number, e: React.MouseEvent) => onSelect(id, e, linksRef.current),
    [onSelect],
  );

  if (!links.length) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          color: C.t3,
        }}
      >
        <Ic.Link width={32} height={32} style={{ opacity: 0.25 }} />
        <span style={{ fontSize: 14 }}>{t("empty.no_links")}</span>
        <span style={{ fontSize: 11, fontFamily: theme.fontMono }}>
          {t("empty.copy_link_or_path")}
        </span>
      </div>
    );
  }

  return (
    <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
      <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
        {virtualizer.getVirtualItems().map((vRow) => {
          const clip = links[vRow.index];
          if (!clip) return null;
          return (
            <div
              key={clip.id}
              data-index={vRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${vRow.start}px)`,
              }}
            >
              <LinkRow
                clip={clip}
                onCtx={onCtx}
                onDoubleClick={onDoubleClick}
                selected={selection.has(clip.id)}
                onSelect={handleRowSelect}
                theme={theme}
                index={vRow.index}
                privacyBlur={privacyBlur}
                privacyPeek={privacyPeek}
                highlightTerms={highlightTerms}
                linkedNoteCount={
                  activeNoteIds && clip.linked_note_ids?.length
                    ? clip.linked_note_ids.filter((id) => activeNoteIds.has(id)).length
                    : 0
                }
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

const LinkRow = memo(function LinkRow({
  clip,
  onCtx,
  onDoubleClick,
  selected,
  onSelect,
  theme,
  index,
  privacyBlur,
  privacyPeek,
  highlightTerms,
  linkedNoteCount,
}: {
  clip: TextClip;
  onCtx: (a: CtxArgs) => void;
  onDoubleClick: (id: number, type: ItemType, origin?: { x: number; y: number }) => void;
  selected: boolean;
  onSelect: (id: number, e: React.MouseEvent) => void;
  theme: Theme;
  index: number;
  privacyBlur: boolean;
  privacyPeek: boolean;
  highlightTerms?: string[];
  linkedNoteCount: number;
}) {
  const [hov, setHov] = useState(false);
  const isBlurred = privacyBlur && !(privacyPeek && hov);
  const info = useMemo(() => getLinkInfo(clip.text), [clip.text]);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: clip.id.toString(),
    data: { clipId: clip.id, type: "link" },
  });

  const background = (() => {
    if (selected && clip.pinned) return hexToRgba(theme.accent, 0.22);
    if (selected) return hexToRgba(theme.accent, 0.18);
    if (clip.pinned) return hexToRgba(theme.accent, 0.04);
    if (hov) return C.rowHov;
    return index % 2 === 0 ? "rgba(128,128,128,0.025)" : "transparent";
  })();

  const style: React.CSSProperties = {
    height: 38,
    display: "grid",
    gridTemplateColumns: "52px 1fr auto 72px",
    alignItems: "center",
    padding: "0 10px 0 8px",
    columnGap: 6,
    background,
    borderBottom: `1px solid ${C.borderDim}`,
    borderLeft: clip.pinned ? `3px solid ${theme.accent}` : "3px solid transparent",
    cursor: isDragging ? "grabbing" : "pointer",
    transition: "background 0.1s ease, opacity 0.12s ease",
    userSelect: "none",
    opacity: isDragging ? 0.32 : 1,
    position: "relative",
    contentVisibility: "auto",
    containIntrinsicSize: "0 38px",
  };

  return (
    <div
      ref={setNodeRef}
      data-keep-selection
      data-clip-id={clip.id}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        onCtx({ e, item: clip, itemType: "link" });
      }}
      onClick={(e) => onSelect(clip.id, e)}
      onDoubleClick={(e) => onDoubleClick(clip.id, "link", { x: e.clientX, y: e.clientY })}
      title={isBlurred ? undefined : clip.text}
      style={style}
      {...attributes}
      {...listeners}
    >
      <div style={{ display: "flex", alignItems: "center" }}>
        <KindBadge info={info} accent={theme.accent} />
      </div>

      <div
        style={{
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          filter: isBlurred ? "blur(6px)" : "none",
          opacity: isBlurred ? 0.68 : 1,
          transition: "filter 0.14s ease, opacity 0.14s ease",
        }}
      >
        <div
          style={{
            fontSize: 12.5,
            color: C.t1,
            display: "flex",
            alignItems: "center",
            gap: 4,
            lineHeight: "17px",
            minWidth: 0,
          }}
        >
          {clip.pinned && (
            <Ic.PinFill
              width={10}
              height={10}
              style={{ color: theme.accent, opacity: 0.85, flexShrink: 0 }}
            />
          )}
          <span
            style={{
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {isBlurred ? info.label : <HighlightedText text={info.label} terms={highlightTerms} accent={theme.accent} />}
          </span>
        </div>
        {info.sub && (
          <div
            style={{
              fontSize: 10,
              color: C.t2,
              fontFamily: theme.fontMono,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              height: 14,
              lineHeight: "14px",
            }}
          >
            {isBlurred ? info.sub : <HighlightedText text={info.sub} terms={highlightTerms} accent={theme.accent} />}
          </div>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
        {linkedNoteCount > 0 && (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 2,
              fontSize: 9,
              fontFamily: theme.fontMono,
              fontWeight: 700,
              color: theme.accent,
              background: hexToRgba(theme.accent, 0.12),
              border: `1px solid ${hexToRgba(theme.accent, 0.35)}`,
              borderRadius: 4,
              padding: "1px 4px",
              flexShrink: 0,
            }}
          >
            <Ic.Note width={9} height={9} strokeWidth={2.2} />
            {linkedNoteCount}
          </span>
        )}
        {clip.source_app && (
          <span
            title={isBlurred ? undefined : clip.source_app}
            style={{
              fontSize: 9,
              fontFamily: theme.fontMono,
              color: C.t3,
              background: C.surface2,
              border: `1px solid ${C.borderDim}`,
              borderRadius: 4,
              padding: "1px 5px",
              maxWidth: 104,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              filter: isBlurred ? "blur(5px)" : "none",
              opacity: isBlurred ? 0.55 : 1,
              transition: "filter 0.14s ease, opacity 0.14s ease",
            }}
          >
            {clip.source_app}
          </span>
        )}
      </div>

      <span
        style={{
          fontFamily: theme.fontMono,
          fontSize: 9.5,
          color: C.t3,
          flexShrink: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-end",
          lineHeight: 1.35,
          gap: 1,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <span>{clip.date}</span>
        <span>{clip.time}</span>
      </span>
    </div>
  );
});

function toneFor(info: LinkInfo, accent: string) {
  if (info.kind === "filePath") return C.amber;
  if (info.kind === "email" || info.kind === "mailto") return C.green;
  if (info.kind === "ip") return C.purple;
  if (info.kind === "other") return C.t3;
  return accent;
}

function KindBadge({ info, accent }: { info: LinkInfo; accent: string }) {
  const tone = toneFor(info, accent);
  return (
    <span
      style={{
        height: 15,
        display: "inline-flex",
        alignItems: "center",
        padding: "0 5px",
        borderRadius: 4,
        border: `1px solid ${hexToRgba(tone === C.t3 ? "#71717A" : tone, 0.34)}`,
        background: hexToRgba(tone === C.t3 ? "#71717A" : tone, 0.1),
        color: tone,
        fontSize: 8.5,
        lineHeight: "15px",
        fontWeight: 700,
        fontFamily: "var(--font-mono)",
        whiteSpace: "nowrap",
        letterSpacing: "0.03em",
      }}
      title={info.badge}
    >
      {info.badge}
    </span>
  );
}
