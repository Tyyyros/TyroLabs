import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import type { Collection, Note, NoteFormat, NotePatch } from "../types";

export interface NotesStore {
  notes: Note[];
  collections: Collection[];
  createNote: (args: {
    title: string;
    format: NoteFormat;
    collection_id?: string | null;
    tags?: string[];
  }) => Promise<Note>;
  updateNote: (id: string, patch: NotePatch) => Promise<Note>;
  deleteNote: (id: string) => Promise<void>;
  restoreNote: (id: string) => Promise<Note>;
  permanentlyDeleteNote: (id: string) => Promise<void>;
  emptyTrash: () => Promise<number>;
  restoreNoteRevision: (id: string, savedAt: number) => Promise<Note>;
  setNotesCollection: (noteIds: string[], collectionId: string | null) => Promise<void>;
  createCollection: (args: { name: string; icon: string; color: string }) => Promise<Collection>;
  updateCollection: (id: string, args: { name: string; icon: string; color: string }) => Promise<void>;
  deleteCollection: (id: string) => Promise<void>;
  exportNoteToFile: (defaultFilename: string, markdownContent: string) => Promise<boolean>;
  exportNoteToHtmlFile: (defaultFilename: string, htmlContent: string) => Promise<boolean>;
  openStickyNote: (noteId: string) => Promise<void>;
  openDailyNote: (args?: { title?: string; defaultBody?: string; tag?: string }) => Promise<Note>;
  linkClipsToNote: (noteId: string, clipIds: number[]) => Promise<Note>;
  unlinkClipFromNote: (noteId: string, clipId: number) => Promise<Note>;
  reloadAll: () => Promise<void>;
}

function upsertNote(list: Note[], item: Note): Note[] {
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx === -1) return [item, ...list];
  const prev = list[idx];
  if (
    prev.updated_at === item.updated_at &&
    prev.title === item.title &&
    prev.body === item.body &&
    prev.pinned === item.pinned &&
    prev.collection_id === item.collection_id &&
    prev.deleted_at === item.deleted_at &&
    prev.daily_date === item.daily_date &&
    (prev.revisions?.length ?? 0) === (item.revisions?.length ?? 0) &&
    (prev.linked_clips?.length ?? 0) === (item.linked_clips?.length ?? 0) &&
    prev.tags.length === item.tags.length
  ) {
    return list;
  }
  const next = list.slice();
  next[idx] = item;
  return next;
}

export function useNotesStore(): NotesStore {
  const [notes, setNotes] = useState<Note[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);

  useEffect(() => {
    let cancelled = false;
    invoke<Note[]>("get_notes")
      .then((list) => {
        if (!cancelled) setNotes(list);
      })
      .catch((e) => console.error("[get_notes]", e));
    invoke<Collection[]>("get_note_collections")
      .then((cols) => {
        if (!cancelled) setCollections(cols);
      })
      .catch((e) => console.error("[get_note_collections]", e));

    let unlistenChanged: (() => void) | undefined;
    let unlistenDeleted: (() => void) | undefined;

    listen<Note>("notes://changed", (e) => {
      if (!cancelled) setNotes((prev) => upsertNote(prev, e.payload));
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenChanged = fn;
    });

    listen<string>("notes://deleted", (e) => {
      if (!cancelled) {
        setNotes((prev) => {
          const next = prev.filter((n) => n.id !== e.payload);
          return next.length === prev.length ? prev : next;
        });
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenDeleted = fn;
    });

    return () => {
      cancelled = true;
      unlistenChanged?.();
      unlistenDeleted?.();
    };
  }, []);

  const createNote = useCallback<NotesStore["createNote"]>(async (args) => {
    const note = await invoke<Note>("create_note", {
      title: args.title,
      format: args.format,
      collectionId: args.collection_id ?? null,
      tags: args.tags ?? null,
    });
    setNotes((prev) => upsertNote(prev, note));
    return note;
  }, []);

  const updateNote = useCallback<NotesStore["updateNote"]>(async (id, patch) => {
    const note = await invoke<Note>("update_note", { id, patch });
    setNotes((prev) => upsertNote(prev, note));
    return note;
  }, []);

  const deleteNote = useCallback<NotesStore["deleteNote"]>(async (id) => {
    const trashed = await invoke<Note>("delete_note", { id });
    setNotes((prev) => upsertNote(prev, trashed));
  }, []);

  const restoreNote = useCallback<NotesStore["restoreNote"]>(async (id) => {
    const restored = await invoke<Note>("restore_note", { id });
    setNotes((prev) => upsertNote(prev, restored));
    return restored;
  }, []);

  const permanentlyDeleteNote = useCallback<NotesStore["permanentlyDeleteNote"]>(async (id) => {
    await invoke("permanently_delete_note", { id });
    setNotes((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const emptyTrash = useCallback<NotesStore["emptyTrash"]>(async () => {
    const count = await invoke<number>("empty_notes_trash");
    setNotes((prev) => prev.filter((n) => !n.deleted_at));
    return count;
  }, []);

  const restoreNoteRevision = useCallback<NotesStore["restoreNoteRevision"]>(
    async (id, savedAt) => {
      const updated = await invoke<Note>("restore_note_revision", { id, savedAt });
      setNotes((prev) => upsertNote(prev, updated));
      return updated;
    },
    [],
  );

  const setNotesCollection = useCallback<NotesStore["setNotesCollection"]>(
    async (noteIds, collectionId) => {
      await invoke("set_notes_collection", {
        noteIds,
        collectionId: collectionId ?? "",
      });
      setNotes((prev) =>
        prev.map((n) =>
          noteIds.includes(n.id) ? { ...n, collection_id: collectionId ?? null } : n,
        ),
      );
    },
    [],
  );

  const createCollection = useCallback<NotesStore["createCollection"]>(async (args) => {
    const collection = await invoke<Collection>("create_note_collection", args);
    setCollections((prev) => [...prev, collection]);
    return collection;
  }, []);

  const updateCollection = useCallback<NotesStore["updateCollection"]>(async (id, args) => {
    await invoke("update_note_collection", { id, ...args });
    setCollections((prev) =>
      prev.map((c) => (c.id === id ? { ...c, ...args } : c)),
    );
  }, []);

  const deleteCollection = useCallback<NotesStore["deleteCollection"]>(async (id) => {
    await invoke("delete_note_collection", { id });
    setCollections((prev) => prev.filter((c) => c.id !== id));
    setNotes((prev) =>
      prev.map((n) => (n.collection_id === id ? { ...n, collection_id: null } : n)),
    );
  }, []);

  const exportNoteToFile = useCallback<NotesStore["exportNoteToFile"]>(
    async (defaultFilename, markdownContent) => {
      return await invoke<boolean>("export_note_to_markdown_file", {
        defaultFilename,
        markdownContent,
      });
    },
    [],
  );

  const exportNoteToHtmlFile = useCallback<NotesStore["exportNoteToHtmlFile"]>(
    async (defaultFilename, htmlContent) => {
      return await invoke<boolean>("export_note_to_html_file", {
        defaultFilename,
        htmlContent,
      });
    },
    [],
  );

  const openStickyNote = useCallback<NotesStore["openStickyNote"]>(async (noteId) => {
    await invoke("open_sticky_note", { noteId });
  }, []);

  const openDailyNote = useCallback<NotesStore["openDailyNote"]>(async (args) => {
    const note = await invoke<Note>("open_or_create_daily_note", {
      title: args?.title ?? null,
      defaultBody: args?.defaultBody ?? null,
      tag: args?.tag ?? null,
    });
    setNotes((prev) => upsertNote(prev, note));
    return note;
  }, []);

  const linkClipsToNote = useCallback<NotesStore["linkClipsToNote"]>(
    async (noteId, clipIds) => {
      const note = await invoke<Note>("link_clip_to_note", { noteId, clipIds });
      setNotes((prev) => upsertNote(prev, note));
      return note;
    },
    [],
  );

  const unlinkClipFromNote = useCallback<NotesStore["unlinkClipFromNote"]>(
    async (noteId, clipId) => {
      const note = await invoke<Note>("unlink_clip_from_note", { noteId, clipId });
      setNotes((prev) => upsertNote(prev, note));
      return note;
    },
    [],
  );

  const reloadAll = useCallback(async () => {
    try {
      const [nextNotes, nextCols] = await Promise.all([
        invoke<Note[]>("get_notes"),
        invoke<Collection[]>("get_note_collections"),
      ]);
      setNotes(nextNotes);
      setCollections(nextCols);
    } catch (e) {
      console.error("[notes reloadAll]", e);
    }
  }, []);

  return useMemo(
    () => ({
      notes,
      collections,
      createNote,
      updateNote,
      deleteNote,
      restoreNote,
      permanentlyDeleteNote,
      emptyTrash,
      restoreNoteRevision,
      setNotesCollection,
      createCollection,
      updateCollection,
      deleteCollection,
      exportNoteToFile,
      exportNoteToHtmlFile,
      openStickyNote,
      openDailyNote,
      linkClipsToNote,
      unlinkClipFromNote,
      reloadAll,
    }),
    [
      notes,
      collections,
      createNote,
      updateNote,
      deleteNote,
      restoreNote,
      permanentlyDeleteNote,
      emptyTrash,
      restoreNoteRevision,
      setNotesCollection,
      createCollection,
      updateCollection,
      deleteCollection,
      exportNoteToFile,
      exportNoteToHtmlFile,
      openStickyNote,
      openDailyNote,
      linkClipsToNote,
      unlinkClipFromNote,
      reloadAll,
    ],
  );
}
