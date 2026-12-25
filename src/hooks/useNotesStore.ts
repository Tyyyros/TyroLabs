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
  setNotesCollection: (noteIds: string[], collectionId: string | null) => Promise<void>;
  createCollection: (args: { name: string; icon: string; color: string }) => Promise<Collection>;
  updateCollection: (id: string, args: { name: string; icon: string; color: string }) => Promise<void>;
  deleteCollection: (id: string) => Promise<void>;
  exportNoteToFile: (defaultFilename: string, markdownContent: string) => Promise<boolean>;
  reloadAll: () => Promise<void>;
}

function upsertNote(list: Note[], item: Note): Note[] {
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx === -1) return [item, ...list];
  const prev = list[idx];
  // Évite un double re-render lorsque l'event `notes://changed` renvoie la même version déjà appliquée.
  if (
    prev.updated_at === item.updated_at &&
    prev.title === item.title &&
    prev.body === item.body &&
    prev.pinned === item.pinned &&
    prev.collection_id === item.collection_id &&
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
    await invoke("delete_note", { id });
    setNotes((prev) => prev.filter((n) => n.id !== id));
  }, []);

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
      setNotesCollection,
      createCollection,
      updateCollection,
      deleteCollection,
      exportNoteToFile,
      reloadAll,
    }),
    [
      notes,
      collections,
      createNote,
      updateNote,
      deleteNote,
      setNotesCollection,
      createCollection,
      updateCollection,
      deleteCollection,
      exportNoteToFile,
      reloadAll,
    ],
  );
}
