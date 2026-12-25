use arboard::Clipboard;
use std::collections::HashSet;
use std::io::Read;
use std::path::PathBuf;
use std::time::Duration;
use tauri::Emitter;
use tauri::{AppHandle, Manager};

use crate::error::{ToolError, ToolResult};
use crate::models::{now_date_time, Clip, ClipboardSettings, Collection};
use crate::tools::clipboard::state::{ClipboardState, SuppressState};
use crate::tools::clipboard::storage::{
    delete_image_file, hash_image_bytes, save_collections, save_history, save_rgba_fast_png,
    save_settings, truncate_history, CollectionSilo,
};
use crate::tools::clipboard::watcher::rgb_to_hue;

/// Helper : prend le verrou du silo demandé sur l'état clipboard.
fn silo_lock<'a>(
    state: &'a tauri::State<'_, ClipboardState>,
    silo: CollectionSilo,
) -> std::sync::MutexGuard<'a, Vec<Collection>> {
    match silo {
        CollectionSilo::Text => state.text_collections.lock().unwrap(),
        CollectionSilo::Image => state.image_collections.lock().unwrap(),
        CollectionSilo::Link => state.link_collections.lock().unwrap(),
    }
}

fn parse_silo(s: &str) -> ToolResult<CollectionSilo> {
    CollectionSilo::from_str(s)
        .ok_or_else(|| ToolError::InvalidInput(format!("silo inconnu : {s}")))
}

fn resolve_image_path(app: &AppHandle, hash: &str) -> ToolResult<PathBuf> {
    if hash.is_empty()
        || !hash
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
    {
        return Err(ToolError::InvalidInput("hash d'image invalide".into()));
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| ToolError::Message(e.to_string()))?;
    let file_path = app_data.join("images").join(format!("{hash}.png"));
    if file_path.exists() {
        Ok(file_path)
    } else {
        Err(ToolError::NotFound(
            "image introuvable dans le dossier local".into(),
        ))
    }
}

#[tauri::command]
pub fn suppress_next(state: tauri::State<'_, SuppressState>, text: String) {
    let mut guard = state.0.lock().unwrap();
    guard.text = Some(text);
}

#[tauri::command]
pub fn reorder_clip(
    app: AppHandle,
    state: tauri::State<'_, ClipboardState>,
    id: u64,
) -> ToolResult<()> {
    let snapshot = {
        let mut history = state.clips.lock().unwrap();
        if let Some(pos) = history.iter().position(|c| c.id == id) {
            let clip = history.remove(pos);
            history.insert(0, clip);
            history.clone()
        } else {
            return Err(ToolError::NotFound(format!("clip {id} introuvable")));
        }
    };
    // Persistance JSON hors du thread IPC pour une copie instantanée.
    tauri::async_runtime::spawn_blocking(move || {
        save_history(&app, &snapshot);
    });
    Ok(())
}

#[tauri::command]
pub fn get_history(state: tauri::State<'_, ClipboardState>) -> Vec<Clip> {
    state.clips.lock().unwrap().clone()
}

#[tauri::command]
pub fn get_clipboard_settings(state: tauri::State<'_, ClipboardState>) -> ClipboardSettings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
pub fn update_clipboard_settings(
    app: AppHandle,
    state: tauri::State<'_, ClipboardState>,
    settings: ClipboardSettings,
) -> ClipboardSettings {
    let settings = settings.normalized();

    {
        let mut guard = state.settings.lock().unwrap();
        *guard = settings.clone();
    }
    save_settings(&app, &settings);

    let mut history = state.clips.lock().unwrap();
    let removed = truncate_history(&mut history, settings.max_history);
    for hash in removed {
        delete_image_file(&app, &hash);
    }
    save_history(&app, &history);

    settings
}

#[tauri::command]
pub fn toggle_pinned(
    app: AppHandle,
    state: tauri::State<'_, ClipboardState>,
    id: u64,
) -> ToolResult<()> {
    let mut history = state.clips.lock().unwrap();
    if let Some(clip) = history.iter_mut().find(|c| c.id == id) {
        clip.pinned = !clip.pinned;
        save_history(&app, &history);
        Ok(())
    } else {
        Err(ToolError::NotFound(format!("clip {id} introuvable")))
    }
}

#[tauri::command]
pub fn delete_clips(app: AppHandle, state: tauri::State<'_, ClipboardState>, ids: Vec<u64>) {
    let ids: HashSet<u64> = ids.into_iter().collect();
    let mut removed_hashes = Vec::new();
    let mut history = state.clips.lock().unwrap();
    history.retain(|clip| {
        if ids.contains(&clip.id) {
            if let Some(hash) = &clip.hash {
                removed_hashes.push(hash.clone());
            }
            return false;
        }
        true
    });
    for hash in removed_hashes {
        delete_image_file(&app, &hash);
    }
    save_history(&app, &history);
}

#[tauri::command]
pub fn update_clip(app: AppHandle, state: tauri::State<'_, ClipboardState>, id: u64, text: String) {
    let mut history = state.clips.lock().unwrap();
    if let Some(clip) = history.iter_mut().find(|c| c.id == id) {
        clip.text = text;
    }
    save_history(&app, &history);
}

#[tauri::command]
pub fn add_manual_clip(app: AppHandle, state: tauri::State<'_, ClipboardState>, text: String) {
    if text.trim().is_empty() {
        return;
    }

    let mut history = state.clips.lock().unwrap();
    let max_history = state.settings.lock().unwrap().max_history;
    let (date, time) = now_date_time();
    let id = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    let clip = Clip {
        id,
        text: text.clone(),
        date,
        time,
        clip_type: "text".to_string(),
        pinned: false,
        hash: None,
        dims: None,
        hue: None,
        collection_id: None,
        sort_order: 0,
        source_app: None,
    };

    history.insert(0, clip.clone());
    let removed = truncate_history(&mut history, max_history);
    for hash in removed {
        delete_image_file(&app, &hash);
    }
    save_history(&app, &history);

    let _ = app.emit("clipboard://new-item", &clip);
}

/// Returns the absolute filesystem path for an image hash.
/// Used by the frontend to build an `asset://` URI via `convertFileSrc`.
#[tauri::command]
pub fn get_image_path(app: AppHandle, hash: String) -> ToolResult<String> {
    let file_path = resolve_image_path(&app, &hash)?;
    Ok(file_path.to_string_lossy().into_owned())
}

/// Returns the local images directory once so the frontend can resolve
/// thumbnails in O(1) without one IPC round-trip per image.
#[tauri::command]
pub fn get_images_dir(app: AppHandle) -> ToolResult<String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| ToolError::Message(e.to_string()))?;
    let dir = app_data.join("images");
    let _ = std::fs::create_dir_all(&dir);
    Ok(dir.to_string_lossy().into_owned())
}

/// Copies the actual image bitmap to the system clipboard (async + retries to avoid
/// Windows OpenClipboard contention with the watcher or WebView2).
#[tauri::command]
pub async fn copy_image_to_clipboard(
    app: AppHandle,
    suppress: tauri::State<'_, SuppressState>,
    hash: String,
) -> ToolResult<()> {
    let file_path = resolve_image_path(&app, &hash)?;
    let suppress_arc = std::sync::Arc::clone(&suppress.0);

    tauri::async_runtime::spawn_blocking(move || -> ToolResult<()> {
        let raw_file_bytes = std::fs::read(&file_path)?;
        let img = image::ImageReader::new(std::io::Cursor::new(&raw_file_bytes))
            .with_guessed_format()
            .map_err(|e| ToolError::Message(format!("image format: {e}")))?
            .decode()
            .map_err(|e| ToolError::Message(format!("image decode: {e}")))?;
        let rgba = img.to_rgba8();
        let (w, h) = (rgba.width() as usize, rgba.height() as usize);
        if w == 0 || h == 0 {
            return Err(ToolError::InvalidInput("image vide".into()));
        }
        let bytes = rgba.into_raw();

        #[cfg(not(windows))]
        {
            let clipboard_hash = hash_image_bytes(&bytes);
            let mut guard = suppress_arc.lock().expect("suppress lock poisoned");
            guard.image_hash = Some(clipboard_hash);
        }

        // Coordination avec le watcher + retries contre OpenClipboard occupé sur Windows.
        let _io_guard = crate::tools::clipboard::clipboard_io_lock()
            .lock()
            .expect("clipboard io lock poisoned");

        let mut last_err: Option<String> = None;
        for attempt in 0..8 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(35));
            }
            match Clipboard::new() {
                Ok(mut cb) => {
                    let img_data = arboard::ImageData {
                        width: w,
                        height: h,
                        bytes: std::borrow::Cow::Borrowed(&bytes),
                    };
                    match cb.set_image(img_data) {
                        Ok(()) => {
                            #[cfg(windows)]
                            {
                                let seq =
                                    crate::tools::clipboard::win_files::clipboard_sequence_number();
                                if seq != 0 {
                                    suppress_arc
                                        .lock()
                                        .expect("suppress lock poisoned")
                                        .clipboard_seq = Some(seq);
                                }
                            }
                            return Ok(());
                        }
                        Err(e) => last_err = Some(e.to_string()),
                    }
                }
                Err(e) => last_err = Some(e.to_string()),
            }
        }

        // Fallback natif Win32 PNG si arboard a échoué malgré les retries.
        #[cfg(windows)]
        {
            let mut png_buf = Vec::new();
            if img
                .write_to(&mut std::io::Cursor::new(&mut png_buf), image::ImageFormat::Png)
                .is_ok()
            {
                for attempt in 0..4 {
                    if attempt > 0 {
                        std::thread::sleep(Duration::from_millis(35));
                    }
                    if crate::tools::clipboard::win_files::write_clipboard_png_fallback(&png_buf)
                        .is_ok()
                    {
                        let seq = crate::tools::clipboard::win_files::clipboard_sequence_number();
                        if seq != 0 {
                            suppress_arc
                                .lock()
                                .expect("suppress lock poisoned")
                                .clipboard_seq = Some(seq);
                        }
                        return Ok(());
                    }
                }
            }
        }

        suppress_arc.lock().expect("suppress lock poisoned").image_hash = None;
        Err(ToolError::Message(
            last_err.unwrap_or_else(|| "échec copie image".into()),
        ))
    })
    .await
    .map_err(|e| ToolError::Message(format!("join error: {e}")))?
}

/// Copie plusieurs images en une fois dans le presse-papiers OS via `CF_HDROP`
/// (identique à un Ctrl+C de plusieurs fichiers dans l'Explorateur Windows).
/// S'il n'y a qu'une seule image, délègue à `copy_image_to_clipboard` (bitmap).
#[tauri::command]
pub async fn copy_images_to_clipboard(
    app: AppHandle,
    suppress: tauri::State<'_, SuppressState>,
    hashes: Vec<String>,
) -> ToolResult<()> {
    let mut seen = HashSet::new();
    let unique_hashes: Vec<String> = hashes
        .into_iter()
        .filter(|h| !h.is_empty() && seen.insert(h.clone()))
        .collect();

    if unique_hashes.is_empty() {
        return Err(ToolError::InvalidInput("aucune image sélectionnée".into()));
    }
    if unique_hashes.len() == 1 {
        return copy_image_to_clipboard(app, suppress, unique_hashes[0].clone()).await;
    }

    let mut resolved: Vec<(String, PathBuf)> = Vec::with_capacity(unique_hashes.len());
    for hash in unique_hashes {
        if let Ok(path) = resolve_image_path(&app, &hash) {
            #[cfg(windows)]
            let path = crate::tools::clipboard::win_files::normalize_hdrop_path(&path);
            resolved.push((hash, path));
        }
    }
    if resolved.is_empty() {
        return Err(ToolError::NotFound(
            "aucun fichier image trouvé sur le disque".into(),
        ));
    }
    if resolved.len() == 1 {
        return copy_image_to_clipboard(app, suppress, resolved[0].0.clone()).await;
    }
    let paths: Vec<PathBuf> = resolved.into_iter().map(|(_, p)| p).collect();

    #[cfg(windows)]
    {
        let suppress_arc = std::sync::Arc::clone(&suppress.0);
        tauri::async_runtime::spawn_blocking(move || -> ToolResult<()> {
            {
                let mut guard = suppress_arc.lock().expect("suppress lock poisoned");
                guard.hdrop_paths = Some(paths.clone());
            }

            let _io_guard = crate::tools::clipboard::clipboard_io_lock()
                .lock()
                .expect("clipboard io lock poisoned");

            let mut last_err: Option<String> = None;
            for attempt in 0..8 {
                if attempt > 0 {
                    std::thread::sleep(Duration::from_millis(35));
                }
                match crate::tools::clipboard::win_files::write_clipboard_image_files(&paths) {
                    Ok(()) => {
                        let seq = crate::tools::clipboard::win_files::clipboard_sequence_number();
                        if seq != 0 {
                            suppress_arc
                                .lock()
                                .expect("suppress lock poisoned")
                                .clipboard_seq = Some(seq);
                        }
                        return Ok(());
                    }
                    Err(e) => last_err = Some(e),
                }
            }

            suppress_arc.lock().expect("suppress lock poisoned").hdrop_paths = None;
            Err(ToolError::Message(
                last_err.unwrap_or_else(|| "échec copie multi-images".into()),
            ))
        })
        .await
        .map_err(|e| ToolError::Message(format!("join error: {e}")))?
    }

    #[cfg(not(windows))]
    {
        copy_image_to_clipboard(app, suppress, unique_hashes[0].clone()).await
    }
}

// ──── External Image Import (Drag & Drop from Browser / Explorer) ────

const MAX_IMPORT_IMAGE_BYTES: u64 = 25 * 1024 * 1024; // 25 MB safety cap

fn insert_imported_image(
    app: &AppHandle,
    state: &ClipboardState,
    raw_bytes: &[u8],
    name: Option<String>,
    collection_id: Option<String>,
) -> ToolResult<Clip> {
    if raw_bytes.is_empty() {
        return Err(ToolError::InvalidInput("image vide".into()));
    }
    let dyn_img = image::load_from_memory(raw_bytes)
        .map_err(|e| ToolError::Message(format!("format d'image non reconnu: {e}")))?;
    let rgba = dyn_img.to_rgba8();
    let w = rgba.width();
    let h = rgba.height();
    if w == 0 || h == 0 {
        return Err(ToolError::InvalidInput("dimensions d'image invalides".into()));
    }
    let rgba_bytes = rgba.as_raw();
    let img_hash = hash_image_bytes(rgba_bytes);
    let dims = format!("{w}x{h}");

    let center_idx = ((h / 2) * w + (w / 2)) as usize * 4;
    let mut hue: u32 = 220;
    if center_idx + 2 < rgba_bytes.len() {
        hue = rgb_to_hue(
            rgba_bytes[center_idx] as f32,
            rgba_bytes[center_idx + 1] as f32,
            rgba_bytes[center_idx + 2] as f32,
        ) as u32;
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| ToolError::Message(e.to_string()))?;
    let img_dir = app_data.join("images");
    std::fs::create_dir_all(&img_dir)?;
    let file_path = img_dir.join(format!("{img_hash}.png"));
    if !file_path.exists() {
        save_rgba_fast_png(&file_path, w, h, rgba_bytes)
            .map_err(|e| ToolError::Message(format!("sauvegarde image: {e}")))?;
    }

    // Valider que la collection cible existe dans le silo image (sinon None).
    let valid_collection = collection_id.filter(|cid| {
        !cid.is_empty()
            && state
                .image_collections
                .lock()
                .expect("image_collections lock poisoned")
                .iter()
                .any(|c| &c.id == cid)
    });

    let clean_name = name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_default();

    let (date, time) = now_date_time();
    let id = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    let clip = Clip {
        id,
        text: clean_name,
        date,
        time,
        clip_type: "image".to_string(),
        pinned: false,
        hash: Some(img_hash.clone()),
        dims: Some(dims),
        hue: Some(hue),
        collection_id: valid_collection.clone(),
        sort_order: 0,
        source_app: None,
    };

    let max_history = state
        .settings
        .lock()
        .expect("clipboard settings lock poisoned")
        .max_history;

    let mut history = state.clips.lock().expect("clips lock poisoned");
    // Si l'image exacte existe déjà dans la même collection, on la remonte en tête.
    if let Some(pos) = history
        .iter()
        .position(|c| c.hash.as_deref() == Some(&img_hash) && c.collection_id == valid_collection)
    {
        let existing = history.remove(pos);
        history.insert(0, existing.clone());
        save_history(app, &history);
        drop(history);
        let _ = app.emit("clipboard://new-item", &existing);
        return Ok(existing);
    }

    history.insert(0, clip.clone());
    let removed = truncate_history(&mut history, max_history);
    for h in removed {
        delete_image_file(app, &h);
    }
    save_history(app, &history);
    drop(history);

    let _ = app.emit("clipboard://new-item", &clip);
    Ok(clip)
}

#[tauri::command]
pub async fn import_image_from_bytes(
    app: AppHandle,
    bytes: Vec<u8>,
    name: Option<String>,
    collection_id: Option<String>,
) -> ToolResult<Clip> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ClipboardState>();
        insert_imported_image(&app, &state, &bytes, name, collection_id)
    })
    .await
    .map_err(|e| ToolError::Message(format!("join error: {e}")))?
}

#[tauri::command]
pub async fn import_image_from_url(
    app: AppHandle,
    urls: Vec<String>,
    name: Option<String>,
    collection_id: Option<String>,
) -> ToolResult<Clip> {
    if urls.is_empty() {
        return Err(ToolError::InvalidInput("aucune URL fournie".into()));
    }

    tauri::async_runtime::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(12))
            .build();

        let mut last_err = String::from("aucune image téléchargeable");
        for raw_url in urls {
            let url = raw_url.trim();
            if !url.starts_with("http://") && !url.starts_with("https://") {
                continue;
            }
            let resp = match agent
                .get(url)
                .set(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                )
                .set(
                    "Accept",
                    "image/webp,image/png,image/jpeg,image/gif,image/bmp,image/*;q=0.8,*/*;q=0.5",
                )
                .call()
            {
                Ok(r) => r,
                Err(e) => {
                    last_err = format!("HTTP: {e}");
                    continue;
                }
            };

            let mut buf = Vec::new();
            if let Err(e) = resp
                .into_reader()
                .take(MAX_IMPORT_IMAGE_BYTES)
                .read_to_end(&mut buf)
            {
                last_err = format!("read: {e}");
                continue;
            }

            let derived_name = name.clone().or_else(|| {
                let without_query = url.split('?').next().unwrap_or(url);
                let seg = without_query.rsplit('/').next().unwrap_or("");
                let stem = seg.split('.').next().unwrap_or("").trim();
                if !stem.is_empty() && stem.len() <= 48 && !stem.eq_ignore_ascii_case("images") {
                    Some(stem.to_string())
                } else {
                    None
                }
            });

            let state = app.state::<ClipboardState>();
            match insert_imported_image(&app, &state, &buf, derived_name, collection_id.clone()) {
                Ok(clip) => return Ok(clip),
                Err(e) => {
                    last_err = e.to_string();
                }
            }
        }

        Err(ToolError::Message(last_err))
    })
    .await
    .map_err(|e| ToolError::Message(format!("join error: {e}")))?
}

#[tauri::command]
pub async fn import_image_from_paths(
    app: AppHandle,
    paths: Vec<String>,
    collection_id: Option<String>,
) -> ToolResult<Vec<Clip>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ClipboardState>();
        let mut imported = Vec::new();
        for p in paths {
            let path = PathBuf::from(&p);
            let Ok(bytes) = std::fs::read(&path) else {
                continue;
            };
            let name = path
                .file_stem()
                .and_then(|s| s.to_str())
                .map(|s| s.to_string());
            if let Ok(clip) = insert_imported_image(&app, &state, &bytes, name, collection_id.clone()) {
                imported.push(clip);
            }
        }
        if imported.is_empty() {
            return Err(ToolError::InvalidInput("aucun fichier image valide".into()));
        }
        Ok(imported)
    })
    .await
    .map_err(|e| ToolError::Message(format!("join error: {e}")))?
}

// ──── Collections (silo-bound) ───────────────────────────────────────
//
// Chaque commande prend un paramètre `silo` ("text" | "image" | "link").
// Une opération sur un silo n'a aucun effet, même invisible, sur les autres.

#[tauri::command]
pub fn get_collections(
    state: tauri::State<'_, ClipboardState>,
    silo: String,
) -> ToolResult<Vec<Collection>> {
    let silo = parse_silo(&silo)?;
    Ok(silo_lock(&state, silo).clone())
}

#[tauri::command]
pub fn create_collection(
    app: AppHandle,
    state: tauri::State<'_, ClipboardState>,
    silo: String,
    name: String,
    icon: String,
    color: String,
) -> ToolResult<Collection> {
    let silo = parse_silo(&silo)?;
    let collection = Collection::new(name, icon, color);
    let mut collections = silo_lock(&state, silo);
    collections.push(collection.clone());
    save_collections(&app, silo, &collections);
    Ok(collection)
}

#[tauri::command]
pub fn update_collection(
    app: AppHandle,
    state: tauri::State<'_, ClipboardState>,
    silo: String,
    id: String,
    name: String,
    icon: String,
    color: String,
) -> ToolResult<()> {
    let silo = parse_silo(&silo)?;
    let mut collections = silo_lock(&state, silo);
    if let Some(c) = collections.iter_mut().find(|c| c.id == id) {
        c.name = name;
        c.icon = icon;
        c.color = color;
    }
    save_collections(&app, silo, &collections);
    Ok(())
}

#[tauri::command]
pub fn delete_collection(
    app: AppHandle,
    state: tauri::State<'_, ClipboardState>,
    silo: String,
    id: String,
) -> ToolResult<()> {
    let silo = parse_silo(&silo)?;

    // 1. Retirer la collection du silo demandé uniquement.
    {
        let mut collections = silo_lock(&state, silo);
        collections.retain(|c| c.id != id);
        save_collections(&app, silo, &collections);
    }

    // 2. Dégrouper les clips qui pointaient vers cette collection.
    //    `collection_id` est unique tous silos confondus (timestamp-based),
    //    donc cibler par id est suffisant et n'affecte aucun clip d'un autre silo.
    let mut history = state.clips.lock().expect("clips lock poisoned");
    for clip in history.iter_mut() {
        if clip.collection_id.as_deref() == Some(&id) {
            clip.collection_id = None;
            clip.sort_order = 0;
        }
    }
    save_history(&app, &history);
    Ok(())
}

#[tauri::command]
pub fn set_clips_collection(
    app: AppHandle,
    state: tauri::State<'_, ClipboardState>,
    clip_ids: Vec<u64>,
    collection_id: String,
    silo: String,
) -> ToolResult<()> {
    let silo = parse_silo(&silo)?;
    if !silo_lock(&state, silo)
        .iter()
        .any(|c| c.id == collection_id)
    {
        return Err(ToolError::NotFound("collection introuvable".into()));
    }

    let mut history = state.clips.lock().unwrap();
    for cid in &clip_ids {
        if let Some(clip) = history.iter().find(|c| c.id == *cid) {
            let clip_is_image = clip.clip_type == "image";
            let target_is_image = silo == CollectionSilo::Image;
            if target_is_image != clip_is_image {
                return Err(ToolError::InvalidInput(
                    "type de clip incompatible avec la collection".into(),
                ));
            }
        }
    }

    for cid in clip_ids {
        if let Some(clip) = history.iter_mut().find(|c| c.id == cid) {
            clip.collection_id = Some(collection_id.clone());
            clip.sort_order = 0;
        }
    }
    save_history(&app, &history);
    Ok(())
}

/// Exécute Windows OCR directement sur une image déjà stockée dans l'historique.
#[tauri::command]
pub async fn ocr_image_clip(app: AppHandle, hash: String) -> ToolResult<String> {
    let file_path = resolve_image_path(&app, &hash)?;
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<String> {
        let bytes = std::fs::read(&file_path)?;
        let img = image::ImageReader::new(std::io::Cursor::new(&bytes))
            .with_guessed_format()
            .map_err(|e| ToolError::Message(format!("image format: {e}")))?
            .decode()
            .map_err(|e| ToolError::Message(format!("image decode: {e}")))?;
        let rgba = img.to_rgba8();
        crate::tools::capture::commands::run_winrt_ocr(rgba)
    })
    .await
    .map_err(|e| ToolError::Message(format!("ocr join: {e}")))?
}

/// Copie des bytes PNG (issus de l'éditeur d'images intégré) directement dans
/// le presse-papiers OS sans déclencher de doublon dans le watcher.
#[tauri::command]
pub async fn copy_png_bytes_to_clipboard(
    suppress: tauri::State<'_, SuppressState>,
    png_bytes: Vec<u8>,
) -> ToolResult<()> {
    if png_bytes.is_empty() {
        return Err(ToolError::InvalidInput("image vide".into()));
    }
    let suppress_arc = std::sync::Arc::clone(&suppress.0);
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<()> {
        let img = image::ImageReader::new(std::io::Cursor::new(&png_bytes))
            .with_guessed_format()
            .map_err(|e| ToolError::Message(format!("image format: {e}")))?
            .decode()
            .map_err(|e| ToolError::Message(format!("image decode: {e}")))?;
        let rgba = img.to_rgba8();
        let (w, h) = (rgba.width() as usize, rgba.height() as usize);
        if w == 0 || h == 0 {
            return Err(ToolError::InvalidInput("image vide".into()));
        }
        let raw = rgba.into_raw();

        let _io_guard = crate::tools::clipboard::clipboard_io_lock()
            .lock()
            .expect("clipboard io lock poisoned");

        let mut last_err: Option<String> = None;
        for attempt in 0..6 {
            match Clipboard::new().and_then(|mut cb| {
                cb.set_image(arboard::ImageData {
                    width: w,
                    height: h,
                    bytes: std::borrow::Cow::Borrowed(&raw),
                })
            }) {
                Ok(()) => {
                    #[cfg(windows)]
                    {
                        let seq = crate::tools::clipboard::win_files::clipboard_sequence_number();
                        if seq != 0 {
                            suppress_arc.lock().expect("suppress lock poisoned").clipboard_seq =
                                Some(seq);
                        }
                    }
                    return Ok(());
                }
                Err(e) => {
                    last_err = Some(e.to_string());
                    if attempt < 5 {
                        std::thread::sleep(Duration::from_millis(35));
                    }
                }
            }
        }

        #[cfg(windows)]
        {
            if crate::tools::clipboard::win_files::write_clipboard_png_fallback(&png_bytes).is_ok()
            {
                let seq = crate::tools::clipboard::win_files::clipboard_sequence_number();
                if seq != 0 {
                    suppress_arc.lock().expect("suppress lock poisoned").clipboard_seq = Some(seq);
                }
                return Ok(());
            }
        }

        Err(ToolError::Message(
            last_err.unwrap_or_else(|| "clipboard copy failed".into()),
        ))
    })
    .await
    .map_err(|e| ToolError::Message(format!("copy join: {e}")))?
}

/// Enregistre une image éditée depuis la visionneuse/éditeur intégré :
/// - `mode == "replace"` : remplace l'image du clip existant et nettoie l'ancien fichier si orphelin
/// - `mode == "copy"` : crée un nouveau clip dans la même collection
#[tauri::command]
pub async fn save_edited_image(
    app: AppHandle,
    clip_id: u64,
    png_bytes: Vec<u8>,
    mode: String,
) -> ToolResult<Clip> {
    if png_bytes.is_empty() {
        return Err(ToolError::InvalidInput("image vide".into()));
    }

    tauri::async_runtime::spawn_blocking(move || -> ToolResult<Clip> {
        let img = image::ImageReader::new(std::io::Cursor::new(&png_bytes))
            .with_guessed_format()
            .map_err(|e| ToolError::Message(format!("image format: {e}")))?
            .decode()
            .map_err(|e| ToolError::Message(format!("image decode: {e}")))?;
        let rgba = img.to_rgba8();
        let (w, h) = (rgba.width(), rgba.height());
        if w == 0 || h == 0 {
            return Err(ToolError::InvalidInput("image vide".into()));
        }
        let rgba_bytes = rgba.as_raw();
        let new_hash = hash_image_bytes(rgba_bytes);
        let dims = format!("{w}x{h}");

        let center_idx = ((h / 2) * w + (w / 2)) as usize * 4;
        let mut hue: u32 = 220;
        if center_idx + 2 < rgba_bytes.len() {
            hue = rgb_to_hue(
                rgba_bytes[center_idx] as f32,
                rgba_bytes[center_idx + 1] as f32,
                rgba_bytes[center_idx + 2] as f32,
            ) as u32;
        }

        let app_data = app
            .path()
            .app_data_dir()
            .map_err(|e| ToolError::Message(e.to_string()))?;
        let img_dir = app_data.join("images");
        std::fs::create_dir_all(&img_dir)?;
        let file_path = img_dir.join(format!("{new_hash}.png"));
        save_rgba_fast_png(&file_path, w, h, rgba_bytes)
            .map_err(|e| ToolError::Message(format!("sauvegarde image: {e}")))?;

        let state = app.state::<ClipboardState>();
        let mut history = state.clips.lock().expect("clips lock poisoned");

        if mode == "replace" {
            let Some(pos) = history.iter().position(|c| c.id == clip_id) else {
                return Err(ToolError::NotFound(format!("clip {clip_id} introuvable")));
            };
            let old_hash = history[pos].hash.clone();
            history[pos].hash = Some(new_hash.clone());
            history[pos].dims = Some(dims);
            history[pos].hue = Some(hue);
            let updated = history[pos].clone();

            if let Some(old_h) = old_hash {
                if old_h != new_hash {
                    let still_used = history
                        .iter()
                        .any(|c| c.hash.as_deref() == Some(old_h.as_str()));
                    if !still_used {
                        delete_image_file(&app, &old_h);
                    }
                }
            }
            save_history(&app, &history);
            let _ = app.emit("clipboard://clip-updated", &updated);
            return Ok(updated);
        }

        // Mode "copy" : nouveau clip dans la même collection
        let orig = history.iter().find(|c| c.id == clip_id).cloned();
        let collection_id = orig.as_ref().and_then(|c| c.collection_id.clone());
        let base_name = orig
            .as_ref()
            .map(|c| c.text.trim().to_string())
            .filter(|s| !s.is_empty())
            .map(|s| format!("{s} (edit)"))
            .unwrap_or_else(|| {
                chrono::Local::now()
                    .format("edit_%d%m%y_%H%M%S")
                    .to_string()
            });

        let (date, time) = now_date_time();
        let id = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;

        let new_clip = Clip {
            id,
            text: base_name,
            date,
            time,
            clip_type: "image".to_string(),
            pinned: false,
            hash: Some(new_hash),
            dims: Some(dims),
            hue: Some(hue),
            collection_id,
            sort_order: 0,
            source_app: Some("TyroLabs Editor".into()),
        };

        let max_history = state
            .settings
            .lock()
            .expect("clipboard settings lock poisoned")
            .max_history;
        history.insert(0, new_clip.clone());
        let removed = truncate_history(&mut history, max_history);
        for h in removed {
            delete_image_file(&app, &h);
        }
        save_history(&app, &history);
        drop(history);

        let _ = app.emit("clipboard://new-item", &new_clip);
        Ok(new_clip)
    })
    .await
    .map_err(|e| ToolError::Message(format!("save_edited_image join: {e}")))?
}

/// Lance un glisser-déposer natif OS (`CF_HDROP` via OLE `DoDragDrop` sur Windows)
/// pour une ou plusieurs images de l'historique. Permet de déposer directement
/// dans Discord, Twitter/X, Slack, l'Explorateur, Chrome, Notion, etc.
#[tauri::command]
pub fn start_native_image_drag(
    app: AppHandle,
    window: tauri::WebviewWindow,
    hashes: Vec<String>,
) -> ToolResult<()> {
    if hashes.is_empty() {
        return Err(ToolError::InvalidInput("aucune image à glisser".into()));
    }

    let mut paths: Vec<PathBuf> = Vec::with_capacity(hashes.len());
    for h in &hashes {
        let p = resolve_image_path(&app, h)?;
        #[cfg(windows)]
        let p = crate::tools::clipboard::win_files::normalize_hdrop_path(&p);
        paths.push(p);
    }

    // Crée une miniature légère pour l'aperçu OS du drag (max 96x96).
    let preview_path = paths[0].clone();
    let preview_icon = build_drag_preview_icon(&preview_path)
        .unwrap_or_else(|| drag::Image::File(preview_path));

    let item = drag::DragItem::Files(paths);
    let options = drag::Options {
        mode: drag::DragMode::Copy,
        ..Default::default()
    };

    drag::start_drag(&window, item, preview_icon, |_result, _cursor| {}, options)
        .map_err(|e| ToolError::Message(format!("native drag failed: {e}")))
}

fn build_drag_preview_icon(path: &PathBuf) -> Option<drag::Image> {
    let bytes = std::fs::read(path).ok()?;
    let img = image::ImageReader::new(std::io::Cursor::new(&bytes))
        .with_guessed_format()
        .ok()?
        .decode()
        .ok()?;
    let thumb = img.thumbnail(96, 96);
    let mut png_out = Vec::new();
    thumb
        .write_to(
            &mut std::io::Cursor::new(&mut png_out),
            image::ImageFormat::Png,
        )
        .ok()?;
    Some(drag::Image::Raw(png_out))
}

/// Identifiant du clip actuellement ciblé par la fenêtre dédiée `image-editor`.
pub struct EditorClipState(pub std::sync::atomic::AtomicU64);

impl Default for EditorClipState {
    fn default() -> Self {
        Self(std::sync::atomic::AtomicU64::new(0))
    }
}

#[tauri::command]
pub fn get_editor_clip_id(state: tauri::State<'_, EditorClipState>) -> u64 {
    state.0.load(std::sync::atomic::Ordering::SeqCst)
}

/// Ouvre (ou met au premier plan et charge un nouveau clip dans) la fenêtre
/// dédiée d'édition d'image (`image-editor`), indépendante et redimensionnable.
/// DOIT être `async` sur Windows pour ne pas deadlocker l'initialisation WebView2.
#[tauri::command]
pub async fn open_image_editor(
    app: AppHandle,
    editor_state: tauri::State<'_, EditorClipState>,
    clip_id: u64,
) -> ToolResult<()> {
    editor_state
        .0
        .store(clip_id, std::sync::atomic::Ordering::SeqCst);

    if let Some(win) = app.get_webview_window("image-editor") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = app.emit_to("image-editor", "editor://load-clip", clip_id);
        return Ok(());
    }

    let builder = tauri::WebviewWindowBuilder::new(
        &app,
        "image-editor",
        tauri::WebviewUrl::App("/editor".into()),
    )
    .title("TyroLabs — Éditeur d'image")
    .inner_size(980.0, 680.0)
    .min_inner_size(620.0, 440.0)
    .center()
    .decorations(false)
    .resizable(true)
    .always_on_top(false)
    .disable_drag_drop_handler()
    .visible(true);

    builder
        .build()
        .map_err(|e| ToolError::Message(format!("open_image_editor build: {e}")))?;

    Ok(())
}

/// Lit l'image actuellement présente dans le presse-papiers OS (CF_DIB, PNG/JPEG/WebP
/// custom ou fichier CF_HDROP) et renvoie ses bytes PNG pour collage dans l'éditeur.
#[tauri::command]
pub async fn read_clipboard_image_png() -> ToolResult<Vec<u8>> {
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<Vec<u8>> {
        let _io_guard = crate::tools::clipboard::clipboard_io_lock()
            .lock()
            .expect("clipboard io lock poisoned");

        // 1) Bitmap CF_DIB via arboard
        if let Ok(mut cb) = Clipboard::new() {
            if let Ok(img) = cb.get_image() {
                let w = img.width as u32;
                let h = img.height as u32;
                if let Some(rgba) = image::RgbaImage::from_raw(w, h, img.bytes.into_owned()) {
                    let mut out = Vec::new();
                    let encoder = image::codecs::png::PngEncoder::new_with_quality(
                        &mut out,
                        image::codecs::png::CompressionType::Fast,
                        image::codecs::png::FilterType::NoFilter,
                    );
                    image::ImageEncoder::write_image(
                        encoder,
                        rgba.as_raw(),
                        w,
                        h,
                        image::ExtendedColorType::Rgba8,
                    )
                    .map_err(|e| ToolError::Message(format!("png encode: {e}")))?;
                    return Ok(out);
                }
            }
        }

        // 2) Formats custom encodés (PNG, JPEG, WebP…)
        #[cfg(windows)]
        {
            if let Some(encoded) = crate::tools::clipboard::win_files::get_clipboard_image_bytes() {
                let dyn_img = image::load_from_memory(&encoded)
                    .map_err(|e| ToolError::Message(format!("decode clipboard image: {e}")))?;
                let mut out = Vec::new();
                dyn_img
                    .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
                    .map_err(|e| ToolError::Message(format!("png encode: {e}")))?;
                return Ok(out);
            }

            // 3) Fichier image copié (CF_HDROP)
            let files = crate::tools::clipboard::win_files::get_clipboard_image_files();
            if let Some(first) = files.into_iter().next() {
                if let Ok(raw) = std::fs::read(&first) {
                    let dyn_img = image::load_from_memory(&raw)
                        .map_err(|e| ToolError::Message(format!("decode file image: {e}")))?;
                    let mut out = Vec::new();
                    dyn_img
                        .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
                        .map_err(|e| ToolError::Message(format!("png encode: {e}")))?;
                    return Ok(out);
                }
            }
        }

        Err(ToolError::NotFound(
            "aucune image dans le presse-papiers".into(),
        ))
    })
    .await
    .map_err(|e| ToolError::Message(format!("read_clipboard_image_png join: {e}")))?
}
