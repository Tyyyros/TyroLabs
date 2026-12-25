use std::io::BufWriter;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tauri::Emitter;
use tauri::{AppHandle, Manager};

use crate::error::{ToolError, ToolResult};
use crate::models::{next_monotonic_id, now_date_time, Clip, WindowRect};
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

    let was_visible =
        main.is_visible().unwrap_or(false) && !main.is_minimized().unwrap_or(false);
    if was_visible {
        let _ = main.minimize();
    }

    let app_data = app.path().app_data_dir()?;
    let staged_res = tauri::async_runtime::spawn_blocking(move || -> ToolResult<StagedCapture> {
        if was_visible {
            std::thread::sleep(Duration::from_millis(HIDE_REDRAW_MS));
        }

        let screens = screenshots::Screen::all().map_err(|e| e.to_string())?;
        let screen = screens
            .iter()
            .find(|s| s.display_info.x == mpos.x && s.display_info.y == mpos.y)
            .or_else(|| screens.first())
            .ok_or(ToolError::Message("aucun écran détecté".into()))?;

        let staging_dir = app_data.join(CAPTURES_DIR);
        std::fs::create_dir_all(&staging_dir)?;
        let staging_path = staging_dir.join(STAGING_FILE);

        let rgba = capture_monitor_to_disk(screen, &staging_path)?;

        let mright = mpos.x + msize.width as i32;
        let mbottom = mpos.y + msize.height as i32;
        let local_windows: Vec<WindowRect> = get_open_windows()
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
            .collect();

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
            if was_visible {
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

    let logical_pos: tauri::LogicalPosition<f64> = mpos.to_logical(scale);
    let logical_size: tauri::LogicalSize<f64> = msize.to_logical(scale);

    let _ = overlay.set_position(tauri::Position::Logical(logical_pos));
    let _ = overlay.set_size(tauri::Size::Logical(logical_size));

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
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

#[derive(Serialize, Clone)]
struct OcrDonePayload {
    count: usize,
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum OcrErrorPayload {
    Empty,
    Failed { message: String },
}

#[tauri::command]
pub async fn ocr_capture_area(
    app: AppHandle,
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

    restore_main_and_cleanup_staging(&app, &staged.image_path, staged.main_was_visible);

    match result {
        Ok(text) if text.trim().is_empty() => {
            let _ = app.emit_to("main", "capture://ocr-error", OcrErrorPayload::Empty);
            Ok(())
        }
        Ok(text) => {
            let count = text.chars().count();
            let text_clone = text.clone();
            let clip_result = tauri::async_runtime::spawn_blocking(move || {
                let _io_guard = crate::tools::clipboard::clipboard_io_lock()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                arboard::Clipboard::new().and_then(|mut c| c.set_text(text_clone))
            })
            .await
            .map_err(|e| ToolError::Message(format!("ocr clip join: {e}")))?;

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
            let _ = app.emit_to("main", "capture://ocr-done", OcrDonePayload { count });
            Ok(())
        }
        Err(message) => {
            let _ = app.emit_to(
                "main",
                "capture://ocr-error",
                OcrErrorPayload::Failed { message },
            );
            Ok(())
        }
    }
}

pub(crate) fn run_winrt_ocr(rgba: image::RgbaImage) -> ToolResult<String> {
    if rgba.width() == 0
        || rgba.height() == 0
        || rgba.width() > 16_384
        || rgba.height() > 16_384
    {
        return Err(ToolError::InvalidInput("dimensions OCR invalides".into()));
    }
    let w = rgba.width() as i32;
    let h = rgba.height() as i32;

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

    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|e| ToolError::Message(format!("ocr engine: {e}")))?;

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
                std::thread::sleep(Duration::from_millis(15));
            }
            AsyncStatus::Canceled => return Err(ToolError::Message("ocr canceled".into())),
            AsyncStatus::Error => return Err(ToolError::Message("ocr error state".into())),
            _ => return Err(ToolError::Message("ocr unknown status".into())),
        }
    }

    let result = ocr_op
        .GetResults()
        .map_err(|e| ToolError::Message(format!("ocr results: {e}")))?;
    let text = result
        .Text()
        .map_err(|e| ToolError::Message(format!("ocr text: {e}")))?
        .to_string();
    Ok(text)
}
