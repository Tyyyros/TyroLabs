import { useEffect, useMemo, useRef, useState } from "react";
import { useDraggable } from "@dnd-kit/core";

import type { Collection, Note, Snippet } from "../../../types";
import { BUILTIN_NOTE_TEMPLATES } from "../../../lib/note-templates";
import { resolveNoteAsset } from "../../../lib/note-assets";
import { noteExcerpt } from "../../../hooks/useNotesViews";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import type { StringKey } from "../../../lib/strings";
import { C, hexToRgba } from "../../../lib/colors";
import { Ic } from "../../icons";
import { ConfirmationModal } from "../../groups/ConfirmationModal";

export type NotesViewMode = "list" | "split";

interface Props {
  notes: Note[];
  collections: Collection[];
  snippets?: Snippet[];
  viewMode: NotesViewMode;
  onViewModeChange: (mode: NotesViewMode) => void;
  canSplit?: boolean;
  compactColumn?: boolean;
  selectedNoteId?: string | null;
  onOpen: (id: string) => void;
  onCreate: (initialTitle?: string) => void;
  onOpenSticky: (id: string) => void;
  onOpenDailyNote?: () => void;
  onCreateFromTemplate?: (templateId: string) => void;
  onCreateFromSnippet?: (snippet: Snippet) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onTogglePin: (id: string) => void;
  onExport: (id: string) => void;
  emptyHint?: string;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

type GroupKey = "pinned" | "today" | "week" | "month" | "older";

const GROUP_LABELS: Record<GroupKey, StringKey> = {
  pinned: "notes.group.pinned",
  today: "notes.group.today",
  week: "notes.group.week",
  month: "notes.group.month",
  older: "notes.group.older",
};

function classifyNoteGroup(note: Note, nowMs: number): GroupKey {
  if (note.pinned) return "pinned";
  const ts = note.updated_at || 0;
  if (!ts) return "older";
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startOfToday) return "today";
  const sevenDaysAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;
  if (ts >= sevenDaysAgo) return "week";
  const thirtyDaysAgo = startOfToday - 29 * 24 * 60 * 60 * 1000;
  if (ts >= thirtyDaysAgo) return "month";
  return "older";
}

function formatRelativeDate(note: Note, lang: string, nowMs: number): string {
  const ts = note.updated_at || 0;
  if (!ts) return note.date || "";
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const d = new Date(ts);
  if (ts >= startOfToday) {
    return d.toLocaleTimeString(lang === "fr" ? "fr-FR" : "en-US", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  if (ts >= startOfYesterday) {
    return lang === "fr" ? "Hier" : "Yesterday";
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "2-digit" }),
  });
}

export function NotesDashboard({
  notes,
  collections,
  snippets = [],
  viewMode,
  onViewModeChange,
  canSplit = true,
  compactColumn = false,
  selectedNoteId = null,
  onOpen,
  onCreate,
  onOpenSticky,
  onOpenDailyNote,
  onCreateFromTemplate,
  onCreateFromSnippet,
  onRename,
  onDelete,
  onTogglePin,
  onExport,
  emptyHint,
  privacyBlur = false,
  privacyPeek = true,
}: Props) {
  const theme = useTheme();
  const { t, lang } = useI18n();
  const [quickTitle, setQuickTitle] = useState("");
  const [tplOpen, setTplOpen] = useState(false);
  const tplMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!tplOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (tplMenuRef.current && !tplMenuRef.current.contains(e.target as Node)) {
        setTplOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [tplOpen]);

  const collectionById = useMemo(() => {
    const map = new Map<string, Collection>();
    for (const c of collections) map.set(c.id, c);
    return map;
  }, [collections]);

  const nowMs = Date.now();

  const groupedNotes = useMemo(() => {
    const buckets: Record<GroupKey, Note[]> = {
      pinned: [],
      today: [],
      week: [],
      month: [],
      older: [],
    };
    for (const note of notes) {
      buckets[classifyNoteGroup(note, nowMs)].push(note);
    }
    const order: GroupKey[] = ["pinned", "today", "week", "month", "older"];
    return order
      .filter((key) => buckets[key].length > 0)
      .map((key) => ({ key, items: buckets[key] }));
  }, [notes, nowMs]);

  const handleQuickSubmit = () => {
    const cleaned = quickTitle.trim();
    setQuickTitle("");
    onCreate(cleaned || undefined);
  };

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        background: compactColumn ? C.surface1 : "transparent",
      }}
    >
      {/* Barre supérieure compacte : Note rapide + actions + switch Liste/Split */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: compactColumn ? "8px 10px" : "9px 14px",
          borderBottom: `1px solid ${C.border}`,
          background: C.surface1,
          flexShrink: 0,
          flexWrap: compactColumn ? "wrap" : "nowrap",
        }}
      >
        {/* Champ Note rapide inline */}
        <div
          style={{
            flex: "1 1 130px",
            minWidth: 0,
            height: 30,
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "0 8px",
            borderRadius: 8,
            background: C.surface2,
            border: `1px solid ${C.border}`,
          }}
        >
          <Ic.Plus
            width={13}
            height={13}
            strokeWidth={2.2}
            style={{ color: theme.accent, flexShrink: 0 }}
          />
          <input
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleQuickSubmit();
              }
            }}
            placeholder={
              compactColumn
                ? t("notes.quickCreate.placeholderShort")
                : t("notes.quickCreate.placeholder")
            }
            style={{
              flex: 1,
              minWidth: 0,
              background: "transparent",
              border: "none",
              outline: "none",
              color: C.t1,
              fontSize: 12,
              fontFamily: theme.fontUI,
            }}
          />
          {quickTitle.trim() && (
            <button
              type="button"
              onClick={handleQuickSubmit}
              title={t("notes.create")}
              style={{
                height: 20,
                padding: "0 7px",
                borderRadius: 5,
                border: "none",
                background: theme.accent,
                color: "#fff",
                fontSize: 10.5,
                fontWeight: 600,
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              ↵
            </button>
          )}
        </div>

        {/* Bouton + compact */}
        <button
          type="button"
          onClick={handleQuickSubmit}
          title={t("notes.create")}
          style={{
            height: 30,
            padding: compactColumn ? "0 8px" : "0 10px",
            borderRadius: 8,
            border: "none",
            background: theme.accent,
            color: "#fff",
            fontSize: 11.5,
            fontWeight: 600,
            fontFamily: theme.fontUI,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            flexShrink: 0,
          }}
        >
          <Ic.Plus width={13} height={13} strokeWidth={2.4} />
          {!compactColumn && <span>{t("notes.createShort")}</span>}
        </button>

        {/* Actions Mode Avancé : Note du jour + Modèles */}
        {onOpenDailyNote && (
          <button
            type="button"
            onClick={onOpenDailyNote}
            title={t("notes.daily.shortcut")}
            style={{
              height: 30,
              width: 30,
              borderRadius: 8,
              border: `1px solid ${C.border}`,
              background: C.surface2,
              color: theme.accent,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Ic.Calendar width={13} height={13} strokeWidth={2} />
          </button>
        )}

        {onCreateFromTemplate && (
          <div ref={tplMenuRef} style={{ position: "relative", flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => setTplOpen((v) => !v)}
              title={t("notes.templates.fromTemplate")}
              style={{
                height: 30,
                padding: compactColumn ? "0 7px" : "0 9px",
                borderRadius: 8,
                border: `1px solid ${tplOpen ? theme.accent : C.border}`,
                background: tplOpen ? hexToRgba(theme.accent, 0.14) : C.surface2,
                color: tplOpen ? theme.accent : C.t2,
                fontSize: 11,
                fontWeight: 500,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
              }}
            >
              {!compactColumn && <span>{t("notes.templates.short")}</span>}
              <Ic.ChevD width={11} height={11} strokeWidth={2.2} />
            </button>

            {tplOpen && (
              <div
                style={{
                  position: "absolute",
                  right: 0,
                  top: "100%",
                  marginTop: 5,
                  width: 210,
                  zIndex: 70,
                  background: C.surface3,
                  border: `1px solid ${C.border}`,
                  borderRadius: 10,
                  boxShadow: C.shadowElevated,
                  padding: 4,
                  maxHeight: 260,
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                }}
              >
                {BUILTIN_NOTE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setTplOpen(false);
                      onCreateFromTemplate(tpl.id);
                    }}
                    style={{
                      width: "100%",
                      padding: "6px 8px",
                      borderRadius: 6,
                      border: "none",
                      background: "transparent",
                      color: C.t1,
                      fontSize: 11.5,
                      textAlign: "left",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = C.rowHov;
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = "transparent";
                    }}
                  >
                    <span>{tpl.icon}</span>
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {t(tpl.titleKey)}
                    </span>
                  </button>
                ))}
                {snippets.length > 0 && onCreateFromSnippet && (
                  <>
                    <div
                      style={{
                        fontSize: 9,
                        fontFamily: theme.fontMono,
                        color: C.t3,
                        textTransform: "uppercase",
                        padding: "6px 8px 2px",
                        borderTop: `1px solid ${C.borderDim}`,
                        marginTop: 2,
                      }}
                    >
                      {t("notes.template.mySnippets")}
                    </div>
                    {snippets.slice(0, 6).map((sn) => (
                      <button
                        key={sn.id}
                        type="button"
                        onClick={() => {
                          setTplOpen(false);
                          onCreateFromSnippet(sn);
                        }}
                        style={{
                          width: "100%",
                          padding: "5px 8px",
                          borderRadius: 6,
                          border: "none",
                          background: "transparent",
                          color: C.t2,
                          fontSize: 11,
                          textAlign: "left",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = C.rowHov;
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = "transparent";
                        }}
                      >
                        <Ic.Zap
                          width={11}
                          height={11}
                          style={{ color: theme.accent, flexShrink: 0 }}
                        />
                        <span
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {sn.title}
                        </span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Switch 1-clic Liste / Split */}
        {canSplit && (
          <div
            style={{
              height: 30,
              padding: 2,
              borderRadius: 8,
              background: C.surface2,
              border: `1px solid ${C.border}`,
              display: "inline-flex",
              alignItems: "center",
              gap: 2,
              flexShrink: 0,
            }}
          >
            <ViewToggleBtn
              active={viewMode === "list"}
              title={t("notes.view.list")}
              onClick={() => onViewModeChange("list")}
              icon={<Ic.LayoutList width={13} height={13} strokeWidth={2} />}
            />
            <ViewToggleBtn
              active={viewMode === "split"}
              title={t("notes.view.split")}
              onClick={() => onViewModeChange("split")}
              icon={<Ic.LayoutSplit width={13} height={13} strokeWidth={2} />}
            />
          </div>
        )}
      </div>

      {/* Corps : Liste éditoriale moderne groupée par période */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: compactColumn ? "8px 8px 16px" : "10px 14px 20px",
        }}
      >
        {notes.length === 0 ? (
          <EmptyState
            onCreate={() => onCreate()}
            onOpenDailyNote={onOpenDailyNote}
            hint={emptyHint}
          />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {groupedNotes.map((group) => (
              <section
                key={group.key}
                style={{ display: "flex", flexDirection: "column", gap: 4 }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "2px 6px 3px",
                    fontSize: 9.5,
                    fontFamily: theme.fontMono,
                    fontWeight: 700,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    color: group.key === "pinned" ? theme.accent : C.t3,
                  }}
                >
                  {group.key === "pinned" && <Ic.PinFill width={9} height={9} />}
                  <span>{t(GROUP_LABELS[group.key])}</span>
                  <span style={{ opacity: 0.55 }}>{group.items.length}</span>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {group.items.map((note) => (
                    <NoteListRow
                      key={note.id}
                      note={note}
                      collection={
                        note.collection_id ? collectionById.get(note.collection_id) : undefined
                      }
                      selected={selectedNoteId === note.id}
                      compactColumn={compactColumn}
                      relativeDate={formatRelativeDate(note, lang, nowMs)}
                      onOpen={() => onOpen(note.id)}
                      onOpenSticky={() => onOpenSticky(note.id)}
                      onRename={(title) => onRename(note.id, title)}
                      onDelete={() => onDelete(note.id)}
                      onTogglePin={() => onTogglePin(note.id)}
                      onExport={() => onExport(note.id)}
                      privacyBlur={privacyBlur}
                      privacyPeek={privacyPeek}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ViewToggleBtn({
  active,
  title,
  icon,
  onClick,
}: {
  active: boolean;
  title: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  const theme = useTheme();
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      style={{
        width: 26,
        height: 24,
        borderRadius: 6,
        border: "none",
        background: active ? hexToRgba(theme.accent, 0.18) : "transparent",
        color: active ? theme.accent : C.t3,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        transition: "all 0.12s ease",
      }}
    >
      {icon}
    </button>
  );
}

interface RowProps {
  note: Note;
  collection?: Collection;
  selected: boolean;
  compactColumn: boolean;
  relativeDate: string;
  onOpen: () => void;
  onOpenSticky: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
  onTogglePin: () => void;
  onExport: () => void;
  privacyBlur: boolean;
  privacyPeek: boolean;
}

function NoteListRow({
  note,
  collection,
  selected,
  compactColumn,
  relativeDate,
  onOpen,
  onOpenSticky,
  onRename,
  onDelete,
  onTogglePin,
  onExport,
  privacyBlur,
  privacyPeek,
}: RowProps) {
  const theme = useTheme();
  const { t } = useI18n();
  const [hov, setHov] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.title);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);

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
  const excerpt = useMemo(() => noteExcerpt(note, 140), [note]);
  const isBlurred = privacyBlur && !(privacyPeek && hov);
  const showActions = (hov || menuOpen) && !editing;

  return (
    <>
      <div
        ref={setNodeRef}
        onMouseEnter={() => setHov(true)}
        onMouseLeave={() => {
          setHov(false);
          setMenuOpen(false);
        }}
        onClick={(e) => {
          if (editing) return;
          if ((e.target as HTMLElement).closest("[data-no-open]")) return;
          onOpen();
        }}
        style={{
          position: "relative",
          display: "flex",
          alignItems: compactColumn ? "flex-start" : "center",
          gap: compactColumn ? 8 : 10,
          padding: compactColumn ? "8px 9px" : "9px 11px",
          borderRadius: 9,
          border: `1px solid ${
            selected
              ? hexToRgba(accent, 0.5)
              : hov
                ? hexToRgba(accent, 0.28)
                : "transparent"
          }`,
          borderLeft: selected ? `3px solid ${accent}` : undefined,
          background: selected
            ? hexToRgba(accent, theme.light ? 0.1 : 0.13)
            : hov
              ? C.surface2
              : "transparent",
          cursor: isDragging ? "grabbing" : "pointer",
          opacity: isDragging ? 0.35 : 1,
          transition: "background 0.12s ease, border-color 0.12s ease",
          userSelect: "none",
          zIndex: menuOpen ? 30 : 1,
        }}
        {...attributes}
        {...listeners}
      >
        {/* Pastille collection ou miniature cover */}
        {coverUrl ? (
          <img
            src={coverUrl}
            alt=""
            style={{
              width: 28,
              height: 28,
              borderRadius: 6,
              objectFit: "cover",
              flexShrink: 0,
              border: `1px solid ${C.border}`,
              filter: isBlurred ? "blur(6px)" : "none",
            }}
          />
        ) : (
          <span
            style={{
              width: compactColumn ? 24 : 28,
              height: compactColumn ? 24 : 28,
              borderRadius: 7,
              background: hexToRgba(accent, 0.14),
              color: accent,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: compactColumn ? 12 : 13,
              flexShrink: 0,
              marginTop: compactColumn ? 1 : 0,
            }}
          >
            {collection?.icon ?? "📝"}
          </span>
        )}

        {/* Contenu principal : titre + extrait + métadonnées */}
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            {editing ? (
              <input
                autoFocus
                data-no-open
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commit();
                  if (e.key === "Escape") {
                    setEditing(false);
                    setDraft(note.title);
                  }
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  background: C.bg,
                  border: `1px solid ${theme.accent}`,
                  borderRadius: 5,
                  outline: "none",
                  color: C.t1,
                  fontSize: 12.5,
                  fontWeight: 600,
                  fontFamily: theme.fontUI,
                  padding: "1px 6px",
                }}
              />
            ) : (
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 13,
                  fontWeight: 600,
                  color: selected ? accent : C.t1,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  filter: isBlurred ? "blur(5px)" : "none",
                  opacity: isBlurred ? 0.65 : 1,
                }}
              >
                {note.title || (
                  <span style={{ color: C.t3, fontWeight: 500 }}>{t("notes.untitled")}</span>
                )}
              </span>
            )}

            {compactColumn && !showActions && (
              <span
                style={{
                  fontSize: 9.5,
                  fontFamily: theme.fontMono,
                  color: C.t3,
                  flexShrink: 0,
                }}
              >
                {relativeDate}
              </span>
            )}
          </div>

          <div
            style={{
              fontSize: 11.5,
              color: C.t2,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              opacity: isBlurred ? 0.55 : 0.85,
              filter: isBlurred ? "blur(6px)" : "none",
            }}
          >
            {excerpt || (
              <span style={{ fontStyle: "italic", color: C.t3 }}>{t("notes.empty_body")}</span>
            )}
          </div>

          {compactColumn && note.tags.length > 0 && (
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 2 }}>
              {note.tags.slice(0, 2).map((tag) => (
                <span
                  key={tag}
                  style={{
                    fontSize: 9.5,
                    fontFamily: theme.fontMono,
                    padding: "0 5px",
                    borderRadius: 4,
                    background: C.surface2,
                    border: `1px solid ${C.borderDim}`,
                    color: C.t3,
                  }}
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Colonne droite : Tags + Date (hors survol en mode Liste) ou Actions rapides (au survol) */}
        {!compactColumn && !showActions && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              flexShrink: 0,
            }}
          >
            {note.tags.slice(0, 2).map((tag) => (
              <span
                key={tag}
                style={{
                  fontSize: 10,
                  fontFamily: theme.fontMono,
                  padding: "1px 6px",
                  borderRadius: 99,
                  background: C.surface2,
                  border: `1px solid ${C.borderDim}`,
                  color: C.t3,
                  maxWidth: 90,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                #{tag}
              </span>
            ))}
            <span
              style={{
                fontSize: 10.5,
                fontFamily: theme.fontMono,
                color: C.t3,
                minWidth: 46,
                textAlign: "right",
              }}
            >
              {relativeDate}
            </span>
          </div>
        )}

        {showActions && (
          <div
            data-no-open
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 2,
              flexShrink: 0,
              position: "relative",
            }}
          >
            <RowActionBtn
              title={t("notes.sticky.open")}
              accent={theme.accent}
              onClick={onOpenSticky}
              icon={<Ic.ExternalLink width={13} height={13} strokeWidth={2} />}
            />
            <RowActionBtn
              title={note.pinned ? t("ctx.unpin") : t("ctx.pin")}
              accent={theme.accent}
              active={note.pinned}
              onClick={onTogglePin}
              icon={
                note.pinned ? (
                  <Ic.PinFill width={12} height={12} />
                ) : (
                  <Ic.Pin width={12} height={12} strokeWidth={2} />
                )
              }
            />
            <RowActionBtn
              title={t("notes.more")}
              accent={theme.accent}
              onClick={() => setMenuOpen((v) => !v)}
              icon={<Ic.More width={13} height={13} />}
            />

            {menuOpen && (
              <div
                style={{
                  position: "absolute",
                  top: "100%",
                  right: 0,
                  marginTop: 4,
                  background: C.surface3,
                  border: `1px solid ${C.border}`,
                  borderRadius: 9,
                  padding: 4,
                  width: 185,
                  zIndex: 60,
                  boxShadow: C.shadowElevated,
                }}
              >
                <MenuItem
                  label={t("notes.sticky.open")}
                  icon={<Ic.ExternalLink width={11} height={11} />}
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSticky();
                  }}
                />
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
                <div style={{ height: 1, background: C.borderDim, margin: "4px 6px" }} />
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

function RowActionBtn({
  title,
  accent,
  active,
  icon,
  onClick,
}: {
  title: string;
  accent: string;
  active?: boolean;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  const [hov, setHov] = useState(false);
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        width: 24,
        height: 24,
        borderRadius: 6,
        border: "none",
        background: hov ? hexToRgba(accent, 0.16) : "transparent",
        color: active || hov ? accent : C.t2,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        transition: "all 0.1s ease",
      }}
    >
      {icon}
    </button>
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
        padding: "6px 9px",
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

function EmptyState({
  onCreate,
  onOpenDailyNote,
  hint,
}: {
  onCreate: () => void;
  onOpenDailyNote?: () => void;
  hint?: string;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
    <div
      style={{
        height: "100%",
        minHeight: 200,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        color: C.t3,
        fontFamily: theme.fontUI,
        textAlign: "center",
        padding: 16,
      }}
    >
      <Ic.Note width={34} height={34} strokeWidth={1.4} style={{ opacity: 0.35 }} />
      <div style={{ fontSize: 13, color: C.t2 }}>{hint ?? t("notes.empty.title")}</div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
          justifyContent: "center",
        }}
      >
        <button
          onClick={onCreate}
          style={{
            background: theme.accent,
            color: "#fff",
            border: "none",
            padding: "7px 14px",
            borderRadius: 8,
            fontSize: 12,
            fontWeight: 600,
            fontFamily: theme.fontUI,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Ic.Plus width={13} height={13} strokeWidth={2.2} />
          {t("notes.create")}
        </button>
        {onOpenDailyNote && (
          <button
            onClick={onOpenDailyNote}
            style={{
              background: hexToRgba(theme.accent, 0.12),
              color: theme.accent,
              border: `1px solid ${hexToRgba(theme.accent, 0.4)}`,
              padding: "7px 12px",
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 600,
              fontFamily: theme.fontUI,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Ic.Calendar width={13} height={13} strokeWidth={2} />
            {t("notes.daily.button")}
          </button>
        )}
      </div>
    </div>
  );
}
