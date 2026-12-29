import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { invoke } from "@tauri-apps/api/core";

import type { LinkedClipRef, Note, Snippet } from "../../../types";
import type { NotesStore } from "../../../hooks/useNotesStore";
import { noteExcerpt, useNotesViews } from "../../../hooks/useNotesViews";
import {
  buildKnowledgeIndex,
  linkMentionInNoteBody,
} from "../../../lib/knowledge-graph";
import { BUILTIN_NOTE_TEMPLATES, resolveSnippetToNote } from "../../../lib/note-templates";
import {
  printNoteAsPdf,
  tipTapToMarkdown,
  tipTapToStandaloneHtml,
} from "../../../lib/notes-conversion";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import { C, hexToRgba } from "../../../lib/colors";
import { Ic } from "../../icons";
import { CreateCollectionModal } from "../../groups/CreateCollectionModal";
import { NotesSidebar } from "./NotesSidebar";
import { NotesDashboard, type NotesViewMode } from "./NotesDashboard";
import { NoteEditor } from "./NoteEditor";

const NOTES_VIEW_MODE_KEY = "tyrolabs.notes.viewMode.v1";

function loadNotesViewMode(): NotesViewMode {
  try {
    return window.localStorage.getItem(NOTES_VIEW_MODE_KEY) === "split" ? "split" : "list";
  } catch {
    return "list";
  }
}

interface Props {
  store: NotesStore;
  snippets?: Snippet[];
  search: string;
  fire: (msg: string) => void;
  pendingOpenNoteId?: string | null;
  onPendingOpenConsumed?: () => void;
  onOpenNoteInGraph?: (noteId: string) => void;
  onCopyLinkedClip?: (ref: LinkedClipRef) => void;
  onJumpToLinkedClip?: (ref: LinkedClipRef) => void;
  advancedMode?: boolean;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function NotesPanel({
  store,
  snippets = [],
  search,
  fire,
  pendingOpenNoteId,
  onPendingOpenConsumed,
  onOpenNoteInGraph,
  onCopyLinkedClip,
  onJumpToLinkedClip,
  advancedMode = true,
  privacyBlur = false,
  privacyPeek = true,
}: Props) {
  const theme = useTheme();
  const { t, lang } = useI18n();
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [viewingTrash, setViewingTrash] = useState(false);
  const [activeTags, setActiveTags] = useState<string[]>([]);
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<NotesViewMode>(loadNotesViewMode);
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [containerWidth, setContainerWidth] = useState(800);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const handleViewModeChange = useCallback((next: NotesViewMode) => {
    setViewMode(next);
    try {
      window.localStorage.setItem(NOTES_VIEW_MODE_KEY, next);
    } catch {
      /* ignore storage errors */
    }
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 800;
      setContainerWidth(w);
      if (w >= 740) setSidebarOpenMobile(false);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const canSplit = containerWidth >= 560;
  const splitActive = viewMode === "split" && !viewingTrash && canSplit;
  const narrow = splitActive ? containerWidth < 760 : containerWidth < 580;

  const { filtered, trashed, activeCount, allTags, collectionCounts } = useNotesViews({
    notes: store.notes,
    activeCollectionId,
    search,
    activeTags,
  });

  const activeNoteChoices = useMemo(
    () =>
      store.notes
        .filter((n) => !n.deleted_at)
        .map((n) => ({ id: n.id, title: n.title || t("notes.untitled") })),
    [store.notes, t],
  );

  const knowledgeIndex = useMemo(
    () => buildKnowledgeIndex(store.notes),
    [store.notes],
  );

  const openNote = useMemo(
    () =>
      openNoteId
        ? store.notes.find((n) => n.id === openNoteId && !n.deleted_at) ?? null
        : null,
    [openNoteId, store.notes],
  );

  // En vue Split, si aucune note n'est explicitement sélectionnée, affiche la 1re note filtrée.
  const displayedNote = splitActive ? openNote ?? filtered[0] ?? null : openNote;

  const openNoteConnections = useMemo(
    () => (displayedNote ? knowledgeIndex.getConnections(displayedNote.id) : undefined),
    [displayedNote, knowledgeIndex],
  );

  const handleOpenDailyNote = useCallback(async () => {
    try {
      setViewingTrash(false);
      const dateStr = new Date().toLocaleDateString("fr-FR");
      const daily = await store.openDailyNote({
        title: t("notes.daily.titleFormat", { date: dateStr }),
      });
      setOpenNoteId(daily.id);
      setSidebarOpenMobile(false);
    } catch (e) {
      console.error("[open_or_create_daily_note] failed:", e);
      fire(t("notes.create.failed"));
    }
  }, [store, fire, t]);

  const handleLinkMention = useCallback(
    async (sourceNote: Note) => {
      if (!displayedNote) return;
      const targetTitle = displayedNote.title || t("notes.untitled");
      const nextBody = linkMentionInNoteBody(sourceNote.body, displayedNote.id, targetTitle);
      if (!nextBody) return;
      try {
        await store.updateNote(sourceNote.id, { body: nextBody });
        fire(t("notes.links.linkedSuccess", { title: targetTitle }));
      } catch (e) {
        console.error("[linkMention] failed:", e);
      }
    },
    [displayedNote, store, fire, t],
  );

  const handleCreateFromTemplate = useCallback(
    async (templateId: string) => {
      if (templateId === "daily") {
        await handleOpenDailyNote();
        return;
      }
      const tpl = BUILTIN_NOTE_TEMPLATES.find((x) => x.id === templateId);
      if (!tpl) return;
      try {
        setViewingTrash(false);
        const cb = await invoke<string>("read_clipboard_text").catch(() => "");
        const built = tpl.build(lang, cb || "");
        const note = await store.createNote({
          title: built.title,
          format: "richtext",
          collection_id: activeCollectionId ?? null,
        });
        await store.updateNote(note.id, {
          body: JSON.stringify(built.doc),
          tags: tpl.defaultTags,
        });
        setOpenNoteId(note.id);
        setSidebarOpenMobile(false);
      } catch (e) {
        console.error("[createFromTemplate] failed:", e);
        fire(t("notes.create.failed"));
      }
    },
    [activeCollectionId, fire, handleOpenDailyNote, lang, store, t],
  );

  const handleCreateFromSnippet = useCallback(
    async (snippet: Snippet) => {
      try {
        setViewingTrash(false);
        const cb = await invoke<string>("read_clipboard_text").catch(() => "");
        const resolved = resolveSnippetToNote(snippet, lang, cb || "");
        const note = await store.createNote({
          title: resolved.title,
          format: "richtext",
          collection_id: activeCollectionId ?? null,
        });
        await store.updateNote(note.id, { body: resolved.body });
        setOpenNoteId(note.id);
        setSidebarOpenMobile(false);
      } catch (e) {
        console.error("[createFromSnippet] failed:", e);
        fire(t("notes.create.failed"));
      }
    },
    [activeCollectionId, fire, lang, store, t],
  );

  const handleUnlinkClip = useCallback(
    async (clipId: number) => {
      if (!displayedNote) return;
      try {
        await store.unlinkClipFromNote(displayedNote.id, clipId);
        fire(t("notes.links.unlinked"));
      } catch (e) {
        console.error("[unlinkClip] failed:", e);
      }
    },
    [displayedNote, store, fire, t],
  );

  useEffect(() => {
    if (openNoteId && !openNote) {
      setOpenNoteId(null);
    }
  }, [openNoteId, openNote]);

  useEffect(() => {
    if (!pendingOpenNoteId) return;
    setViewingTrash(false);
    setOpenNoteId(pendingOpenNoteId);
    onPendingOpenConsumed?.();
  }, [pendingOpenNoteId, onPendingOpenConsumed]);

  const handleCreate = useCallback(
    async (initialTitle?: string) => {
      try {
        setViewingTrash(false);
        const title = initialTitle?.trim() || t("notes.untitled");
        const note = await store.createNote({
          title,
          format: "richtext",
          collection_id: activeCollectionId ?? null,
        });
        setOpenNoteId(note.id);
        setSidebarOpenMobile(false);
      } catch (e) {
        console.error("[create_note] failed:", e);
        fire(t("notes.create.failed"));
      }
    },
    [store, activeCollectionId, fire, t],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      try {
        await store.deleteNote(id);
        if (openNoteId === id) setOpenNoteId(null);
        fire(t("notes.trash.moved"));
      } catch (e) {
        console.error("[delete_note] failed:", e);
        fire(t("toast.delete.failed"));
      }
    },
    [store, openNoteId, fire, t],
  );

  const handleRestore = useCallback(
    async (id: string) => {
      try {
        await store.restoreNote(id);
        fire(t("notes.trash.restored"));
      } catch (e) {
        console.error("[restore_note] failed:", e);
      }
    },
    [store, fire, t],
  );

  const handlePermanentDelete = useCallback(
    async (id: string) => {
      try {
        await store.permanentlyDeleteNote(id);
        fire(t("notes.deleted"));
      } catch (e) {
        console.error("[permanently_delete_note] failed:", e);
        fire(t("toast.delete.failed"));
      }
    },
    [store, fire, t],
  );

  const handleEmptyTrash = useCallback(async () => {
    try {
      await store.emptyTrash();
      fire(t("notes.trash.emptied"));
    } catch (e) {
      console.error("[empty_notes_trash] failed:", e);
    }
  }, [store, fire, t]);

  const handleRename = useCallback(
    (id: string, title: string) => {
      store.updateNote(id, { title }).catch((e) => {
        console.error("[update_note] failed:", e);
        fire(t("notes.rename.failed"));
      });
    },
    [store, fire, t],
  );

  const handleTogglePin = useCallback(
    (id: string) => {
      const note = store.notes.find((n) => n.id === id);
      if (!note) return;
      store.updateNote(id, { pinned: !note.pinned }).catch((e) => {
        console.error("[update_note] pinned failed:", e);
      });
    },
    [store],
  );

  const handleExport = useCallback(
    async (id: string) => {
      try {
        const note = store.notes.find((n) => n.id === id);
        if (!note) return;
        const defaultName = (note.title || "note").replace(/[\\/:*?"<>|]/g, "_") + ".md";
        const content = note.format === "richtext" ? tipTapToMarkdown(note.body) : note.body;
        const saved = await store.exportNoteToFile(defaultName, content);
        if (saved) fire(t("notes.exported"));
      } catch (e) {
        console.error("[export_note_to_markdown_file] failed:", e);
        fire(t("notes.export.failed"));
      }
    },
    [store, fire, t],
  );

  const handleExportHtml = useCallback(
    async (id: string) => {
      try {
        const note = store.notes.find((n) => n.id === id);
        if (!note) return;
        const defaultName = (note.title || "note").replace(/[\\/:*?"<>|]/g, "_") + ".html";
        const html = tipTapToStandaloneHtml(note.title || t("notes.untitled"), note.body);
        const saved = await store.exportNoteToHtmlFile(defaultName, html);
        if (saved) fire(t("notes.exported"));
      } catch (e) {
        console.error("[export_note_to_html_file] failed:", e);
        fire(t("notes.export.failed"));
      }
    },
    [store, fire, t],
  );

  const handlePrintPdf = useCallback(
    (id: string) => {
      const note = store.notes.find((n) => n.id === id);
      if (!note) return;
      printNoteAsPdf(note.title || t("notes.untitled"), note.body);
    },
    [store.notes, t],
  );

  const handleRestoreRevision = useCallback(
    async (id: string, savedAt: number) => {
      try {
        await store.restoreNoteRevision(id, savedAt);
        fire(t("notes.history.restored"));
      } catch (e) {
        console.error("[restore_note_revision] failed:", e);
      }
    },
    [store, fire, t],
  );

  const handleEditorChange = useCallback(
    (patch: Parameters<typeof store.updateNote>[1]) => {
      if (!displayedNote) return;
      store.updateNote(displayedNote.id, patch).catch((e) => {
        console.error("[update_note] failed:", e);
      });
    },
    [displayedNote, store],
  );

  const handleCreateCollection = useCallback(
    async (name: string, icon: string, color: string) => {
      try {
        const collection = await store.createCollection({ name, icon, color });
        setViewingTrash(false);
        setActiveCollectionId(collection.id);
        fire(t("notes.collection.created"));
      } catch (e) {
        console.error("[create_note_collection] failed:", e);
        fire(t("notes.create.failed"));
      }
    },
    [store, fire, t],
  );

  const handleDeleteCollection = useCallback(
    async (id: string) => {
      try {
        await store.deleteCollection(id);
        if (activeCollectionId === id) setActiveCollectionId(null);
        fire(t("notes.collection.deleted"));
      } catch (e) {
        console.error("[delete_note_collection] failed:", e);
        fire(t("toast.delete.failed"));
      }
    },
    [store, activeCollectionId, fire, t],
  );

  const handleRenameCollection = useCallback(
    async (id: string, name: string) => {
      const c = store.collections.find((x) => x.id === id);
      if (!c) return;
      try {
        await store.updateCollection(id, { name, icon: c.icon, color: c.color });
      } catch (e) {
        console.error("[update_note_collection] failed:", e);
      }
    },
    [store],
  );

  const toggleTag = useCallback((tag: string) => {
    setViewingTrash(false);
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  }, []);

  const showSidebar = !narrow || sidebarOpenMobile;

  return (
    <div
      ref={containerRef}
      style={{ display: "flex", flex: 1, minHeight: 0, minWidth: 0, position: "relative" }}
    >
      {showSidebar && (
        <div
          style={
            narrow
              ? {
                  position: "absolute",
                  inset: 0,
                  zIndex: 40,
                  display: "flex",
                  background: "rgba(0,0,0,0.45)",
                  backdropFilter: "blur(4px)",
                }
              : { display: "flex", flexShrink: 0 }
          }
          onClick={narrow ? () => setSidebarOpenMobile(false) : undefined}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ display: "flex", height: "100%" }}>
            <NotesSidebar
              collections={store.collections}
              collectionCounts={collectionCounts}
              activeCollectionId={activeCollectionId}
              onSelectCollection={(id) => {
                setViewingTrash(false);
                setActiveCollectionId(id);
                setOpenNoteId(null);
                if (narrow) setSidebarOpenMobile(false);
              }}
              onCreateCollection={() => setCollectionModalOpen(true)}
              onDeleteCollection={handleDeleteCollection}
              onRenameCollection={handleRenameCollection}
              tags={allTags}
              activeTags={activeTags}
              onToggleTag={toggleTag}
              onClearTags={() => setActiveTags([])}
              totalCount={activeCount}
              trashCount={trashed.length}
              viewingTrash={viewingTrash}
              onSelectTrash={() => {
                setViewingTrash(true);
                setOpenNoteId(null);
                if (narrow) setSidebarOpenMobile(false);
              }}
              onOpenDailyNote={advancedMode ? handleOpenDailyNote : undefined}
            />
          </div>
        </div>
      )}

      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0 }}>
        {narrow && (!openNote || splitActive) && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "7px 12px",
              borderBottom: `1px solid ${C.borderDim}`,
              background: C.surface1,
              flexShrink: 0,
            }}
          >
            <button
              onClick={() => setSidebarOpenMobile((v) => !v)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                background: C.surface2,
                border: `1px solid ${C.border}`,
                borderRadius: 6,
                padding: "4px 9px",
                color: C.t1,
                fontSize: 11.5,
                cursor: "pointer",
              }}
            >
              <Ic.Menu width={13} height={13} />
              <span>{t("notes.section.collections")}</span>
            </button>
            <span style={{ fontSize: 11, color: C.t3 }}>
              {viewingTrash
                ? t("notes.trash.title")
                : activeCollectionId
                  ? store.collections.find((c) => c.id === activeCollectionId)?.name
                  : t("notes.collections.all")}
            </span>
          </div>
        )}

        {viewingTrash ? (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "9px 14px",
                borderBottom: `1px solid ${C.border}`,
                background: C.surface1,
                gap: 10,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <Ic.Trash width={14} height={14} style={{ color: C.t2 }} />
                <span style={{ fontSize: 13, fontWeight: 600, color: C.t1 }}>
                  {t("notes.trash.title")} ({trashed.length})
                </span>
              </div>
              {trashed.length > 0 && (
                <button
                  type="button"
                  onClick={handleEmptyTrash}
                  style={{
                    height: 26,
                    padding: "0 10px",
                    borderRadius: 6,
                    border: `1px solid ${hexToRgba(C.danger, 0.45)}`,
                    background: hexToRgba(C.danger, 0.12),
                    color: C.danger,
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {t("notes.trash.emptyBtn")}
                </button>
              )}
            </div>
            <div style={{ padding: "8px 14px 4px", fontSize: 11, color: C.t3 }}>
              {t("notes.trash.hint")}
            </div>
            {trashed.length === 0 ? (
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  color: C.t3,
                  fontSize: 13,
                }}
              >
                <Ic.Trash width={28} height={28} style={{ opacity: 0.3 }} />
                <span>{t("notes.trash.empty")}</span>
              </div>
            ) : (
              <div
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: "8px 14px 16px",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))",
                  alignContent: "start",
                  gap: 10,
                }}
              >
                {trashed.map((note) => {
                  const elapsed = Date.now() - (note.deleted_at ?? Date.now());
                  const daysLeft = Math.max(1, 30 - Math.floor(elapsed / DAY_MS));
                  return (
                    <div
                      key={note.id}
                      style={{
                        padding: 11,
                        borderRadius: 10,
                        background: C.surface2,
                        border: `1px solid ${C.border}`,
                        display: "flex",
                        flexDirection: "column",
                        gap: 7,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                        <span
                          style={{
                            fontSize: 12.5,
                            fontWeight: 600,
                            color: C.t1,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            filter: privacyBlur ? "blur(5px)" : "none",
                          }}
                        >
                          {note.title || t("notes.untitled")}
                        </span>
                        <span style={{ fontSize: 10, fontFamily: theme.fontMono, color: C.t3, flexShrink: 0 }}>
                          {t("notes.trash.daysLeft", { n: daysLeft })}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: 11.5,
                          color: C.t2,
                          lineHeight: 1.4,
                          minHeight: 30,
                          filter: privacyBlur ? "blur(5px)" : "none",
                        }}
                      >
                        {noteExcerpt(note, 110) || "—"}
                      </div>
                      <div style={{ display: "flex", gap: 6, marginTop: "auto" }}>
                        <button
                          type="button"
                          onClick={() => handleRestore(note.id)}
                          style={{
                            flex: 1,
                            height: 26,
                            borderRadius: 6,
                            border: `1px solid ${hexToRgba(theme.accent, 0.45)}`,
                            background: hexToRgba(theme.accent, 0.14),
                            color: theme.accent,
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          {t("notes.trash.restore")}
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePermanentDelete(note.id)}
                          title={t("notes.trash.deleteForever")}
                          style={{
                            width: 28,
                            height: 26,
                            borderRadius: 6,
                            border: `1px solid ${hexToRgba(C.danger, 0.4)}`,
                            background: hexToRgba(C.danger, 0.1),
                            color: C.danger,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Ic.Trash width={12} height={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : splitActive ? (
          <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: "flex" }}>
            <div
              style={{
                width: "clamp(215px, 34%, 285px)",
                flexShrink: 0,
                borderRight: `1px solid ${C.border}`,
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
              }}
            >
              <NotesDashboard
                notes={filtered}
                collections={store.collections}
                snippets={snippets}
                viewMode={viewMode}
                onViewModeChange={handleViewModeChange}
                canSplit={canSplit}
                compactColumn
                selectedNoteId={displayedNote?.id ?? null}
                onOpen={(id) => {
                  setOpenNoteId(id);
                  setSidebarOpenMobile(false);
                }}
                onCreate={handleCreate}
                onOpenSticky={(id) => store.openStickyNote(id).catch(console.error)}
                onOpenDailyNote={advancedMode ? handleOpenDailyNote : undefined}
                onCreateFromTemplate={advancedMode ? handleCreateFromTemplate : undefined}
                onCreateFromSnippet={advancedMode ? handleCreateFromSnippet : undefined}
                onRename={handleRename}
                onDelete={handleDelete}
                onTogglePin={handleTogglePin}
                onExport={handleExport}
                privacyBlur={privacyBlur}
                privacyPeek={privacyPeek}
                emptyHint={
                  activeCollectionId || activeTags.length || search
                    ? t("notes.empty.filtered")
                    : t("notes.empty.title")
                }
              />
            </div>

            {displayedNote ? (
              <NoteEditor
                note={displayedNote}
                allNotes={activeNoteChoices}
                noteLookup={knowledgeIndex.noteById}
                getNoteStats={knowledgeIndex.getNoteStats}
                snippets={advancedMode ? snippets : []}
                connections={advancedMode ? openNoteConnections : undefined}
                narrow={containerWidth < 920}
                collections={store.collections}
                allTags={allTags}
                onOpenNote={(targetId) => setOpenNoteId(targetId)}
                onOpenStickyById={(targetId) =>
                  store.openStickyNote(targetId).catch(console.error)
                }
                onChange={handleEditorChange}
                onDelete={() => handleDelete(displayedNote.id)}
                onExport={() => handleExport(displayedNote.id)}
                onExportHtml={() => handleExportHtml(displayedNote.id)}
                onPrintPdf={() => handlePrintPdf(displayedNote.id)}
                onOpenSticky={() => store.openStickyNote(displayedNote.id).catch(console.error)}
                onRestoreRevision={(savedAt) => handleRestoreRevision(displayedNote.id, savedAt)}
                onTogglePin={() => handleTogglePin(displayedNote.id)}
                onLinkMention={handleLinkMention}
                onCopyLinkedClip={onCopyLinkedClip}
                onJumpToLinkedClip={onJumpToLinkedClip}
                onUnlinkClip={handleUnlinkClip}
                onViewInMap={
                  onOpenNoteInGraph ? () => onOpenNoteInGraph(displayedNote.id) : undefined
                }
                privacyBlur={privacyBlur}
                privacyPeek={privacyPeek}
              />
            ) : (
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  color: C.t3,
                  fontSize: 12.5,
                  padding: 20,
                  textAlign: "center",
                }}
              >
                <Ic.Note width={30} height={30} strokeWidth={1.4} style={{ opacity: 0.3 }} />
                <span>{t("notes.split.selectHint")}</span>
              </div>
            )}
          </div>
        ) : openNote ? (
          <NoteEditor
            note={openNote}
            allNotes={activeNoteChoices}
            noteLookup={knowledgeIndex.noteById}
            getNoteStats={knowledgeIndex.getNoteStats}
            snippets={advancedMode ? snippets : []}
            connections={advancedMode ? openNoteConnections : undefined}
            narrow={narrow}
            collections={store.collections}
            allTags={allTags}
            onClose={() => setOpenNoteId(null)}
            onOpenNote={(targetId) => setOpenNoteId(targetId)}
            onOpenStickyById={(targetId) => store.openStickyNote(targetId).catch(console.error)}
            onChange={handleEditorChange}
            onDelete={() => handleDelete(openNote.id)}
            onExport={() => handleExport(openNote.id)}
            onExportHtml={() => handleExportHtml(openNote.id)}
            onPrintPdf={() => handlePrintPdf(openNote.id)}
            onOpenSticky={() => store.openStickyNote(openNote.id).catch(console.error)}
            onRestoreRevision={(savedAt) => handleRestoreRevision(openNote.id, savedAt)}
            onTogglePin={() => handleTogglePin(openNote.id)}
            onLinkMention={handleLinkMention}
            onCopyLinkedClip={onCopyLinkedClip}
            onJumpToLinkedClip={onJumpToLinkedClip}
            onUnlinkClip={handleUnlinkClip}
            onViewInMap={onOpenNoteInGraph ? () => onOpenNoteInGraph(openNote.id) : undefined}
            privacyBlur={privacyBlur}
            privacyPeek={privacyPeek}
          />
        ) : (
          <NotesDashboard
            notes={filtered}
            collections={store.collections}
            snippets={snippets}
            viewMode={viewMode}
            onViewModeChange={handleViewModeChange}
            canSplit={canSplit}
            onOpen={(id) => {
              setOpenNoteId(id);
              setSidebarOpenMobile(false);
            }}
            onCreate={handleCreate}
            onOpenSticky={(id) => store.openStickyNote(id).catch(console.error)}
            onOpenDailyNote={advancedMode ? handleOpenDailyNote : undefined}
            onCreateFromTemplate={advancedMode ? handleCreateFromTemplate : undefined}
            onCreateFromSnippet={advancedMode ? handleCreateFromSnippet : undefined}
            onRename={handleRename}
            onDelete={handleDelete}
            onTogglePin={handleTogglePin}
            onExport={handleExport}
            privacyBlur={privacyBlur}
            privacyPeek={privacyPeek}
            emptyHint={
              activeCollectionId || activeTags.length || search
                ? t("notes.empty.filtered")
                : t("notes.empty.title")
            }
          />
        )}
      </div>

      <CreateCollectionModal
        open={collectionModalOpen}
        silo={null}
        onClose={() => setCollectionModalOpen(false)}
        onCreate={handleCreateCollection}
      />
    </div>
  );
}
