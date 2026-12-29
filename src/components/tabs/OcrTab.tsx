import { memo, useCallback, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { TextClip, ItemType, Theme } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";
import { HighlightedText } from "../ui/HighlightedText";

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
  onCaptureOcr: () => void;
  shortcutOcr: string;
  onSendToNote?: (clip: TextClip) => void;
  activeNoteIds?: Set<string>;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
  highlightTerms?: string[];
}

export function OcrTab({
  clips,
  onCtx,
  onDoubleClick,
  selection,
  onSelect,
  onCaptureOcr,
  shortcutOcr,
  onSendToNote,
  activeNoteIds,
  privacyBlur = false,
  privacyPeek = true,
  highlightTerms,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const virtualizer = useVirtualizer({
    count: clips.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 88,
    overscan: 6,
    getItemKey: (idx) => clips[idx]?.id ?? idx,
  });

  const handleRowSelect = useCallback(
    (id: number, e: React.MouseEvent) => onSelect(id, e, clipsRef.current),
    [onSelect],
  );

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0 }}>
      {/* En-tête compact Historique OCR + raccourci capture rapide */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "7px 12px",
          borderBottom: `1px solid ${C.border}`,
          background: C.surface1,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
          <Ic.ScanText width={15} height={15} strokeWidth={2} style={{ color: theme.accent, flexShrink: 0 }} />
          <span style={{ fontSize: 12.5, fontWeight: 600, color: C.t1, whiteSpace: "nowrap" }}>
            {t("ocr.history.title")}
          </span>
          <span
            style={{
              fontSize: 10,
              fontFamily: theme.fontMono,
              color: C.t3,
              background: C.surface2,
              border: `1px solid ${C.borderDim}`,
              borderRadius: 99,
              padding: "1px 6px",
            }}
          >
            {clips.length}
          </span>
        </div>

        <button
          type="button"
          onClick={onCaptureOcr}
          style={{
            height: 26,
            padding: "0 10px",
            borderRadius: 7,
            border: `1px solid ${hexToRgba(theme.accent, 0.5)}`,
            background: hexToRgba(theme.accent, 0.14),
            color: theme.accent,
            fontSize: 11.5,
            fontWeight: 600,
            fontFamily: theme.fontUI,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            flexShrink: 0,
            transition: "background 0.12s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = hexToRgba(theme.accent, 0.22);
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = hexToRgba(theme.accent, 0.14);
          }}
        >
          <Ic.ScanText width={13} height={13} strokeWidth={2.2} />
          <span>{t("ocr.capture.action")}</span>
          {shortcutOcr && (
            <span
              style={{
                fontSize: 9.5,
                fontFamily: theme.fontMono,
                opacity: 0.78,
              }}
            >
              {shortcutOcr}
            </span>
          )}
        </button>
      </div>

      {!clips.length ? (
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
            color: C.t3,
            padding: 24,
            textAlign: "center",
          }}
        >
          <Ic.ScanText width={34} height={34} strokeWidth={1.4} style={{ opacity: 0.3 }} />
          <div style={{ fontSize: 13.5, color: C.t2 }}>{t("ocr.empty.title")}</div>
          <div style={{ fontSize: 11.5, color: C.t3, maxWidth: 320, lineHeight: 1.45 }}>
            {t("ocr.empty.sub")}
          </div>
          <button
            type="button"
            onClick={onCaptureOcr}
            style={{
              marginTop: 4,
              height: 32,
              padding: "0 14px",
              borderRadius: 8,
              border: "none",
              background: theme.accent,
              color: "#fff",
              fontSize: 12,
              fontWeight: 600,
              fontFamily: theme.fontUI,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
            }}
          >
            <Ic.ScanText width={14} height={14} strokeWidth={2.2} />
            <span>{t("ocr.capture.action")}</span>
          </button>
        </div>
      ) : (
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
                  <OcrRow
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
                    onSendToNote={onSendToNote}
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
      )}
    </div>
  );
}

interface RowProps {
  clip: TextClip;
  index: number;
  onCtx: (a: CtxArgs) => void;
  onDoubleClick: (id: number, type: ItemType, origin?: { x: number; y: number }) => void;
  theme: Theme;
  selected: boolean;
  onSelect: (id: number, e: React.MouseEvent) => void;
  privacyBlur: boolean;
  privacyPeek: boolean;
  highlightTerms?: string[];
  onSendToNote?: (clip: TextClip) => void;
  linkedNoteCount: number;
}

const OcrRow = memo(function OcrRow({
  clip,
  index,
  onCtx,
  onDoubleClick,
  theme,
  selected,
  onSelect,
  privacyBlur,
  privacyPeek,
  highlightTerms,
  onSendToNote,
  linkedNoteCount,
}: RowProps) {
  const { t } = useI18n();
  const [hov, setHov] = useState(false);
  const isBlurred = privacyBlur && !(privacyPeek && hov);
  const lineCount = clip.text.split("\n").length;

  const background = (() => {
    if (selected && clip.pinned) return hexToRgba(theme.accent, 0.22);
    if (selected) return hexToRgba(theme.accent, 0.18);
    if (clip.pinned) return hexToRgba(theme.accent, 0.04);
    if (hov) return C.rowHov;
    return index % 2 === 0 ? "rgba(128,128,128,0.025)" : "transparent";
  })();

  return (
    <div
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
      style={{
        display: "flex",
        alignItems: "flex-start",
        padding: "8px 12px 8px 8px",
        background,
        borderBottom: `1px solid ${C.borderDim}`,
        borderLeft: clip.pinned ? `3px solid ${theme.accent}` : "3px solid transparent",
        cursor: "default",
        transition: "background 0.1s ease",
        gap: 8,
        userSelect: "none",
      }}
    >
      <div
        style={{
          paddingTop: 2,
          display: "flex",
          alignItems: "center",
          gap: 4,
          flexShrink: 0,
        }}
      >
        {clip.pinned ? (
          <Ic.PinFill width={11} height={11} style={{ color: theme.accent, opacity: 0.9 }} />
        ) : (
          <Ic.ScanText width={12} height={12} strokeWidth={1.9} style={{ color: C.t3, opacity: 0.7 }} />
        )}
      </div>

      <div
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 12.5,
          lineHeight: 1.45,
          color: C.t1,
          fontFamily: theme.fontUI,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          overflow: "hidden",
          display: "-webkit-box",
          WebkitLineClamp: 3,
          WebkitBoxOrient: "vertical",
          filter: isBlurred ? "blur(6px)" : "none",
          opacity: isBlurred ? 0.65 : 1,
          transition: "filter 0.14s ease, opacity 0.14s ease",
        }}
      >
        {isBlurred ? (
          clip.text
        ) : (
          <HighlightedText text={clip.text} terms={highlightTerms} accent={theme.accent} />
        )}
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-end",
          gap: 3,
          flexShrink: 0,
        }}
      >
        <span
          style={{
            fontFamily: theme.fontMono,
            fontSize: 9.5,
            color: C.t3,
            lineHeight: 1.25,
          }}
        >
          {clip.date} {clip.time}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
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
              }}
            >
              <Ic.Note width={9} height={9} strokeWidth={2.2} />
              {linkedNoteCount}
            </span>
          )}
          {hov && onSendToNote && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSendToNote(clip);
              }}
              title={t("ocr.sendToNote")}
              style={{
                height: 20,
                padding: "0 6px",
                borderRadius: 5,
                border: `1px solid ${hexToRgba(theme.accent, 0.45)}`,
                background: hexToRgba(theme.accent, 0.14),
                color: theme.accent,
                fontSize: 9.5,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
              }}
            >
              <Ic.Note width={10} height={10} strokeWidth={2} />
              <span>{t("ocr.sendToNote")}</span>
            </button>
          )}
          <span
            style={{
              fontFamily: theme.fontMono,
              fontSize: 9,
              color: C.t3,
              background: C.surface2,
              border: `1px solid ${C.borderDim}`,
              borderRadius: 4,
              padding: "1px 5px",
              filter: isBlurred ? "blur(4px)" : "none",
              opacity: isBlurred ? 0.5 : 1,
              transition: "filter 0.14s ease, opacity 0.14s ease",
            }}
          >
            {clip.text.length}c{lineCount > 1 ? ` · ${lineCount}L` : ""}
          </span>
        </div>
      </div>
    </div>
  );
});
