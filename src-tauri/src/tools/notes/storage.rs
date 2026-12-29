//! Persistance Notes : entrées et collections dans leur propre fichier
//! `notes_store.json` (migrées automatiquement depuis `clipboard_history.json`
//! au premier démarrage) afin d'éviter toute réécriture de l'historique
//! presse-papiers lors de la frappe dans Notes.

use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

use crate::models::{Collection, Note};
use crate::services::store::{migrate_key_between_stores, CoalescedSaver, NOTES_STORE_FILE};

const NOTES_KEY: &str = "notes.entries";
const COLLECTIONS_KEY: &str = "notes.collections";

static NOTES_SAVER: CoalescedSaver = CoalescedSaver::new();
static COLLECTIONS_SAVER: CoalescedSaver = CoalescedSaver::new();

pub fn wait_pending_saves() {
    NOTES_SAVER.wait_idle();
    COLLECTIONS_SAVER.wait_idle();
}

const TRASH_RETENTION_MS: u64 = 30 * 24 * 60 * 60 * 1000;

pub fn load_notes(app: &AppHandle) -> Vec<Note> {
    migrate_key_between_stores(app, NOTES_KEY, NOTES_STORE_FILE);
    let Ok(store) = app.store(NOTES_STORE_FILE) else {
        return vec![];
    };
    let mut notes: Vec<Note> = store
        .get(NOTES_KEY)
        .and_then(crate::services::crypto::unprotect_json_value)
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();

    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let before = notes.len();
    notes.retain(|n| match n.deleted_at {
        Some(ts) => now_ms.saturating_sub(ts) < TRASH_RETENTION_MS,
        None => true,
    });
    if notes.len() != before {
        save_notes(app, &notes);
    }
    notes
}

pub fn save_notes(app: &AppHandle, notes: &[Note]) {
    NOTES_SAVER.enqueue_sensitive(app, NOTES_STORE_FILE, NOTES_KEY, notes.to_vec());
}

pub fn load_note_collections(app: &AppHandle) -> Vec<Collection> {
    migrate_key_between_stores(app, COLLECTIONS_KEY, NOTES_STORE_FILE);
    let Ok(store) = app.store(NOTES_STORE_FILE) else {
        return vec![];
    };
    store
        .get(COLLECTIONS_KEY)
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

pub fn save_note_collections(app: &AppHandle, collections: &[Collection]) {
    COLLECTIONS_SAVER.enqueue(
        app,
        NOTES_STORE_FILE,
        COLLECTIONS_KEY,
        collections.to_vec(),
    );
}
