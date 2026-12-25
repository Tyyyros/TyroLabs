import { convertFileSrc, invoke } from "@tauri-apps/api/core";

const VALID_HASH_RE = /^[A-Za-z0-9_-]+$/;
const MAX_CACHE_ENTRIES = 1000;
const imageAssetCache = new Map<string, Promise<string>>();
let imagesDirPromise: Promise<string> | null = null;

function getImagesDir(): Promise<string> {
  if (!imagesDirPromise) {
    imagesDirPromise = invoke<string>("get_images_dir").catch((error) => {
      imagesDirPromise = null;
      throw error;
    });
  }
  return imagesDirPromise;
}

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
    .then((dir) => {
      const sep = dir.endsWith("\\") || dir.endsWith("/") ? "" : dir.includes("\\") ? "\\" : "/";
      return convertFileSrc(`${dir}${sep}${hash}.png`);
    })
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
