use std::io::BufWriter;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tauri::Emitter;
use tauri::{AppHandle, Manager};

use crate::error::{ToolError, ToolResult};
use crate::models::{next_monotonic_id, now_date_time, Clip, WindowRect};
use crate::services::app_settings;
use crate::tools::capture::state::{CaptureMode, CaptureState, MonitorRect, StagedCapture};
use crate::tools::capture::windows::get_open_windows;
use crate::tools::clipboard::state::{ClipboardState, SuppressState};
use crate::tools::clipboard::storage::{
    delete_unreferenced_image_files, hash_image_bytes, save_history, save_rgba_fast_png,
    save_thumbnail_from_rgba, truncate_history,
};
use serde::Serialize;

use ::windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
use ::windows::Media::Ocr::OcrEngine;
use ::windows::Security::Cryptography::CryptographicBuffer;
use ::windows_future::AsyncStatus;

const STAGING_FILE: &str = "_staging.png";
const CAPTURES_DIR: &str = "captures";
const HIDE_REDRAW_MS: u64 = 30;
const OCR_PADDING_PX: u32 = 32;
const OCR_MAX_DIM: u32 = 3600;

/// Nettoie tout fichier `_staging.png` orphelin laissé par un crash précédent.
pub fn cleanup_stale_staging(app: &AppHandle) {
    if let Ok(app_data) = app.path().app_data_dir() {
        let stale = app_data.join(CAPTURES_DIR).join(STAGING_FILE);
        if stale.exists() {
            let _ = std::fs::remove_file(stale);
        }
    }
}

fn capture_monitor_to_disk(
    screen: &screenshots::Screen,
    path: &Path,
) -> ToolResult<image::RgbaImage> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    use image::ExtendedColorType;
    use image::ImageEncoder;

    let scr = screen
        .capture()
        .map_err(|e| ToolError::Message(e.to_string()))?;
    let w = scr.width();
    let h = scr.height();
    let raw = scr.into_raw();

    let img = image::RgbaImage::from_raw(w, h, raw)
        .ok_or_else(|| ToolError::Message("dimensions de screenshot invalides".into()))?;

    let file = BufWriter::new(std::fs::File::create(path).map_err(|e| e.to_string())?);
    PngEncoder::new_with_quality(file, CompressionType::Fast, FilterType::NoFilter)
        .write_image(
            img.as_raw(),
            img.width(),
            img.height(),
            ExtendedColorType::Rgba8,
        )
        .map_err(|e| ToolError::Message(e.to_string()))?;

    Ok(img)
}

fn resolve_target_monitor(main: &tauri::WebviewWindow) -> ToolResult<tauri::Monitor> {
    #[cfg(windows)]
    {
        use ::windows::Win32::Foundation::POINT;
        use ::windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

        let mut pt = POINT::default();
        if unsafe { GetCursorPos(&mut pt) }.is_ok() {
            if let Ok(monitors) = main.available_monitors() {
                for m in monitors {
                    let pos = m.position();
                    let size = m.size();
                    if pt.x >= pos.x
                        && pt.x < pos.x + size.width as i32
                        && pt.y >= pos.y
                        && pt.y < pos.y + size.height as i32
                    {
                        return Ok(m);
                    }
                }
            }
        }
    }

    main.current_monitor()?
        .ok_or_else(|| ToolError::Message("moniteur courant inconnu".into()))
}

#[tauri::command]
pub async fn prepare_capture(
    app: AppHandle,
    capture: tauri::State<'_, CaptureState>,
    mode: Option<CaptureMode>,
) -> ToolResult<()> {
    let mode = mode.unwrap_or_default();
    let main = app
        .get_webview_window("main")
        .ok_or(ToolError::Message("fenêtre principale introuvable".into()))?;
    let monitor = resolve_target_monitor(&main)?;

    let scale = monitor.scale_factor();
    let mpos = *monitor.position();
    let msize = *monitor.size();

    let keep_window_visible = app_settings::load_app_settings(&app).capture_keep_window_visible;
    let was_visible =
        main.is_visible().unwrap_or(false) && !main.is_minimized().unwrap_or(false);
    let should_hide_main = was_visible && !keep_window_visible;
    if should_hide_main {
        let _ = main.minimize();
    }

    let app_data = app.path().app_data_dir()?;
    let staged_res = tauri::async_runtime::spawn_blocking(move || -> ToolResult<StagedCapture> {
        if should_hide_main {
            std::thread::sleep(Duration::from_millis(HIDE_REDRAW_MS));
        }

        let screens = screenshots::Screen::all().map_err(|e| e.to_string())?;
        let screen = screens
            .iter()
            .find(|s| s.display_info.x == mpos.x && s.display_info.y == mpos.y)
            .or_else(|| {
                screens.iter().find(|s| {
                    let sx =
                        (s.display_info.x as f64 * s.display_info.scale_factor as f64).round()
                            as i32;
                    let sy =
                        (s.display_info.y as f64 * s.display_info.scale_factor as f64).round()
                            as i32;
                    sx == mpos.x && sy == mpos.y
                })
            })
            .or_else(|| screens.first())
            .ok_or(ToolError::Message("aucun écran détecté".into()))?;

        let staging_dir = app_data.join(CAPTURES_DIR);
        std::fs::create_dir_all(&staging_dir)?;
        let staging_path = staging_dir.join(STAGING_FILE);

        let rgba = capture_monitor_to_disk(screen, &staging_path)?;

        let mright = mpos.x + msize.width as i32;
        let mbottom = mpos.y + msize.height as i32;
        let local_windows: Vec<WindowRect> = if mode == CaptureMode::Eyedropper {
            Vec::new()
        } else {
            get_open_windows()
                .into_iter()
                .filter_map(|w| {
                    if w.x + w.width <= mpos.x
                        || w.x >= mright
                        || w.y + w.height <= mpos.y
                        || w.y >= mbottom
                    {
                        return None;
                    }
                    Some(WindowRect {
                        x: w.x - mpos.x,
                        y: w.y - mpos.y,
                        width: w.width,
                        height: w.height,
                        title: w.title,
                    })
                })
                .collect()
        };

        Ok(StagedCapture {
            image_path: staging_path.to_string_lossy().into_owned(),
            windows: local_windows,
            monitor: MonitorRect {
                x: mpos.x,
                y: mpos.y,
                width: msize.width,
                height: msize.height,
                scale,
            },
            mode,
            image: Some(Arc::new(rgba)),
            main_was_visible: was_visible,
        })
    })
    .await
    .map_err(|e| ToolError::Message(format!("capture join: {e}")))?;

    let staged = match staged_res {
        Ok(s) => s,
        Err(e) => {
            if should_hide_main {
                let _ = main.unminimize();
                let _ = main.show();
                let _ = main.set_focus();
            }
            return Err(e);
        }
    };

    *capture
        .staging
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(staged);

    let overlay = app
        .get_webview_window("capture")
        .ok_or(ToolError::Message("overlay capture introuvable".into()))?;

    // Positionnement physique exact sans ombre DWM (élimine le décalage ~7px vers la droite
    // causé par `undecorated_with_shadows` sur Windows 10/11 et les écarts DPI multi-écrans).
    let _ = overlay.set_shadow(false);
    let _ = overlay.set_position(tauri::Position::Physical(mpos));
    let _ = overlay.set_size(tauri::Size::Physical(msize));

    #[cfg(windows)]
    unsafe {
        use ::windows::Win32::Foundation::HWND;
        use ::windows::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE,
        };
        if let Ok(raw_hwnd) = overlay.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as _);
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                mpos.x,
                mpos.y,
                msize.width as i32,
                msize.height as i32,
                SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }

    let _ = app.emit_to("capture", "capture-ready", ());

    Ok(())
}

#[tauri::command]
pub fn get_capture_data(capture: tauri::State<'_, CaptureState>) -> ToolResult<StagedCapture> {
    capture
        .staging
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or(ToolError::Message("aucune capture préparée".into()))
}

#[tauri::command]
pub fn cancel_capture(app: AppHandle, capture: tauri::State<'_, CaptureState>) {
    if let Some(staged) = capture
        .staging
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
    {
        restore_main_and_cleanup_staging(&app, &staged.image_path, staged.main_was_visible);
    }
}

#[derive(Clone, Serialize)]
struct ColorPickedPayload {
    color: String,
    clip_id: u64,
}

/// Termine la pipette couleur : copie le code couleur dans le presse-papiers OS,
/// l'insère dans l'historique Texte et restaure la fenêtre principale.
#[tauri::command]
pub async fn complete_eyedropper(
    app: AppHandle,
    capture: tauri::State<'_, CaptureState>,
    state: tauri::State<'_, ClipboardState>,
    suppress: tauri::State<'_, SuppressState>,
    color_text: String,
) -> ToolResult<()> {
    let color = color_text.trim().to_string();
    if color.is_empty() || color.len() > 80 {
        return Err(ToolError::InvalidInput("code couleur invalide".into()));
    }

    let staged = capture
        .staging
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();

    let (date, time) = now_date_time();
    let max_history = state
        .settings
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .max_history;

    let clip = Clip {
        id: next_monotonic_id(),
        clip_type: "text".into(),
        text: color.clone(),
        time,
        date,
        pinned: false,
        hash: None,
        dims: None,
        hue: None,
        collection_id: None,
        sort_order: 0,
        source_app: Some("Pipette".into()),
        linked_note_ids: Vec::new(),
        origin_clip_id: None,
    };

    let (inserted, snapshot, removed) = {
        let mut history = state.clips.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = history
            .iter()
            .position(|c| c.clip_type == "text" && c.text == color)
        {
            let existing = history.remove(pos);
            history.insert(0, existing.clone());
            (existing, history.clone(), Vec::new())
        } else {
            history.insert(0, clip.clone());
            let removed = truncate_history(&mut history, max_history);
            (clip, history.clone(), removed)
        }
    };

    delete_unreferenced_image_files(&app, &snapshot, removed);
    save_history(&app, &snapshot);

    let suppress_arc = Arc::clone(&suppress.0);
    let color_for_cb = color.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let _io_guard = crate::tools::clipboard::clipboard_io_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        {
            let mut guard = suppress_arc.lock().unwrap_or_else(|e| e.into_inner());
            guard.text = Some(color_for_cb.clone());
        }
        if let Ok(mut cb) = arboard::Clipboard::new() {
            let _ = cb.set_text(color_for_cb);
        }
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
    })
    .await;

    let _ = app.emit("clipboard://new-item", &inserted);
    let _ = app.emit(
        "capture://color-picked",
        ColorPickedPayload {
            color,
            clip_id: inserted.id,
        },
    );

    if let Some(s) = staged {
        restore_main_and_cleanup_staging(&app, &s.image_path, s.main_was_visible);
    }

    Ok(())
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn save_capture_area(
    app: AppHandle,
    clip_state: tauri::State<'_, ClipboardState>,
    suppress: tauri::State<'_, SuppressState>,
    capture: tauri::State<'_, CaptureState>,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> ToolResult<()> {
    if width == 0 || height == 0 {
        return Err(ToolError::InvalidInput("dimensions invalides".into()));
    }

    let staged = capture
        .staging
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
        .ok_or(ToolError::Message("aucune capture préparée".into()))?;

    let rgba = staged
        .image
        .as_ref()
        .ok_or(ToolError::Message(
            "image staging absente en mémoire".into(),
        ))?
        .clone();

    let app_data = app.path().app_data_dir()?;
    let suppress_arc = Arc::clone(&suppress.0);

    let (id, name, hash, cw, ch, date, time) = tauri::async_runtime::spawn_blocking(
        move || -> ToolResult<(u64, String, String, u32, u32, String, String)> {
            let img_w = rgba.width() as i64;
            let img_h = rgba.height() as i64;
            let cx = (x as i64).clamp(0, img_w.saturating_sub(1));
            let cy = (y as i64).clamp(0, img_h.saturating_sub(1));
            let cw = (width as i64).min(img_w - cx).max(1) as u32;
            let ch = (height as i64).min(img_h - cy).max(1) as u32;

            let cropped =
                image::imageops::crop_imm(&*rgba, cx as u32, cy as u32, cw, ch).to_image();

            let (date, time) = now_date_time();
            let id = next_monotonic_id();
            let now = chrono::Local::now();
            let name = now.format("capture_%d%m%y_%H%M%S").to_string();
            let hash = format!("cap_{}", id);

            let img_dir = app_data.join("images");
            std::fs::create_dir_all(&img_dir)?;
            let file_path = img_dir.join(format!("{}.png", hash));
            save_rgba_fast_png(&file_path, cw, ch, cropped.as_raw())
                .map_err(|e| ToolError::Message(format!("capture png: {e}")))?;
            let _ = save_thumbnail_from_rgba(&app_data, &hash, cw, ch, cropped.as_raw());

            // Copie coordonnée dans le presse-papiers OS via `clipboard_io_lock()`.
            let raw_bytes = cropped.into_raw();
            let cb_hash = hash_image_bytes(&raw_bytes);
            {
                let mut guard = suppress_arc.lock().unwrap_or_else(|e| e.into_inner());
                guard.image_hash = Some(cb_hash);
            }

            let _io_guard = crate::tools::clipboard::clipboard_io_lock()
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let mut copied = false;
            for attempt in 0..5 {
                if attempt > 0 {
                    std::thread::sleep(Duration::from_millis(25));
                }
                if let Ok(mut cb) = arboard::Clipboard::new() {
                    let img_data = arboard::ImageData {
                        width: cw as usize,
                        height: ch as usize,
                        bytes: std::borrow::Cow::Borrowed(&raw_bytes),
                    };
                    if cb.set_image(img_data).is_ok() {
                        copied = true;
                        break;
                    }
                }
            }
            if copied {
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
            } else {
                suppress_arc
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .image_hash = None;
            }

            Ok((id, name, hash, cw, ch, date, time))
        },
    )
    .await
    .map_err(|e| ToolError::Message(format!("save_capture join: {e}")))??;

    let clip = Clip {
        id,
        text: name,
        date,
        time,
        clip_type: "image".to_string(),
        pinned: false,
        hash: Some(hash),
        dims: Some(format!("{}x{}", cw, ch)),
        hue: Some(210),
        collection_id: None,
        sort_order: 0,
        source_app: Some("Capture".to_string()),
        linked_note_ids: Vec::new(),
        origin_clip_id: None,
    };

    let (snapshot, removed) = {
        let mut history = clip_state.clips.lock().unwrap_or_else(|e| e.into_inner());
        history.insert(0, clip.clone());
        let max_history = clip_state
            .settings
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .max_history;
        let removed = truncate_history(&mut history, max_history);
        (history.clone(), removed)
    };
    delete_unreferenced_image_files(&app, &snapshot, removed);
    save_history(&app, &snapshot);

    let _ = app.emit("clipboard://new-item", &clip);
    restore_main_and_cleanup_staging(&app, &staged.image_path, staged.main_was_visible);
    let _ = app.emit_to("main", "capture://done", ());

    Ok(())
}

fn restore_main_and_cleanup_staging(app: &AppHandle, staging_path: &str, restore_main: bool) {
    let _ = std::fs::remove_file(staging_path);
    if !restore_main {
        return;
    }
    if let Some(main) = app.get_webview_window("main") {
        if main.is_minimized().unwrap_or(false) {
            let _ = main.unminimize();
        }
        let _ = main.show();
        let _ = main.set_focus();
    }
}

#[derive(Serialize, Clone)]
struct OcrDonePayload {
    count: usize,
    clip_id: u64,
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum OcrErrorPayload {
    Empty,
    Failed { message: String },
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn ocr_capture_area(
    app: AppHandle,
    clip_state: tauri::State<'_, ClipboardState>,
    suppress: tauri::State<'_, SuppressState>,
    capture: tauri::State<'_, CaptureState>,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> ToolResult<()> {
    if width == 0 || height == 0 {
        return Err(ToolError::InvalidInput("dimensions invalides".into()));
    }

    let staged = capture
        .staging
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
        .ok_or(ToolError::Message("aucune capture préparée".into()))?;

    let rgba = staged
        .image
        .as_ref()
        .ok_or(ToolError::Message(
            "image staging absente en mémoire".into(),
        ))?
        .clone();

    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let img_w = rgba.width() as i64;
        let img_h = rgba.height() as i64;
        let cx = (x as i64).clamp(0, img_w.saturating_sub(1));
        let cy = (y as i64).clamp(0, img_h.saturating_sub(1));
        let cw = (width as i64).min(img_w - cx).max(1) as u32;
        let ch = (height as i64).min(img_h - cy).max(1) as u32;
        let cropped = image::imageops::crop_imm(&*rgba, cx as u32, cy as u32, cw, ch).to_image();
        run_winrt_ocr(cropped)
    })
    .await;

    let result: Result<String, String> = match outcome {
        Err(join_err) => Err(format!("ocr join error: {join_err}")),
        Ok(Err(e)) => Err(e.to_string()),
        Ok(Ok(text)) => Ok(text),
    };

    match result {
        Ok(text) if text.trim().is_empty() => {
            restore_main_and_cleanup_staging(&app, &staged.image_path, staged.main_was_visible);
            let _ = app.emit_to("main", "capture://ocr-error", OcrErrorPayload::Empty);
            Ok(())
        }
        Ok(text) => {
            let trimmed = text.trim().to_string();
            let count = trimmed.chars().count();
            let (date, time) = now_date_time();
            let clip_id = next_monotonic_id();

            let clip = Clip {
                id: clip_id,
                text: trimmed.clone(),
                date,
                time,
                clip_type: "text".to_string(),
                pinned: false,
                hash: None,
                dims: None,
                hue: None,
                collection_id: None,
                sort_order: 0,
                source_app: Some("OCR".to_string()),
                linked_note_ids: Vec::new(),
                origin_clip_id: None,
            };

            // Insertion immédiate dans l'historique Texte (fonctionne même si Pause est activé)
            let (snapshot, removed) = {
                let mut history = clip_state.clips.lock().unwrap_or_else(|e| e.into_inner());
                history.insert(0, clip.clone());
                let max_history = clip_state
                    .settings
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .max_history;
                let removed = truncate_history(&mut history, max_history);
                (history.clone(), removed)
            };
            delete_unreferenced_image_files(&app, &snapshot, removed);
            save_history(&app, &snapshot);

            // Copie dans le presse-papiers OS avec suppression du doublon watcher.
            let suppress_arc = Arc::clone(&suppress.0);
            let text_clone = trimmed.clone();
            let clip_result = tauri::async_runtime::spawn_blocking(move || {
                {
                    let mut guard = suppress_arc.lock().unwrap_or_else(|e| e.into_inner());
                    guard.text = Some(text_clone.clone());
                }
                let _io_guard = crate::tools::clipboard::clipboard_io_lock()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                let res = arboard::Clipboard::new().and_then(|mut c| c.set_text(text_clone));
                if res.is_ok() {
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
                } else {
                    suppress_arc
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .text = None;
                }
                res
            })
            .await
            .map_err(|e| ToolError::Message(format!("ocr clip join: {e}")))?;

            let _ = app.emit("clipboard://new-item", &clip);
            restore_main_and_cleanup_staging(&app, &staged.image_path, staged.main_was_visible);

            if let Err(e) = clip_result {
                let _ = app.emit_to(
                    "main",
                    "capture://ocr-error",
                    OcrErrorPayload::Failed {
                        message: format!("clipboard: {e}"),
                    },
                );
                return Ok(());
            }
            let _ = app.emit_to(
                "main",
                "capture://ocr-done",
                OcrDonePayload { count, clip_id },
            );
            Ok(())
        }
        Err(message) => {
            restore_main_and_cleanup_staging(&app, &staged.image_path, staged.main_was_visible);
            let _ = app.emit_to(
                "main",
                "capture://ocr-error",
                OcrErrorPayload::Failed { message },
            );
            Ok(())
        }
    }
}

/// Pipeline OCR multi-passes adaptatif :
/// 1. Upscale bicubique (2×–4× pour les petits textes/crops) + marge de respiration.
/// 2. Passe 1 : image d'origine agrandie et paddée (idéal sur documents clairs nets).
/// 3. Passe 2 : luminance normalisée (auto-inversion thèmes sombres) + étirement de
///    contraste par percentiles + accentuation unsharp (nettoie l'anti-aliasing flou).
/// 4. Passe 3 : séparation par distance couleur perceptuelle au fond dominant (fait
///    ressortir le texte stylisé, coloré, néon, dégradé ou sur badge coloré).
/// 5. Passe 4 (conditionnelle) : seuillage doux d'Otsu + polarité alternative pour les
///    fonds complexes/texturés ou textes stylisés à faible contraste.
///
/// Le meilleur candidat est sélectionné par scoring linguistique et les sauts de ligne
/// sont préservés via `result.Lines()`.
pub(crate) fn run_winrt_ocr(rgba: image::RgbaImage) -> ToolResult<String> {
    if rgba.width() == 0
        || rgba.height() == 0
        || rgba.width() > 16_384
        || rgba.height() > 16_384
    {
        return Err(ToolError::InvalidInput("dimensions OCR invalides".into()));
    }

    let engine = create_ocr_engine()?;
    let scaled = upscale_for_ocr(&rgba);
    let bg_rgb = estimate_border_rgb(&scaled);

    // Passe 1 : original agrandi + bordure couleur de fond
    let pass1_img = pad_rgba(&scaled, OCR_PADDING_PX, [bg_rgb[0], bg_rgb[1], bg_rgb[2], 255]);
    let mut best_text = recognize_with_engine(&engine, &pass1_img).unwrap_or_default();
    let mut best_score = score_ocr_text(&best_text);

    // Passe 2 : luminance auto-inversée (dark mode) + contraste + unsharp
    let lum_plane = build_luminance_plane(&scaled, bg_rgb);
    let pass2_img = grayscale_to_padded_rgba(&lum_plane, scaled.width(), scaled.height(), OCR_PADDING_PX);
    if let Ok(t2) = recognize_with_engine(&engine, &pass2_img) {
        let s2 = score_ocr_text(&t2);
        if s2 > best_score {
            best_score = s2;
            best_text = t2;
        }
    }

    // Passe 3 : séparation par distance couleur perceptuelle (texte stylisé / coloré / dégradé)
    let color_plane = build_color_distance_plane(&scaled, bg_rgb);
    let pass3_img = grayscale_to_padded_rgba(&color_plane, scaled.width(), scaled.height(), OCR_PADDING_PX);
    if let Ok(t3) = recognize_with_engine(&engine, &pass3_img) {
        let s3 = score_ocr_text(&t3);
        if s3 > best_score {
            best_score = s3;
            best_text = t3;
        }
    }

    // Passe 4 (conditionnelle) : si peu de texte ou score faible (texte très stylisé,
    // contour, fond texturé ou bordure ambiguë), tente seuillage doux d'Otsu + inversion.
    if best_score < 55.0 {
        let otsu_color = soft_otsu_binarize(&color_plane, 16);
        let pass4a = grayscale_to_padded_rgba(&otsu_color, scaled.width(), scaled.height(), OCR_PADDING_PX);
        if let Ok(t4a) = recognize_with_engine(&engine, &pass4a) {
            let s4a = score_ocr_text(&t4a);
            if s4a > best_score {
                best_score = s4a;
                best_text = t4a;
            }
        }

        let inverted_lum: Vec<u8> = lum_plane.iter().map(|&v| 255u8.saturating_sub(v)).collect();
        let pass4b = grayscale_to_padded_rgba(&inverted_lum, scaled.width(), scaled.height(), OCR_PADDING_PX);
        if let Ok(t4b) = recognize_with_engine(&engine, &pass4b) {
            let s4b = score_ocr_text(&t4b);
            if s4b > best_score {
                best_score = s4b;
                best_text = t4b;
            }
        }

        if best_score < 20.0 {
            let otsu_lum = soft_otsu_binarize(&lum_plane, 18);
            let pass4c = grayscale_to_padded_rgba(&otsu_lum, scaled.width(), scaled.height(), OCR_PADDING_PX);
            if let Ok(t4c) = recognize_with_engine(&engine, &pass4c) {
                let s4c = score_ocr_text(&t4c);
                if s4c > best_score {
                    best_text = t4c;
                }
            }
        }
    }

    Ok(best_text)
}

fn create_ocr_engine() -> ToolResult<OcrEngine> {
    OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|e| ToolError::Message(format!("ocr engine: {e}")))
}

fn recognize_with_engine(engine: &OcrEngine, rgba: &image::RgbaImage) -> ToolResult<String> {
    let w = rgba.width() as i32;
    let h = rgba.height() as i32;
    if w <= 0 || h <= 0 {
        return Ok(String::new());
    }

    let mut bgra = Vec::with_capacity(rgba.as_raw().len());
    for chunk in rgba.as_raw().chunks_exact(4) {
        bgra.push(chunk[2]);
        bgra.push(chunk[1]);
        bgra.push(chunk[0]);
        bgra.push(chunk[3]);
    }

    let ibuffer = CryptographicBuffer::CreateFromByteArray(&bgra)
        .map_err(|e| ToolError::Message(format!("buffer create: {e}")))?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(&ibuffer, BitmapPixelFormat::Bgra8, w, h)
        .map_err(|e| ToolError::Message(format!("softbitmap create: {e}")))?;

    let ocr_op = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| ToolError::Message(format!("ocr recognize: {e}")))?;

    let start = std::time::Instant::now();
    loop {
        match ocr_op
            .Status()
            .map_err(|e| ToolError::Message(format!("ocr status: {e}")))?
        {
            AsyncStatus::Completed => break,
            AsyncStatus::Started => {
                if start.elapsed() > Duration::from_secs(8) {
                    return Err(ToolError::Message("ocr timeout".into()));
                }
                std::thread::sleep(Duration::from_millis(12));
            }
            AsyncStatus::Canceled => return Err(ToolError::Message("ocr canceled".into())),
            AsyncStatus::Error => return Err(ToolError::Message("ocr error state".into())),
            _ => return Err(ToolError::Message("ocr unknown status".into())),
        }
    }

    let result = ocr_op
        .GetResults()
        .map_err(|e| ToolError::Message(format!("ocr results: {e}")))?;

    // Préserve la structure multi-lignes en lisant `Lines()` ligne par ligne.
    if let Ok(lines) = result.Lines() {
        let len = lines.Size().unwrap_or(0);
        if len > 0 {
            let mut out = Vec::with_capacity(len as usize);
            for i in 0..len {
                if let Ok(line) = lines.GetAt(i) {
                    if let Ok(line_text) = line.Text() {
                        let s = line_text.to_string();
                        if !s.trim().is_empty() {
                            out.push(s.trim().to_string());
                        }
                    }
                }
            }
            if !out.is_empty() {
                return Ok(out.join("\n"));
            }
        }
    }

    let text = result
        .Text()
        .map_err(|e| ToolError::Message(format!("ocr text: {e}")))?
        .to_string();
    Ok(text)
}

fn upscale_for_ocr(rgba: &image::RgbaImage) -> image::RgbaImage {
    let w = rgba.width();
    let h = rgba.height();
    let desired_scale: u32 = if w.min(h) < 44 {
        4
    } else if h < 150 || w < 320 {
        3
    } else if h < 360 || w < 760 {
        2
    } else {
        1
    };

    let max_inner = OCR_MAX_DIM.saturating_sub(OCR_PADDING_PX * 2);
    let max_scale_w = (max_inner / w.max(1)).max(1);
    let max_scale_h = (max_inner / h.max(1)).max(1);
    let factor = desired_scale.min(max_scale_w).min(max_scale_h);

    if factor <= 1 {
        if w > max_inner || h > max_inner {
            let ratio = (max_inner as f64 / w.max(h) as f64).min(1.0);
            let nw = ((w as f64 * ratio).round() as u32).max(1);
            let nh = ((h as f64 * ratio).round() as u32).max(1);
            return image::imageops::resize(rgba, nw, nh, image::imageops::FilterType::CatmullRom);
        }
        return rgba.clone();
    }

    image::imageops::resize(
        rgba,
        w * factor,
        h * factor,
        image::imageops::FilterType::CatmullRom,
    )
}

fn estimate_border_rgb(img: &image::RgbaImage) -> [u8; 3] {
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return [255, 255, 255];
    }
    let mut rs = Vec::with_capacity(((w + h) * 2) as usize);
    let mut gs = Vec::with_capacity(((w + h) * 2) as usize);
    let mut bs = Vec::with_capacity(((w + h) * 2) as usize);

    let step_x = (w / 120).max(1);
    let step_y = (h / 120).max(1);

    let mut push_px = |x: u32, y: u32| {
        let p = img.get_pixel(x, y);
        rs.push(p[0]);
        gs.push(p[1]);
        bs.push(p[2]);
    };

    for x in (0..w).step_by(step_x as usize) {
        push_px(x, 0);
        if h > 1 {
            push_px(x, h - 1);
        }
    }
    for y in (0..h).step_by(step_y as usize) {
        push_px(0, y);
        if w > 1 {
            push_px(w - 1, y);
        }
    }

    rs.sort_unstable();
    gs.sort_unstable();
    bs.sort_unstable();
    let mid = rs.len() / 2;
    [rs[mid], gs[mid], bs[mid]]
}

fn pad_rgba(img: &image::RgbaImage, pad: u32, fill: [u8; 4]) -> image::RgbaImage {
    let (w, h) = img.dimensions();
    let nw = w + pad * 2;
    let nh = h + pad * 2;
    let mut out = image::RgbaImage::from_pixel(nw, nh, image::Rgba(fill));
    image::imageops::replace(&mut out, img, pad as i64, pad as i64);
    out
}

fn grayscale_to_padded_rgba(plane: &[u8], w: u32, h: u32, pad: u32) -> image::RgbaImage {
    let nw = w + pad * 2;
    let nh = h + pad * 2;
    let mut raw = vec![255u8; (nw * nh * 4) as usize];
    for y in 0..h {
        let src_row = (y * w) as usize;
        let dst_row = (((y + pad) * nw + pad) * 4) as usize;
        for x in 0..w as usize {
            let v = plane[src_row + x];
            let o = dst_row + x * 4;
            raw[o] = v;
            raw[o + 1] = v;
            raw[o + 2] = v;
            raw[o + 3] = 255;
        }
    }
    image::RgbaImage::from_raw(nw, nh, raw).unwrap_or_else(|| image::RgbaImage::new(nw, nh))
}

fn percentile_stretch(plane: &mut [u8], low_pct: f32, high_pct: f32) {
    if plane.is_empty() {
        return;
    }
    let mut hist = [0u64; 256];
    for &v in plane.iter() {
        hist[v as usize] += 1;
    }
    let total = plane.len() as f64;
    let low_target = (total * low_pct as f64) as u64;
    let high_target = (total * high_pct as f64) as u64;

    let mut acc = 0u64;
    let mut p_low = 0u8;
    let mut p_high = 255u8;
    let mut found_low = false;
    for (i, &count) in hist.iter().enumerate() {
        acc += count;
        if !found_low && acc >= low_target {
            p_low = i as u8;
            found_low = true;
        }
        if acc >= high_target {
            p_high = i as u8;
            break;
        }
    }

    let span = p_high.saturating_sub(p_low);
    if span < 8 {
        return;
    }
    let scale = 255.0 / span as f32;
    for v in plane.iter_mut() {
        if *v <= p_low {
            *v = 0;
        } else if *v >= p_high {
            *v = 255;
        } else {
            *v = (((*v - p_low) as f32) * scale).round().clamp(0.0, 255.0) as u8;
        }
    }
}

fn unsharp_3x3(plane: &[u8], w: usize, h: usize, amount: f32) -> Vec<u8> {
    if w < 3 || h < 3 {
        return plane.to_vec();
    }
    let mut out = plane.to_vec();
    for y in 1..(h - 1) {
        let row_prev = (y - 1) * w;
        let row_curr = y * w;
        let row_next = (y + 1) * w;
        for x in 1..(w - 1) {
            let blur = (plane[row_prev + x - 1] as i32
                + 2 * plane[row_prev + x] as i32
                + plane[row_prev + x + 1] as i32
                + 2 * plane[row_curr + x - 1] as i32
                + 4 * plane[row_curr + x] as i32
                + 2 * plane[row_curr + x + 1] as i32
                + plane[row_next + x - 1] as i32
                + 2 * plane[row_next + x] as i32
                + plane[row_next + x + 1] as i32) as f32
                / 16.0;
            let orig = plane[row_curr + x] as f32;
            let val = orig + amount * (orig - blur);
            out[row_curr + x] = val.round().clamp(0.0, 255.0) as u8;
        }
    }
    out
}

fn build_luminance_plane(img: &image::RgbaImage, bg_rgb: [u8; 3]) -> Vec<u8> {
    let (w, h) = img.dimensions();
    let bg_lum = ((77u32 * bg_rgb[0] as u32 + 150u32 * bg_rgb[1] as u32 + 29u32 * bg_rgb[2] as u32)
        >> 8) as u8;
    let invert = bg_lum < 128;

    let mut plane = Vec::with_capacity((w * h) as usize);
    for px in img.as_raw().chunks_exact(4) {
        let lum = ((77u32 * px[0] as u32 + 150u32 * px[1] as u32 + 29u32 * px[2] as u32) >> 8) as u8;
        plane.push(if invert { 255 - lum } else { lum });
    }
    percentile_stretch(&mut plane, 0.02, 0.98);
    unsharp_3x3(&plane, w as usize, h as usize, 0.65)
}

/// Projette chaque pixel sur sa distance couleur perceptuelle par rapport au fond
/// dominant puis inverse : le texte coloré/stylisé devient noir net sur fond blanc.
fn build_color_distance_plane(img: &image::RgbaImage, bg_rgb: [u8; 3]) -> Vec<u8> {
    let (w, h) = img.dimensions();
    let br = bg_rgb[0] as f32;
    let bg = bg_rgb[1] as f32;
    let bb = bg_rgb[2] as f32;

    let mut dists = Vec::with_capacity((w * h) as usize);
    for px in img.as_raw().chunks_exact(4) {
        let dr = px[0] as f32 - br;
        let dg = px[1] as f32 - bg;
        let db = px[2] as f32 - bb;
        let d = ((2.0 * dr * dr + 4.0 * dg * dg + 3.0 * db * db) / 9.0).sqrt();
        dists.push(d.round().clamp(0.0, 255.0) as u8);
    }

    percentile_stretch(&mut dists, 0.04, 0.97);
    for v in dists.iter_mut() {
        *v = 255u8.saturating_sub(*v);
    }
    unsharp_3x3(&dists, w as usize, h as usize, 0.55)
}

fn otsu_threshold(plane: &[u8]) -> u8 {
    if plane.is_empty() {
        return 128;
    }
    let mut hist = [0u64; 256];
    for &v in plane {
        hist[v as usize] += 1;
    }
    let total = plane.len() as f64;
    let mut sum_all = 0.0f64;
    for (i, &c) in hist.iter().enumerate() {
        sum_all += (i as f64) * (c as f64);
    }

    let mut sum_bg = 0.0f64;
    let mut weight_bg = 0.0f64;
    let mut best_var = -1.0f64;
    let mut best_t = 128u8;

    for (t, &c) in hist.iter().enumerate() {
        weight_bg += c as f64;
        if weight_bg == 0.0 {
            continue;
        }
        let weight_fg = total - weight_bg;
        if weight_fg == 0.0 {
            break;
        }
        sum_bg += (t as f64) * (c as f64);
        let mean_bg = sum_bg / weight_bg;
        let mean_fg = (sum_all - sum_bg) / weight_fg;
        let diff = mean_bg - mean_fg;
        let between_var = weight_bg * weight_fg * diff * diff;
        if between_var > best_var {
            best_var = between_var;
            best_t = t as u8;
        }
    }
    best_t
}

/// Seuillage doux autour du seuil d'Otsu (préserve un anti-aliasing léger
/// indispensable au moteur WinRT OCR).
fn soft_otsu_binarize(plane: &[u8], half_band: u8) -> Vec<u8> {
    let t = otsu_threshold(plane) as f32;
    let band = (half_band.max(1)) as f32;
    let lo = (t - band).max(0.0);
    let hi = (t + band).min(255.0);
    let span = (hi - lo).max(1.0);

    plane
        .iter()
        .map(|&v| {
            let vf = v as f32;
            if vf <= lo {
                0
            } else if vf >= hi {
                255
            } else {
                (((vf - lo) / span) * 255.0).round().clamp(0.0, 255.0) as u8
            }
        })
        .collect()
}

fn score_ocr_text(text: &str) -> f32 {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return 0.0;
    }

    let mut total_non_ws = 0usize;
    let mut alnum = 0usize;
    let mut noise = 0usize;
    for ch in trimmed.chars() {
        if ch.is_whitespace() {
            continue;
        }
        total_non_ws += 1;
        if ch.is_alphanumeric() {
            alnum += 1;
        } else if matches!(ch, '|' | '_' | '~' | '^' | '`' | '\u{FFFD}' | '\\') {
            noise += 1;
        }
    }
    if total_non_ws == 0 || alnum == 0 {
        return 0.0;
    }

    let mut valid_words = 0usize;
    let mut single_junk = 0usize;
    for tok in trimmed.split_whitespace() {
        let tok_alnum = tok.chars().filter(|c| c.is_alphanumeric()).count();
        if tok_alnum >= 2 || (tok_alnum == 1 && tok.chars().count() == 1 && tok.chars().all(|c| c.is_ascii_digit() || matches!(c, 'a' | 'A' | 'à' | 'À' | 'y' | 'Y' | 'I'))) {
            valid_words += 1;
        } else if tok_alnum == 0 {
            single_junk += 1;
        }
    }

    let ratio = alnum as f32 / total_non_ws as f32;
    (alnum as f32 * 3.0)
        + (valid_words as f32 * 4.5)
        + (ratio * 18.0)
        - (noise as f32 * 4.0)
        - (single_junk as f32 * 2.5)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ocr_scoring_prefers_clean_text_over_symbol_noise() {
        let clean = "TyroLabs Capture OCR 2026";
        let noisy = "|_~ T^r_L|b$ _ ~";
        assert!(score_ocr_text(clean) > score_ocr_text(noisy));
        assert_eq!(score_ocr_text("   "), 0.0);
        assert_eq!(score_ocr_text("|||___~~~"), 0.0);
    }

    #[test]
    fn color_distance_plane_separates_colored_text_from_colored_bg() {
        // Fond bleu foncé (20, 40, 140) avec un bloc central texte jaune vif (245, 220, 40)
        let mut img = image::RgbaImage::from_pixel(24, 24, image::Rgba([20, 40, 140, 255]));
        for y in 8..16 {
            for x in 8..16 {
                img.put_pixel(x, y, image::Rgba([245, 220, 40, 255]));
            }
        }
        let bg = estimate_border_rgb(&img);
        assert_eq!(bg, [20, 40, 140]);
        let plane = build_color_distance_plane(&img, bg);
        // Fond -> proche de 255 (blanc), texte -> proche de 0 (noir)
        assert!(plane[0] > 200);
        assert!(plane[12 * 24 + 12] < 50);
    }

    #[test]
    fn luminance_plane_inverts_dark_mode_automatically() {
        // Fond sombre (18, 18, 22) avec texte clair (235, 235, 240)
        let mut img = image::RgbaImage::from_pixel(20, 20, image::Rgba([18, 18, 22, 255]));
        for y in 6..14 {
            for x in 6..14 {
                img.put_pixel(x, y, image::Rgba([235, 235, 240, 255]));
            }
        }
        let bg = estimate_border_rgb(&img);
        let plane = build_luminance_plane(&img, bg);
        assert!(plane[0] > 200, "background should become white");
        assert!(plane[10 * 20 + 10] < 50, "light text should become black");
    }
}
