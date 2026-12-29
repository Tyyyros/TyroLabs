use arboard::Clipboard;
use std::{
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

use crate::models::{next_monotonic_id, now_date_time, Clip, ClipboardSettings};
use crate::tools::clipboard::state::{ClipboardState, SuppressNext};
use crate::tools::clipboard::storage::{
    decode_image_limited, delete_unreferenced_image_files, hash_image_bytes, save_history,
    save_rgba_fast_png, save_thumbnail_from_rgba, truncate_history, MAX_IMAGE_INPUT_BYTES,
};
#[cfg(windows)]
use crate::tools::clipboard::win_files::{
    clipboard_sequence_number, get_clipboard_image_bytes, get_clipboard_image_files,
    get_clipboard_owner_app_info, get_foreground_app_info, is_clipboard_excluded_by_format,
    is_custom_excluded_app, is_password_manager, resolve_source_app_display_name,
};

enum ClipboardSnapshot {
    Rgba {
        bytes: Vec<u8>,
        width: u32,
        height: u32,
    },
    EncodedImage(Vec<u8>),
    Text(String),
}

#[allow(clippy::too_many_arguments)]
fn process_image_clip(
    app: &AppHandle,
    suppress: &Arc<Mutex<SuppressNext>>,
    last_image_hash: &mut String,
    rgba_bytes: &[u8],
    width: u32,
    height: u32,
    source_app: Option<String>,
    settings: &ClipboardSettings,
) -> bool {
    if width == 0 || height == 0 {
        return false;
    }
    let img_hash = hash_image_bytes(rgba_bytes);
    if img_hash == *last_image_hash {
        return false;
    }
    *last_image_hash = img_hash.clone();

    {
        let mut sup = suppress.lock().unwrap_or_else(|e| e.into_inner());
        if sup.image_hash.as_deref() == Some(img_hash.as_str()) {
            sup.image_hash = None;
            return false;
        }
    }

    let dims = format!("{}x{}", width, height);
    let center_idx = ((height as usize / 2).saturating_mul(width as usize)
        + (width as usize / 2))
        .saturating_mul(4);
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
        let thumb_path = img_dir.join("thumbs").join(format!("{}.jpg", img_hash));
        if !thumb_path.exists() {
            let _ = save_thumbnail_from_rgba(&app_data, &img_hash, width, height, rgba_bytes);
        }
    }

    let (date, time) = now_date_time();
    let id = next_monotonic_id();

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
        linked_note_ids: Vec::new(),
        origin_clip_id: None,
    };

    let state = app.state::<ClipboardState>();
    let (snapshot, removed) = {
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
        if !history.is_empty() && history[0].hash.as_deref() == Some(&img_hash) {
            return false;
        }
        history.insert(0, clip.clone());
        let removed = truncate_history(&mut history, settings.max_history);
        (history.clone(), removed)
    };

    delete_unreferenced_image_files(app, &snapshot, removed);
    save_history(app, &snapshot);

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
            // Fast-path O(1) Windows (`GetClipboardSequenceNumber`) : 300 ms réduit
            // fortement la fenêtre de race Alt+Tab tout en gardant 0 % CPU au repos.
            thread::sleep(Duration::from_millis(300));

            #[cfg(windows)]
            {
                let seq = clipboard_sequence_number();
                if seq != 0 && seq == last_seq {
                    continue;
                }
            }

            // Vérifier la pause AVANT d'acquérir `clipboard_io_lock()`.
            let settings_now = {
                let state = app.state::<ClipboardState>();
                let cfg = state
                    .settings
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone();
                cfg
            };
            if !settings_now.capture_enabled {
                #[cfg(windows)]
                {
                    let seq = clipboard_sequence_number();
                    if seq != 0 {
                        last_seq = seq;
                    }
                }
                continue;
            }

            // Mémorise la dernière fenêtre externe active (hors TyroLabs) afin que le bouton
            // « Coller le suivant » de la file de collage sache toujours où recoller.
            #[cfg(windows)]
            {
                use std::sync::atomic::Ordering;
                use windows::Win32::UI::WindowsAndMessaging::{
                    GetForegroundWindow, GetWindowThreadProcessId,
                };
                let fg = unsafe { GetForegroundWindow() };
                let fg_ptr = fg.0 as isize;
                if fg_ptr != 0 {
                    let mut pid: u32 = 0;
                    unsafe {
                        GetWindowThreadProcessId(fg, Some(&mut pid));
                    }
                    if pid != 0 && pid != std::process::id() {
                        let last_ext = app.state::<crate::services::system::LastExternalWindow>();
                        last_ext.hwnd.store(fg_ptr, Ordering::SeqCst);
                        last_ext.pid.store(pid, Ordering::SeqCst);
                    }
                }
            }

            // Phase critique courte : on ne tient `clipboard_io_lock()` QUE le temps
            // de lire le presse-papiers OS, puis on le relâche avant décodage/encodage/IO disque.
            let mut detected_source_app: Option<String> = None;
            let raw_snapshot: Option<ClipboardSnapshot> = {
                let Ok(_io_guard) = crate::tools::clipboard::clipboard_io_lock().try_lock() else {
                    continue;
                };

                #[cfg(windows)]
                {
                    let seq = clipboard_sequence_number();
                    if seq != 0 && seq == last_seq {
                        continue;
                    }
                    {
                        let mut sup = suppress.lock().unwrap_or_else(|e| e.into_inner());
                        if seq != 0 && sup.clipboard_seq == Some(seq) {
                            sup.clipboard_seq = None;
                            last_seq = seq;
                            continue;
                        }
                    }
                    if seq != 0 {
                        last_seq = seq;
                    }

                    if is_clipboard_excluded_by_format() {
                        continue;
                    }

                    // Vérifie à la fois le propriétaire du presse-papiers (`GetClipboardOwner`,
                    // résistant au Alt+Tab rapide) ET la fenêtre au premier plan.
                    let owner = get_clipboard_owner_app_info();
                    let fg = get_foreground_app_info();
                    if owner.as_ref().is_some_and(is_password_manager)
                        || fg.as_ref().is_some_and(is_password_manager)
                        || owner
                            .as_ref()
                            .is_some_and(|i| is_custom_excluded_app(i, &settings_now.excluded_apps))
                        || fg
                            .as_ref()
                            .is_some_and(|i| is_custom_excluded_app(i, &settings_now.excluded_apps))
                    {
                        continue;
                    }
                    if settings_now.track_source_app {
                        detected_source_app =
                            resolve_source_app_display_name(owner.as_ref(), fg.as_ref());
                    }
                }

                // 1) Bitmap CF_DIB via arboard
                if let Ok(img) = clipboard.get_image() {
                    Some(ClipboardSnapshot::Rgba {
                        bytes: img.bytes.into_owned(),
                        width: img.width as u32,
                        height: img.height as u32,
                    })
                } else {
                    let mut snap = None;

                    // 2) Formats custom encodés (PNG, JPEG, GIF, WebP…)
                    #[cfg(windows)]
                    if let Some(encoded) = get_clipboard_image_bytes() {
                        snap = Some(ClipboardSnapshot::EncodedImage(encoded));
                    }

                    // 3) Liste de fichiers CF_HDROP
                    #[cfg(windows)]
                    if snap.is_none() {
                        let hdrop_files = get_clipboard_image_files();
                        if hdrop_files.is_empty() {
                            last_hdrop_paths.clear();
                        } else if hdrop_files != last_hdrop_paths {
                            let suppressed = {
                                let mut sup =
                                    suppress.lock().unwrap_or_else(|e| e.into_inner());
                                if sup.hdrop_paths.as_deref() == Some(hdrop_files.as_slice()) {
                                    sup.hdrop_paths = None;
                                    true
                                } else {
                                    false
                                }
                            };
                            last_hdrop_paths = hdrop_files.clone();
                            if !suppressed {
                                if let Some(file) = hdrop_files.into_iter().next() {
                                    if let Ok(meta) = std::fs::metadata(&file) {
                                        if meta.len() as usize <= MAX_IMAGE_INPUT_BYTES {
                                            if let Ok(file_bytes) = std::fs::read(&file) {
                                                snap = Some(ClipboardSnapshot::EncodedImage(
                                                    file_bytes,
                                                ));
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // 4) Texte brut
                    if snap.is_none() {
                        if let Ok(raw_text) = clipboard.get_text() {
                            if !raw_text.trim().is_empty() {
                                snap = Some(ClipboardSnapshot::Text(raw_text));
                            }
                        }
                    }
                    snap
                }
            }; // `_io_guard` est relâché ici !

            let Some(snapshot) = raw_snapshot else {
                continue;
            };

            match snapshot {
                ClipboardSnapshot::Rgba {
                    bytes,
                    width,
                    height,
                } => {
                    let _ = process_image_clip(
                        &app,
                        &suppress,
                        &mut last_image_hash,
                        &bytes,
                        width,
                        height,
                        detected_source_app,
                        &settings_now,
                    );
                }
                ClipboardSnapshot::EncodedImage(encoded) => {
                    if let Ok(dyn_img) = decode_image_limited(&encoded) {
                        let rgba = dyn_img.to_rgba8();
                        let w = rgba.width();
                        let h = rgba.height();
                        let _ = process_image_clip(
                            &app,
                            &suppress,
                            &mut last_image_hash,
                            rgba.as_raw(),
                            w,
                            h,
                            detected_source_app,
                            &settings_now,
                        );
                    }
                }
                ClipboardSnapshot::Text(raw_text) => {
                    {
                        let mut sup = suppress.lock().unwrap_or_else(|e| e.into_inner());
                        if sup.text.as_deref() == Some(raw_text.as_str()) {
                            sup.text = None;
                            let mut last = last_text.lock().unwrap_or_else(|e| e.into_inner());
                            *last = raw_text;
                            continue;
                        }
                    }

                    {
                        let mut last = last_text.lock().unwrap_or_else(|e| e.into_inner());
                        if *last == raw_text {
                            continue;
                        }
                        *last = raw_text.clone();
                    }

                    let (date, time) = now_date_time();
                    let id = next_monotonic_id();
                    let clip = Clip {
                        id,
                        text: raw_text.clone(),
                        date,
                        time,
                        clip_type: "text".to_string(),
                        pinned: false,
                        hash: None,
                        dims: None,
                        hue: None,
                        collection_id: None,
                        sort_order: 0,
                        source_app: detected_source_app,
                        linked_note_ids: Vec::new(),
                        origin_clip_id: None,
                    };

                    let state = app.state::<ClipboardState>();
                    let saved = {
                        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
                        if history.first().map(|c| c.text.as_str()) == Some(raw_text.as_str()) {
                            None
                        } else {
                            history.insert(0, clip.clone());
                            let removed = truncate_history(&mut history, settings_now.max_history);
                            Some((history.clone(), removed))
                        }
                    };

                    if let Some((history_snapshot, removed)) = saved {
                        delete_unreferenced_image_files(&app, &history_snapshot, removed);
                        save_history(&app, &history_snapshot);
                        let _ = app.emit("clipboard://new-item", &clip);
                    }
                }
            }
        }
    });
}
