import { useEffect, useMemo, useState } from "react";
import { useDraggable } from "@dnd-kit/core";

import type { Collection, Note } from "../../../types";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import { C, hexToRgba } from "../../../lib/colors";
import { Ic } from "../../icons";
import { ConfirmationModal } from "../../groups/ConfirmationModal";
import { resolveNoteAsset } from "../../../lib/note-assets";
import { noteExcerpt } from "../../../hooks/useNotesViews";

interface Props {
  note: Note;
  big?: boolean;
  collection?: Collection;
  onOpen: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
  onTogglePin: () => void;
  onExport: () => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

export function NoteCard({
  note,
  big,
  collection,
  onOpen,
  onRename,
  onDelete,
  onTogglePin,
  onExport,
  privacyBlur = false,
  privacyPeek = true,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const [hov, setHov] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.title);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!note.cover_hash || !note.cover_ext) {
      setCoverUrl(null);
      return;
    }
    let alive = true;
    resolveNoteAsset(note.cover_hash, note.cover_ext)
      .then((url) => {
        if (alive) setCoverUrl(url);
      })
      .catch(() => alive && setCoverUrl(null));
    return () => {
      alive = false;
    };
  }, [note.cover_hash, note.cover_ext]);

  useEffect(() => {
    if (editing) setDraft(note.title);
  }, [editing, note.title]);

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `note-${note.id}`,
    data: { noteId: note.id, type: "note" },
  });

  const commit = () => {
    setEditing(false);
    const v = draft.trim();
    if (v && v !== note.title) onRename(v);
  };

  const accent = collection?.color ?? theme.accent;
  const excerpt = useMemo(() => noteExcerpt(note, 220), [note]);
  const isBlurred = privacyBlur && !(privacyPeek && hov);

  return (
    <>
      <div
        ref={setNodeRef}
        onMouseEnter={() => setHov(true)}
        onMouseLeave={() => {
          setHov(false);
          setMenuOpen(false);
        }}
        style={{
          gridColumn: big ? "span 2" : undefined,
          gridRow: big ? "span 2" : undefined,
          background: hov ? hexToRgba(accent, theme.light ? 0.07 : 0.08) : C.surface2,
          border: `1px solid ${hov ? hexToRgba(accent, 0.45) : C.border}`,
          borderRadius: 10,
          padding: 12,
          position: "relative",
          cursor: isDragging ? "grabbing" : "pointer",
          opacity: isDragging ? 0.35 : 1,
          transform: isDragging ? "scale(0.97)" : undefined,
          transition: "background 0.14s, border-color 0.14s, box-shadow 0.14s, opacity 0.14s, transform 0.14s",
          boxShadow: hov ? `0 6px 18px rgba(0,0,0,${theme.light ? 0.08 : 0.25})` : "none",
          display: "flex",
          flexDirection: "column",
          gap: 8,
          overflow: "visible",
          zIndex: menuOpen ? 30 : 1,
          userSelect: "none",
          minWidth: 0,
        }}
        {...attributes}
        {...listeners}
        onClick={(e) => {
          if (editing) return;
          if ((e.target as HTMLElement).closest("[data-no-open]")) return;
          onOpen();
        }}
      >
        {/* Header row */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 22,
              height: 22,
              borderRadius: 6,
              background: hexToRgba(accent, 0.15),
              color: accent,
              fontSize: 13,
              flexShrink: 0,
            }}
          >
            {collection?.icon ?? "📝"}
          </span>
          {note.pinned && (
            <Ic.PinFill width={11} height={11} style={{ color: theme.accent, flexShrink: 0 }} />
          )}
          <div style={{ flex: 1 }} />
          {(hov || menuOpen) && (
            <div data-no-open style={{ position: "relative" }}>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen((v) => !v);
                }}
                style={{
                  background: "transparent",
                  border: "none",
                  color: C.t2,
                  cursor: "pointer",
                  padding: 3,
                  borderRadius: 4,
                  display: "flex",
                }}
                title={t("notes.more")}
              >
                <Ic.More width={14} height={14} />
              </button>
              {menuOpen && (
                <div
                  style={{
                    position: "absolute",
                    top: "100%",
                    right: 0,
                    marginTop: 4,
                    background: C.surface3,
                    border: `1px solid ${C.border}`,
                    borderRadius: 8,
                    padding: 4,
                    width: 162,
                    zIndex: 50,
                    boxShadow: C.shadowElevated,
                  }}
                >
                  <MenuItem
                    label={t("notes.rename")}
                    icon={<Ic.Edit width={11} height={11} />}
                    onClick={() => {
                      setMenuOpen(false);
                      setEditing(true);
                    }}
                  />
                  <MenuItem
                    label={note.pinned ? t("ctx.unpin") : t("ctx.pin")}
                    icon={<Ic.Pin width={11} height={11} />}
                    onClick={() => {
                      setMenuOpen(false);
                      onTogglePin();
                    }}
                  />
                  <MenuItem
                    label={t("notes.editor.export")}
                    icon={<Ic.Download width={11} height={11} />}
                    onClick={() => {
                      setMenuOpen(false);
                      onExport();
                    }}
                  />
                  <MenuItem
                    label={t("notes.editor.delete")}
                    icon={<Ic.Trash width={11} height={11} />}
                    destructive
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmDelete(true);
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Title */}
        {editing ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") {
                setEditing(false);
                setDraft(note.title);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            data-no-open
            style={{
              background: C.bg,
              border: `1px solid ${theme.accent}`,
              borderRadius: 5,
              outline: "none",
              color: C.t1,
              fontSize: 13,
              fontWeight: 600,
              fontFamily: theme.fontUI,
              padding: "3px 6px",
            }}
          />
        ) : (
          <h3
            style={{
              margin: 0,
              fontSize: 13.5,
              fontWeight: 600,
              color: C.t1,
              fontFamily: theme.fontUI,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              filter: isBlurred ? "blur(6px)" : "none",
              opacity: isBlurred ? 0.65 : 1,
              transition: "filter 0.14s ease, opacity 0.14s ease",
            }}
          >
            {note.title || (
              <span style={{ color: C.t3, fontWeight: 500 }}>{t("notes.untitled")}</span>
            )}
          </h3>
        )}

        {/* Preview */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflow: "hidden",
            display: "flex",
            filter: isBlurred ? "blur(7px)" : "none",
            opacity: isBlurred ? 0.6 : 1,
            transition: "filter 0.14s ease, opacity 0.14s ease",
          }}
        >
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              style={{
                width: "100%",
                objectFit: "cover",
                borderRadius: 6,
                opacity: 0.92,
              }}
            />
          ) : (
            <p
              style={{
                margin: 0,
                fontSize: 11.5,
                lineHeight: 1.5,
                color: C.t2,
                fontFamily: theme.fontUI,
                overflow: "hidden",
                display: "-webkit-box",
                WebkitLineClamp: big ? 8 : 4,
                WebkitBoxOrient: "vertical",
              }}
            >
              {excerpt || (
                <span style={{ fontStyle: "italic", color: C.t3 }}>{t("notes.empty_body")}</span>
              )}
            </p>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontFamily: theme.fontMono,
            fontSize: 9.5,
            color: C.t3,
            overflow: "hidden",
          }}
        >
          <span style={{ flexShrink: 0 }}>
            {note.date} {note.time}
          </span>
          {note.tags.length > 0 && (
            <>
              <span style={{ opacity: 0.5 }}>•</span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {note.tags
                  .slice(0, 3)
                  .map((tag) => `#${tag}`)
                  .join(" ")}
                {note.tags.length > 3 ? ` +${note.tags.length - 3}` : ""}
              </span>
            </>
          )}
        </div>
      </div>

      <ConfirmationModal
        open={confirmDelete}
        title={t("notes.delete.confirm.title")}
        message={t("notes.delete.confirm.message")}
        onConfirm={() => {
          setConfirmDelete(false);
          onDelete();
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
}

function MenuItem({
  label,
  icon,
  destructive,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  destructive?: boolean;
  onClick: () => void;
}) {
  const theme = useTheme();
  const [hov, setHov] = useState(false);
  const color = destructive ? C.danger : hov ? theme.accent : C.t1;
  return (
    <div
      data-no-open
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 10px",
        fontSize: 11.5,
        cursor: "pointer",
        borderRadius: 5,
        background: hov ? C.rowHov : "transparent",
        color,
      }}
    >
      <span style={{ display: "flex" }}>{icon}</span>
      <span>{label}</span>
    </div>
  );
}
