import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ImageClip } from "../types";
import type { CopyOrigin } from "../lib/flask-fx";

const IMAGE_EXT_RE = /\.(png|jpe?g|jfif|gif|webp|bmp|tiff?)$/i;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 256;
const MAX_HTTP_CANDIDATES = 5;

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

function isLocalOrPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h === "::1" || h === "[::1]") {
    return true;
  }
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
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
  if (dataUrl.length > MAX_BASE64_CHARS) return null;
  const match = dataUrl.match(/^data:image\/[a-zA-Z0-9.+-]+(?:;[a-zA-Z0-9=_-]+)*;base64,(.+)$/s);
  if (!match) return null;
  try {
    const cleaned = match[1].replace(/\s+/g, "");
    if (cleaned.length > MAX_BASE64_CHARS) return null;
    const bin = atob(cleaned);
    if (bin.length === 0 || bin.length > MAX_IMAGE_BYTES) return null;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Extrait toutes les sources d'image candidates d'un drop navigateur
 * (Google Images `imgres?imgurl=...`, `<img src="...">`, `data:image/...`, URL directe).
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
      if (cleaned.length <= MAX_BASE64_CHARS) dataSet.add(cleaned);
      return;
    }
    if (!cleaned.startsWith("http://") && !cleaned.startsWith("https://")) return;

    try {
      const parsed = new URL(cleaned);
      const imgurl = parsed.searchParams.get("imgurl");
      if (imgurl && (imgurl.startsWith("http://") || imgurl.startsWith("https://"))) {
        const inner = new URL(imgurl);
        if (!isLocalOrPrivateHost(inner.hostname)) {
          const existing = Array.from(httpSet);
          httpSet.clear();
          httpSet.add(inner.href);
          for (const u of existing) httpSet.add(u);
        }
        return;
      }
      if (parsed.pathname.includes("/imgres") || isLocalOrPrivateHost(parsed.hostname)) return;
    } catch {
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
    const altMatch = html.match(/<img[^>]*\balt\s*=\s*["']([^"']{2,60})["']/i);
    if (altMatch?.[1]) {
      altName = unescapeHtmlEntities(altMatch[1]).trim();
    }

    const hrefRegex = /\bhref\s*=\s*["']([^"']+)["']/gi;
    let hrefMatch: RegExpExecArray | null;
    while ((hrefMatch = hrefRegex.exec(html)) !== null) {
      if (hrefMatch[1].includes("imgurl=")) {
        pushCandidateUrl(hrefMatch[1], true);
      }
    }

    const imgSrcRegex = /<img[^>]*\b(?:src|data-src)\s*=\s*["']([^"']+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = imgSrcRegex.exec(html)) !== null) {
      pushCandidateUrl(m[1]);
    }
  }

  const plain = dt.getData("text/plain") || "";
  if (plain) {
    const trimmed = plain.trim();
    if (
      trimmed.startsWith("http://") ||
      trimmed.startsWith("https://") ||
      trimmed.startsWith("data:image/")
    ) {
      pushCandidateUrl(trimmed);
    }
  }

  return {
    httpUrls: Array.from(httpSet).slice(0, MAX_HTTP_CANDIDATES),
    dataUrls: Array.from(dataSet).slice(0, 3),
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

  // Drop HTML5 unifié (fichiers Explorateur + images glissées depuis Chrome/Edge/Google Images).
  // `dragDropEnabled: false` dans tauri.conf.json laisse WebView2 gérer les deux cas.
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

      const dt = e.dataTransfer;
      const origin: CopyOrigin = { x: e.clientX, y: e.clientY };

      // Cas A : Fichiers image directement dans dataTransfer.files
      const imageFiles = Array.from(dt.files || []).filter(
        (f) =>
          f.size > 0 &&
          f.size <= MAX_IMAGE_BYTES &&
          (f.type.startsWith("image/") || isImagePath(f.name)),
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
