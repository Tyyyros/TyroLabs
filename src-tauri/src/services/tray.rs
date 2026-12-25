use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Runtime,
};
use tauri_plugin_store::StoreExt;

use crate::services::store::{APP_SETTINGS_STORE_FILE, STORE_FILE};

const SETTINGS_KEY: &str = "app.settings";
const TRAY_ID: &str = "main-tray";

/// Lit la langue persistée pour étiqueter le menu tray dans la langue courante (fallback FR).
fn read_language(app: &tauri::App) -> String {
    for file in [APP_SETTINGS_STORE_FILE, STORE_FILE] {
        if let Ok(store) = app.store(file) {
            if let Some(lang) = store
                .get(SETTINGS_KEY)
                .and_then(|v| v.get("language").and_then(|l| l.as_str()).map(String::from))
            {
                return lang;
            }
        }
    }
    "fr".to_string()
}

struct Labels {
    open: &'static str,
    capture: &'static str,
    capture_normal: &'static str,
    capture_delayed: &'static str,
    capture_ocr: &'static str,
    settings: &'static str,
    quit: &'static str,
    tooltip: &'static str,
}

fn labels(lang: &str) -> Labels {
    if lang == "en" {
        Labels {
            open: "Open TyroLabs",
            capture: "Capture",
            capture_normal: "Normal capture",
            capture_delayed: "Delayed capture (5s)",
            capture_ocr: "OCR capture",
            settings: "Settings",
            quit: "Quit",
            tooltip: "TyroLabs",
        }
    } else {
        Labels {
            open: "Ouvrir TyroLabs",
            capture: "Capture",
            capture_normal: "Capture normale",
            capture_delayed: "Capture différée (5s)",
            capture_ocr: "Capture OCR",
            settings: "Réglages",
            quit: "Quitter",
            tooltip: "TyroLabs",
        }
    }
}

fn build_menu<R: Runtime, M: Manager<R>>(
    manager: &M,
    l: &Labels,
) -> Result<Menu<R>, Box<dyn std::error::Error>> {
    let open_i = MenuItem::with_id(manager, "open", l.open, true, None::<&str>)?;

    let capture_normal_i = MenuItem::with_id(
        manager,
        "capture-normal",
        l.capture_normal,
        true,
        Some("Alt+C"),
    )?;
    let capture_delayed_i = MenuItem::with_id(
        manager,
        "capture-delayed",
        l.capture_delayed,
        true,
        None::<&str>,
    )?;
    let capture_ocr_i =
        MenuItem::with_id(manager, "capture-ocr", l.capture_ocr, true, None::<&str>)?;
    let capture_submenu = Submenu::with_id_and_items(
        manager,
        "capture",
        l.capture,
        true,
        &[&capture_normal_i, &capture_delayed_i, &capture_ocr_i],
    )?;

    let settings_i = MenuItem::with_id(manager, "settings", l.settings, true, None::<&str>)?;
    let quit_i = MenuItem::with_id(manager, "quit", l.quit, true, None::<&str>)?;

    let menu = Menu::with_items(
        manager,
        &[
            &open_i,
            &PredefinedMenuItem::separator(manager)?,
            &capture_submenu,
            &PredefinedMenuItem::separator(manager)?,
            &settings_i,
            &PredefinedMenuItem::separator(manager)?,
            &quit_i,
        ],
    )?;

    Ok(menu)
}

/// Reconstruit le menu tray à chaud lorsque la langue change dans Réglages.
pub fn rebuild_tray_menu(app: &AppHandle, lang: &str) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let l = labels(lang);
    if let Ok(menu) = build_menu(app, &l) {
        let _ = tray.set_menu(Some(menu));
        let _ = tray.set_tooltip(Some(l.tooltip));
    }
}

pub fn setup_tray(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let l = labels(&read_language(app));
    let menu = build_menu(app, &l)?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(l.tooltip)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "settings" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                    let _ = app.emit_to("main", "open-settings", ());
                }
            }
            "capture-normal" => {
                let _ = app.emit_to("main", "tray://capture-normal", ());
            }
            "capture-delayed" => {
                let _ = app.emit_to("main", "tray://capture-delayed", ());
            }
            "capture-ocr" => {
                let _ = app.emit_to("main", "tray://capture-ocr", ());
            }
            "quit" => {
                crate::services::store::flush_all_stores(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    let is_visible = window.is_visible().unwrap_or(false);
                    if is_visible {
                        let _ = window.hide();
                    } else {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            }
        });

    if let Some(icon) = load_tray_icon().or_else(|| app.default_window_icon().cloned()) {
        builder = builder.icon(icon);
    }

    let _tray = builder.build(app)?;

    Ok(())
}

/// Charge l'icône dédiée haute lisibilité (64×64, branches épaissies bord-à-bord)
/// embarquée à la compilation pour le system tray Windows (nette en 16px/24px/HiDPI).
fn load_tray_icon() -> Option<tauri::image::Image<'static>> {
    const TRAY_PNG: &[u8] = include_bytes!("../../icons/tray-icon.png");
    let img = image::load_from_memory(TRAY_PNG).ok()?.to_rgba8();
    let (w, h) = (img.width(), img.height());
    Some(tauri::image::Image::new_owned(img.into_raw(), w, h))
}

/// Charge l'icône principale 128×128 embarquée à la compilation pour forcer
/// `WM_SETICON` sur les fenêtres (barre des tâches & Alt+Tab toujours à jour,
/// même si le cache d'icônes Windows Explorer retient une ancienne version).
pub fn load_app_icon() -> Option<tauri::image::Image<'static>> {
    const APP_PNG: &[u8] = include_bytes!("../../icons/128x128.png");
    let img = image::load_from_memory(APP_PNG).ok()?.to_rgba8();
    let (w, h) = (img.width(), img.height());
    Some(tauri::image::Image::new_owned(img.into_raw(), w, h))
}
