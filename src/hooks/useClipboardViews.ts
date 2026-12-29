import { useMemo } from "react";
import type {
  AnyClip,
  Collection,
  CollectionSilo,
  ImageClip,
  TabId,
  TextClip,
} from "../types";
import { isLinkOrPath } from "../lib/clips";
import {
  isQueryEmpty,
  matchesClipQuery,
  parseSearchQuery,
  type ParsedSearchQuery,
} from "../lib/search-query";

export function isOcrClip(clip: { source_app?: string }): boolean {
  return (clip.source_app || "").trim().toUpperCase() === "OCR";
}

interface UseClipboardViewsArgs {
  activeTab: TabId;
  activeCollectionId: string | null;
  search: string;
  textClips: TextClip[];
  imageClips: ImageClip[];
  textCollections: Collection[];
  imageCollections: Collection[];
  linkCollections: Collection[];
}

export function useClipboardViews({
  activeTab,
  activeCollectionId,
  search,
  textClips,
  imageClips,
  textCollections,
  imageCollections,
  linkCollections,
}: UseClipboardViewsArgs) {
  const activeSilo: CollectionSilo | null =
    activeTab === "text" ? "text"
    : activeTab === "images" ? "image"
    : activeTab === "links" ? "link"
    : null;

  const activeCollections =
    activeSilo === "text" ? textCollections
    : activeSilo === "image" ? imageCollections
    : activeSilo === "link" ? linkCollections
    : [];

  const parsedSearch: ParsedSearchQuery = useMemo(
    () => parseSearchQuery(search),
    [search],
  );
  const queryEmpty = isQueryEmpty(parsedSearch);

  // Sépare strictement l'historique OCR de l'historique Texte/Liens.
  const regularTextClips = useMemo(
    () => textClips.filter((clip) => !isOcrClip(clip)),
    [textClips],
  );
  const allOcrClips = useMemo(
    () => textClips.filter((clip) => isOcrClip(clip)),
    [textClips],
  );

  const collectionCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    const countClip = (clip: AnyClip) => {
      if (clip.collection_id) counts[clip.collection_id] = (counts[clip.collection_id] || 0) + 1;
    };
    regularTextClips.forEach(countClip);
    imageClips.forEach(countClip);
    return counts;
  }, [regularTextClips, imageClips]);

  // Liste des applications sources les plus fréquentes pour les filtres rapides.
  const sourceApps = useMemo(() => {
    const freq = new Map<string, number>();
    const add = (app?: string) => {
      const name = app?.trim();
      if (!name) return;
      freq.set(name, (freq.get(name) ?? 0) + 1);
    };
    textClips.forEach((c) => add(c.source_app));
    imageClips.forEach((c) => add(c.source_app));
    return Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name]) => name);
  }, [textClips, imageClips]);

  // Lorsque `in:all` est actif, on cherche dans TOUTES les collections (silo complet).
  const baseText = useMemo(() => {
    if (parsedSearch.allCollections) return regularTextClips;
    return activeCollectionId
      ? regularTextClips.filter((clip) => clip.collection_id === activeCollectionId)
      : regularTextClips.filter((clip) => !clip.collection_id);
  }, [regularTextClips, activeCollectionId, parsedSearch.allCollections]);

  // Mémoïsé indépendamment de `search` pour éviter de re-tester regex + new URL() à chaque frappe.
  const allLinks = useMemo(
    () => regularTextClips.filter((clip) => isLinkOrPath(clip.text)),
    [regularTextClips],
  );

  const baseLinks = useMemo(() => {
    if (parsedSearch.allCollections) return allLinks;
    return activeCollectionId
      ? allLinks.filter((clip) => clip.collection_id === activeCollectionId)
      : allLinks.filter((clip) => !clip.collection_id);
  }, [allLinks, activeCollectionId, parsedSearch.allCollections]);

  const baseImages = useMemo(() => {
    if (parsedSearch.allCollections) return imageClips;
    return activeCollectionId
      ? imageClips.filter((clip) => clip.collection_id === activeCollectionId)
      : imageClips.filter((clip) => !clip.collection_id);
  }, [imageClips, activeCollectionId, parsedSearch.allCollections]);

  const filteredText = useMemo(
    () => pinnedFirst(filterByParsed(baseText, parsedSearch, queryEmpty)) as TextClip[],
    [baseText, parsedSearch, queryEmpty],
  );
  const filteredImages = useMemo(
    () => pinnedFirst(filterByParsed(baseImages, parsedSearch, queryEmpty)) as ImageClip[],
    [baseImages, parsedSearch, queryEmpty],
  );
  const filteredLinks = useMemo(
    () => pinnedFirst(filterByParsed(baseLinks, parsedSearch, queryEmpty)) as TextClip[],
    [baseLinks, parsedSearch, queryEmpty],
  );
  const filteredOcr = useMemo(
    () => pinnedFirst(filterByParsed(allOcrClips, parsedSearch, queryEmpty)) as TextClip[],
    [allOcrClips, parsedSearch, queryEmpty],
  );

  // Compteurs globaux inter-onglets quand une recherche/filtre est actif
  const crossTabCounts = useMemo(() => {
    if (queryEmpty) {
      return {
        text: regularTextClips.length,
        links: allLinks.length,
        images: imageClips.length,
        ocr: allOcrClips.length,
      };
    }
    return {
      text: filterByParsed(parsedSearch.allCollections ? regularTextClips : baseText, parsedSearch, false).length,
      links: filterByParsed(parsedSearch.allCollections ? allLinks : baseLinks, parsedSearch, false).length,
      images: filterByParsed(parsedSearch.allCollections ? imageClips : baseImages, parsedSearch, false).length,
      ocr: filterByParsed(allOcrClips, parsedSearch, false).length,
    };
  }, [
    queryEmpty,
    regularTextClips,
    allLinks,
    imageClips,
    allOcrClips,
    baseText,
    baseLinks,
    baseImages,
    parsedSearch,
  ]);

  const activeCollectionName = useMemo(
    () => activeCollections.find((collection) => collection.id === activeCollectionId)?.name ?? null,
    [activeCollections, activeCollectionId],
  );
  const statusCount = useMemo(() => {
    if (activeTab === "images") return filteredImages.length;
    if (activeTab === "links") return filteredLinks.length;
    if (activeTab === "ocr") return filteredOcr.length;
    return filteredText.length;
  }, [activeTab, filteredImages.length, filteredLinks.length, filteredOcr.length, filteredText.length]);

  return {
    activeSilo,
    activeCollections,
    collectionCounts,
    filteredText,
    filteredImages,
    filteredLinks,
    filteredOcr,
    activeCollectionName,
    statusCount,
    parsedSearch,
    sourceApps,
    crossTabCounts,
  };
}

function pinnedFirst<T extends { pinned: boolean }>(clips: T[]): T[] {
  const pinned: T[] = [];
  const rest: T[] = [];
  for (const clip of clips) {
    if (clip.pinned) pinned.push(clip);
    else rest.push(clip);
  }
  return [...pinned, ...rest];
}

function filterByParsed(
  clips: AnyClip[],
  parsed: ParsedSearchQuery,
  empty: boolean,
): AnyClip[] {
  if (empty) return clips;
  return clips.filter((clip) => matchesClipQuery(clip, parsed));
}
