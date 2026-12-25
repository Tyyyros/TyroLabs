import { convertFileSrc, invoke } from "@tauri-apps/api/core";

const VALID_HASH_RE = /^[A-Za-z0-9_-]+$/;
const MAX_CACHE_ENTRIES = 1000;
const imageAssetCache = new Map<string, Promise<string>>();
const imageThumbCache = new Map<string, Promise<string>>();
let imagesDirPromise: Promise<string> | null = null;
let thumbsDirPromise: Promise<string> | null = null;

function joinPath(dir: string, filename: string): string {
  const sep = dir.endsWith("\\") || dir.endsWith("/") ? "" : dir.includes("\\") ? "\\" : "/";
  return `${dir}${sep}${filename}`;
}

function getImagesDir(): Promise<string> {
  if (!imagesDirPromise) {
    imagesDirPromise = invoke<string>("get_images_dir").catch((error) => {
      imagesDirPromise = null;
      throw error;
    });
  }
  return imagesDirPromise;
}

function getThumbsDir(): Promise<string> {
  if (!thumbsDirPromise) {
    thumbsDirPromise = invoke<string>("get_thumbs_dir").catch((error) => {
      thumbsDirPromise = null;
      throw error;
    });
  }
  return thumbsDirPromise;
}

/** Résout l'URL `asset://` de la miniature JPEG légère (`images/thumbs/<hash>.jpg`, ~15 Ko). */
export function resolveImageThumb(hash: string): Promise<string> {
  const cached = imageThumbCache.get(hash);
  if (cached) return cached;

  if (!VALID_HASH_RE.test(hash)) {
    return Promise.reject(new Error("invalid image hash"));
  }

  if (imageThumbCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = imageThumbCache.keys().next().value;
    if (oldest !== undefined) imageThumbCache.delete(oldest);
  }

  const request = getThumbsDir()
    .then((dir) => convertFileSrc(joinPath(dir, `${hash}.jpg`)))
    .catch((error) => {
      imageThumbCache.delete(hash);
      throw error;
    });

  imageThumbCache.set(hash, request);
  return request;
}

/** Résout l'URL `asset://` du PNG pleine résolution (`images/<hash>.png`). */
export function resolveImageAsset(hash: string): Promise<string> {
  const cached = imageAssetCache.get(hash);
  if (cached) return cached;

  if (!VALID_HASH_RE.test(hash)) {
    return Promise.reject(new Error("invalid image hash"));
  }

  if (imageAssetCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = imageAssetCache.keys().next().value;
    if (oldest !== undefined) imageAssetCache.delete(oldest);
  }

  const request = getImagesDir()
    .then((dir) => convertFileSrc(joinPath(dir, `${hash}.png`)))
    .catch(() =>
      invoke<string>("get_image_path", { hash }).then((filePath) => convertFileSrc(filePath)),
    )
    .catch((error) => {
      imageAssetCache.delete(hash);
      throw error;
    });

  imageAssetCache.set(hash, request);
  return request;
}
