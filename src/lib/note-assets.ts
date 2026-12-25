import { convertFileSrc, invoke } from "@tauri-apps/api/core";

const MAX_CACHE_ENTRIES = 500;
const noteAssetCache = new Map<string, Promise<string>>();
let notesAssetsDirPromise: Promise<string> | null = null;

function getNotesAssetsDir(): Promise<string> {
  if (!notesAssetsDirPromise) {
    notesAssetsDirPromise = invoke<string>("get_notes_assets_dir").catch((err) => {
      notesAssetsDirPromise = null;
      throw err;
    });
  }
  return notesAssetsDirPromise;
}

function joinPath(dir: string, filename: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  return dir.endsWith(sep) ? `${dir}${filename}` : `${dir}${sep}${filename}`;
}

function key(hash: string, ext: string) {
  return `${hash}.${ext}`;
}

/** Retourne une URL `asset://` résolue en O(1) grâce au cache du dossier `notes_assets/`. */
export function resolveNoteAsset(hash: string, ext: string): Promise<string> {
  const k = key(hash, ext);
  const cached = noteAssetCache.get(k);
  if (cached) return cached;

  if (noteAssetCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = noteAssetCache.keys().next().value;
    if (oldest !== undefined) noteAssetCache.delete(oldest);
  }

  const request = getNotesAssetsDir()
    .then((dir) => convertFileSrc(joinPath(dir, `${hash}.${ext}`)))
    .catch(() =>
      invoke<string>("get_note_asset_path", { hash, ext }).then((filePath) =>
        convertFileSrc(filePath),
      ),
    )
    .catch((error) => {
      noteAssetCache.delete(k);
      throw error;
    });

  noteAssetCache.set(k, request);
  return request;
}

/** Persiste des bytes image dans `notes_assets/` (validés côté Rust) et renvoie `(hash, ext, url)`. */
export async function saveNoteAsset(
  bytes: Uint8Array,
  ext: string,
): Promise<{ hash: string; ext: string; url: string }> {
  const result = await invoke<{ hash: string; ext: string }>("save_note_asset_cmd", {
    bytes: Array.from(bytes),
    ext,
  });
  const url = await resolveNoteAsset(result.hash, result.ext);
  return { ...result, url };
}
