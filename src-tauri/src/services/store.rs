//! Persistance partitionnée par domaine via `tauri-plugin-store`.
//!
//! Chaque domaine écrit dans son propre fichier JSON afin qu'une modification
//! légère (perte de focus fenêtre, frappe dans Notes) ne réécrive jamais un
//! historique de presse-papiers de plusieurs dizaines de milliers d'entrées :
//! - `clipboard_history.json` : historique, réglages et collections clipboard
//! - `notes_store.json`       : notes et collections de notes
//! - `app_settings.json`      : préférences transverses et géométrie fenêtre
//!
//! Les clés legacy présentes dans `clipboard_history.json` sont migrées
//! automatiquement et de manière idempotente au premier démarrage.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

/// Store presse-papiers (conservé sous ce nom pour compatibilité ascendante).
pub const STORE_FILE: &str = "clipboard_history.json";
/// Store dédié aux notes.
pub const NOTES_STORE_FILE: &str = "notes_store.json";
/// Store dédié aux préférences d'application et géométrie fenêtre.
pub const APP_SETTINGS_STORE_FILE: &str = "app_settings.json";

/// File d'écriture sérialisée et coalescée pour une clé de store :
/// - Exécute la sérialisation + écriture disque sur `spawn_blocking` (hors mutex d'état).
/// - Abandonne automatiquement les snapshots obsolètes si une écriture plus récente arrive.
/// - Sérialise les écritures disque pour empêcher qu'un ancien snapshot n'écrase un nouveau.
pub struct CoalescedSaver {
    generation: AtomicU64,
    io_lock: Mutex<()>,
}

impl CoalescedSaver {
    pub const fn new() -> Self {
        Self {
            generation: AtomicU64::new(0),
            io_lock: Mutex::new(()),
        }
    }

    pub fn enqueue<T>(&'static self, app: &AppHandle, file: &'static str, key: &'static str, data: T)
    where
        T: Serialize + Send + 'static,
    {
        let gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let app_handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if self.generation.load(Ordering::SeqCst) != gen {
                return;
            }
            let _guard = self.io_lock.lock().unwrap_or_else(|e| e.into_inner());
            if self.generation.load(Ordering::SeqCst) != gen {
                return;
            }
            if let Ok(store) = app_handle.store(file) {
                store.set(key, serde_json::to_value(&data).unwrap_or_default());
                let _ = store.save();
            }
        });
    }

    /// Variante sensible : chiffre automatiquement la valeur JSON par Windows DPAPI
    /// si `encrypt_at_rest` est activé dans `app_settings.json`.
    pub fn enqueue_sensitive<T>(
        &'static self,
        app: &AppHandle,
        file: &'static str,
        key: &'static str,
        data: T,
    ) where
        T: Serialize + Send + 'static,
    {
        let gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let app_handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if self.generation.load(Ordering::SeqCst) != gen {
                return;
            }
            let _guard = self.io_lock.lock().unwrap_or_else(|e| e.into_inner());
            if self.generation.load(Ordering::SeqCst) != gen {
                return;
            }
            if let Ok(store) = app_handle.store(file) {
                let raw = serde_json::to_value(&data).unwrap_or_default();
                let val = crate::services::crypto::protect_json_value(
                    raw,
                    crate::services::crypto::is_encrypt_at_rest_enabled(),
                );
                store.set(key, val);
                let _ = store.save();
            }
        });
    }

    /// Attend qu'une éventuelle écriture en cours sur cette file soit terminée.
    pub fn wait_idle(&self) {
        let _guard = self.io_lock.lock().unwrap_or_else(|e| e.into_inner());
    }
}

/// Migre une clé legacy vers une clé namespacée dans `STORE_FILE` si besoin.
/// Idempotent : ne fait rien si la clé cible existe déjà.
pub fn migrate_key(app: &AppHandle, legacy: &str, current: &str) {
    let Ok(store) = app.store(STORE_FILE) else {
        return;
    };
    if store.get(current).is_some() {
        return;
    }
    if let Some(value) = store.get(legacy) {
        store.set(current, value);
        store.delete(legacy);
        let _ = store.save();
    }
}

/// Migre une clé depuis l'ancien store monolithique (`STORE_FILE`) vers un
/// store dédié (`target_file`). Idempotent : ne fait rien si déjà présente dans
/// `target_file`.
pub fn migrate_key_between_stores(app: &AppHandle, key: &str, target_file: &str) {
    let Ok(target) = app.store(target_file) else {
        return;
    };
    if target.get(key).is_some() {
        return;
    }
    let Ok(legacy) = app.store(STORE_FILE) else {
        return;
    };
    if let Some(value) = legacy.get(key) {
        target.set(key, value);
        let _ = target.save();
        legacy.delete(key);
        let _ = legacy.save();
    }
}

/// Force la synchronisation disque des trois stores (avant backup ou fermeture).
pub fn flush_all_stores(app: &AppHandle) {
    crate::tools::clipboard::storage::wait_pending_saves();
    crate::tools::notes::storage::wait_pending_saves();
    for file in [STORE_FILE, NOTES_STORE_FILE, APP_SETTINGS_STORE_FILE] {
        if let Ok(store) = app.store(file) {
            let _ = store.save();
        }
    }
}
