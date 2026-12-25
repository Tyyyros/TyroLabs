use arboard::Clipboard;
use std::collections::HashSet;
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, ToSocketAddrs};
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::Emitter;
use tauri::{AppHandle, Manager};

use crate::error::{ToolError, ToolResult};
use crate::models::{next_monotonic_id, now_date_time, Clip, ClipboardSettings, Collection};
use crate::tools::clipboard::state::{ClipboardState, SuppressState};
use crate::tools::clipboard::storage::{
    decode_image_limited, delete_image_file, delete_unreferenced_image_files, hash_image_bytes,
    is_valid_hash, save_collections, save_history, save_rgba_fast_png, save_settings,
    save_thumbnail_from_rgba, truncate_history, CollectionSilo, MAX_IMAGE_INPUT_BYTES,
};
use crate::tools::clipboard::watcher::rgb_to_hue;

const MAX_IMPORT_URLS: usize = 5;
const MAX_IMPORT_REDIRECTS: usize = 3;

static IMPORT_HTTP_AGENT: OnceLock<ureq::Agent> = OnceLock::new();

fn import_http_agent() -> &'static ureq::Agent {
    IMPORT_HTTP_AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(12))
            .redirects(0)
            .build()
    })
}

/// Helper : prend le verrou du silo demandé sur l'état clipboard.
fn silo_lock<'a>(
    state: &'a tauri::State<'_, ClipboardState>,
    silo: CollectionSilo,
) -> std::sync::MutexGuard<'a, Vec<Collection>> {
    match silo {
        CollectionSilo::Text => state
            .text_collections
            .lock()
            .unwrap_or_else(|e| e.into_inner()),
        CollectionSilo::Image => state
            .image_collections
            .lock()
            .unwrap_or_else(|e| e.into_inner()),
        CollectionSilo::Link => state
            .link_collections
            .lock()
            .unwrap_or_else(|e| e.into_inner()),
    }
}

fn parse_silo(s: &str) -> ToolResult<CollectionSilo> {
    CollectionSilo::from_str(s)
        .ok_or_else(|| ToolError::InvalidInput(format!("silo inconnu : {s}")))
}

pub(crate) fn resolve_image_path(app: &AppHandle, hash: &str) -> ToolResult<PathBuf> {
    if !is_valid_hash(hash) {
        return Err(ToolError::InvalidInput("hash d'image invalide".into()));
    }

    let app_data = app.path().app_data_dir()?;
    let images_dir = app_data.join("images");
    let file_path = images_dir.join(format!("{hash}.png"));
    if file_path.parent() == Some(images_dir.as_path()) && file_path.exists() {
        Ok(file_path)
    } else {
        Err(ToolError::NotFound(
            "image introuvable dans le dossier local".into(),
        ))
    }
}

fn compute_center_hue(rgba_bytes: &[u8], w: u32, h: u32) -> u32 {
    let center_idx = ((h as usize / 2).saturating_mul(w as usize) + (w as usize / 2))
        .saturating_mul(4);
    if center_idx + 2 < rgba_bytes.len() {
        rgb_to_hue(
            rgba_bytes[center_idx] as f32,
            rgba_bytes[center_idx + 1] as f32,
            rgba_bytes[center_idx + 2] as f32,
        ) as u32
    } else {
        220
    }
}

fn is_forbidden_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_forbidden_v4(v4),
        IpAddr::V6(v6) => is_forbidden_v6(v6),
    }
}

fn is_forbidden_v4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_unspecified()
        || ip.is_documentation()
        // CGNAT 100.64.0.0/10
        || (o[0] == 100 && (o[1] & 0b1100_0000) == 64)
        // This network 0.0.0.0/8
        || o[0] == 0
        // Benchmarking 198.18.0.0/15
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
        // Reserved 240.0.0.0/4
        || o[0] >= 240
}

fn is_forbidden_v6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_forbidden_v4(v4);
    }
    let segs = ip.segments();
    ip.is_loopback()
        || ip.is_multicast()
        || ip.is_unspecified()
        // Unique Local Address fc00::/7
        || (segs[0] & 0xfe00) == 0xfc00
        // Link-local fe80::/10
        || (segs[0] & 0xffc0) == 0xfe80
}

/// Valide qu'une URL pointe strictement vers un hôte public `http`/`https`
/// (anti-SSRF : bloque localhost, IP privées RFC1918, link-local, CGNAT, etc.).
fn validate_public_http_url(raw: &str) -> ToolResult<url::Url> {
    let parsed = url::Url::parse(raw.trim())
        .map_err(|_| ToolError::InvalidInput("URL d'image invalide".into()))?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err(ToolError::InvalidInput(
            "seules les URLs http/https sont autorisées".into(),
        ));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| ToolError::InvalidInput("hôte manquant".into()))?;
    let host_lower = host.to_ascii_lowercase();
    if host_lower == "localhost"
        || host_lower.ends_with(".localhost")
        || host_lower.ends_with(".local")
        || host_lower.ends_with(".internal")
    {
        return Err(ToolError::InvalidInput("hôte local refusé".into()));
    }
    let port = parsed.port_or_known_default().unwrap_or(443);
    let addrs: Vec<_> = (host, port)
        .to_socket_addrs()
        .map_err(|_| ToolError::InvalidInput("résolution DNS impossible".into()))?
        .collect();
    if addrs.is_empty() {
        return Err(ToolError::InvalidInput("aucune adresse résolue".into()));
    }
    for addr in addrs {
        if is_forbidden_ip(addr.ip()) {
            return Err(ToolError::InvalidInput(
                "adresse réseau privée ou locale refusée".into(),
            ));
        }
    }
    Ok(parsed)
}

#[tauri::command]
pub fn suppress_next(state: tauri::State<'_, SuppressState>, text: String) {
    let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
    guard.text = Some(text);
}

#[tauri::command]
pub fn reorder_clip(
    app: AppHandle,
    state: tauri::State<'_, ClipboardState>,
    id: u64,
) -> ToolResult<()> {
    let snapshot = {
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = history.iter().position(|c| c.id == id) {
            let clip = history.remove(pos);
            history.insert(0, clip);
            history.clone()
        } else {
            return Err(ToolError::NotFound(format!("clip {id} introuvable")));
        }
    };
    save_history(&app, &snapshot);
    Ok(())
}

#[tauri::command]
pub fn get_history(state: tauri::State<'_, ClipboardState>) -> Vec<Clip> {
    state
        .clips
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

/// Retourne un unique clip par ID (utilisé par `ImageEditorWindow` pour éviter
/// de transférer tout l'historique sur IPC).
#[tauri::command]
pub fn get_clip(state: tauri::State<'_, ClipboardState>, id: u64) -> ToolResult<Clip> {
    let history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
    history
        .iter()
        .find(|c| c.id == id)
        .cloned()
        .ok_or_else(|| ToolError::NotFound(format!("clip {id} introuvable")))
}

#[tauri::command]
pub fn get_clipboard_settings(state: tauri::State<'_, ClipboardState>) -> ClipboardSettings {
    state
        .settings
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

#[tauri::command]
pub fn update_clipboard_settings(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, ClipboardState>,
    settings: ClipboardSettings,
) -> ToolResult<ClipboardSettings> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    let settings = settings.normalized();

    {
        let mut guard = state.settings.lock().unwrap_or_else(|e| e.into_inner());
        *guard = settings.clone();
    }
    save_settings(&app, &settings);

    let (snapshot, removed) = {
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
        let removed = truncate_history(&mut history, settings.max_history);
        (history.clone(), removed)
    };
    delete_unreferenced_image_files(&app, &snapshot, removed);
    save_history(&app, &snapshot);

    Ok(settings)
}

#[tauri::command]
pub fn toggle_pinned(
    app: AppHandle,
    state: tauri::State<'_, ClipboardState>,
    id: u64,
) -> ToolResult<()> {
    let snapshot = {
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(clip) = history.iter_mut().find(|c| c.id == id) {
            clip.pinned = !clip.pinned;
            history.clone()
        } else {
            return Err(ToolError::NotFound(format!("clip {id} introuvable")));
        }
    };
    save_history(&app, &snapshot);
    Ok(())
}

#[tauri::command]
pub fn delete_clips(app: AppHandle, state: tauri::State<'_, ClipboardState>, ids: Vec<u64>) {
    let ids: HashSet<u64> = ids.into_iter().collect();
    let (snapshot, removed_hashes) = {
        let mut removed_hashes = Vec::new();
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
        history.retain(|clip| {
            if ids.contains(&clip.id) {
                if let Some(hash) = &clip.hash {
                    removed_hashes.push(hash.clone());
                }
                return false;
            }
            true
        });
        (history.clone(), removed_hashes)
    };
    delete_unreferenced_image_files(&app, &snapshot, removed_hashes);
    save_history(&app, &snapshot);
}

#[tauri::command]
pub fn update_clip(app: AppHandle, state: tauri::State<'_, ClipboardState>, id: u64, text: String) {
    let snapshot = {
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(clip) = history.iter_mut().find(|c| c.id == id) {
            clip.text = text;
        }
        history.clone()
    };
    save_history(&app, &snapshot);
}

#[tauri::command]
pub fn add_manual_clip(app: AppHandle, state: tauri::State<'_, ClipboardState>, text: String) {
    if text.trim().is_empty() {
        return;
    }

    let max_history = state
        .settings
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .max_history;
    let (date, time) = now_date_time();
    let id = next_monotonic_id();

    let clip = Clip {
        id,
        text,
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

    let (snapshot, removed) = {
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
        history.insert(0, clip.clone());
        let removed = truncate_history(&mut history, max_history);
        (history.clone(), removed)
    };
    delete_unreferenced_image_files(&app, &snapshot, removed);
    save_history(&app, &snapshot);

    let _ = app.emit("clipboard://new-item", &clip);
}

#[tauri::command]
pub fn get_image_path(app: AppHandle, hash: String) -> ToolResult<String> {
    let file_path = resolve_image_path(&app, &hash)?;
    Ok(file_path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn get_images_dir(app: AppHandle) -> ToolResult<String> {
    let app_data = app.path().app_data_dir()?;
    let dir = app_data.join("images");
    let _ = std::fs::create_dir_all(&dir);
    Ok(dir.to_string_lossy().into_owned())
}

/// Retourne le dossier des miniatures (`images/thumbs`) une seule fois pour
/// résolution O(1) côté grille d'images.
#[tauri::command]
pub fn get_thumbs_dir(app: AppHandle) -> ToolResult<String> {
    let app_data = app.path().app_data_dir()?;
    let dir = app_data.join("images").join("thumbs");
    let _ = std::fs::create_dir_all(&dir);
    Ok(dir.to_string_lossy().into_owned())
}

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
        let img = decode_image_limited(&raw_file_bytes)?;
        let rgba = img.to_rgba8();
        let (w, h) = (rgba.width() as usize, rgba.height() as usize);
        if w == 0 || h == 0 {
            return Err(ToolError::InvalidInput("image vide".into()));
        }
        let bytes = rgba.into_raw();

        #[cfg(not(windows))]
        {
            let clipboard_hash = hash_image_bytes(&bytes);
            let mut guard = suppress_arc.lock().unwrap_or_else(|e| e.into_inner());
            guard.image_hash = Some(clipboard_hash);
        }

        let _io_guard = crate::tools::clipboard::clipboard_io_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());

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
                                        .unwrap_or_else(|e| e.into_inner())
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

        // Fallback natif Win32 PNG : réutilise directement `raw_file_bytes` déjà PNG sur disque.
        #[cfg(windows)]
        {
            for attempt in 0..4 {
                if attempt > 0 {
                    std::thread::sleep(Duration::from_millis(35));
                }
                if crate::tools::clipboard::win_files::write_clipboard_png_fallback(&raw_file_bytes)
                    .is_ok()
                {
                    let seq = crate::tools::clipboard::win_files::clipboard_sequence_number();
                    if seq != 0 {
                        suppress_arc
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .clipboard_seq = Some(seq);
                    }
                    return Ok(());
                }
            }
        }

        #[cfg(not(windows))]
        {
            suppress_arc
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .image_hash = None;
        }
        Err(ToolError::Message(
            last_err.unwrap_or_else(|| "échec copie image".into()),
        ))
    })
    .await
    .map_err(|e| ToolError::Message(format!("join error: {e}")))?
}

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
                let mut guard = suppress_arc.lock().unwrap_or_else(|e| e.into_inner());
                guard.hdrop_paths = Some(paths.clone());
            }

            let _io_guard = crate::tools::clipboard::clipboard_io_lock()
                .lock()
                .unwrap_or_else(|e| e.into_inner());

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
                                .unwrap_or_else(|e| e.into_inner())
                                .clipboard_seq = Some(seq);
                        }
                        return Ok(());
                    }
                    Err(e) => last_err = Some(e),
                }
            }

            suppress_arc
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .hdrop_paths = None;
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

fn insert_imported_image(
    app: &AppHandle,
    state: &ClipboardState,
    raw_bytes: &[u8],
    name: Option<String>,
    collection_id: Option<String>,
) -> ToolResult<Clip> {
    let dyn_img = decode_image_limited(raw_bytes)?;
    let rgba = dyn_img.to_rgba8();
    let w = rgba.width();
    let h = rgba.height();
    if w == 0 || h == 0 {
        return Err(ToolError::InvalidInput("dimensions d'image invalides".into()));
    }
    let rgba_bytes = rgba.as_raw();
    let img_hash = hash_image_bytes(rgba_bytes);
    let dims = format!("{w}x{h}");
    let hue = compute_center_hue(rgba_bytes, w, h);

    let app_data = app.path().app_data_dir()?;
    let img_dir = app_data.join("images");
    std::fs::create_dir_all(&img_dir)?;
    let file_path = img_dir.join(format!("{img_hash}.png"));
    if !file_path.exists() {
        save_rgba_fast_png(&file_path, w, h, rgba_bytes)
            .map_err(|e| ToolError::Message(format!("sauvegarde image: {e}")))?;
    }
    let thumb_path = img_dir.join("thumbs").join(format!("{img_hash}.jpg"));
    if !thumb_path.exists() {
        let _ = save_thumbnail_from_rgba(&app_data, &img_hash, w, h, rgba_bytes);
    }

    let valid_collection = collection_id.filter(|cid| {
        !cid.is_empty()
            && state
                .image_collections
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .iter()
                .any(|c| &c.id == cid)
    });

    let clean_name = name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_default();

    let (date, time) = now_date_time();
    let id = next_monotonic_id();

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
        .unwrap_or_else(|e| e.into_inner())
        .max_history;

    let (existing_or_new, snapshot, removed) = {
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = history.iter().position(|c| {
            c.hash.as_deref() == Some(&img_hash) && c.collection_id == valid_collection
        }) {
            let existing = history.remove(pos);
            history.insert(0, existing.clone());
            (existing, history.clone(), Vec::new())
        } else {
            history.insert(0, clip.clone());
            let removed = truncate_history(&mut history, max_history);
            (clip, history.clone(), removed)
        }
    };

    delete_unreferenced_image_files(app, &snapshot, removed);
    save_history(app, &snapshot);

    let _ = app.emit("clipboard://new-item", &existing_or_new);
    Ok(existing_or_new)
}

#[tauri::command]
pub async fn import_image_from_bytes(
    app: AppHandle,
    bytes: Vec<u8>,
    name: Option<String>,
    collection_id: Option<String>,
) -> ToolResult<Clip> {
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_INPUT_BYTES {
        return Err(ToolError::InvalidInput(
            "taille d'image invalide (max 25 Mo)".into(),
        ));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ClipboardState>();
        insert_imported_image(&app, &state, &bytes, name, collection_id)
    })
    .await
    .map_err(|e| ToolError::Message(format!("join error: {e}")))?
}

fn fetch_public_image_bytes(initial_url: &str) -> ToolResult<(Vec<u8>, url::Url)> {
    let mut current = validate_public_http_url(initial_url)?;
    let agent = import_http_agent();

    for _hop in 0..=MAX_IMPORT_REDIRECTS {
        let resp = agent
            .get(current.as_str())
            .set(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            )
            .set(
                "Accept",
                "image/webp,image/png,image/jpeg,image/gif,image/bmp,image/*;q=0.8,*/*;q=0.5",
            )
            .call()
            .map_err(|e| ToolError::Message(format!("HTTP: {e}")))?;

        let status = resp.status();
        if (300..400).contains(&status) {
            let loc = resp
                .header("Location")
                .ok_or_else(|| ToolError::Message("redirection sans Location".into()))?;
            let next_url = current
                .join(loc)
                .map_err(|_| ToolError::InvalidInput("URL de redirection invalide".into()))?;
            current = validate_public_http_url(next_url.as_str())?;
            continue;
        }

        let mut buf = Vec::new();
        resp.into_reader()
            .take((MAX_IMAGE_INPUT_BYTES as u64) + 1)
            .read_to_end(&mut buf)?;
        if buf.len() > MAX_IMAGE_INPUT_BYTES {
            return Err(ToolError::InvalidInput(
                "image distante trop volumineuse (max 25 Mo)".into(),
            ));
        }
        return Ok((buf, current));
    }

    Err(ToolError::InvalidInput("trop de redirections HTTP".into()))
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
        let mut last_err = String::from("aucune image téléchargeable");
        for raw_url in urls.into_iter().take(MAX_IMPORT_URLS) {
            let (buf, final_url) = match fetch_public_image_bytes(&raw_url) {
                Ok(v) => v,
                Err(e) => {
                    last_err = e.to_string();
                    continue;
                }
            };

            let derived_name = name.clone().or_else(|| {
                let seg = final_url.path().rsplit('/').next().unwrap_or("");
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

// ──── Collections (silo-bound) ───────────────────────────────────────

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
    let snapshot = {
        let mut collections = silo_lock(&state, silo);
        collections.push(collection.clone());
        collections.clone()
    };
    save_collections(&app, silo, &snapshot);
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
    let snapshot = {
        let mut collections = silo_lock(&state, silo);
        if let Some(c) = collections.iter_mut().find(|c| c.id == id) {
            c.name = name;
            c.icon = icon;
            c.color = color;
        }
        collections.clone()
    };
    save_collections(&app, silo, &snapshot);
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

    let col_snapshot = {
        let mut collections = silo_lock(&state, silo);
        collections.retain(|c| c.id != id);
        collections.clone()
    };
    save_collections(&app, silo, &col_snapshot);

    let clip_snapshot = {
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
        for clip in history.iter_mut() {
            if clip.collection_id.as_deref() == Some(&id) {
                clip.collection_id = None;
                clip.sort_order = 0;
            }
        }
        history.clone()
    };
    save_history(&app, &clip_snapshot);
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

    let snapshot = {
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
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
        history.clone()
    };
    save_history(&app, &snapshot);
    Ok(())
}

/// Exécute Windows OCR directement sur une image déjà stockée dans l'historique.
#[tauri::command]
pub async fn ocr_image_clip(app: AppHandle, hash: String) -> ToolResult<String> {
    let file_path = resolve_image_path(&app, &hash)?;
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<String> {
        let bytes = std::fs::read(&file_path)?;
        let img = decode_image_limited(&bytes)?;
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
    if png_bytes.is_empty() || png_bytes.len() > MAX_IMAGE_INPUT_BYTES {
        return Err(ToolError::InvalidInput("image invalide (max 25 Mo)".into()));
    }
    let suppress_arc = std::sync::Arc::clone(&suppress.0);
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<()> {
        let img = decode_image_limited(&png_bytes)?;
        let rgba = img.to_rgba8();
        let (w, h) = (rgba.width() as usize, rgba.height() as usize);
        if w == 0 || h == 0 {
            return Err(ToolError::InvalidInput("image vide".into()));
        }
        let raw = rgba.into_raw();

        let _io_guard = crate::tools::clipboard::clipboard_io_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());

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
                            suppress_arc
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .clipboard_seq = Some(seq);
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
                    suppress_arc
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .clipboard_seq = Some(seq);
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

/// Enregistre une image éditée depuis la visionneuse/éditeur intégré.
#[tauri::command]
pub async fn save_edited_image(
    app: AppHandle,
    clip_id: u64,
    png_bytes: Vec<u8>,
    mode: String,
) -> ToolResult<Clip> {
    if png_bytes.is_empty() || png_bytes.len() > MAX_IMAGE_INPUT_BYTES {
        return Err(ToolError::InvalidInput("image invalide (max 25 Mo)".into()));
    }

    tauri::async_runtime::spawn_blocking(move || -> ToolResult<Clip> {
        let img = decode_image_limited(&png_bytes)?;
        let rgba = img.to_rgba8();
        let (w, h) = (rgba.width(), rgba.height());
        if w == 0 || h == 0 {
            return Err(ToolError::InvalidInput("image vide".into()));
        }
        let rgba_bytes = rgba.as_raw();
        let new_hash = hash_image_bytes(rgba_bytes);
        let dims = format!("{w}x{h}");
        let hue = compute_center_hue(rgba_bytes, w, h);

        let app_data = app.path().app_data_dir()?;
        let img_dir = app_data.join("images");
        std::fs::create_dir_all(&img_dir)?;
        let file_path = img_dir.join(format!("{new_hash}.png"));
        save_rgba_fast_png(&file_path, w, h, rgba_bytes)
            .map_err(|e| ToolError::Message(format!("sauvegarde image: {e}")))?;
        let _ = save_thumbnail_from_rgba(&app_data, &new_hash, w, h, rgba_bytes);

        let state = app.state::<ClipboardState>();

        if mode == "replace" {
            let (updated, snapshot, old_to_delete) = {
                let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
                let Some(pos) = history.iter().position(|c| c.id == clip_id) else {
                    return Err(ToolError::NotFound(format!("clip {clip_id} introuvable")));
                };
                let old_hash = history[pos].hash.clone();
                history[pos].hash = Some(new_hash.clone());
                history[pos].dims = Some(dims);
                history[pos].hue = Some(hue);
                let updated = history[pos].clone();

                let old_to_delete = old_hash.filter(|old_h| {
                    old_h != &new_hash
                        && !history
                            .iter()
                            .any(|c| c.hash.as_deref() == Some(old_h.as_str()))
                });
                (updated, history.clone(), old_to_delete)
            };

            if let Some(old_h) = old_to_delete {
                delete_image_file(&app, &old_h);
            }
            save_history(&app, &snapshot);
            let _ = app.emit("clipboard://clip-updated", &updated);
            return Ok(updated);
        }

        // Mode "copy" : nouveau clip dans la même collection
        let max_history = state
            .settings
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .max_history;

        let (new_clip, snapshot, removed) = {
            let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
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
            let id = next_monotonic_id();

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

            history.insert(0, new_clip.clone());
            let removed = truncate_history(&mut history, max_history);
            (new_clip, history.clone(), removed)
        };

        delete_unreferenced_image_files(&app, &snapshot, removed);
        save_history(&app, &snapshot);

        let _ = app.emit("clipboard://new-item", &new_clip);
        Ok(new_clip)
    })
    .await
    .map_err(|e| ToolError::Message(format!("save_edited_image join: {e}")))?
}

/// Lance un glisser-déposer natif OS (`CF_HDROP` via OLE `DoDragDrop` sur Windows).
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

    let preview_path = paths[0].clone();
    let preview_icon =
        build_drag_preview_icon(&preview_path).unwrap_or(drag::Image::File(preview_path));

    let item = drag::DragItem::Files(paths);
    let options = drag::Options {
        mode: drag::DragMode::Copy,
        ..Default::default()
    };

    drag::start_drag(&window, item, preview_icon, |_result, _cursor| {}, options)
        .map_err(|e| ToolError::Message(format!("native drag failed: {e}")))
}

fn build_drag_preview_icon(path: &std::path::Path) -> Option<drag::Image> {
    // Préfère la miniature JPEG déjà générée (15 Ko vs 5-15 Mo PNG) pour un drag-out instantané.
    let source_path = path
        .parent()
        .and_then(|dir| {
            path.file_stem()
                .and_then(|stem| stem.to_str())
                .map(|stem| dir.join("thumbs").join(format!("{stem}.jpg")))
        })
        .filter(|thumb| thumb.exists())
        .unwrap_or_else(|| path.to_path_buf());
    let bytes = std::fs::read(&source_path).ok()?;
    let img = decode_image_limited(&bytes).ok()?;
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

    let editor_win = builder.build()?;
    if let Some(app_icon) = crate::services::tray::load_app_icon() {
        let _ = editor_win.set_icon(app_icon);
    }

    Ok(())
}

/// Lit l'image actuellement présente dans le presse-papiers OS et renvoie ses
/// bytes PNG pour collage dans l'éditeur.
#[tauri::command]
pub async fn read_clipboard_image_png() -> ToolResult<Vec<u8>> {
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<Vec<u8>> {
        let _io_guard = crate::tools::clipboard::clipboard_io_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());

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
                let dyn_img = decode_image_limited(&encoded)?;
                let mut out = Vec::new();
                dyn_img
                    .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
                    .map_err(|e| ToolError::Message(format!("png encode: {e}")))?;
                return Ok(out);
            }

            // 3) Fichier image copié (CF_HDROP)
            let files = crate::tools::clipboard::win_files::get_clipboard_image_files();
            if let Some(first) = files.into_iter().next() {
                if let Ok(meta) = std::fs::metadata(&first) {
                    if meta.len() as usize <= MAX_IMAGE_INPUT_BYTES {
                        if let Ok(raw) = std::fs::read(&first) {
                            let dyn_img = decode_image_limited(&raw)?;
                            let mut out = Vec::new();
                            dyn_img
                                .write_to(
                                    &mut std::io::Cursor::new(&mut out),
                                    image::ImageFormat::Png,
                                )
                                .map_err(|e| ToolError::Message(format!("png encode: {e}")))?;
                            return Ok(out);
                        }
                    }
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

#[cfg(test)]
mod tests {
    use super::is_forbidden_ip;
    use std::net::IpAddr;

    #[test]
    fn ssrf_blocks_private_loopback_and_link_local() {
        assert!(is_forbidden_ip("127.0.0.1".parse::<IpAddr>().unwrap()));
        assert!(is_forbidden_ip("10.0.0.5".parse::<IpAddr>().unwrap()));
        assert!(is_forbidden_ip("172.16.0.1".parse::<IpAddr>().unwrap()));
        assert!(is_forbidden_ip("192.168.1.1".parse::<IpAddr>().unwrap()));
        assert!(is_forbidden_ip("169.254.169.254".parse::<IpAddr>().unwrap()));
        assert!(is_forbidden_ip("100.64.0.1".parse::<IpAddr>().unwrap()));
        assert!(is_forbidden_ip("::1".parse::<IpAddr>().unwrap()));
        assert!(is_forbidden_ip("fe80::1".parse::<IpAddr>().unwrap()));
        assert!(is_forbidden_ip("fc00::1".parse::<IpAddr>().unwrap()));
        assert!(!is_forbidden_ip("1.1.1.1".parse::<IpAddr>().unwrap()));
        assert!(!is_forbidden_ip("8.8.8.8".parse::<IpAddr>().unwrap()));
    }
}
