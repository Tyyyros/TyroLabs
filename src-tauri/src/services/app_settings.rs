//! Préférences d'application transverses (langue, thème, ambiance, fenêtre, etc.).
//!
//! Persistées dans leur propre store (`app_settings.json`) sous la clé
//! `app.settings` afin que le redimensionnement ou la perte de focus de fenêtre
//! ne réécrive jamais l'historique du presse-papiers.

use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_store::StoreExt;

use crate::error::{ToolError, ToolResult};
use crate::services::store::{migrate_key_between_stores, APP_SETTINGS_STORE_FILE};
use crate::services::tray;

const KEY: &str = "app.settings";

static LAST_SAVED_BOUNDS: OnceLock<Mutex<Option<WindowBounds>>> = OnceLock::new();

fn bounds_cache() -> &'static Mutex<Option<WindowBounds>> {
    LAST_SAVED_BOUNDS.get_or_init(|| Mutex::new(None))
}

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

fn default_shortcut_emoji() -> String {
    "Alt+.".into()
}

fn default_shortcut_paste_stack() -> String {
    "Alt+Shift+V".into()
}

fn default_ui_mode() -> String {
    "compact".into()
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct CustomTheme {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub light: bool,
    pub accent: String,
    pub bg: String,
    pub sidebar: String,
    pub surface2: String,
    pub surface3: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Snippet {
    pub id: String,
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub keyword: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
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
    /// Raccourci global pour ouvrir directement l'onglet Emoji & Unicode.
    #[serde(default = "default_shortcut_emoji")]
    pub shortcut_emoji: String,
    /// Raccourci global pour coller l'élément suivant de la file séquentielle (Paste Stack).
    #[serde(default = "default_shortcut_paste_stack")]
    pub shortcut_paste_stack: String,
    /// Collage automatique dans la fenêtre précédente lors d'une ouverture rapide.
    #[serde(default = "default_true")]
    pub instant_paste: bool,
    /// Caractères Emoji / Unicode épinglés en favoris.
    #[serde(default)]
    pub emoji_favorites: Vec<String>,
    /// Historique des derniers Emoji / Unicode copiés.
    #[serde(default)]
    pub emoji_recents: Vec<String>,
    /// Modificateur de teinte de peau sélectionné ("" ou U+1F3FB..U+1F3FF).
    #[serde(default)]
    pub emoji_skin_tone: String,
    /// Onglets/modules facultatifs masqués de la barre latérale.
    #[serde(default)]
    pub disabled_tabs: Vec<String>,
    /// Mode confidentialité (floute texte, liens et images façon wallet crypto).
    #[serde(default)]
    pub privacy_blur: bool,
    /// Révèle temporairement un élément au survol lorsque le mode confidentialité est actif.
    #[serde(default = "default_true")]
    pub privacy_peek_on_hover: bool,
    /// Chiffrement transparent au repos via Windows DPAPI des stores sensibles.
    #[serde(default)]
    pub encrypt_at_rest: bool,
    /// Laisse la fenêtre TyroLabs visible à l'écran lors d'une capture (image ou OCR).
    #[serde(default)]
    pub capture_keep_window_visible: bool,
    /// Modèles / Snippets dynamiques utilisateur (`{date}`, `{time}`, `{clipboard}`, `{uuid}`).
    #[serde(default)]
    pub snippets: Vec<Snippet>,
    /// Dossier local synchronisé (OneDrive, Google Drive, Syncthing, NAS) pour la synchro E2EE.
    #[serde(default)]
    pub sync_folder: String,
    /// Thèmes personnalisés créés ou importés par l'utilisateur.
    #[serde(default)]
    pub custom_themes: Vec<CustomTheme>,
    /// Mode d'affichage de l'interface : "compact" (essentiel) ou "advanced" (complet).
    #[serde(default = "default_ui_mode")]
    pub ui_mode: String,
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
            shortcut_emoji: default_shortcut_emoji(),
            shortcut_paste_stack: default_shortcut_paste_stack(),
            instant_paste: true,
            emoji_favorites: Vec::new(),
            emoji_recents: Vec::new(),
            emoji_skin_tone: String::new(),
            disabled_tabs: Vec::new(),
            privacy_blur: false,
            privacy_peek_on_hover: true,
            encrypt_at_rest: false,
            capture_keep_window_visible: false,
            snippets: Vec::new(),
            sync_folder: String::new(),
            custom_themes: Vec::new(),
            ui_mode: default_ui_mode(),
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
    pub shortcut_toggle: Option<String>,
    #[serde(default)]
    pub shortcut_capture: Option<String>,
    #[serde(default)]
    pub shortcut_ocr: Option<String>,
    #[serde(default)]
    pub shortcut_emoji: Option<String>,
    #[serde(default)]
    pub shortcut_paste_stack: Option<String>,
    #[serde(default)]
    pub instant_paste: Option<bool>,
    #[serde(default)]
    pub emoji_favorites: Option<Vec<String>>,
    #[serde(default)]
    pub emoji_recents: Option<Vec<String>>,
    #[serde(default)]
    pub emoji_skin_tone: Option<String>,
    #[serde(default)]
    pub disabled_tabs: Option<Vec<String>>,
    #[serde(default)]
    pub privacy_blur: Option<bool>,
    #[serde(default)]
    pub privacy_peek_on_hover: Option<bool>,
    #[serde(default)]
    pub encrypt_at_rest: Option<bool>,
    #[serde(default)]
    pub capture_keep_window_visible: Option<bool>,
    #[serde(default)]
    pub snippets: Option<Vec<Snippet>>,
    #[serde(default)]
    pub sync_folder: Option<String>,
    #[serde(default)]
    pub custom_themes: Option<Vec<CustomTheme>>,
    #[serde(default)]
    pub ui_mode: Option<String>,
}

pub fn load_app_settings(app: &AppHandle) -> AppSettings {
    migrate_key_between_stores(app, KEY, APP_SETTINGS_STORE_FILE);
    let Ok(store) = app.store(APP_SETTINGS_STORE_FILE) else {
        return AppSettings::default();
    };
    let settings: AppSettings = store
        .get(KEY)
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();

    let mut cache = bounds_cache().lock().unwrap_or_else(|e| e.into_inner());
    *cache = settings.window_bounds.clone();
    crate::services::crypto::set_encrypt_at_rest_flag(settings.encrypt_at_rest);
    settings
}

/// Persiste la géométrie fenêtre uniquement si elle a réellement changé,
/// sur un thread bloquant dédié (zéro latence sur le thread UI au blur).
pub fn save_window_bounds(app: &AppHandle, bounds: WindowBounds) {
    {
        let mut cache = bounds_cache().lock().unwrap_or_else(|e| e.into_inner());
        if cache.as_ref() == Some(&bounds) {
            return;
        }
        *cache = Some(bounds.clone());
    }

    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut current = load_app_settings(&app_handle);
        if current.window_bounds.as_ref() == Some(&bounds) {
            return;
        }
        current.window_bounds = Some(bounds);
        if let Ok(store) = app_handle.store(APP_SETTINGS_STORE_FILE) {
            if let Ok(val) = serde_json::to_value(&current) {
                store.set(KEY, val);
                let _ = store.save();
            }
        }
    });
}

fn load(app: &AppHandle) -> ToolResult<AppSettings> {
    migrate_key_between_stores(app, KEY, APP_SETTINGS_STORE_FILE);
    let store = app
        .store(APP_SETTINGS_STORE_FILE)
        .map_err(|e| ToolError::Message(format!("store: {e}")))?;
    Ok(store
        .get(KEY)
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

fn validate_shortcut(value: &str) -> ToolResult<String> {
    let trimmed = value.trim();
    if trimmed.len() > 64 || trimmed.chars().any(|c| c.is_control()) {
        return Err(ToolError::InvalidInput("raccourci invalide".into()));
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub fn get_app_settings(app: AppHandle) -> ToolResult<AppSettings> {
    load(&app)
}

#[tauri::command]
pub fn set_app_settings(
    app: AppHandle,
    window: tauri::WebviewWindow,
    settings: AppSettingsPatch,
) -> ToolResult<()> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }

    let mut current = load(&app)?;
    let mut lang_changed = false;
    let mut encrypt_changed = false;
    if let Some(language) = settings.language {
        if language != "fr" && language != "en" {
            return Err(ToolError::InvalidInput("langue non supportée".into()));
        }
        if current.language != language {
            lang_changed = true;
        }
        current.language = language;
    }
    if let Some(theme) = settings.theme {
        let trimmed = theme.trim();
        if trimmed.is_empty()
            || trimmed.len() > 32
            || !trimmed
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(ToolError::InvalidInput("thème invalide".into()));
        }
        current.theme = trimmed.to_string();
    }
    if let Some(sidebar_order) = settings.sidebar_order {
        if sidebar_order.len() > 32
            || sidebar_order.iter().any(|s| {
                s.is_empty()
                    || s.len() > 32
                    || !s
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            })
        {
            return Err(ToolError::InvalidInput("ordre sidebar invalide".into()));
        }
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
    if let Some(shortcut_toggle) = settings.shortcut_toggle {
        current.shortcut_toggle = validate_shortcut(&shortcut_toggle)?;
    }
    if let Some(shortcut_capture) = settings.shortcut_capture {
        current.shortcut_capture = validate_shortcut(&shortcut_capture)?;
    }
    if let Some(shortcut_ocr) = settings.shortcut_ocr {
        current.shortcut_ocr = validate_shortcut(&shortcut_ocr)?;
    }
    if let Some(shortcut_emoji) = settings.shortcut_emoji {
        current.shortcut_emoji = validate_shortcut(&shortcut_emoji)?;
    }
    if let Some(shortcut_paste_stack) = settings.shortcut_paste_stack {
        current.shortcut_paste_stack = validate_shortcut(&shortcut_paste_stack)?;
    }
    if let Some(instant_paste) = settings.instant_paste {
        current.instant_paste = instant_paste;
    }
    if let Some(emoji_favorites) = settings.emoji_favorites {
        current.emoji_favorites = emoji_favorites
            .into_iter()
            .filter(|s| !s.is_empty() && s.len() <= 64 && !s.chars().any(|c| c.is_control()))
            .take(64)
            .collect();
    }
    if let Some(emoji_recents) = settings.emoji_recents {
        current.emoji_recents = emoji_recents
            .into_iter()
            .filter(|s| !s.is_empty() && s.len() <= 64 && !s.chars().any(|c| c.is_control()))
            .take(32)
            .collect();
    }
    if let Some(skin) = settings.emoji_skin_tone {
        const VALID_SKINS: &[&str] = &[
            "",
            "\u{1F3FB}",
            "\u{1F3FC}",
            "\u{1F3FD}",
            "\u{1F3FE}",
            "\u{1F3FF}",
        ];
        if !VALID_SKINS.contains(&skin.as_str()) {
            return Err(ToolError::InvalidInput("teinte de peau invalide".into()));
        }
        current.emoji_skin_tone = skin;
    }
    if let Some(disabled_tabs) = settings.disabled_tabs {
        const OPTIONAL_TABS: &[&str] = &[
            "snippets",
            "notes",
            "graph",
            "password",
            "translation",
            "emoji",
            "devutils",
            "system",
            "capture",
            "ocr",
        ];
        let mut cleaned: Vec<String> = disabled_tabs
            .into_iter()
            .filter(|id| OPTIONAL_TABS.contains(&id.as_str()))
            .collect();
        cleaned.sort();
        cleaned.dedup();
        current.disabled_tabs = cleaned;
    }
    if let Some(privacy_blur) = settings.privacy_blur {
        current.privacy_blur = privacy_blur;
    }
    if let Some(peek) = settings.privacy_peek_on_hover {
        current.privacy_peek_on_hover = peek;
    }
    if let Some(encrypt) = settings.encrypt_at_rest {
        if current.encrypt_at_rest != encrypt {
            encrypt_changed = true;
        }
        current.encrypt_at_rest = encrypt;
    }
    if let Some(keep_visible) = settings.capture_keep_window_visible {
        current.capture_keep_window_visible = keep_visible;
    }
    if let Some(snippets) = settings.snippets {
        current.snippets = snippets
            .into_iter()
            .filter(|s| {
                !s.id.trim().is_empty()
                    && s.id.len() <= 64
                    && s.title.len() <= 160
                    && s.body.len() <= 50_000
                    && s.keyword.len() <= 40
            })
            .take(500)
            .collect();
    }
    if let Some(sync_folder) = settings.sync_folder {
        let trimmed = sync_folder.trim();
        if trimmed.len() <= 400 && !trimmed.chars().any(|c| c.is_control()) {
            current.sync_folder = trimmed.to_string();
        }
    }
    if let Some(custom_themes) = settings.custom_themes {
        let valid_hex = |s: &str| {
            s.len() == 7
                && s.starts_with('#')
                && s[1..].chars().all(|c| c.is_ascii_hexdigit())
        };
        current.custom_themes = custom_themes
            .into_iter()
            .filter(|ct| {
                !ct.id.trim().is_empty()
                    && ct.id.len() <= 32
                    && ct
                        .id
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
                    && !ct.name.trim().is_empty()
                    && ct.name.len() <= 40
                    && valid_hex(&ct.accent)
                    && valid_hex(&ct.bg)
                    && valid_hex(&ct.sidebar)
                    && valid_hex(&ct.surface2)
                    && valid_hex(&ct.surface3)
            })
            .take(30)
            .collect();
    }
    if let Some(ui_mode) = settings.ui_mode {
        if ui_mode != "compact" && ui_mode != "advanced" {
            return Err(ToolError::InvalidInput("mode d'interface invalide".into()));
        }
        current.ui_mode = ui_mode;
    }

    let store = app
        .store(APP_SETTINGS_STORE_FILE)
        .map_err(|e| ToolError::Message(format!("store: {e}")))?;
    store.set(KEY, serde_json::to_value(&current)?);
    store
        .save()
        .map_err(|e| ToolError::Message(format!("store save: {e}")))?;

    if lang_changed {
        tray::rebuild_tray_menu(&app, &current.language);
    }

    if encrypt_changed {
        crate::services::crypto::set_encrypt_at_rest_flag(current.encrypt_at_rest);
        // Ré-écrit immédiatement les stores sensibles sur disque dans le nouveau mode.
        if let Some(clip_state) = app.try_state::<crate::tools::clipboard::ClipboardState>() {
            let clips = clip_state
                .clips
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone();
            crate::tools::clipboard::storage::save_history(&app, &clips);
        }
        if let Some(notes_state) = app.try_state::<crate::tools::notes::NotesState>() {
            let notes = notes_state
                .notes
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone();
            crate::tools::notes::storage::save_notes(&app, &notes);
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_settings_defaults_and_legacy_deserialization() {
        let legacy_json = r#"{"language":"en","theme":"neon"}"#;
        let parsed: AppSettings = serde_json::from_str(legacy_json).expect("legacy JSON");
        assert_eq!(parsed.language, "en");
        assert_eq!(parsed.theme, "neon");
        assert_eq!(parsed.shortcut_emoji, "Alt+.");
        assert!(parsed.emoji_favorites.is_empty());
        assert!(parsed.emoji_recents.is_empty());
        assert_eq!(parsed.emoji_skin_tone, "");
        assert_eq!(parsed.ui_mode, "compact");
    }
}
