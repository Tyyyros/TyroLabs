import { createPortal } from "react-dom";

import type { Collection, Note } from "../../../types";
import { noteExcerpt } from "../../../hooks/useNotesViews";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import { C, hexToRgba } from "../../../lib/colors";
import { Ic } from "../../icons";

interface Props {
  anchorRect: DOMRect;
  note: Note | null;
  collection?: Collection;
  stats?: { notesCount: number; clipsCount: number };
  onOpen: (noteId: string) => void;
  onOpenSticky?: (noteId: string) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

export function NoteHoverPreview({
  anchorRect,
  note,
  collection,
  stats,
  onOpen,
  onOpenSticky,
  onMouseEnter,
  onMouseLeave,
  privacyBlur = false,
  privacyPeek = true,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();

  const cardW = 280;
  const cardH = 190;
  const left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - cardW - 8));
  const preferBelow = anchorRect.bottom + 8 + cardH <= window.innerHeight;
  const top = preferBelow
    ? anchorRect.bottom + 6
    : Math.max(8, anchorRect.top - cardH - 6);

  const isBlurred = privacyBlur && !privacyPeek;

  return createPortal(
    <div
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{
        position: "fixed",
        left,
        top,
        width: cardW,
        maxWidth: "calc(100vw - 16px)",
        background: C.surface3,
        border: `1px solid ${C.border}`,
        borderRadius: 11,
        boxShadow: C.shadowElevated,
        padding: "10px 12px",
        zIndex: 620,
        fontFamily: theme.fontUI,
        color: C.t1,
        display: "flex",
        flexDirection: "column",
        gap: 7,
      }}
    >
      {!note ? (
        <div style={{ fontSize: 12, color: C.t3, padding: "8px 0" }}>
          {t("notes.hover.missing")}
        </div>
      ) : (
        <>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              filter: isBlurred ? "blur(6px)" : "none",
            }}
          >
            <Ic.Note width={13} height={13} style={{ color: collection?.color ?? theme.accent, flexShrink: 0 }} />
            <span
              style={{
                flex: 1,
                fontSize: 12.5,
                fontWeight: 700,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {note.title || t("notes.untitled")}
            </span>
            {collection && (
              <span
                style={{
                  fontSize: 10,
                  padding: "1px 6px",
                  borderRadius: 5,
                  background: hexToRgba(collection.color, 0.14),
                  color: collection.color,
                  flexShrink: 0,
                }}
              >
                {collection.icon} {collection.name}
              </span>
            )}
          </div>

          {note.tags.length > 0 && (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 4,
                filter: isBlurred ? "blur(5px)" : "none",
              }}
            >
              {note.tags.slice(0, 5).map((tag) => (
                <span
                  key={tag}
                  style={{
                    fontSize: 9.5,
                    fontFamily: theme.fontMono,
                    padding: "1px 6px",
                    borderRadius: 99,
                    background: C.surface2,
                    border: `1px solid ${C.borderDim}`,
                    color: C.t2,
                  }}
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}

          <div
            style={{
              fontSize: 11.5,
              color: C.t2,
              lineHeight: 1.45,
              display: "-webkit-box",
              WebkitLineClamp: 5,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
              minHeight: 28,
              filter: isBlurred ? "blur(7px)" : "none",
            }}
          >
            {noteExcerpt(note, 220) || "—"}
          </div>

          {stats && (
            <div style={{ fontSize: 10, color: C.t3, fontFamily: theme.fontMono }}>
              {t("notes.hover.connections", {
                notes: stats.notesCount,
                clips: stats.clipsCount,
              })}
            </div>
          )}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              paddingTop: 4,
              borderTop: `1px solid ${C.borderDim}`,
            }}
          >
            <button
              type="button"
              onClick={() => onOpen(note.id)}
              style={{
                flex: 1,
                height: 25,
                borderRadius: 6,
                border: "none",
                background: theme.accent,
                color: "#fff",
                fontSize: 11,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {t("notes.hover.open")}
            </button>
            {onOpenSticky && (
              <button
                type="button"
                onClick={() => onOpenSticky(note.id)}
                title={t("notes.hover.openSticky")}
                style={{
                  height: 25,
                  padding: "0 8px",
                  borderRadius: 6,
                  border: `1px solid ${C.border}`,
                  background: C.surface2,
                  color: C.t2,
                  fontSize: 11,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Ic.ExternalLink width={11} height={11} />
              </button>
            )}
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}
