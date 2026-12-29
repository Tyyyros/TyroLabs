mod error;
mod models;
mod services;
mod tools;

use std::sync::{Arc, Mutex};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WindowEvent};
use tauri_plugin_autostart::ManagerExt;

use crate::services::app_settings;
use crate::services::backup;
use crate::services::hardware::{self, SystemLiveState};
use crate::services::maintenance;
use crate::services::sync;
use crate::services::system::{self, LastExternalWindow};
use crate::services::tray;
use crate::tools::capture::{self, CaptureState};
use crate::tools::clipboard::storage::{
    load_collections, load_history, load_settings, migrate_unified_collections,
    spawn_thumbnail_backfill, CollectionSilo,
};
use crate::tools::clipboard::{self, ClipboardState, SuppressNext, SuppressState};
use crate::tools::notes::storage::{load_note_collections, load_notes};
use crate::tools::notes::{self, NotesState};
use crate::tools::password;
use crate::tools::translator;

const AUTOSTART_ARG: &str = "--autostart";

fn launched_from_autostart() -> bool {
    std::env::args().any(|arg| arg == AUTOSTART_ARG)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let last_text = Arc::new(Mutex::new(String::new()));
    let suppress = Arc::new(Mutex::new(SuppressNext::default()));
    let silent_autostart = launched_from_autostart();

    tauri::Builder::default()
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg(AUTOSTART_ARG)
                .build(),
        )
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(SuppressState(Arc::clone(&suppress)))
        .manage(LastExternalWindow::default())
        .manage(SystemLiveState::default())
        .manage(clipboard::EditorClipState::default())
        .invoke_handler(tauri::generate_handler![
            // services/system : primitives OS partagées
            system::is_production_build,
            system::open_file_or_url,
            system::reveal_in_explorer,
            system::open_in_paint,
            system::get_system_info,
            system::get_public_ip,
            system::toggle_main_window,
            system::paste_to_previous_window,
            // services/hardware : inventaire OCCT & télémétrie live sans UAC
            hardware::get_system_hardware_report,
            hardware::get_system_live_metrics,
            hardware::export_system_report_json,
            hardware::net_dns_lookup,
            hardware::net_tcp_check,
            hardware::net_ping_host,
            // services/maintenance : stats disque, purge, orphelins & vérificateur MAJ
            maintenance::get_storage_stats,
            maintenance::purge_old_images,
            maintenance::cleanup_orphan_media,
            maintenance::check_for_updates,
            maintenance::download_and_install_update,
            // services/sync : synchronisation multi-PC chiffrée par dossier local
            sync::select_sync_folder,
            sync::sync_folder_now,
            // services/backup : export/import complet .zip (dialogues pilotés côté Rust)
            backup::export_backup_zip,
            backup::import_backup_zip,
            // services/app_settings : préférences transverses
            app_settings::get_app_settings,
            app_settings::set_app_settings,
            // tools/clipboard
            clipboard::get_history,
            clipboard::get_clip,
            clipboard::get_clipboard_settings,
            clipboard::update_clipboard_settings,
            clipboard::toggle_pinned,
            clipboard::delete_clips,
            clipboard::update_clip,
            clipboard::suppress_next,
            clipboard::reorder_clip,
            clipboard::add_manual_clip,
            clipboard::get_image_path,
            clipboard::get_images_dir,
            clipboard::get_thumbs_dir,
            clipboard::copy_image_to_clipboard,
            clipboard::copy_images_to_clipboard,
            clipboard::copy_png_bytes_to_clipboard,
            clipboard::ocr_image_clip,
            clipboard::save_edited_image,
            clipboard::open_image_editor,
            clipboard::get_editor_clip_id,
            clipboard::read_clipboard_image_png,
            clipboard::read_clipboard_text,
            clipboard::paste_stack_paste_item,
            clipboard::open_pinned_image,
            clipboard::generate_qr_png,
            clipboard::decode_qr_from_clip,
            clipboard::start_native_image_drag,
            clipboard::import_image_from_bytes,
            clipboard::import_image_from_url,
            clipboard::get_collections,
            clipboard::create_collection,
            clipboard::update_collection,
            clipboard::delete_collection,
            clipboard::set_clips_collection,
            // tools/capture
            capture::prepare_capture,
            capture::get_capture_data,
            capture::cancel_capture,
            capture::save_capture_area,
            capture::ocr_capture_area,
            capture::complete_eyedropper,
            // tools/notes
            notes::get_notes,
            notes::create_note,
            notes::update_note,
            notes::delete_note,
            notes::restore_note,
            notes::permanently_delete_note,
            notes::empty_notes_trash,
            notes::restore_note_revision,
            notes::set_notes_collection,
            notes::get_note_collections,
            notes::create_note_collection,
            notes::update_note_collection,
            notes::delete_note_collection,
            notes::save_note_asset_cmd,
            notes::clip_image_to_note_asset,
            notes::get_note_asset_path,
            notes::get_notes_assets_dir,
            notes::export_note_to_markdown_file,
            notes::export_note_to_html_file,
            notes::open_sticky_note,
            notes::link_clip_to_note,
            notes::unlink_clip_from_note,
            notes::open_or_create_daily_note,
            notes::send_editor_clip_to_note,
            // tools/password
            password::generate_password,
            password::generate_passphrase,
            password::copy_sensitive_password,
            // tools/translator
            translator::translate_text,
        ])
        .setup(move |app| {
            // Charge les préférences en premier (initialise le flag DPAPI encrypt_at_rest).
            let app_cfg = app_settings::load_app_settings(app.handle());

            // Nettoyage d'un éventuel screenshot temporaire laissé par un crash précédent.
            capture::commands::cleanup_stale_staging(app.handle());

            // Migration unique des collections unifiées avant chargement des 3 silos.
            migrate_unified_collections(app.handle());

            let mut history = load_history(app.handle());
            let notes_list = load_notes(app.handle());
            // Réconcilie les références clip -> notes après purge auto 30j de la corbeille.
            {
                let valid_note_ids: std::collections::HashSet<&str> =
                    notes_list.iter().map(|n| n.id.as_str()).collect();
                let mut clips_reconciled = false;
                for clip in &mut history {
                    let before = clip.linked_note_ids.len();
                    clip.linked_note_ids
                        .retain(|nid| valid_note_ids.contains(nid.as_str()));
                    if clip.linked_note_ids.len() != before {
                        clips_reconciled = true;
                    }
                }
                if clips_reconciled {
                    crate::tools::clipboard::storage::save_history(app.handle(), &history);
                }
            }
            let initial_image_hashes: Vec<String> =
                history.iter().filter_map(|c| c.hash.clone()).collect();
            let settings = load_settings(app.handle());
            let text_collections = load_collections(app.handle(), CollectionSilo::Text);
            let image_collections = load_collections(app.handle(), CollectionSilo::Image);
            let link_collections = load_collections(app.handle(), CollectionSilo::Link);
            app.manage(ClipboardState {
                clips: Mutex::new(history),
                settings: Mutex::new(settings),
                text_collections: Mutex::new(text_collections),
                image_collections: Mutex::new(image_collections),
                link_collections: Mutex::new(link_collections),
            });
            app.manage(CaptureState::default());

            let note_collections = load_note_collections(app.handle());
            app.manage(NotesState {
                notes: Mutex::new(notes_list),
                collections: Mutex::new(note_collections),
            });

            let app_handle = app.handle().clone();
            let last = Arc::clone(&last_text);
            let sup = Arc::clone(&suppress);
            clipboard::start_clipboard_watcher(app_handle, last, sup);
            spawn_thumbnail_backfill(app.handle().clone(), initial_image_hashes);
            tray::setup_tray(app)?;

            if !cfg!(debug_assertions) {
                let autolaunch = app.autolaunch();
                if app_cfg.autostart_enabled {
                    let _ = autolaunch.disable();
                    let _ = autolaunch.enable();
                } else if autolaunch.is_enabled().unwrap_or(false) {
                    let _ = autolaunch.disable();
                }
            }

            if let Some(window) = app.get_webview_window("main") {
                if let Some(app_icon) = tray::load_app_icon() {
                    let _ = window.set_icon(app_icon);
                }
                let _ = window.set_always_on_top(app_cfg.always_on_top);

                let mut restored_bounds = false;
                if let Some(b) = app_cfg.window_bounds {
                    if b.width >= 480 && b.height >= 360 {
                        let visible_on_any = window
                            .available_monitors()
                            .ok()
                            .map(|monitors| {
                                monitors.iter().any(|m| {
                                    let mp = m.position();
                                    let ms = m.size();
                                    let right = mp.x + ms.width as i32;
                                    let bottom = mp.y + ms.height as i32;
                                    b.x + 80 > mp.x
                                        && b.x < right - 80
                                        && b.y + 40 > mp.y
                                        && b.y < bottom - 40
                                })
                            })
                            .unwrap_or(false);
                        if visible_on_any {
                            let _ = window.set_size(PhysicalSize::new(b.width, b.height));
                            let _ = window.set_position(PhysicalPosition::new(b.x, b.y));
                            restored_bounds = true;
                        }
                    }
                }

                if !restored_bounds {
                    let margin = 20i32;
                    if let Ok(Some(monitor)) = window.current_monitor() {
                        let monitor_pos = monitor.position();
                        let monitor_size = monitor.size();
                        let scale = monitor.scale_factor();
                        let win_w = (800.0 * scale) as i32;
                        let win_h = (520.0 * scale) as i32;
                        let x = monitor_pos.x + monitor_size.width as i32
                            - win_w
                            - (margin as f64 * scale) as i32;
                        let y = monitor_pos.y + monitor_size.height as i32
                            - win_h
                            - (margin as f64 * scale) as i32
                            - (48.0 * scale) as i32;
                        let _ = window.set_position(PhysicalPosition::new(x, y));
                    }
                }

                #[cfg(windows)]
                unsafe {
                    use windows::core::BOOL;
                    use windows::Win32::Foundation::HWND;
                    use windows::Win32::Graphics::Dwm::{
                        DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED,
                    };
                    if let Ok(tauri_hwnd) = window.hwnd() {
                        let hwnd = HWND(tauri_hwnd.0 as _);
                        let disable = BOOL::from(true);
                        let _ = DwmSetWindowAttribute(
                            hwnd,
                            DWMWA_TRANSITIONS_FORCEDISABLED,
                            &disable as *const _ as *const std::ffi::c_void,
                            std::mem::size_of::<BOOL>() as u32,
                        );
                    }
                }

                if !silent_autostart {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }

            let capture_win = tauri::WebviewWindowBuilder::new(
                app,
                "capture",
                tauri::WebviewUrl::App("/capture".into()),
            )
            .inner_size(800.0, 600.0)
            .position(0.0, 0.0)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .visible(false)
            .build()?;

            #[cfg(windows)]
            unsafe {
                use windows::core::BOOL;
                use windows::Win32::Foundation::HWND;
                use windows::Win32::Graphics::Dwm::{
                    DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED,
                };
                if let Ok(tauri_hwnd) = capture_win.hwnd() {
                    let hwnd = HWND(tauri_hwnd.0 as _);
                    let disable = BOOL::from(true);
                    let _ = DwmSetWindowAttribute(
                        hwnd,
                        DWMWA_TRANSITIONS_FORCEDISABLED,
                        &disable as *const _ as *const std::ffi::c_void,
                        std::mem::size_of::<BOOL>() as u32,
                    );
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                persist_main_window_bounds(window);
                let _ = window.hide();
                api.prevent_close();
            }
            WindowEvent::CloseRequested { api, .. } if window.label() == "capture" => {
                let _ = window.hide();
                api.prevent_close();
            }
            WindowEvent::Focused(false) if window.label() == "main" => {
                persist_main_window_bounds(window);
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("erreur lors du lancement de Tauri");
}

fn persist_main_window_bounds(window: &tauri::Window) {
    if window.is_minimized().unwrap_or(true) || window.is_maximized().unwrap_or(false) {
        return;
    }
    if let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) {
        if size.width >= 480 && size.height >= 360 {
            app_settings::save_window_bounds(
                window.app_handle(),
                app_settings::WindowBounds {
                    x: pos.x,
                    y: pos.y,
                    width: size.width,
                    height: size.height,
                },
            );
        }
    }
}
