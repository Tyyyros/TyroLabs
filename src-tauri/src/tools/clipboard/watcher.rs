use arboard::Clipboard;
use std::{
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

use crate::models::{now_date_time, Clip};
use crate::tools::clipboard::state::{ClipboardState, SuppressNext};
use crate::tools::clipboard::storage::{
    delete_image_file, hash_image_bytes, save_history, save_rgba_fast_png, truncate_history,
};
#[cfg(windows)]
use crate::tools::clipboard::win_files::{
    clipboard_sequence_number, get_clipboard_image_bytes, get_clipboard_image_files,
    get_foreground_app_info, is_clipboard_excluded_by_format, is_password_manager,
};

/// Processus partagé pour ajouter une image (RGBA brut) à l'historique :
/// dédoublonnage, suppression "next-paste", écriture disque, emission
/// d'event. Renvoie `true` si l'image a été ajoutée (nouvelle), `false` si
/// elle a été ignorée (doublon, suppression, ou capture désactivée).
fn process_image_clip(
    app: &AppHandle,
    suppress: &Arc<Mutex<SuppressNext>>,
    last_image_hash: &mut String,
    rgba_bytes: &[u8],
    width: u32,
    height: u32,
    source_app: Option<String>,
) -> bool {
    let img_hash = hash_image_bytes(rgba_bytes);
    if img_hash == *last_image_hash {
        return false;
    }
    *last_image_hash = img_hash.clone();

    {
        let mut sup = suppress.lock().expect("suppress lock poisoned");
        if sup.image_hash.as_deref() == Some(img_hash.as_str()) {
            sup.image_hash = None;
            return false;
        }
    }

    let state = app.state::<ClipboardState>();
    let settings = state
        .settings
        .lock()
        .expect("clipboard settings lock poisoned")
        .clone();
    if !settings.capture_enabled {
        return false;
    }

    let dims = format!("{}x{}", width, height);

    let center_idx = ((height / 2) * width + (width / 2)) as usize * 4;
    let mut hue: u32 = 220;
    if center_idx + 2 < rgba_bytes.len() {
        let r = rgba_bytes[center_idx] as f32;
        let g = rgba_bytes[center_idx + 1] as f32;
        let b = rgba_bytes[center_idx + 2] as f32;
        hue = rgb_to_hue(r, g, b) as u32;
    }

    if let Ok(app_data) = app.path().app_data_dir() {
        let img_dir = app_data.join("images");
        let _ = std::fs::create_dir_all(&img_dir);
        let file_path = img_dir.join(format!("{}.png", img_hash));
        if !file_path.exists() {
            let _ = save_rgba_fast_png(&file_path, width, height, rgba_bytes);
        }
    }

    let (date, time) = now_date_time();
    let id = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    let clip = Clip {
        id,
        text: String::new(),
        date,
        time,
        clip_type: "image".to_string(),
        pinned: false,
        hash: Some(img_hash.clone()),
        dims: Some(dims),
        hue: Some(hue),
        collection_id: None,
        sort_order: 0,
        source_app,
    };

    let mut history = state.clips.lock().expect("clips lock poisoned");
    if !history.is_empty() && history[0].hash.as_deref() == Some(&img_hash) {
        return false;
    }
    history.insert(0, clip.clone());
    let removed = truncate_history(&mut history, settings.max_history);
    for h in removed {
        delete_image_file(app, &h);
    }
    save_history(app, &history);
    drop(history);

    let _ = app.emit("clipboard://new-item", &clip);
    true
}

pub(crate) fn rgb_to_hue(r: f32, g: f32, b: f32) -> f32 {
    let r = r / 255.0;
    let g = g / 255.0;
    let b = b / 255.0;
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    if max == min {
        return 0.0;
    }
    let mut h = if max == r {
        (g - b) / (max - min)
    } else if max == g {
        2.0 + (b - r) / (max - min)
    } else {
        4.0 + (r - g) / (max - min)
    };
    h *= 60.0;
    if h < 0.0 {
        h += 360.0;
    }
    h
}

pub fn start_clipboard_watcher(
    app: AppHandle,
    last_text: Arc<Mutex<String>>,
    suppress: Arc<Mutex<SuppressNext>>,
) {
    thread::spawn(move || {
        let mut clipboard = match Clipboard::new() {
            Ok(c) => c,
            Err(e) => {
                eprintln!("[clipboard] Failed to init: {e}");
                return;
            }
        };

        let mut last_image_hash = String::new();
        #[cfg(windows)]
        let mut last_hdrop_paths: Vec<std::path::PathBuf> = Vec::new();
        #[cfg(windows)]
        let mut last_seq: u32 = clipboard_sequence_number();

        loop {
            thread::sleep(Duration::from_millis(800));

            // Fast-path Windows : si le numéro de séquence du presse-papiers n'a pas
            // bougé, aucune allocation, aucun OpenClipboard et 0 % CPU.
            #[cfg(windows)]
            {
                let seq = clipboard_sequence_number();
                if seq != 0 && seq == last_seq {
                    continue;
                }
            }

            // Si l'app écrit actuellement dans le presse-papiers OS (ex. copie d'image),
            // on saute ce tick pour éviter toute contention OpenClipboard sur Windows.
            let Ok(_io_guard) = crate::tools::clipboard::clipboard_io_lock().try_lock() else {
                continue;
            };

            // Re-vérifier sous le verrou pour éviter toute race entre écriture OS et
            // mise à jour de `suppress.clipboard_seq`.
            #[cfg(windows)]
            {
                let seq = clipboard_sequence_number();
                if seq != 0 && seq == last_seq {
                    continue;
                }
                {
                    let mut sup = suppress.lock().expect("suppress lock poisoned");
                    if seq != 0 && sup.clipboard_seq == Some(seq) {
                        sup.clipboard_seq = None;
                        last_seq = seq;
                        continue;
                    }
                }
                if seq != 0 {
                    last_seq = seq;
                }
            }

            // Vérification pause + confidentialité avant toute lecture du contenu.
            let settings_now = {
                let state = app.state::<ClipboardState>();
                let cfg = state
                    .settings
                    .lock()
                    .expect("clipboard settings lock poisoned")
                    .clone();
                cfg
            };
            if !settings_now.capture_enabled {
                continue;
            }

            let mut detected_source_app: Option<String> = None;
            #[cfg(windows)]
            {
                if is_clipboard_excluded_by_format() {
                    continue;
                }
                if let Some(fg) = get_foreground_app_info() {
                    if is_password_manager(&fg) {
                        continue;
                    }
                    if settings_now.track_source_app
                        && !fg.exe_lower.contains("tyrolabs")
                        && !fg.display_name.is_empty()
                    {
                        detected_source_app = Some(fg.display_name);
                    }
                }
            }

            // 1) Bitmap clipboard data (CF_BITMAP / CF_DIB) — apps qui copient
            //    une image en mémoire (browsers, Snipping Tool, Paint…).
            if let Ok(img) = clipboard.get_image() {
                let w = img.width as u32;
                let h = img.height as u32;
                let bytes = img.bytes.into_owned();
                if process_image_clip(
                    &app,
                    &suppress,
                    &mut last_image_hash,
                    &bytes,
                    w,
                    h,
                    detected_source_app.clone(),
                ) {
                    continue;
                }
                // Bitmap présent mais doublon : on ne tente pas le texte
                // (le presse-papier n'a pas de texte associé dans ce cas).
                continue;
            }

            // 2) Formats custom encodés (PNG, JPEG, GIF, WebP, BMP, TIFF)
            //    — utilisés par les apps modernes (browsers, Notion, Claude,
            //    Slack, Discord, web apps via HTML5 Clipboard API). Elles
            //    écrivent un stream encodé au lieu de — ou en plus de —
            //    CF_DIB ; arboard ne lit pas ces formats. `image` détecte
            //    le format via les magic bytes.
            #[cfg(windows)]
            {
                if let Some(encoded) = get_clipboard_image_bytes() {
                    if let Ok(dyn_img) = image::load_from_memory(&encoded) {
                        let rgba = dyn_img.to_rgba8();
                        let w = rgba.width();
                        let h = rgba.height();
                        if process_image_clip(
                            &app,
                            &suppress,
                            &mut last_image_hash,
                            rgba.as_raw(),
                            w,
                            h,
                            detected_source_app.clone(),
                        ) {
                            continue;
                        }
                        continue;
                    }
                }
            }

            // 3) Liste de fichiers (CF_HDROP) — utilisateur copie une image
            //    depuis l'Explorateur Windows (ou multi-copie depuis TyroLabs).
            #[cfg(windows)]
            {
                let hdrop_files = get_clipboard_image_files();
                if hdrop_files.is_empty() {
                    last_hdrop_paths.clear();
                } else {
                    if hdrop_files == last_hdrop_paths {
                        continue;
                    }
                    {
                        let mut sup = suppress.lock().expect("suppress lock poisoned");
                        if sup.hdrop_paths.as_deref() == Some(hdrop_files.as_slice()) {
                            sup.hdrop_paths = None;
                            last_hdrop_paths = hdrop_files;
                            continue;
                        }
                    }
                    last_hdrop_paths = hdrop_files.clone();
                    if let Some(file) = hdrop_files.into_iter().next() {
                        if let Ok(file_bytes) = std::fs::read(&file) {
                            if let Ok(dyn_img) = image::load_from_memory(&file_bytes) {
                                let rgba = dyn_img.to_rgba8();
                                let w = rgba.width();
                                let h = rgba.height();
                                if process_image_clip(
                                    &app,
                                    &suppress,
                                    &mut last_image_hash,
                                    rgba.as_raw(),
                                    w,
                                    h,
                                    detected_source_app.clone(),
                                ) {
                                    continue;
                                }
                                // Doublon : on ne re-tente pas le texte non plus.
                                continue;
                            }
                        }
                    }
                }
            }

            let Ok(raw_text) = clipboard.get_text() else {
                continue;
            };
            if raw_text.trim().is_empty() {
                continue;
            }

            {
                let mut sup = suppress.lock().unwrap();
                if sup.text.as_deref() == Some(raw_text.as_str()) {
                    sup.text = None;
                    let mut last = last_text.lock().unwrap();
                    *last = raw_text;
                    continue;
                }
            }

            let mut last = last_text.lock().unwrap();
            if *last == raw_text {
                continue;
            }
            *last = raw_text.clone();
            drop(last);

            let state = app.state::<ClipboardState>();
            let settings = state.settings.lock().unwrap().clone();
            if !settings.capture_enabled {
                continue;
            }

            let mut history = state.clips.lock().unwrap();

            if history.first().map(|c| c.text.as_str()) == Some(raw_text.as_str()) {
                continue;
            }

            let (date, time) = now_date_time();
            let id = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64;

            let clip_type = "text".to_string();

            let clip = Clip {
                id,
                text: raw_text.clone(),
                date,
                time,
                clip_type,
                pinned: false,
                hash: None,
                dims: None,
                hue: None,
                collection_id: None,
                sort_order: 0,
                source_app: detected_source_app,
            };

            history.insert(0, clip.clone());
            let removed = truncate_history(&mut history, settings.max_history);
            for hash in removed {
                delete_image_file(&app, &hash);
            }
            save_history(&app, &history);

            let _ = app.emit("clipboard://new-item", &clip);
        }
    });
}
