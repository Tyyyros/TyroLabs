import { useMemo } from "react";

import type { Note } from "../types";
import {
  isQueryEmpty,
  matchesNoteQuery,
  parseSearchQuery,
  type ParsedSearchQuery,
} from "../lib/search-query";

export interface NotesViewsArgs {
  notes: Note[];
  activeCollectionId: string | null;
  search: string;
  activeTags: string[];
}

export interface NotesViews {
  filtered: Note[];
  trashed: Note[];
  activeCount: number;
  allTags: string[];
  collectionCounts: Record<string, number>;
}

const plainTextCache = new Map<string, string>();
const MAX_PLAINTEXT_CACHE = 400;

export function notePlainText(body: string): string {
  if (!body) return "";
  const cached = plainTextCache.get(body);
  if (cached !== undefined) return cached;

  let result = body;
  if (body.startsWith("{") && body.includes('"type"')) {
    try {
      const json = JSON.parse(body);
      result = collectText(json).join(" ");
    } catch {
      /* fallthrough to raw body */
    }
  }
  if (plainTextCache.size >= MAX_PLAINTEXT_CACHE) {
    const oldest = plainTextCache.keys().next().value;
    if (oldest !== undefined) plainTextCache.delete(oldest);
  }
  plainTextCache.set(body, result);
  return result;
}

function collectText(node: unknown): string[] {
  if (!node || typeof node !== "object") return [];
  const out: string[] = [];
  const obj = node as Record<string, unknown>;
  if (typeof obj.text === "string") out.push(obj.text);
  if (obj.type === "wikiLink" && obj.attrs && typeof obj.attrs === "object") {
    const lbl = (obj.attrs as Record<string, unknown>).label;
    if (typeof lbl === "string") out.push(lbl);
  }
  const content = obj.content;
  if (Array.isArray(content)) {
    for (const child of content) out.push(...collectText(child));
  }
  return out;
}

export function countMatchingNotes(notes: Note[], parsed: ParsedSearchQuery): number {
  const active = notes.filter((n) => !n.deleted_at);
  if (isQueryEmpty(parsed)) return active.length;
  let count = 0;
  for (const n of active) {
    if (matchesNoteQuery(n, notePlainText(n.body), parsed)) count += 1;
  }
  return count;
}

export function useNotesViews({
  notes,
  activeCollectionId,
  search,
  activeTags,
}: NotesViewsArgs): NotesViews {
  return useMemo(() => {
    const activeNotes: Note[] = [];
    const trashed: Note[] = [];
    for (const n of notes) {
      if (n.deleted_at) trashed.push(n);
      else activeNotes.push(n);
    }
    trashed.sort((a, b) => (b.deleted_at ?? 0) - (a.deleted_at ?? 0));

    const allTagsSet = new Set<string>();
    const collectionCounts: Record<string, number> = {};
    for (const n of activeNotes) {
      n.tags.forEach((t) => allTagsSet.add(t));
      if (n.collection_id) {
        collectionCounts[n.collection_id] = (collectionCounts[n.collection_id] ?? 0) + 1;
      }
    }

    const parsed = parseSearchQuery(search);
    const empty = isQueryEmpty(parsed);

    let visible = activeNotes;
    if (activeCollectionId && !parsed.allCollections) {
      visible = visible.filter((n) => n.collection_id === activeCollectionId);
    }
    if (activeTags.length) {
      visible = visible.filter((n) => activeTags.every((t) => n.tags.includes(t)));
    }
    if (!empty) {
      visible = visible.filter((n) => matchesNoteQuery(n, notePlainText(n.body), parsed));
    }

    const sorted = [...visible].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updated_at - a.updated_at;
    });

    return {
      filtered: sorted,
      trashed,
      activeCount: activeNotes.length,
      allTags: Array.from(allTagsSet).sort(),
      collectionCounts,
    };
  }, [notes, activeCollectionId, search, activeTags]);
}

export function noteExcerpt(note: Note, maxChars = 220): string {
  const raw = notePlainText(note.body).replace(/\s+/g, " ").trim();
  if (raw.length <= maxChars) return raw;
  return raw.slice(0, maxChars).trimEnd() + "…";
}
