import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";

import type { NotesStore } from "../../../hooks/useNotesStore";
import { useNotesViews } from "../../../hooks/useNotesViews";
import { tipTapToMarkdown } from "../../../lib/notes-conversion";
import { useI18n } from "../../../lib/i18n";
import { C } from "../../../lib/colors";
import { Ic } from "../../icons";
import { CreateCollectionModal } from "../../groups/CreateCollectionModal";
import { NotesSidebar } from "./NotesSidebar";
import { NotesDashboard } from "./NotesDashboard";
import { NoteEditor } from "./NoteEditor";

interface Props {
  store: NotesStore;
  search: string;
  fire: (msg: string) => void;
  pendingOpenNoteId?: string | null;
  onPendingOpenConsumed?: () => void;
}

export function NotesPanel({
  store,
  search,
  fire,
  pendingOpenNoteId,
  onPendingOpenConsumed,
}: Props) {
  const { t } = useI18n();
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [activeTags, setActiveTags] = useState<string[]>([]);
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 800;
      const isNarrow = w < 580;
      setNarrow(isNarrow);
      if (!isNarrow) setSidebarOpenMobile(false);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { filtered, allTags, collectionCounts } = useNotesViews({
    notes: store.notes,
    collections: store.collections,
    activeCollectionId,
    search,
    activeTags,
  });

  const openNote = useMemo(
    () => (openNoteId ? store.notes.find((n) => n.id === openNoteId) ?? null : null),
    [openNoteId, store.notes],
  );

  if (openNoteId && !openNote) {
    setOpenNoteId(null);
  }

  useEffect(() => {
    if (!pendingOpenNoteId) return;
    setOpenNoteId(pendingOpenNoteId);
    onPendingOpenConsumed?.();
  }, [pendingOpenNoteId, onPendingOpenConsumed]);

  const handleCreate = useCallback(async () => {
    try {
      const note = await store.createNote({
        title: t("notes.untitled"),
        format: "richtext",
        collection_id: activeCollectionId ?? null,
      });
      setOpenNoteId(note.id);
      setSidebarOpenMobile(false);
    } catch (e) {
      console.error("[create_note] failed:", e);
      fire(t("notes.create.failed"));
    }
  }, [store, activeCollectionId, fire, t]);

  const handleDelete = useCallback(
    async (id: string) => {
      try {
        await store.deleteNote(id);
        if (openNoteId === id) setOpenNoteId(null);
        fire(t("notes.deleted"));
      } catch (e) {
        console.error("[delete_note] failed:", e);
        fire(t("toast.delete.failed"));
      }
    },
    [store, openNoteId, fire, t],
  );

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
        const defaultName = (note?.title || "note").replace(/[\\/:*?"<>|]/g, "_") + ".md";
        const path = await saveDialog({
          defaultPath: defaultName,
          filters: [{ name: "Markdown", extensions: ["md"] }],
        });
        if (!path) return;
        let content = await store.exportMarkdown(id);
        if (note && note.format === "richtext") {
          content = tipTapToMarkdown(content);
        }
        await store.writeFile(path, content);
        fire(t("notes.exported"));
      } catch (e) {
        console.error("[export_note_markdown] failed:", e);
        fire(t("notes.export.failed"));
      }
    },
    [store, fire, t],
  );

  const handleEditorChange = useCallback(
    (patch: Parameters<typeof store.updateNote>[1]) => {
      if (!openNote) return;
      store.updateNote(openNote.id, patch).catch((e) => {
        console.error("[update_note] failed:", e);
      });
    },
    [openNote, store],
  );

  const handleCreateCollection = useCallback(
    async (name: string, icon: string, color: string) => {
      try {
        const collection = await store.createCollection({ name, icon, color });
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
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ display: "flex", height: "100%" }}
          >
            <NotesSidebar
              collections={store.collections}
              collectionCounts={collectionCounts}
              activeCollectionId={activeCollectionId}
              onSelectCollection={(id) => {
                setActiveCollectionId(id);
                if (narrow) setSidebarOpenMobile(false);
              }}
              onCreateCollection={() => setCollectionModalOpen(true)}
              onDeleteCollection={handleDeleteCollection}
              onRenameCollection={handleRenameCollection}
              tags={allTags}
              activeTags={activeTags}
              onToggleTag={toggleTag}
              onClearTags={() => setActiveTags([])}
              totalCount={store.notes.length}
            />
          </div>
        </div>
      )}

      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0 }}>
        {narrow && !openNote && (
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
              {activeCollectionId
                ? store.collections.find((c) => c.id === activeCollectionId)?.name
                : t("notes.collections.all")}
            </span>
          </div>
        )}

        {openNote ? (
          <NoteEditor
            note={openNote}
            collections={store.collections}
            allTags={allTags}
            onClose={() => setOpenNoteId(null)}
            onChange={handleEditorChange}
            onDelete={() => handleDelete(openNote.id)}
            onExport={() => handleExport(openNote.id)}
            onTogglePin={() => handleTogglePin(openNote.id)}
          />
        ) : (
          <NotesDashboard
            notes={filtered}
            collections={store.collections}
            onOpen={(id) => {
              setOpenNoteId(id);
              setSidebarOpenMobile(false);
            }}
            onCreate={handleCreate}
            onRename={handleRename}
            onDelete={handleDelete}
            onTogglePin={handleTogglePin}
            onExport={handleExport}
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
