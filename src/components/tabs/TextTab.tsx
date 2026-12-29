import { memo, useCallback, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { TextClip, ItemType, Theme } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { detectSmartClip } from "../../lib/smart-clips";
import { Ic } from "../icons";
import { HighlightedText } from "../ui/HighlightedText";
import { useDraggable } from "@dnd-kit/core";

interface CtxArgs {
  e: React.MouseEvent;
  item: TextClip;
  itemType: ItemType;
}

interface Props {
  clips: TextClip[];
  onCtx: (a: CtxArgs) => void;
  onDoubleClick: (id: number, type: ItemType, origin?: { x: number; y: number }) => void;
  selection: Set<number>;
  onSelect: (id: number, e: React.MouseEvent, list: TextClip[]) => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
  highlightTerms?: string[];
  activeNoteIds?: Set<string>;
}

export function TextTab({
  clips,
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
  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const virtualizer = useVirtualizer({
    count: clips.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 56,
    overscan: 8,
    getItemKey: (idx) => clips[idx]?.id ?? idx,
  });

  const handleRowSelect = useCallback(
    (id: number, e: React.MouseEvent) => onSelect(id, e, clipsRef.current),
    [onSelect],
  );

  if (!clips.length) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: C.t3,
          fontSize: 14,
        }}
      >
        {t("empty.no_results")}
      </div>
    );
  }

  return (
    <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
      <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
        {virtualizer.getVirtualItems().map((vRow) => {
          const c = clips[vRow.index];
          if (!c) return null;
          return (
            <div
              key={c.id}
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
              <TextRow
                clip={c}
                index={vRow.index}
                onCtx={onCtx}
                onDoubleClick={onDoubleClick}
                theme={theme}
                selected={selection.has(c.id)}
                onSelect={handleRowSelect}
                privacyBlur={privacyBlur}
                privacyPeek={privacyPeek}
                highlightTerms={highlightTerms}
                linkedNoteCount={
                  activeNoteIds && c.linked_note_ids?.length
                    ? c.linked_note_ids.filter((id) => activeNoteIds.has(id)).length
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

interface RowProps {
  clip: TextClip;
  onCtx: (a: CtxArgs) => void;
  onDoubleClick: (id: number, type: ItemType, origin?: { x: number; y: number }) => void;
  theme: Theme;
  selected: boolean;
  onSelect: (id: number, e: React.MouseEvent) => void;
  index: number;
  privacyBlur: boolean;
  privacyPeek: boolean;
  highlightTerms?: string[];
  linkedNoteCount: number;
}

const TextRow = memo(function TextRow({
  clip,
  onCtx,
  onDoubleClick,
  theme,
  selected,
  onSelect,
  index,
  privacyBlur,
  privacyPeek,
  highlightTerms,
  linkedNoteCount,
}: RowProps) {
  const [hov, setHov] = useState(false);
  const isBlurred = privacyBlur && !(privacyPeek && hov);
  const smart = useMemo(() => detectSmartClip(clip.text), [clip.text]);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: clip.id.toString(),
    data: { clipId: clip.id, type: "text" },
  });

  const background = (() => {
    if (selected && clip.pinned) return hexToRgba(theme.accent, 0.22);
    if (selected) return hexToRgba(theme.accent, 0.18);
    if (clip.pinned) return hexToRgba(theme.accent, 0.04);
    if (hov) return C.rowHov;
    return index % 2 === 0 ? "rgba(128,128,128,0.025)" : "transparent";
  })();

  const style: React.CSSProperties = {
    height: 34,
    display: "flex",
    alignItems: "center",
    padding: "0 12px 0 6px",
    background,
    borderBottom: `1px solid ${C.borderDim}`,
    borderLeft: clip.pinned ? `3px solid ${theme.accent}` : "3px solid transparent",
    cursor: isDragging ? "grabbing" : "default",
    transition: "background 0.1s ease, opacity 0.12s ease",
    gap: 6,
    userSelect: "none",
    opacity: isDragging ? 0.32 : 1,
    position: "relative",
    contentVisibility: "auto",
    containIntrinsicSize: "0 34px",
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
        onCtx({ e, item: clip, itemType: "text" });
      }}
      onClick={(e) => onSelect(clip.id, e)}
      onDoubleClick={(e) => onDoubleClick(clip.id, "text", { x: e.clientX, y: e.clientY })}
      style={style}
      {...attributes}
      {...listeners}
    >
      {clip.pinned && (
        <Ic.PinFill
          width={11}
          height={11}
          style={{ color: theme.accent, flexShrink: 0, opacity: 0.85 }}
        />
      )}
      {smart?.swatchCss && (
        <span
          title={isBlurred ? undefined : smart.badge}
          style={{
            width: 13,
            height: 13,
            borderRadius: 4,
            background: smart.swatchCss,
            border: `1px solid ${C.border}`,
            boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.16)",
            flexShrink: 0,
            filter: isBlurred ? "blur(4px)" : "none",
            opacity: isBlurred ? 0.5 : 1,
            transition: "filter 0.14s ease, opacity 0.14s ease",
          }}
        />
      )}
      <span
        style={{
          flex: 1,
          fontSize: 12.5,
          minWidth: 0,
          color: C.t1,
          fontFamily: theme.fontUI,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          lineHeight: "34px",
          filter: isBlurred ? "blur(6px)" : "none",
          opacity: isBlurred ? 0.68 : 1,
          transition: "filter 0.14s ease, opacity 0.14s ease",
        }}
      >
        {isBlurred ? clip.text : <HighlightedText text={clip.text} terms={highlightTerms} accent={theme.accent} />}
      </span>
      {smart && !smart.swatchCss && (
        <span
          title={isBlurred ? undefined : smart.badge}
          style={{
            fontSize: 9,
            fontFamily: theme.fontMono,
            fontWeight: 700,
            color: smart.expired ? C.amber : theme.accent,
            background: hexToRgba(smart.expired ? C.amber : theme.accent, 0.12),
            border: `1px solid ${hexToRgba(smart.expired ? C.amber : theme.accent, 0.35)}`,
            borderRadius: 4,
            padding: "1px 5px",
            maxWidth: 118,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            flexShrink: 0,
            filter: isBlurred ? "blur(5px)" : "none",
            opacity: isBlurred ? 0.55 : 1,
            transition: "filter 0.14s ease, opacity 0.14s ease",
          }}
        >
          {smart.badge}
        </span>
      )}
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
            maxWidth: 112,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            flexShrink: 0,
            filter: isBlurred ? "blur(5px)" : "none",
            opacity: isBlurred ? 0.55 : 1,
            transition: "filter 0.14s ease, opacity 0.14s ease",
          }}
        >
          {clip.source_app}
        </span>
      )}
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
        }}
      >
        <span>{clip.date}</span>
        <span>{clip.time}</span>
      </span>
    </div>
  );
});
