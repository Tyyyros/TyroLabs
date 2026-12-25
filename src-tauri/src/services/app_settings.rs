//! Préférences d'application transverses (langue, thème, ambiance, fenêtre, etc.).
//!
//! Persistées dans le store partagé sous la clé `app.settings`. Lues au boot
//! par le frontend et le backend pour hydrater la langue, le thème, les effets
//! d'ambiance, l'ordre de la sidebar et la géométrie de fenêtre.
//!
//! Le setter accepte un *patch partiel* : seuls les champs fournis sont
//! écrasés, les autres conservent leur valeur actuelle.

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

use crate::error::{ToolError, ToolResult};
use crate::services::store::STORE_FILE;
use crate::services::tray;

const KEY: &str = "app.settings";

fn default_true() -> bool {
    true
}

fn default_shortcut_toggle() -> String {
    "Alt+V".into()
}

fn default_shortcut_capture() -> String {
    "Alt+C".into()
}

fn default_shortcut_ocr() -> String {
    "Alt+Shift+C".into()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AppSettings {
    pub language: String,
    pub theme: String,
    /// Ordre custom des items de la sidebar (par id). `None` ⇒ ordre canonique.
    #[serde(default)]
    pub sidebar_order: Option<Vec<String>>,
    /// Active les effets d'ambiance (halos subtils & textures par thème).
    #[serde(default = "default_true")]
    pub ambient_effects: bool,
    /// État "toujours au premier plan" persisté entre les sessions.
    #[serde(default = "default_true")]
    pub always_on_top: bool,
    /// Lancement automatique au démarrage de Windows (activé par défaut).
    #[serde(default = "default_true")]
    pub autostart_enabled: bool,
    /// Dernière position et taille (en pixels physiques) de la fenêtre principale.
    #[serde(default)]
    pub window_bounds: Option<WindowBounds>,
    /// Raccourci global pour afficher/masquer TyroLabs (collage rapide).
    #[serde(default = "default_shortcut_toggle")]
    pub shortcut_toggle: String,
    /// Raccourci global de capture image.
    #[serde(default = "default_shortcut_capture")]
    pub shortcut_capture: String,
    /// Raccourci global de capture OCR.
    #[serde(default = "default_shortcut_ocr")]
    pub shortcut_ocr: String,
    /// Collage automatique dans la fenêtre précédente lors d'une ouverture rapide.
    #[serde(default = "default_true")]
    pub instant_paste: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            language: "fr".into(),
            theme: "command".into(),
            sidebar_order: None,
            ambient_effects: true,
            always_on_top: true,
            autostart_enabled: true,
            window_bounds: None,
            shortcut_toggle: default_shortcut_toggle(),
            shortcut_capture: default_shortcut_capture(),
            shortcut_ocr: default_shortcut_ocr(),
            instant_paste: true,
        }
    }
}

#[derive(Deserialize, Default)]
pub struct AppSettingsPatch {
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default)]
    pub sidebar_order: Option<Vec<String>>,
    #[serde(default)]
    pub ambient_effects: Option<bool>,
    #[serde(default)]
    pub always_on_top: Option<bool>,
    #[serde(default)]
    pub autostart_enabled: Option<bool>,
    #[serde(default)]
    pub window_bounds: Option<WindowBounds>,
    #[serde(default)]
    pub shortcut_toggle: Option<String>,
    #[serde(default)]
    pub shortcut_capture: Option<String>,
    #[serde(default)]
    pub shortcut_ocr: Option<String>,
    #[serde(default)]
    pub instant_paste: Option<bool>,
}

pub fn load_app_settings(app: &AppHandle) -> AppSettings {
    let Ok(store) = app.store(STORE_FILE) else {
        return AppSettings::default();
    };
    store
        .get(KEY)
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

pub fn save_window_bounds(app: &AppHandle, bounds: WindowBounds) {
    let mut current = load_app_settings(app);
    current.window_bounds = Some(bounds);
    if let Ok(store) = app.store(STORE_FILE) {
        if let Ok(val) = serde_json::to_value(&current) {
            store.set(KEY, val);
            let _ = store.save();
        }
    }
}

fn load(app: &AppHandle) -> ToolResult<AppSettings> {
    let store = app
        .store(STORE_FILE)
        .map_err(|e| ToolError::Message(format!("store: {e}")))?;
    Ok(store
        .get(KEY)
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

#[tauri::command]
pub fn get_app_settings(app: AppHandle) -> ToolResult<AppSettings> {
    load(&app)
}

#[tauri::command]
pub fn set_app_settings(app: AppHandle, settings: AppSettingsPatch) -> ToolResult<()> {
    let mut current = load(&app)?;
    let mut lang_changed = false;
    if let Some(language) = settings.language {
        if current.language != language {
            lang_changed = true;
        }
        current.language = language;
    }
    if let Some(theme) = settings.theme {
        current.theme = theme;
    }
    if let Some(sidebar_order) = settings.sidebar_order {
        current.sidebar_order = Some(sidebar_order);
    }
    if let Some(ambient_effects) = settings.ambient_effects {
        current.ambient_effects = ambient_effects;
    }
    if let Some(always_on_top) = settings.always_on_top {
        current.always_on_top = always_on_top;
    }
    if let Some(autostart_enabled) = settings.autostart_enabled {
        current.autostart_enabled = autostart_enabled;
    }
    if let Some(window_bounds) = settings.window_bounds {
        current.window_bounds = Some(window_bounds);
    }
    if let Some(shortcut_toggle) = settings.shortcut_toggle {
        current.shortcut_toggle = shortcut_toggle;
    }
    if let Some(shortcut_capture) = settings.shortcut_capture {
        current.shortcut_capture = shortcut_capture;
    }
    if let Some(shortcut_ocr) = settings.shortcut_ocr {
        current.shortcut_ocr = shortcut_ocr;
    }
    if let Some(instant_paste) = settings.instant_paste {
        current.instant_paste = instant_paste;
    }

    let store = app
        .store(STORE_FILE)
        .map_err(|e| ToolError::Message(format!("store: {e}")))?;
    store.set(KEY, serde_json::to_value(&current)?);
    store
        .save()
        .map_err(|e| ToolError::Message(format!("store save: {e}")))?;

    if lang_changed {
        tray::rebuild_tray_menu(&app, &current.language);
    }

    Ok(())
}
