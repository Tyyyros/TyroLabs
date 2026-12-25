import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";

import type { AnyClip, ImageClip, ItemType, TextClip } from "../types";
import { isImageClip } from "../types";
import { getLinkInfo, isSafeExternalUrl } from "../lib/clips";
import { resolveNoteAsset } from "../lib/note-assets";
import { appendToNoteBody, type AppendableClip } from "../lib/note-append";
import type { NotesStore } from "../hooks/useNotesStore";
import type { StringKey } from "../lib/strings";

interface UseNoteAppendOptions {
  notesStore: NotesStore;
  /** Déclenche un toast de feedback. */
  fire: (msg: string) => void;
  /** Traduit une clé i18n. */
  t: (key: StringKey, vars?: Record<string, string | number>) => string;
  /**
   * Appelé après une opération réussie pour naviguer vers la note créée/modifiée.
   * Typiquement : setActiveTab("notes") + setPendingOpenNoteId(noteId).
   */
  onNavigate: (noteId: string) => void;
}

/**
 * Regroupe la logique "ajouter des clips à une note" qui était inline dans App.tsx.
 *
 * Exposé :
 * - `appendClipsToNote(noteId, items, type)` — ajoute à une note existante
 * - `createNoteAndAppend(items, type)` — crée une note RichText et y ajoute
 */
export function useNoteAppend({
  notesStore,
  fire,
  t,
  onNavigate,
}: UseNoteAppendOptions) {
  /** Construit un `AppendableClip` à partir d'un clip clipboard.
   *  Pour les images, duplique l'asset dans notes_assets/ (dédup par hash côté Rust). */
  const buildAppendable = useCallback(
    async (item: AnyClip, type: ItemType): Promise<AppendableClip> => {
      if (type === "image") {
        const img = item as ImageClip;
        const saved = await invoke<{ hash: string; ext: string }>(
          "clip_image_to_note_asset",
          { hash: img.hash },
        );
        const resolvedUrl = await resolveNoteAsset(saved.hash, saved.ext);
        return {
          kind: "image",
          assetHash: saved.hash,
          assetExt: saved.ext,
          resolvedUrl,
        };
      }
      const txt = !isImageClip(item) ? (item as TextClip).text || "" : "";
      if (type === "link") {
        const target = getLinkInfo(txt).openTarget;
        if (isSafeExternalUrl(target)) {
          return { kind: "link", text: txt, url: target };
        }
      }
      return { kind: "text", text: txt };
    },
    [],
  );

  /** Dérive un titre de note pertinent à partir du premier clip. */
  const computeNoteTitle = useCallback(
    (item: AnyClip, type: ItemType): string => {
      if (type === "image") {
        return isImageClip(item) ? item.text : t("notes.untitled");
      }
      const raw = (!isImageClip(item) ? (item as TextClip).text || "" : "").trim();
      if (!raw) return t("notes.untitled");
      if (type === "link") {
        try {
          return new URL(raw).hostname;
        } catch {
          return raw.slice(0, 40) + (raw.length > 40 ? "…" : "");
        }
      }
      const oneLine = raw.split(/\r?\n/)[0] ?? raw;
      return oneLine.slice(0, 40) + (oneLine.length > 40 ? "…" : "");
    },
    [t],
  );

  /** Ajoute un ou plusieurs clips à une note existante en une seule mise à jour. */
  const appendClipsToNote = useCallback(
    async (noteId: string, items: AnyClip[], type: ItemType) => {
      if (items.length === 0) return;
      const note = notesStore.notes.find((n) => n.id === noteId);
      if (!note) return;
      try {
        const appendables = await Promise.all(items.map((item) => buildAppendable(item, type)));
        const newBody = appendables.reduce(
          (body: string, app: AppendableClip) => appendToNoteBody(body, note.format, app),
          note.body,
        );
        await notesStore.updateNote(noteId, { body: newBody });
        onNavigate(noteId);
        const noteTitle = note.title || t("notes.untitled");
        fire(
          items.length > 1
            ? t("notePicker.appendedMany", { count: items.length, title: noteTitle })
            : t("notePicker.appended", { title: noteTitle }),
        );
      } catch (error) {
        console.error("[appendClipsToNote] failed:", error);
        fire(t("notePicker.failed", { error: String(error) }));
      }
    },
    [notesStore, buildAppendable, onNavigate, fire, t],
  );

  /** Crée une note RichText et y ajoute les clips en une seule passe. */
  const createNoteAndAppend = useCallback(
    async (items: AnyClip[], type: ItemType) => {
      if (items.length === 0) return;
      const title = computeNoteTitle(items[0], type);
      try {
        const note = await notesStore.createNote({ title, format: "richtext" });
        const appendables = await Promise.all(items.map((item) => buildAppendable(item, type)));
        const newBody = appendables.reduce(
          (body: string, app: AppendableClip) => appendToNoteBody(body, note.format, app),
          note.body,
        );
        await notesStore.updateNote(note.id, { body: newBody });
        onNavigate(note.id);
        fire(
          items.length > 1
            ? t("notePicker.createdMany", { count: items.length })
            : t("notePicker.created"),
        );
      } catch (error) {
        console.error("[createNoteAndAppend] failed:", error);
        fire(t("notePicker.failed", { error: String(error) }));
      }
    },
    [notesStore, buildAppendable, computeNoteTitle, onNavigate, fire, t],
  );

  return { appendClipsToNote, createNoteAndAppend };
}
