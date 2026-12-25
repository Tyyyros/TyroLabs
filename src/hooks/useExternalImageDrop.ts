import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { ImageClip } from "../types";
import type { CopyOrigin } from "../lib/flask-fx";

const IMAGE_EXT_RE = /\.(png|jpe?g|jfif|gif|webp|bmp|tiff?|ico|avif)$/i;

let internalDragOutActive = false;
let internalDragOutEndedAt = 0;

/**
 * Marque qu'un drag-out natif OS depuis TyroLabs est en cours (ou vient tout
 * juste de finir) afin de ne pas ré-afficher l'overlay de drop externe.
 */
export function setInternalNativeDragActive(active: boolean) {
  internalDragOutActive = active;
  if (!active) {
    internalDragOutEndedAt = Date.now();
  }
}

function isSuppressingExternalDrop(): boolean {
  return internalDragOutActive || Date.now() - internalDragOutEndedAt < 600;
}

function isImagePath(p: string): boolean {
  return IMAGE_EXT_RE.test(p.trim());
}

function unescapeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function decodeDataUrl(dataUrl: string): Uint8Array | null {
  const match = dataUrl.match(/^data:image\/[a-zA-Z0-9.+-]+(?:;[a-zA-Z0-9=_-]+)*;base64,(.+)$/s);
  if (!match) return null;
  try {
    const bin = atob(match[1].replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.length > 0 ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Extrait toutes les sources d'image candidates d'un drop navigateur
 * (notamment Google Images : `imgres?imgurl=...`, `<img src="...">`, `data:image/...`, URL directe).
 */
function extractWebImageSources(dt: DataTransfer): {
  httpUrls: string[];
  dataUrls: string[];
  altName: string | null;
} {
  const httpSet = new Set<string>();
  const dataSet = new Set<string>();
  let altName: string | null = null;

  const pushCandidateUrl = (raw: string, priorityFront = false) => {
    const cleaned = unescapeHtmlEntities(raw.trim());
    if (!cleaned) return;
    if (cleaned.startsWith("data:image/")) {
      dataSet.add(cleaned);
      return;
    }
    if (!cleaned.startsWith("http://") && !cleaned.startsWith("https://")) return;

    // Cas Google Images : https://www.google.com/imgres?imgurl=https%3A%2F%2F...
    try {
      const parsed = new URL(cleaned);
      const imgurl = parsed.searchParams.get("imgurl");
      if (imgurl && (imgurl.startsWith("http://") || imgurl.startsWith("https://"))) {
        // Prioritaire : image source haute résolution.
        const existing = Array.from(httpSet);
        httpSet.clear();
        httpSet.add(imgurl);
        for (const u of existing) httpSet.add(u);
        return;
      }
      // Ne pas tenter de télécharger la page HTML /imgres elle-même.
      if (parsed.pathname.includes("/imgres")) return;
    } catch {
      // URL malformée ignorée
      return;
    }

    if (priorityFront) {
      const existing = Array.from(httpSet);
      httpSet.clear();
      httpSet.add(cleaned);
      for (const u of existing) httpSet.add(u);
    } else {
      httpSet.add(cleaned);
    }
  };

  const uriList = dt.getData("text/uri-list") || "";
  for (const line of uriList.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    pushCandidateUrl(trimmed);
  }

  const html = dt.getData("text/html") || "";
  if (html) {
    // Extraire un éventuel attribut alt comme nom lisible de l'image.
    const altMatch = html.match(/<img[^>]*\balt\s*=\s*["']([^"']{2,60})["']/i);
    if (altMatch?.[1]) {
      altName = unescapeHtmlEntities(altMatch[1]).trim();
    }

    // Extraire les <a href="...imgres?imgurl=..."> éventuels.
    const hrefRegex = /\bhref\s*=\s*["']([^"']+)["']/gi;
    let hrefMatch: RegExpExecArray | null;
    while ((hrefMatch = hrefRegex.exec(html)) !== null) {
      if (hrefMatch[1].includes("imgurl=")) {
        pushCandidateUrl(hrefMatch[1], true);
      }
    }

    // Extraire les <img src="..."> et data-src="...".
    const imgSrcRegex = /<img[^>]*\b(?:src|data-src)\s*=\s*["']([^"']+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = imgSrcRegex.exec(html)) !== null) {
      pushCandidateUrl(m[1]);
    }
  }

  const plain = dt.getData("text/plain") || "";
  if (plain) {
    const trimmed = plain.trim();
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("data:image/")) {
      pushCandidateUrl(trimmed);
    }
  }

  return {
    httpUrls: Array.from(httpSet),
    dataUrls: Array.from(dataSet),
    altName,
  };
}

function isLikelyExternalDrag(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types || []);
  return (
    types.includes("Files") ||
    types.includes("text/uri-list") ||
    types.includes("text/html")
  );
}

interface Options {
  targetCollectionId: string | null;
  onImported: (count: number, origin?: CopyOrigin | null) => void;
  onError: () => void;
}

export function useExternalImageDrop({
  targetCollectionId,
  onImported,
  onError,
}: Options) {
  const [isDraggingExternal, setIsDraggingExternal] = useState(false);
  const [importing, setImporting] = useState(false);

  const collectionRef = useRef(targetCollectionId);
  const onImportedRef = useRef(onImported);
  const onErrorRef = useRef(onError);
  const lastNativeDropRef = useRef(0);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    collectionRef.current = targetCollectionId;
  }, [targetCollectionId]);
  useEffect(() => {
    onImportedRef.current = onImported;
  }, [onImported]);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  // 1) Drop natif Tauri (fichiers glissés depuis l'Explorateur Windows)
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    const win = getCurrentWindow();

    win
      .onDragDropEvent(async (event) => {
        if (isSuppressingExternalDrop()) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          const paths = "paths" in payload ? payload.paths : [];
          if (paths.length === 0 || paths.some(isImagePath)) {
            setIsDraggingExternal(true);
          }
          return;
        }
        if (payload.type === "leave") {
          setIsDraggingExternal(false);
          return;
        }
        if (payload.type === "drop") {
          setIsDraggingExternal(false);
          const imagePaths = payload.paths.filter(isImagePath);
          if (imagePaths.length === 0) return;

          lastNativeDropRef.current = Date.now();
          setImporting(true);
          try {
            const clips = await invoke<ImageClip[]>("import_image_from_paths", {
              paths: imagePaths,
              collectionId: collectionRef.current,
            });
            const origin = payload.position
              ? { x: payload.position.x, y: payload.position.y }
              : null;
            onImportedRef.current(clips.length, origin);
          } catch (err) {
            console.error("[import_image_from_paths] failed:", err);
            onErrorRef.current();
          } finally {
            setImporting(false);
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch((e) => console.error("[onDragDropEvent] subscribe failed:", e));

    return () => {
      unlisten?.();
    };
  }, []);

  // 2) Drop HTML5 (images glissées depuis Chrome / Edge / Google Images / autres web apps)
  useEffect(() => {
    const insideNoteEditor = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest(".tyrolabs-rte-content"));

    const onDragEnter = (e: DragEvent) => {
      if (isSuppressingExternalDrop() || insideNoteEditor(e.target)) return;
      if (!isLikelyExternalDrag(e.dataTransfer)) return;
      dragDepthRef.current += 1;
      setIsDraggingExternal(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (isSuppressingExternalDrop() || insideNoteEditor(e.target)) return;
      if (!isLikelyExternalDrag(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      setIsDraggingExternal(true);
    };

    const onDragLeave = (e: DragEvent) => {
      if (insideNoteEditor(e.target)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingExternal(false);
      }
    };

    const onDrop = async (e: DragEvent) => {
      dragDepthRef.current = 0;
      setIsDraggingExternal(false);

      if (isSuppressingExternalDrop() || insideNoteEditor(e.target)) return;
      if (!e.dataTransfer) return;

      // Évite le double traitement si Tauri onDragDropEvent vient déjà de gérer des fichiers locaux.
      if (Date.now() - lastNativeDropRef.current < 350) return;

      const dt = e.dataTransfer;
      const origin: CopyOrigin = { x: e.clientX, y: e.clientY };

      // Cas A : Fichiers image directement dans dataTransfer.files
      const imageFiles = Array.from(dt.files || []).filter(
        (f) => f.type.startsWith("image/") || isImagePath(f.name),
      );
      if (imageFiles.length > 0) {
        e.preventDefault();
        setImporting(true);
        try {
          let count = 0;
          for (const file of imageFiles) {
            const buf = await file.arrayBuffer();
            const stem = file.name.replace(/\.[^.]+$/, "");
            await invoke<ImageClip>("import_image_from_bytes", {
              bytes: Array.from(new Uint8Array(buf)),
              name: stem || null,
              collectionId: collectionRef.current,
            });
            count += 1;
          }
          onImportedRef.current(count, origin);
        } catch (err) {
          console.error("[import_image_from_bytes] failed:", err);
          onErrorRef.current();
        } finally {
          setImporting(false);
        }
        return;
      }

      // Cas B : Image web glissée depuis un navigateur (Google Images, Chrome, Edge…)
      const { httpUrls, dataUrls, altName } = extractWebImageSources(dt);
      if (httpUrls.length === 0 && dataUrls.length === 0) return;

      e.preventDefault();
      setImporting(true);
      try {
        // 1. Tenter d'abord les URLs HTTP/HTTPS (ex. image haute-res imgurl, puis src fallback)
        if (httpUrls.length > 0) {
          try {
            await invoke<ImageClip>("import_image_from_url", {
              urls: httpUrls,
              name: altName,
              collectionId: collectionRef.current,
            });
            onImportedRef.current(1, origin);
            return;
          } catch (urlErr) {
            if (dataUrls.length === 0) throw urlErr;
          }
        }

        // 2. Fallback sur data:image/...;base64,... (très fréquent sur les vignettes Google Images)
        for (const dataUrl of dataUrls) {
          const bytes = decodeDataUrl(dataUrl);
          if (!bytes) continue;
          await invoke<ImageClip>("import_image_from_bytes", {
            bytes: Array.from(bytes),
            name: altName,
            collectionId: collectionRef.current,
          });
          onImportedRef.current(1, origin);
          return;
        }

        onErrorRef.current();
      } catch (err) {
        console.error("[import_image_from_url] failed:", err);
        onErrorRef.current();
      } finally {
        setImporting(false);
      }
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  return { isDraggingExternal, importing };
}
