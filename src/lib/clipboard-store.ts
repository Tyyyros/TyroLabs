import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import type {
  AnyClip,
  ClipboardSettings,
  CollectionSilo,
  ImageClip,
  ItemType,
  TextClip,
  Collection,
} from "../types";
import { isImageClip } from "../types";
import { getLinkInfo, isSafeExternalUrl } from "./clips";

const DEFAULT_CLIPBOARD_SETTINGS: ClipboardSettings = {
  capture_enabled: true,
  max_history: 500,
  track_source_app: true,
};

function isTextualItemType(itemType: ItemType): itemType is Exclude<ItemType, "image"> {
  return itemType !== "image";
}

/** Copie du texte dans le presse-papiers OS sans déclencher de doublon dans l'historique. */
export async function copyTextSilently(text: string): Promise<void> {
  await invoke("suppress_next", { text }).catch(() => {});
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }
}

function liftToHead<T extends { id: number }>(items: T[], id: number): T[] {
  const item = items.find((clip) => clip.id === id);
  return item ? [item, ...items.filter((clip) => clip.id !== id)] : items;
}

export function useClipboardStore() {
  const [textClips, setTextClips] = useState<TextClip[]>([]);
  const [imageClips, setImageClips] = useState<ImageClip[]>([]);
  const [textCollections, setTextCollections] = useState<Collection[]>([]);
  const [imageCollections, setImageCollections] = useState<Collection[]>([]);
  const [linkCollections, setLinkCollections] = useState<Collection[]>([]);
  const [clipboardSettings, setClipboardSettings] = useState<ClipboardSettings>(
    DEFAULT_CLIPBOARD_SETTINGS,
  );
  const settingsSaveSeq = useRef(0);

  // Refs synchrones pour garder `copyAndPromoteClip` référentiellement stable
  // et éviter d'invalider `React.memo` sur chaque nouvel élément copié.
  const textClipsRef = useRef<TextClip[]>(textClips);
  const imageClipsRef = useRef<ImageClip[]>(imageClips);
  textClipsRef.current = textClips;
  imageClipsRef.current = imageClips;

  useEffect(() => {
    let cancelled = false;

    invoke<AnyClip[]>("get_history")
      .then((history) => {
        if (cancelled) return;
        setTextClips(history.filter((clip): clip is TextClip => !isImageClip(clip)));
        setImageClips(history.filter(isImageClip));
      })
      .catch((e) => console.error("[get_history] failed:", e));

    invoke<ClipboardSettings>("get_clipboard_settings")
      .then((settings) => {
        if (!cancelled) setClipboardSettings(settings);
      })
      .catch((e) => console.error("[get_clipboard_settings] failed:", e));

    const setters: Record<CollectionSilo, (items: Collection[]) => void> = {
      text: setTextCollections,
      image: setImageCollections,
      link: setLinkCollections,
    };
    (Object.keys(setters) as CollectionSilo[]).forEach((silo) => {
      invoke<Collection[]>("get_collections", { silo })
        .then((items) => {
          if (!cancelled) setters[silo](items);
        })
        .catch((e) => console.error(`[get_collections:${silo}] failed:`, e));
    });

    let unlisten: (() => void) | undefined;
    let unlistenUpdated: (() => void) | undefined;
    let unlistenLinks: (() => void) | undefined;
    listen<AnyClip>("clipboard://new-item", (event) => {
      if (cancelled) return;
      const payload = event.payload;
      if (isImageClip(payload)) {
        setImageClips((prev) => [payload, ...prev.filter((clip) => clip.id !== payload.id)]);
        return;
      }

      setTextClips((prev) => {
        if (prev.some((clip) => clip.id === payload.id)) return prev;
        return [payload, ...prev];
      });
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    listen<AnyClip>("clipboard://clip-updated", (event) => {
      if (cancelled) return;
      const payload = event.payload;
      if (isImageClip(payload)) {
        setImageClips((prev) => prev.map((clip) => (clip.id === payload.id ? payload : clip)));
      } else {
        setTextClips((prev) => prev.map((clip) => (clip.id === payload.id ? payload : clip)));
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlistenUpdated = fn;
      }
    });

    listen<void>("clipboard://links-changed", () => {
      if (cancelled) return;
      invoke<AnyClip[]>("get_history")
        .then((history) => {
          if (cancelled) return;
          setTextClips(history.filter((clip): clip is TextClip => !isImageClip(clip)));
          setImageClips(history.filter(isImageClip));
        })
        .catch(() => {});
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlistenLinks = fn;
      }
    });

    return () => {
      cancelled = true;
      unlisten?.();
      unlistenUpdated?.();
      unlistenLinks?.();
    };
  }, []);

  const findClip = useCallback((id: number, itemType: ItemType): AnyClip | null => {
    return isTextualItemType(itemType)
      ? textClipsRef.current.find((clip) => clip.id === id) ?? null
      : imageClipsRef.current.find((clip) => clip.id === id) ?? null;
  }, []);

  const copyClip = useCallback(async (item: AnyClip) => {
    if (isImageClip(item)) {
      await invoke("copy_image_to_clipboard", { hash: item.hash });
    } else {
      await copyTextSilently(item.text);
    }
  }, []);

  const copyPlainText = useCallback(async (text: string) => {
    await copyTextSilently(text);
  }, []);

  const copyMergedClips = useCallback(
    async (items: AnyClip[], itemType: ItemType) => {
      if (items.length === 0) return false;

      if (itemType === "image") {
        const imageItems = items.filter(isImageClip);
        if (imageItems.length === 0) return false;
        if (imageItems.length === 1) {
          await copyClip(imageItems[0]);
        } else {
          await invoke("copy_images_to_clipboard", {
            hashes: imageItems.map((img) => img.hash),
          });
        }
        return true;
      }

      const text = items
        .filter((item): item is TextClip => !isImageClip(item))
        .map((item) => item.text)
        .join("\n");
      if (!text.trim()) return false;

      await copyTextSilently(text);
      await invoke("add_manual_clip", { text });
      return true;
    },
    [copyClip],
  );

  const copyAndPromoteClip = useCallback(
    async (id: number, itemType: ItemType): Promise<boolean> => {
      const clip = findClip(id, itemType);
      if (!clip) return false;

      await copyClip(clip);

      if (isTextualItemType(itemType)) {
        setTextClips((prev) => liftToHead(prev, id));
        invoke("reorder_clip", { id }).catch(console.error);
      } else {
        setImageClips((prev) => liftToHead(prev, id));
        invoke("reorder_clip", { id }).catch(console.error);
      }

      return true;
    },
    [copyClip, findClip],
  );

  const togglePinned = useCallback(async (id: number, itemType: ItemType) => {
    try {
      await invoke("toggle_pinned", { id });
    } catch (error) {
      console.error("[toggle_pinned] failed:", error);
      return;
    }

    const toggle = <T extends { id: number; pinned: boolean }>(items: T[]) =>
      items.map((clip) => (clip.id === id ? { ...clip, pinned: !clip.pinned } : clip));

    if (isTextualItemType(itemType)) {
      setTextClips((prev) => toggle(prev));
      return;
    }

    setImageClips((prev) => toggle(prev));
  }, []);

  const deleteClips = useCallback(async (ids: number[], itemType: ItemType) => {
    await invoke("delete_clips", { ids });
    const idSet = new Set(ids);
    if (isTextualItemType(itemType)) {
      setTextClips((prev) => prev.filter((clip) => !idSet.has(clip.id)));
    } else {
      setImageClips((prev) => prev.filter((clip) => !idSet.has(clip.id)));
    }
  }, []);

  const openClip = useCallback((item: AnyClip, itemType: ItemType) => {
    if (itemType === "link") {
      const value = isImageClip(item) ? item.hash : item.text;
      const info = getLinkInfo(value);
      if (info.kind === "filePath") {
        invoke("reveal_in_explorer", { path: info.openTarget }).catch(console.error);
      } else if (isSafeExternalUrl(info.openTarget)) {
        invoke("open_file_or_url", { path: info.openTarget }).catch(console.error);
      }
      return;
    }

    if (itemType === "image" && isImageClip(item)) {
      invoke("open_in_paint", { hash: item.hash }).catch(console.error);
    }
  }, []);

  const updateTextClip = useCallback(
    async (id: number, text: string, itemType: ItemType, copyAfter = false) => {
      await invoke("update_clip", { id, text });
      if (isTextualItemType(itemType)) {
        setTextClips((prev) => prev.map((clip) => (clip.id === id ? { ...clip, text } : clip)));
      } else {
        setImageClips((prev) => prev.map((clip) => (clip.id === id ? { ...clip, text } : clip)));
      }

      if (copyAfter && isTextualItemType(itemType)) {
        await copyTextSilently(text);
      }
    },
    [],
  );

  const updateClipboardSettings = useCallback(async (settings: ClipboardSettings) => {
    const seq = settingsSaveSeq.current + 1;
    settingsSaveSeq.current = seq;
    const saved = await invoke<ClipboardSettings>("update_clipboard_settings", { settings });
    if (settingsSaveSeq.current !== seq) return saved;
    setClipboardSettings(saved);
    const history = await invoke<AnyClip[]>("get_history");
    if (settingsSaveSeq.current !== seq) return saved;
    setTextClips(history.filter((clip): clip is TextClip => !isImageClip(clip)));
    setImageClips(history.filter(isImageClip));
    return saved;
  }, []);

  const setterFor = useCallback(
    (silo: CollectionSilo): Dispatch<SetStateAction<Collection[]>> => {
      switch (silo) {
        case "text":
          return setTextCollections;
        case "image":
          return setImageCollections;
        case "link":
          return setLinkCollections;
      }
    },
    [],
  );

  const createCollection = useCallback(
    async (silo: CollectionSilo, name: string, icon: string, color: string) => {
      const collection = await invoke<Collection>("create_collection", {
        silo,
        name,
        icon,
        color,
      });
      setterFor(silo)((prev) => [...prev, collection]);
      return collection;
    },
    [setterFor],
  );

  const updateCollection = useCallback(
    async (silo: CollectionSilo, id: string, name: string, icon: string, color: string) => {
      await invoke("update_collection", { silo, id, name, icon, color });
      setterFor(silo)((prev) =>
        prev.map((g) => (g.id === id ? { ...g, name, icon, color } : g)),
      );
    },
    [setterFor],
  );

  const deleteCollection = useCallback(
    async (silo: CollectionSilo, id: string) => {
      await invoke("delete_collection", { silo, id });
      setterFor(silo)((prev) => prev.filter((g) => g.id !== id));
      setTextClips((prev) =>
        prev.map((c) => (c.collection_id === id ? { ...c, collection_id: null, sort_order: 0 } : c)),
      );
      setImageClips((prev) =>
        prev.map((c) => (c.collection_id === id ? { ...c, collection_id: null, sort_order: 0 } : c)),
      );
    },
    [setterFor],
  );

  const setClipsCollection = useCallback(
    async (clipIds: number[], collectionId: string, silo: CollectionSilo) => {
      await invoke("set_clips_collection", { clipIds, collectionId, silo });
      const idSet = new Set(clipIds);
      const update = <T extends { id: number; collection_id?: string | null; sort_order?: number }>(
        prev: T[],
      ) =>
        prev.map((clip) =>
          idSet.has(clip.id) ? { ...clip, collection_id: collectionId, sort_order: 0 } : clip,
        );
      if (silo === "image") {
        setImageClips(update);
      } else {
        setTextClips(update);
      }
    },
    [],
  );

  const reloadAll = useCallback(async () => {
    try {
      const [history, settings, textCols, imageCols, linkCols] = await Promise.all([
        invoke<AnyClip[]>("get_history"),
        invoke<ClipboardSettings>("get_clipboard_settings"),
        invoke<Collection[]>("get_collections", { silo: "text" }),
        invoke<Collection[]>("get_collections", { silo: "image" }),
        invoke<Collection[]>("get_collections", { silo: "link" }),
      ]);
      setTextClips(history.filter((clip): clip is TextClip => !isImageClip(clip)));
      setImageClips(history.filter(isImageClip));
      setClipboardSettings(settings);
      setTextCollections(textCols);
      setImageCollections(imageCols);
      setLinkCollections(linkCols);
    } catch (e) {
      console.error("[reloadAll] failed:", e);
    }
  }, []);

  return {
    textClips,
    imageClips,
    clipboardSettings,
    textCollections,
    imageCollections,
    linkCollections,
    copyPlainText,
    copyMergedClips,
    copyAndPromoteClip,
    togglePinned,
    deleteClips,
    openClip,
    updateTextClip,
    updateClipboardSettings,
    createCollection,
    updateCollection,
    deleteCollection,
    setClipsCollection,
    reloadAll,
  };
}
