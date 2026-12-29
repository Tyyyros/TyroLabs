import type { AnyClip, Collection, ImageClip, LinkedClipRef, Note, TextClip } from "../types";
import { isImageClip } from "../types";
import { getLinkInfo, isLinkText } from "./clips";
import { notePlainText } from "../hooks/useNotesViews";
import {
  fuzzyContains,
  isQueryEmpty,
  normalizeSearchText,
  parseSearchQuery,
  type ParsedSearchQuery,
} from "./search-query";

function matchesGraphItem(
  item: { text: string; pinned: boolean; timestampMs: number; sourceApp?: string },
  query: ParsedSearchQuery,
): boolean {
  if (query.pinnedOnly && !item.pinned) return false;
  if (query.app) {
    const appNorm = normalizeSearchText(item.sourceApp ?? "");
    if (!appNorm.includes(query.app)) return false;
  }
  if (query.dateFilter) {
    const now = Date.now();
    const diff = now - item.timestampMs;
    const dayMs = 24 * 60 * 60 * 1000;
    if (query.dateFilter === "today") {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      if (item.timestampMs < startOfDay.getTime()) return false;
    } else if (query.dateFilter === "7d" && diff > 7 * dayMs) {
      return false;
    } else if (query.dateFilter === "30d" && diff > 30 * dayMs) {
      return false;
    }
  }
  const hay = normalizeSearchText(item.text);
  for (const ex of query.excludes) {
    if (hay.includes(ex)) return false;
  }
  for (const term of query.terms) {
    if (!fuzzyContains(hay, term)) return false;
  }
  return true;
}

export interface ExtractedWikiLink {
  noteId: string;
  label: string;
  contextSnippet: string;
}

export interface IncomingNoteLink {
  note: Note;
  contextSnippet: string;
}

export interface UnlinkedMention {
  note: Note;
  snippet: string;
  matchedText: string;
}

export interface NoteConnections {
  outgoing: Note[];
  incoming: IncomingNoteLink[];
  unlinkedMentions: UnlinkedMention[];
  linkedClips: LinkedClipRef[];
}

export interface KnowledgeIndex {
  activeNotes: Note[];
  noteById: Map<string, Note>;
  outgoingIdsByNote: Map<string, Set<string>>;
  incomingByNote: Map<string, IncomingNoteLink[]>;
  getConnections: (noteId: string) => NoteConnections;
  getNoteStats: (noteId: string) => { notesCount: number; clipsCount: number };
}

interface TipTapNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: TipTapNode[];
}

function safeParseDoc(body: string): TipTapNode | null {
  if (!body || !body.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(body);
    return parsed && typeof parsed === "object" ? (parsed as TipTapNode) : null;
  } catch {
    return null;
  }
}

function collectNodeText(node: TipTapNode): string {
  if (node.type === "wikiLink") {
    const lbl = typeof node.attrs?.label === "string" ? node.attrs.label : "";
    return lbl ? `[[${lbl}]]` : "";
  }
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return node.content.map(collectNodeText).join("");
}

/** Extrait tous les nœuds `wikiLink` d'une note TipTap JSON avec leur extrait de paragraphe. */
export function extractWikiLinks(body: string): ExtractedWikiLink[] {
  const doc = safeParseDoc(body);
  if (!doc) return [];
  const results: ExtractedWikiLink[] = [];
  const seenIds = new Set<string>();

  const walk = (node: TipTapNode, blockText: string) => {
    const isBlock =
      node.type === "paragraph" ||
      node.type === "heading" ||
      node.type === "listItem" ||
      node.type === "taskItem" ||
      node.type === "blockquote";
    const currentBlockText = isBlock ? collectNodeText(node).trim() : blockText;

    if (node.type === "wikiLink") {
      const noteId = typeof node.attrs?.noteId === "string" ? node.attrs.noteId : "";
      const label = typeof node.attrs?.label === "string" ? node.attrs.label : "";
      if (noteId && !seenIds.has(noteId)) {
        seenIds.add(noteId);
        const cleaned = currentBlockText.replace(/\s+/g, " ").trim();
        results.push({
          noteId,
          label,
          contextSnippet: cleaned.length > 130 ? cleaned.slice(0, 129) + "…" : cleaned,
        });
      }
      return;
    }

    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child, currentBlockText);
      }
    }
  };

  walk(doc, "");
  return results;
}

/**
 * Construit l'index bidirectionnel mémoïsé des notes actives (hors corbeille).
 * Résout dynamiquement les titres par `noteId` afin de rester exact après renommage.
 */
export function buildKnowledgeIndex(notes: Note[]): KnowledgeIndex {
  const activeNotes = notes.filter((n) => !n.deleted_at);
  const noteById = new Map<string, Note>();
  const plainById = new Map<string, string>();

  for (const n of activeNotes) {
    noteById.set(n.id, n);
    plainById.set(n.id, notePlainText(n.body));
  }

  const outgoingIdsByNote = new Map<string, Set<string>>();
  const incomingByNote = new Map<string, IncomingNoteLink[]>();

  for (const note of activeNotes) {
    const links = extractWikiLinks(note.body);
    const outSet = new Set<string>();
    for (const link of links) {
      if (link.noteId === note.id) continue;
      if (!noteById.has(link.noteId)) continue;
      outSet.add(link.noteId);
      const list = incomingByNote.get(link.noteId) ?? [];
      list.push({ note, contextSnippet: link.contextSnippet });
      incomingByNote.set(link.noteId, list);
    }
    outgoingIdsByNote.set(note.id, outSet);
  }

  const getConnections = (noteId: string): NoteConnections => {
    const target = noteById.get(noteId);
    if (!target) {
      return { outgoing: [], incoming: [], unlinkedMentions: [], linkedClips: [] };
    }

    const outIds = outgoingIdsByNote.get(noteId) ?? new Set<string>();
    const outgoing: Note[] = [];
    for (const id of outIds) {
      const n = noteById.get(id);
      if (n) outgoing.push(n);
    }

    const incoming = incomingByNote.get(noteId) ?? [];
    const incomingIds = new Set(incoming.map((x) => x.note.id));

    // Mentions possibles (titre >= 3 car., recherche insensible aux accents)
    const unlinkedMentions: UnlinkedMention[] = [];
    const rawTitle = (target.title || "").trim();
    const normTitle = normalizeSearchText(rawTitle);
    if (normTitle.length >= 3) {
      for (const candidate of activeNotes) {
        if (candidate.id === noteId || incomingIds.has(candidate.id)) continue;
        const plain = plainById.get(candidate.id) ?? "";
        if (!plain) continue;
        const normPlain = normalizeSearchText(plain);
        const idx = normPlain.indexOf(normTitle);
        if (idx === -1) continue;
        // Vérifie que la mention correspond à une limite de mot raisonnable
        const before = idx > 0 ? normPlain[idx - 1] : " ";
        const after = idx + normTitle.length < normPlain.length ? normPlain[idx + normTitle.length] : " ";
        const isBoundary = (ch: string) => !/[a-z0-9]/.test(ch);
        if (!isBoundary(before) || !isBoundary(after)) continue;

        const start = Math.max(0, idx - 36);
        const end = Math.min(plain.length, idx + rawTitle.length + 52);
        const snippet =
          (start > 0 ? "…" : "") +
          plain.slice(start, end).replace(/\s+/g, " ").trim() +
          (end < plain.length ? "…" : "");
        unlinkedMentions.push({
          note: candidate,
          snippet,
          matchedText: plain.slice(idx, idx + rawTitle.length) || rawTitle,
        });
        if (unlinkedMentions.length >= 12) break;
      }
    }

    return {
      outgoing,
      incoming,
      unlinkedMentions,
      linkedClips: target.linked_clips ?? [],
    };
  };

  const getNoteStats = (noteId: string) => {
    const outCount = outgoingIdsByNote.get(noteId)?.size ?? 0;
    const inIds = new Set((incomingByNote.get(noteId) ?? []).map((x) => x.note.id));
    const uniqueNotes = new Set<string>([...(outgoingIdsByNote.get(noteId) ?? []), ...inIds]);
    const clipsCount = (noteById.get(noteId)?.linked_clips ?? []).filter(
      (c) => c.available !== false,
    ).length;
    return { notesCount: Math.max(uniqueNotes.size, outCount), clipsCount };
  };

  return {
    activeNotes,
    noteById,
    outgoingIdsByNote,
    incomingByNote,
    getConnections,
    getNoteStats,
  };
}

/**
 * Remplace la première occurrence texte non encore liée du titre `targetTitle`
 * dans un document TipTap JSON par un nœud `wikiLink`.
 * Retourne le nouveau JSON sérialisé ou `null` si aucune occurrence textuelle trouvée.
 */
export function linkMentionInNoteBody(
  body: string,
  targetNoteId: string,
  targetTitle: string,
): string | null {
  const doc = safeParseDoc(body);
  if (!doc) return null;
  const normNeedle = normalizeSearchText(targetTitle.trim());
  if (normNeedle.length < 2) return null;

  let replaced = false;

  const transformChildren = (children: TipTapNode[]): TipTapNode[] => {
    const out: TipTapNode[] = [];
    for (const child of children) {
      if (replaced) {
        out.push(child);
        continue;
      }
      if (child.type === "text" && typeof child.text === "string" && !child.attrs) {
        const normText = normalizeSearchText(child.text);
        const idx = normText.indexOf(normNeedle);
        if (idx !== -1) {
          const beforeStr = child.text.slice(0, idx);
          const matchStr = child.text.slice(idx, idx + targetTitle.trim().length) || targetTitle.trim();
          const afterStr = child.text.slice(idx + matchStr.length);
          if (beforeStr) out.push({ ...child, text: beforeStr });
          out.push({
            type: "wikiLink",
            attrs: { noteId: targetNoteId, label: targetTitle.trim() },
          });
          if (afterStr) out.push({ ...child, text: afterStr });
          replaced = true;
          continue;
        }
      }
      if (
        child.type !== "codeBlock" &&
        child.type !== "wikiLink" &&
        Array.isArray(child.content)
      ) {
        out.push({ ...child, content: transformChildren(child.content) });
      } else {
        out.push(child);
      }
    }
    return out;
  };

  const nextDoc = {
    ...doc,
    content: Array.isArray(doc.content) ? transformChildren(doc.content) : doc.content,
  };
  return replaced ? JSON.stringify(nextDoc) : null;
}

/** Ajoute un paragraphe contenant un `[[WikiLink]]` à la fin d'une note TipTap JSON. */
export function appendWikiLinkToNoteBody(
  body: string,
  targetNoteId: string,
  targetTitle: string,
): string {
  const doc = safeParseDoc(body) ?? { type: "doc", content: [] };
  const content = Array.isArray(doc.content) ? [...doc.content] : [];
  content.push({
    type: "paragraph",
    content: [
      { type: "wikiLink", attrs: { noteId: targetNoteId, label: targetTitle } },
    ],
  });
  return JSON.stringify({ ...doc, type: "doc", content });
}

// ── Modèle de graphe pour la vue « Carte des liens » (Lot 3) ─────────

export type GraphNodeKind =
  | "note"
  | "tag"
  | "collection"
  | "clip_text"
  | "clip_link"
  | "clip_ocr"
  | "clip_image";

export type GraphEdgeKind =
  | "note_link"
  | "note_clip"
  | "note_tag"
  | "item_collection"
  | "ocr_origin"
  | "same_domain";

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  sublabel?: string;
  color?: string;
  icon?: string;
  pinned?: boolean;
  isDaily?: boolean;
  degree: number;
  note?: Note;
  clip?: AnyClip;
  tag?: string;
  collection?: Collection;
  collectionScope?: "notes" | "text" | "link" | "image";
  imageHash?: string;
  searchMatched: boolean;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
  color?: string;
}

export interface GraphFilterOptions {
  showNotes: boolean;
  showTags: boolean;
  showCollections: boolean;
  showLinks: boolean;
  showOcr: boolean;
  showImages: boolean;
  showTexts: boolean;
  hideUnlinked: boolean;
  includeRecentClips: boolean;
  isolateSearch: boolean;
  groupByDomain: boolean;
  groupByApp: boolean;
  mode: "all" | "local";
  focusNodeId: string | null;
  localDepth: 1 | 2;
  search: string;
  recentClipsCap?: number;
}

export interface GraphBuildResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  cappedClipsCount: number;
  searchMatchCount: number;
}

export function graphNoteNodeId(noteId: string): string {
  return `note:${noteId}`;
}

export function graphClipNodeId(clipId: number): string {
  return `clip:${clipId}`;
}

export function graphTagNodeId(tag: string): string {
  return `tag:${tag.toLowerCase()}`;
}

export function graphColNodeId(scope: "notes" | "text" | "link" | "image", colId: string): string {
  return `col:${scope}:${colId}`;
}

function clipNodeKind(clip: AnyClip): "clip_text" | "clip_link" | "clip_ocr" | "clip_image" {
  if (isImageClip(clip)) return "clip_image";
  if (clip.source_app?.toLowerCase() === "ocr") return "clip_ocr";
  if (isLinkText(clip.text)) return "clip_link";
  return "clip_text";
}

function clipShortLabel(clip: AnyClip): string {
  if (isImageClip(clip)) {
    return clip.text.trim() || clip.dims || "Image";
  }
  if (isLinkText(clip.text)) {
    return getLinkInfo(clip.text).label || clip.text.slice(0, 40);
  }
  const clean = clip.text.replace(/\s+/g, " ").trim();
  return clean.length > 42 ? clean.slice(0, 41) + "…" : clean || "—";
}

export function buildGraphData(params: {
  notes: Note[];
  noteCollections: Collection[];
  textClips: TextClip[];
  imageClips: ImageClip[];
  textCollections: Collection[];
  linkCollections: Collection[];
  imageCollections: Collection[];
  filters: GraphFilterOptions;
  untitledLabel: string;
}): GraphBuildResult {
  const {
    notes,
    noteCollections,
    textClips,
    imageClips,
    textCollections,
    linkCollections,
    imageCollections,
    filters,
    untitledLabel,
  } = params;

  const activeNotes = notes.filter((n) => !n.deleted_at);
  const activeNoteIds = new Set(activeNotes.map((n) => n.id));
  const noteColById = new Map(noteCollections.map((c) => [c.id, c]));
  const textColById = new Map(textCollections.map((c) => [c.id, c]));
  const linkColById = new Map(linkCollections.map((c) => [c.id, c]));
  const imageColById = new Map(imageCollections.map((c) => [c.id, c]));

  const parsedQuery = parseSearchQuery(filters.search);
  const hasSearch = !isQueryEmpty(parsedQuery);

  const nodeMap = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const edgeKeys = new Set<string>();
  const addEdge = (source: string, target: string, kind: GraphEdgeKind, color?: string) => {
    if (source === target) return;
    const key =
      kind === "note_link" || kind === "ocr_origin"
        ? `${kind}:${source}->${target}`
        : `${kind}:${[source, target].sort().join("--")}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ id: key, source, target, kind, color });
  };

  // 1. Notes actives
  if (filters.showNotes) {
    for (const note of activeNotes) {
      const col = note.collection_id ? noteColById.get(note.collection_id) : undefined;
      const plain = `${note.title} ${note.tags.join(" ")} ${notePlainText(note.body)}`;
      const matched = hasSearch
        ? matchesGraphItem(
            {
              text: plain,
              pinned: note.pinned,
              timestampMs: note.updated_at,
              sourceApp: col?.name,
            },
            parsedQuery,
          )
        : false;
      nodeMap.set(graphNoteNodeId(note.id), {
        id: graphNoteNodeId(note.id),
        kind: "note",
        label: note.title?.trim() || untitledLabel,
        sublabel: col?.name,
        color: col?.color,
        icon: col?.icon,
        pinned: note.pinned,
        isDaily: Boolean(note.daily_date),
        degree: 0,
        note,
        searchMatched: matched,
      });
    }

    // Arêtes [[WikiLink]] entre notes actives
    for (const note of activeNotes) {
      const srcId = graphNoteNodeId(note.id);
      for (const link of extractWikiLinks(note.body)) {
        if (!activeNoteIds.has(link.noteId)) continue;
        addEdge(srcId, graphNoteNodeId(link.noteId), "note_link");
      }
    }
  }

  // 2. Tags des notes actives
  if (filters.showTags) {
    const tagDisplay = new Map<string, string>();
    for (const note of activeNotes) {
      const noteNodeId = graphNoteNodeId(note.id);
      for (const rawTag of note.tags) {
        const clean = rawTag.trim();
        if (!clean) continue;
        const tid = graphTagNodeId(clean);
        if (!tagDisplay.has(tid)) tagDisplay.set(tid, clean);
        if (!nodeMap.has(tid)) {
          const matched = hasSearch
            ? matchesGraphItem({ text: clean, pinned: false, timestampMs: note.updated_at }, parsedQuery)
            : false;
          nodeMap.set(tid, {
            id: tid,
            kind: "tag",
            label: `#${clean}`,
            degree: 0,
            tag: clean,
            searchMatched: matched,
          });
        }
        if (nodeMap.has(noteNodeId)) {
          addEdge(noteNodeId, tid, "note_tag");
        }
      }
    }
  }

  // 3. Clips (Texte, Liens, OCR, Images) avec garde-fou anti-bruit
  const allClips: AnyClip[] = [...textClips, ...imageClips];
  const clipById = new Map<number, AnyClip>();
  for (const c of allClips) clipById.set(c.id, c);

  // Ensemble des clip_id référencés par au moins une note active (ou origin_clip_id)
  const noteLinkedClipIds = new Set<number>();
  for (const note of activeNotes) {
    for (const ref of note.linked_clips ?? []) {
      if (ref.available !== false && clipById.has(ref.clip_id)) {
        noteLinkedClipIds.add(ref.clip_id);
      }
    }
  }
  const ocrOriginIds = new Set<number>();
  for (const c of allClips) {
    if (c.origin_clip_id && clipById.has(c.origin_clip_id)) {
      ocrOriginIds.add(c.origin_clip_id);
    }
  }

  const cap = filters.recentClipsCap ?? 250;
  let cappedClipsCount = 0;
  const recentUnlinkedBucket: AnyClip[] = [];
  const prioritizedClips: AnyClip[] = [];
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

  for (const clip of allClips) {
    const kind = clipNodeKind(clip);
    if (kind === "clip_text" && !filters.showTexts) continue;
    if (kind === "clip_link" && !filters.showLinks) continue;
    if (kind === "clip_ocr" && !filters.showOcr) continue;
    if (kind === "clip_image" && !filters.showImages) continue;

    const hasActiveNoteLink =
      noteLinkedClipIds.has(clip.id) ||
      (clip.linked_note_ids ?? []).some((nid) => activeNoteIds.has(nid));
    const isOcrConnected = Boolean(clip.origin_clip_id && clipById.has(clip.origin_clip_id)) || ocrOriginIds.has(clip.id);
    const isFocus = filters.focusNodeId === graphClipNodeId(clip.id);
    const isSearchHit =
      hasSearch &&
      matchesGraphItem(
        {
          text: clip.text,
          pinned: clip.pinned,
          timestampMs: clip.id,
          sourceApp: clip.source_app,
        },
        parsedQuery,
      );

    if (hasActiveNoteLink || isOcrConnected || isFocus || isSearchHit || clip.pinned || clip.collection_id) {
      prioritizedClips.push(clip);
    } else if (filters.includeRecentClips || (kind === "clip_ocr" && clip.id >= sevenDaysAgo)) {
      recentUnlinkedBucket.push(clip);
    }
  }

  recentUnlinkedBucket.sort((a, b) => b.id - a.id);
  const allowedRecent = Math.max(0, cap - Math.min(prioritizedClips.length, cap));
  const keptRecent = recentUnlinkedBucket.slice(0, allowedRecent);
  cappedClipsCount = Math.max(0, recentUnlinkedBucket.length - keptRecent.length);

  const selectedClips = [...prioritizedClips, ...keptRecent];

  for (const clip of selectedClips) {
    const kind = clipNodeKind(clip);
    const nid = graphClipNodeId(clip.id);
    const matched = hasSearch
      ? matchesGraphItem(
          {
            text: clip.text,
            pinned: clip.pinned,
            timestampMs: clip.id,
            sourceApp: clip.source_app,
          },
          parsedQuery,
        )
      : false;
    nodeMap.set(nid, {
      id: nid,
      kind,
      label: clipShortLabel(clip),
      sublabel: clip.source_app,
      pinned: clip.pinned,
      degree: 0,
      clip,
      imageHash: isImageClip(clip) ? clip.hash : undefined,
      searchMatched: matched,
    });
  }

  // Arêtes Note <-> Clip
  for (const note of activeNotes) {
    const src = graphNoteNodeId(note.id);
    if (!nodeMap.has(src)) continue;
    for (const ref of note.linked_clips ?? []) {
      if (ref.available === false) continue;
      const tgt = graphClipNodeId(ref.clip_id);
      if (nodeMap.has(tgt)) {
        addEdge(src, tgt, "note_clip");
      }
    }
  }
  for (const clip of selectedClips) {
    const cNodeId = graphClipNodeId(clip.id);
    for (const noteId of clip.linked_note_ids ?? []) {
      const nNodeId = graphNoteNodeId(noteId);
      if (nodeMap.has(nNodeId)) {
        addEdge(nNodeId, cNodeId, "note_clip");
      }
    }
    if (clip.origin_clip_id) {
      const origNodeId = graphClipNodeId(clip.origin_clip_id);
      if (nodeMap.has(origNodeId)) {
        addEdge(origNodeId, cNodeId, "ocr_origin");
      }
    }
  }

  // 4. Collections (optionnelles)
  if (filters.showCollections) {
    const ensureColNode = (col: Collection, scope: "notes" | "text" | "link" | "image") => {
      const id = graphColNodeId(scope, col.id);
      if (!nodeMap.has(id)) {
        const matched = hasSearch
          ? matchesGraphItem({ text: col.name, pinned: false, timestampMs: Date.now() }, parsedQuery)
          : false;
        nodeMap.set(id, {
          id,
          kind: "collection",
          label: col.name,
          icon: col.icon,
          color: col.color,
          collection: col,
          collectionScope: scope,
          degree: 0,
          searchMatched: matched,
        });
      }
      return id;
    };

    for (const note of activeNotes) {
      if (!note.collection_id) continue;
      const col = noteColById.get(note.collection_id);
      const nId = graphNoteNodeId(note.id);
      if (col && nodeMap.has(nId)) {
        const cid = ensureColNode(col, "notes");
        addEdge(nId, cid, "item_collection", col.color);
      }
    }
    for (const clip of selectedClips) {
      if (!clip.collection_id) continue;
      const cId = graphClipNodeId(clip.id);
      if (!nodeMap.has(cId)) continue;
      const scope: "text" | "link" | "image" = isImageClip(clip)
        ? "image"
        : isLinkText(clip.text)
          ? "link"
          : "text";
      const map =
        scope === "image" ? imageColById : scope === "link" ? linkColById : textColById;
      const col = map.get(clip.collection_id);
      if (col) {
        const cid = ensureColNode(col, scope);
        addEdge(cId, cid, "item_collection", col.color);
      }
    }
  }

  // 5. Regroupements P2 optionnels (par domaine web / par application source)
  if (filters.groupByDomain) {
    const byDomain = new Map<string, string[]>();
    for (const clip of selectedClips) {
      if (isImageClip(clip) || !isLinkText(clip.text)) continue;
      const dom = getLinkInfo(clip.text).label.toLowerCase();
      if (!dom) continue;
      const list = byDomain.get(dom) ?? [];
      list.push(graphClipNodeId(clip.id));
      byDomain.set(dom, list);
    }
    for (const ids of byDomain.values()) {
      if (ids.length < 2) continue;
      // Chaîne en étoile sur le 1er élément pour éviter O(n²) arêtes
      for (let i = 1; i < ids.length; i++) {
        addEdge(ids[0], ids[i], "same_domain");
      }
    }
  }

  if (filters.groupByApp) {
    const byApp = new Map<string, string[]>();
    for (const clip of selectedClips) {
      const app = clip.source_app?.trim().toLowerCase();
      if (!app || app === "ocr" || app === "capture") continue;
      const list = byApp.get(app) ?? [];
      list.push(graphClipNodeId(clip.id));
      byApp.set(app, list);
    }
    for (const ids of byApp.values()) {
      if (ids.length < 2) continue;
      for (let i = 1; i < ids.length; i++) {
        addEdge(ids[0], ids[i], "same_domain");
      }
    }
  }

  // 6. Calcul des degrés + filtres vue locale / hideUnlinked / isolateSearch
  const adj = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!nodeMap.has(e.source) || !nodeMap.has(e.target)) continue;
    if (!adj.has(e.source)) adj.set(e.source, new Set());
    if (!adj.has(e.target)) adj.set(e.target, new Set());
    adj.get(e.source)!.add(e.target);
    adj.get(e.target)!.add(e.source);
  }
  for (const [id, node] of nodeMap) {
    node.degree = adj.get(id)?.size ?? 0;
  }

  let keptIds = new Set<string>(nodeMap.keys());

  if (filters.mode === "local" && filters.focusNodeId && nodeMap.has(filters.focusNodeId)) {
    const visited = new Set<string>([filters.focusNodeId]);
    let frontier = [filters.focusNodeId];
    for (let depth = 0; depth < filters.localDepth; depth++) {
      const next: string[] = [];
      for (const cur of frontier) {
        for (const nb of adj.get(cur) ?? []) {
          if (!visited.has(nb)) {
            visited.add(nb);
            next.push(nb);
          }
        }
      }
      frontier = next;
    }
    keptIds = visited;
  }

  if (filters.hideUnlinked) {
    for (const id of [...keptIds]) {
      if (id === filters.focusNodeId) continue;
      const node = nodeMap.get(id);
      if (node && node.degree === 0) keptIds.delete(id);
    }
  }

  if (hasSearch && filters.isolateSearch) {
    const searchKept = new Set<string>();
    for (const id of keptIds) {
      const node = nodeMap.get(id);
      if (node?.searchMatched) {
        searchKept.add(id);
        for (const nb of adj.get(id) ?? []) {
          if (keptIds.has(nb)) searchKept.add(nb);
        }
      }
    }
    keptIds = searchKept;
  }

  const finalNodes: GraphNode[] = [];
  let searchMatchCount = 0;
  for (const id of keptIds) {
    const node = nodeMap.get(id);
    if (!node) continue;
    if (node.searchMatched) searchMatchCount++;
    finalNodes.push(node);
  }
  const finalEdges = edges.filter((e) => keptIds.has(e.source) && keptIds.has(e.target));

  return {
    nodes: finalNodes,
    edges: finalEdges,
    cappedClipsCount,
    searchMatchCount,
  };
}
