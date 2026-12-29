import { useEffect, useMemo, useRef, useState } from "react";

import type { Collection, LinkedClipRef, Note, Snippet } from "../../../types";
import type { NoteConnections } from "../../../lib/knowledge-graph";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import { C, hexToRgba } from "../../../lib/colors";
import { notePlainText } from "../../../hooks/useNotesViews";
import { Ic } from "../../icons";
import { ConfirmationModal } from "../../groups/ConfirmationModal";
import { TagPicker } from "./TagPicker";
import { NoteConnectionsPanel } from "./NoteConnectionsPanel";
import { RichTextEditor } from "./editor/RichTextEditor";
import type { WikiNoteChoice } from "./editor/extensions/WikiLink";

interface Props {
  note: Note;
  allNotes: WikiNoteChoice[];
  noteLookup?: Map<string, Note>;
  getNoteStats?: (noteId: string) => { notesCount: number; clipsCount: number };
  snippets?: Snippet[];
  connections?: NoteConnections;
  narrow?: boolean;
  collections: Collection[];
  allTags: string[];
  onClose?: () => void;
  onOpenNote: (noteId: string) => void;
  onOpenStickyById?: (noteId: string) => void;
  onChange: (patch: {
    title?: string;
    body?: string;
    tags?: string[];
    collection_id?: string;
  }) => void;
  onDelete: () => void;
  onExport: () => void;
  onExportHtml: () => void;
  onPrintPdf: () => void;
  onOpenSticky?: () => void;
  onRestoreRevision: (savedAt: number) => void;
  onTogglePin: () => void;
  onLinkMention?: (sourceNote: Note) => void;
  onCopyLinkedClip?: (ref: LinkedClipRef) => void;
  onJumpToLinkedClip?: (ref: LinkedClipRef) => void;
  onUnlinkClip?: (clipId: number) => void;
  onViewInMap?: () => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

export function NoteEditor({
  note,
  allNotes,
  noteLookup,
  getNoteStats,
  snippets,
  connections,
  narrow = false,
  collections,
  allTags,
  onClose,
  onOpenNote,
  onOpenStickyById,
  onChange,
  onDelete,
  onExport,
  onExportHtml,
  onPrintPdf,
  onOpenSticky,
  onRestoreRevision,
  onTogglePin,
  onLinkMention,
  onCopyLinkedClip,
  onJumpToLinkedClip,
  onUnlinkClip,
  onViewInMap,
  privacyBlur = false,
  privacyPeek = true,
}: Props) {
  const theme = useTheme();
  const { t, lang } = useI18n();
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [collectionPickerOpen, setCollectionPickerOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editorHov, setEditorHov] = useState(false);
  const isBlurred = privacyBlur && !(privacyPeek && editorHov);
  const totalConnections = connections
    ? connections.incoming.length +
      connections.outgoing.length +
      connections.linkedClips.length
    : 0;

  // Refs pour éviter les stale closures au démontage ou changement de note.
  const latestBodyRef = useRef(body);
  const savedBodyRef = useRef(note.body);
  const onChangeRef = useRef(onChange);
  const bodyTimer = useRef<number | null>(null);
  const lastNoteId = useRef(note.id);

  useEffect(() => {
    latestBodyRef.current = body;
  }, [body]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Synchronise les changements externes (changement de note ou ajout de clip dans la note ouverte).
  useEffect(() => {
    if (lastNoteId.current !== note.id) {
      if (bodyTimer.current) {
        window.clearTimeout(bodyTimer.current);
        bodyTimer.current = null;
      }
      setTitle(note.title);
      setBody(note.body);
      latestBodyRef.current = note.body;
      savedBodyRef.current = note.body;
      lastNoteId.current = note.id;
      return;
    }

    if (note.body !== savedBodyRef.current) {
      savedBodyRef.current = note.body;
      // Si aucun edit local n'est en attente de flush, on reflète la mise à jour externe.
      if (!bodyTimer.current && note.body !== latestBodyRef.current) {
        setBody(note.body);
        latestBodyRef.current = note.body;
      }
    }
    if (note.title !== title && document.activeElement?.getAttribute("data-note-title") !== "1") {
      setTitle(note.title);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id, note.title, note.body]);

  // Auto-save body with debounce (500 ms).
  useEffect(() => {
    if (body === savedBodyRef.current) return;
    if (bodyTimer.current) window.clearTimeout(bodyTimer.current);
    bodyTimer.current = window.setTimeout(() => {
      bodyTimer.current = null;
      savedBodyRef.current = body;
      onChangeRef.current({ body });
    }, 500);
    return () => {
      if (bodyTimer.current) {
        window.clearTimeout(bodyTimer.current);
        bodyTimer.current = null;
      }
    };
  }, [body]);

  // Flush immédiat des modifications non sauvegardées au démontage / changement de note.
  useEffect(() => {
    return () => {
      if (bodyTimer.current) {
        window.clearTimeout(bodyTimer.current);
        bodyTimer.current = null;
      }
      if (latestBodyRef.current !== savedBodyRef.current) {
        savedBodyRef.current = latestBodyRef.current;
        onChangeRef.current({ body: latestBodyRef.current });
      }
    };
  }, [note.id]);

  const commitTitle = () => {
    const v = title.trim();
    if (v !== note.title) onChange({ title: v });
  };

  const collection = useMemo(
    () => collections.find((c) => c.id === note.collection_id) ?? null,
    [collections, note.collection_id],
  );
  const accent = collection?.color ?? theme.accent;

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0 }}>
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "8px 12px",
          borderBottom: `1px solid ${C.border}`,
          background: C.surface1,
          flexWrap: "wrap",
          minWidth: 0,
        }}
      >
        {onClose && (
          <button
            onClick={onClose}
            title={t("notes.back")}
            style={{
              background: "transparent",
              border: "none",
              color: C.t2,
              cursor: "pointer",
              padding: 4,
              display: "flex",
              borderRadius: 6,
              flexShrink: 0,
            }}
          >
            <Ic.ArrowL width={16} height={16} strokeWidth={1.8} />
          </button>
        )}

        <input
          data-note-title="1"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          placeholder={t("notes.editor.title.placeholder")}
          style={{
            flex: "1 1 150px",
            minWidth: 0,
            background: "transparent",
            border: "none",
            outline: "none",
            color: C.t1,
            fontSize: 15,
            fontWeight: 600,
            fontFamily: theme.fontUI,
            padding: "2px 4px",
            filter: isBlurred ? "blur(6px)" : "none",
            opacity: isBlurred ? 0.65 : 1,
            transition: "filter 0.14s ease, opacity 0.14s ease",
          }}
        />

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <div style={{ position: "relative" }}>
            <button
              data-no-open
              onClick={() => setCollectionPickerOpen((v) => !v)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                background: hexToRgba(accent, 0.12),
                border: `1px solid ${hexToRgba(accent, 0.32)}`,
                borderRadius: 6,
                padding: "4px 8px",
                fontSize: 11,
                color: accent,
                fontFamily: theme.fontUI,
                cursor: "pointer",
                maxWidth: 160,
              }}
            >
              <span style={{ fontSize: 12, flexShrink: 0 }}>{collection?.icon ?? "📁"}</span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {collection?.name ?? t("notes.collections.untagged")}
              </span>
              <Ic.ChevD width={10} height={10} style={{ flexShrink: 0 }} />
            </button>
            {collectionPickerOpen && (
              <CollectionMenu
                collections={collections}
                currentId={note.collection_id ?? null}
                onPick={(id) => {
                  setCollectionPickerOpen(false);
                  onChange({ collection_id: id ?? "" });
                }}
                onClose={() => setCollectionPickerOpen(false)}
              />
            )}
          </div>

          {connections && (
            <button
              type="button"
              onClick={() => setConnectionsOpen((v) => !v)}
              title={t("notes.links.panelTitle")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                height: 24,
                padding: "0 7px",
                borderRadius: 6,
                border: `1px solid ${connectionsOpen ? hexToRgba(theme.accent, 0.5) : C.border}`,
                background: connectionsOpen ? hexToRgba(theme.accent, 0.14) : "transparent",
                color: connectionsOpen || totalConnections > 0 ? theme.accent : C.t2,
                fontSize: 11,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              <Ic.Link width={12} height={12} strokeWidth={2} />
              <span>{t("notes.links.button")}</span>
              {totalConnections > 0 && (
                <span style={{ fontFamily: theme.fontMono, fontSize: 10 }}>
                  {totalConnections}
                </span>
              )}
            </button>
          )}

          {onViewInMap && (
            <button
              type="button"
              onClick={onViewInMap}
              title={t("notes.links.viewInMap")}
              style={{
                background: "transparent",
                border: "none",
                color: C.t2,
                cursor: "pointer",
                padding: 4,
                display: "flex",
                borderRadius: 6,
              }}
            >
              <Ic.Graph width={14} height={14} strokeWidth={1.9} />
            </button>
          )}

          {onOpenSticky && (
            <button
              type="button"
              onClick={onOpenSticky}
              title={t("notes.sticky.open")}
              style={{
                background: "transparent",
                border: "none",
                color: C.t2,
                cursor: "pointer",
                padding: 4,
                display: "flex",
                borderRadius: 6,
              }}
            >
              <Ic.ExternalLink width={14} height={14} strokeWidth={1.9} />
            </button>
          )}

          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            title={t("notes.history.title")}
            style={{
              position: "relative",
              background: "transparent",
              border: "none",
              color: (note.revisions?.length ?? 0) > 0 ? theme.accent : C.t2,
              cursor: "pointer",
              padding: 4,
              display: "flex",
              borderRadius: 6,
            }}
          >
            <Ic.History width={14} height={14} strokeWidth={1.9} />
          </button>

          <div style={{ position: "relative" }}>
            <button
              onClick={() => setMoreOpen((v) => !v)}
              title={t("notes.more")}
              style={{
                background: "transparent",
                border: "none",
                color: C.t2,
                cursor: "pointer",
                padding: 4,
                display: "flex",
                borderRadius: 6,
              }}
            >
              <Ic.More width={16} height={16} />
            </button>
            {moreOpen && (
              <div style={{ ...menuStyle, width: 204 }} onMouseLeave={() => setMoreOpen(false)}>
                <MoreItem
                  label={note.pinned ? t("ctx.unpin") : t("ctx.pin")}
                  icon={<Ic.Pin width={11} height={11} />}
                  onClick={() => {
                    setMoreOpen(false);
                    onTogglePin();
                  }}
                />
                {onOpenSticky && (
                  <MoreItem
                    label={t("notes.sticky.open")}
                    icon={<Ic.ExternalLink width={11} height={11} />}
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenSticky();
                    }}
                  />
                )}
                <MoreItem
                  label={t("notes.history.title")}
                  icon={<Ic.History width={11} height={11} />}
                  onClick={() => {
                    setMoreOpen(false);
                    setHistoryOpen(true);
                  }}
                />
                <div style={{ height: 1, background: C.borderDim, margin: "4px 6px" }} />
                <MoreItem
                  label={t("notes.editor.export")}
                  icon={<Ic.Download width={11} height={11} />}
                  onClick={() => {
                    setMoreOpen(false);
                    onExport();
                  }}
                />
                <MoreItem
                  label={t("notes.export.html")}
                  icon={<Ic.Code width={11} height={11} />}
                  onClick={() => {
                    setMoreOpen(false);
                    onExportHtml();
                  }}
                />
                <MoreItem
                  label={t("notes.export.pdf")}
                  icon={<Ic.Note width={11} height={11} />}
                  onClick={() => {
                    setMoreOpen(false);
                    onPrintPdf();
                  }}
                />
                <div style={{ height: 1, background: C.borderDim, margin: "4px 6px" }} />
                <MoreItem
                  label={t("notes.editor.delete")}
                  icon={<Ic.Trash width={11} height={11} />}
                  destructive
                  onClick={() => {
                    setMoreOpen(false);
                    setConfirmDelete(true);
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Tag row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "7px 14px",
          borderBottom: `1px solid ${C.borderDim}`,
        }}
      >
        <Ic.Tag width={12} height={12} style={{ color: C.t3, flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <TagPicker
            tags={note.tags}
            suggestions={allTags}
            onChange={(tags) => onChange({ tags })}
          />
        </div>
      </div>

      {/* Editor body + optional Connections drawer */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: narrow ? "column" : "row",
          minWidth: 0,
        }}
      >
        <div
          onMouseEnter={() => setEditorHov(true)}
          onMouseLeave={() => setEditorHov(false)}
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            filter: isBlurred ? "blur(8px)" : "none",
            opacity: isBlurred ? 0.65 : 1,
            transition: "filter 0.16s ease, opacity 0.16s ease",
          }}
        >
          <RichTextEditor
            key={note.id}
            value={body}
            onChange={setBody}
            allNotes={allNotes}
            noteLookup={noteLookup}
            collections={collections}
            getNoteStats={getNoteStats}
            snippets={snippets}
            onOpenNote={onOpenNote}
            onOpenSticky={onOpenStickyById}
            privacyBlur={privacyBlur}
            privacyPeek={privacyPeek}
          />
        </div>

        {connectionsOpen && connections && (
          <NoteConnectionsPanel
            connections={connections}
            narrow={narrow}
            onClose={() => setConnectionsOpen(false)}
            onOpenNote={onOpenNote}
            onLinkMention={(src) => onLinkMention?.(src)}
            onCopyClip={onCopyLinkedClip}
            onJumpToClip={onJumpToLinkedClip}
            onUnlinkClip={onUnlinkClip}
            onViewInMap={onViewInMap}
            privacyBlur={privacyBlur}
            privacyPeek={privacyPeek}
          />
        )}
      </div>

      {/* Modal Historique des versions */}
      {historyOpen && (
        <div
          onClick={() => setHistoryOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 520,
            background: "rgba(0,0,0,0.55)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(480px, 100%)",
              maxHeight: "78vh",
              background: C.surface3,
              border: `1px solid ${C.border}`,
              borderRadius: 13,
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
              boxShadow: C.shadowElevated,
            }}
          >
            <div
              style={{
                padding: "10px 14px",
                borderBottom: `1px solid ${C.border}`,
                background: C.surface1,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 600, color: C.t1 }}>
                <Ic.History width={14} height={14} style={{ color: theme.accent }} />
                {t("notes.history.title")}
              </span>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                style={{ background: "transparent", border: "none", color: C.t2, cursor: "pointer", padding: 4, display: "flex" }}
              >
                <Ic.X width={15} height={15} />
              </button>
            </div>
            <div style={{ padding: 12, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
              {(!note.revisions || note.revisions.length === 0) ? (
                <div style={{ padding: "24px 12px", textAlign: "center", fontSize: 12, color: C.t3 }}>
                  {t("notes.history.empty")}
                </div>
              ) : (
                note.revisions.map((rev) => {
                  const dateLabel = new Date(rev.saved_at).toLocaleString(
                    lang === "fr" ? "fr-FR" : "en-US",
                    { dateStyle: "short", timeStyle: "short" },
                  );
                  const snippet = notePlainText(rev.body).replace(/\s+/g, " ").trim().slice(0, 140);
                  return (
                    <div
                      key={rev.saved_at}
                      style={{
                        padding: "9px 11px",
                        borderRadius: 9,
                        background: C.surface2,
                        border: `1px solid ${C.border}`,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: C.t1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {rev.title || t("notes.untitled")}
                        </span>
                        <span style={{ fontSize: 10, fontFamily: theme.fontMono, color: C.t3, flexShrink: 0 }}>
                          {dateLabel}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: C.t2, lineHeight: 1.4 }}>
                        {snippet || "—"}
                      </div>
                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <button
                          type="button"
                          onClick={() => {
                            onRestoreRevision(rev.saved_at);
                            setHistoryOpen(false);
                          }}
                          style={{
                            height: 24,
                            padding: "0 9px",
                            borderRadius: 6,
                            border: `1px solid ${hexToRgba(theme.accent, 0.5)}`,
                            background: hexToRgba(theme.accent, 0.14),
                            color: theme.accent,
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          {t("notes.history.restore")}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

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
    </div>
  );
}

const menuStyle: React.CSSProperties = {
  position: "absolute",
  top: "100%",
  right: 0,
  marginTop: 4,
  background: C.surface3,
  border: `1px solid ${C.border}`,
  borderRadius: 8,
  padding: 4,
  width: 165,
  zIndex: 40,
  boxShadow: C.shadowElevated,
};

function MoreItem({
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
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onClick={onClick}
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

interface CollectionMenuProps {
  collections: Collection[];
  currentId: string | null;
  onPick: (id: string | null) => void;
  onClose: () => void;
}

function CollectionMenu({ collections, currentId, onPick, onClose }: CollectionMenuProps) {
  const { t } = useI18n();
  useEffect(() => {
    const close = () => onClose();
    const timer = window.setTimeout(() => document.addEventListener("click", close), 0);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("click", close);
    };
  }, [onClose]);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "absolute",
        top: "100%",
        right: 0,
        marginTop: 4,
        background: C.surface3,
        border: `1px solid ${C.border}`,
        borderRadius: 8,
        padding: 4,
        minWidth: 190,
        zIndex: 40,
        boxShadow: C.shadowElevated,
        maxHeight: 260,
        overflowY: "auto",
      }}
    >
      <CollectionPickRow
        active={currentId === null}
        icon="∅"
        label={t("notes.collections.untagged")}
        onClick={() => onPick(null)}
      />
      {collections.map((c) => (
        <CollectionPickRow
          key={c.id}
          active={currentId === c.id}
          icon={c.icon}
          label={c.name}
          color={c.color}
          onClick={() => onPick(c.id)}
        />
      ))}
    </div>
  );
}

function CollectionPickRow({
  active,
  icon,
  label,
  color,
  onClick,
}: {
  active: boolean;
  icon: string;
  label: string;
  color?: string;
  onClick: () => void;
}) {
  const theme = useTheme();
  const [hov, setHov] = useState(false);
  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 10px",
        fontSize: 11.5,
        cursor: "pointer",
        borderRadius: 5,
        background: active ? hexToRgba(color ?? theme.accent, 0.16) : hov ? C.rowHov : "transparent",
        color: active ? color ?? theme.accent : C.t1,
      }}
    >
      <span style={{ fontSize: 13 }}>{icon}</span>
      <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {label}
      </span>
      {active && <Ic.PinFill width={9} height={9} />}
    </div>
  );
}
