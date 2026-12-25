//! Commandes IPC du module Notes (CRUD, collections, assets, export sécurisé).

use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_dialog::DialogExt;

use crate::error::{ToolError, ToolResult};
use crate::models::{Collection, Note, NoteFormat, NotePatch};
use crate::tools::notes::media::{
    assets_dir, delete_note_asset, extract_asset_refs, note_asset_path, save_note_asset,
};
use crate::tools::notes::state::NotesState;
use crate::tools::notes::storage::{save_note_collections, save_notes};

const MAX_EXPORT_MARKDOWN_BYTES: usize = 20 * 1024 * 1024; // 20 MiB

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn collect_refs_excluding(notes: &[Note], excluded_id: &str) -> HashSet<(String, String)> {
    let mut active = HashSet::new();
    for n in notes {
        if n.id == excluded_id {
            continue;
        }
        for pair in extract_asset_refs(&n.body) {
            active.insert(pair);
        }
        if let (Some(h), Some(e)) = (&n.cover_hash, &n.cover_ext) {
            active.insert((h.clone(), e.clone()));
        }
    }
    active
}

// ──── Notes CRUD ────────────────────────────────────────────────────

#[tauri::command]
pub fn get_notes(state: tauri::State<'_, NotesState>) -> Vec<Note> {
    state
        .notes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

#[tauri::command]
pub fn create_note(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    title: String,
    format: Option<NoteFormat>,
    collection_id: Option<String>,
) -> ToolResult<Note> {
    let valid_collection = match collection_id {
        Some(ref cid) if !cid.is_empty() => {
            let cols = state.collections.lock().unwrap_or_else(|e| e.into_inner());
            if cols.iter().any(|c| &c.id == cid) {
                Some(cid.clone())
            } else {
                return Err(ToolError::NotFound("collection introuvable".into()));
            }
        }
        _ => None,
    };

    let note = Note::new(
        title,
        format.unwrap_or(NoteFormat::RichText),
        valid_collection,
    );
    let snapshot = {
        let mut notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        notes.insert(0, note.clone());
        notes.clone()
    };
    save_notes(&app, &snapshot);
    let _ = app.emit("notes://changed", &note);
    Ok(note)
}

#[tauri::command]
pub fn update_note(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    id: String,
    patch: NotePatch,
) -> ToolResult<Note> {
    let valid_collection = match patch.collection_id {
        Some(ref cid) if cid.is_empty() => Some(None),
        Some(ref cid) => {
            let cols = state.collections.lock().unwrap_or_else(|e| e.into_inner());
            if cols.iter().any(|c| &c.id == cid) {
                Some(Some(cid.clone()))
            } else {
                return Err(ToolError::NotFound("collection introuvable".into()));
            }
        }
        None => None,
    };

    let (updated, snapshot, files_to_delete) = {
        let mut notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        let Some(pos) = notes.iter().position(|n| n.id == id) else {
            return Err(ToolError::NotFound("note introuvable".into()));
        };

        let prev_refs: HashSet<(String, String)> =
            extract_asset_refs(&notes[pos].body).into_iter().collect();
        let prev_cover = notes[pos]
            .cover_hash
            .clone()
            .zip(notes[pos].cover_ext.clone());

        {
            let note = &mut notes[pos];
            if let Some(title) = patch.title {
                note.title = title;
            }
            if let Some(body) = patch.body {
                note.body = body;
            }
            if let Some(format) = patch.format {
                note.format = format;
            }
            if let Some(tags) = patch.tags {
                let mut clean: Vec<String> = Vec::new();
                for t in tags {
                    let trimmed = t.trim().to_string();
                    if !trimmed.is_empty()
                        && !clean.iter().any(|x| x.eq_ignore_ascii_case(&trimmed))
                    {
                        clean.push(trimmed);
                    }
                }
                note.tags = clean;
            }
            if let Some(ch) = patch.cover_hash {
                if ch.is_empty() {
                    note.cover_hash = None;
                    note.cover_ext = None;
                } else {
                    note.cover_hash = Some(ch);
                }
            }
            if let Some(ce) = patch.cover_ext {
                if ce.is_empty() {
                    note.cover_ext = None;
                } else {
                    note.cover_ext = Some(ce);
                }
            }
            if let Some(col) = valid_collection {
                note.collection_id = col;
            }
            if let Some(pinned) = patch.pinned {
                note.pinned = pinned;
            }
            note.updated_at = now_millis();
        }

        let updated = notes[pos].clone();
        let new_refs: HashSet<(String, String)> =
            extract_asset_refs(&updated.body).into_iter().collect();
        let new_cover = updated.cover_hash.clone().zip(updated.cover_ext.clone());

        // Collecte des candidats orphelins en O(1) et scan unique des autres notes si besoin.
        let mut candidates: Vec<(String, String)> = prev_refs.difference(&new_refs).cloned().collect();
        if let Some(old_c) = prev_cover {
            if new_cover.as_ref() != Some(&old_c) && !new_refs.contains(&old_c) {
                candidates.push(old_c);
            }
        }

        let files_to_delete = if candidates.is_empty() {
            Vec::new()
        } else {
            let active_elsewhere = collect_refs_excluding(&notes, &id);
            candidates
                .into_iter()
                .filter(|pair| !active_elsewhere.contains(pair))
                .collect()
        };

        (updated, notes.clone(), files_to_delete)
    };

    for (h, e) in files_to_delete {
        delete_note_asset(&app, &h, &e);
    }
    save_notes(&app, &snapshot);
    let _ = app.emit("notes://changed", &updated);
    Ok(updated)
}

#[tauri::command]
pub fn delete_note(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    id: String,
) -> ToolResult<()> {
    let (snapshot, files_to_delete) = {
        let mut notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        let Some(pos) = notes.iter().position(|n| n.id == id) else {
            return Err(ToolError::NotFound("note introuvable".into()));
        };
        let removed = notes.remove(pos);

        let mut candidates: HashSet<(String, String)> =
            extract_asset_refs(&removed.body).into_iter().collect();
        if let (Some(h), Some(e)) = (removed.cover_hash, removed.cover_ext) {
            candidates.insert((h, e));
        }

        let files_to_delete = if candidates.is_empty() {
            Vec::new()
        } else {
            let active_elsewhere = collect_refs_excluding(&notes, "");
            candidates
                .into_iter()
                .filter(|pair| !active_elsewhere.contains(pair))
                .collect()
        };

        (notes.clone(), files_to_delete)
    };

    for (h, e) in files_to_delete {
        delete_note_asset(&app, &h, &e);
    }
    save_notes(&app, &snapshot);
    let _ = app.emit("notes://deleted", &id);
    Ok(())
}

#[tauri::command]
pub fn set_notes_collection(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    note_ids: Vec<String>,
    collection_id: Option<String>,
) -> ToolResult<()> {
    let target = match collection_id {
        Some(ref cid) if !cid.is_empty() => {
            let cols = state.collections.lock().unwrap_or_else(|e| e.into_inner());
            if cols.iter().any(|c| &c.id == cid) {
                Some(cid.clone())
            } else {
                return Err(ToolError::NotFound("collection introuvable".into()));
            }
        }
        _ => None,
    };

    let snapshot = {
        let mut notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        for nid in note_ids {
            if let Some(note) = notes.iter_mut().find(|n| n.id == nid) {
                note.collection_id = target.clone();
                note.sort_order = 0;
            }
        }
        notes.clone()
    };
    save_notes(&app, &snapshot);
    Ok(())
}

// ──── Note Collections ──────────────────────────────────────────────

#[tauri::command]
pub fn get_note_collections(state: tauri::State<'_, NotesState>) -> Vec<Collection> {
    state
        .collections
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

#[tauri::command]
pub fn create_note_collection(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    name: String,
    icon: String,
    color: String,
) -> ToolResult<Collection> {
    let col = Collection::new(name, icon, color);
    let snapshot = {
        let mut cols = state.collections.lock().unwrap_or_else(|e| e.into_inner());
        cols.push(col.clone());
        cols.clone()
    };
    save_note_collections(&app, &snapshot);
    Ok(col)
}

#[tauri::command]
pub fn update_note_collection(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    id: String,
    name: String,
    icon: String,
    color: String,
) -> ToolResult<()> {
    let snapshot = {
        let mut cols = state.collections.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(c) = cols.iter_mut().find(|c| c.id == id) {
            c.name = name;
            c.icon = icon;
            c.color = color;
        }
        cols.clone()
    };
    save_note_collections(&app, &snapshot);
    Ok(())
}

#[tauri::command]
pub fn delete_note_collection(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    id: String,
) -> ToolResult<()> {
    let col_snapshot = {
        let mut cols = state.collections.lock().unwrap_or_else(|e| e.into_inner());
        cols.retain(|c| c.id != id);
        cols.clone()
    };
    save_note_collections(&app, &col_snapshot);

    let notes_snapshot = {
        let mut notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        for note in notes.iter_mut() {
            if note.collection_id.as_deref() == Some(&id) {
                note.collection_id = None;
                note.sort_order = 0;
            }
        }
        notes.clone()
    };
    save_notes(&app, &notes_snapshot);
    Ok(())
}

// ──── Media Assets ──────────────────────────────────────────────────

#[derive(Serialize)]
pub struct SavedAsset {
    pub hash: String,
    pub ext: String,
}

#[tauri::command]
pub async fn save_note_asset_cmd(
    app: AppHandle,
    bytes: Vec<u8>,
    ext: String,
) -> ToolResult<SavedAsset> {
    tauri::async_runtime::spawn_blocking(move || {
        let (hash, ext) = save_note_asset(&app, &bytes, &ext)?;
        Ok(SavedAsset { hash, ext })
    })
    .await
    .map_err(|e| ToolError::Message(format!("save_note_asset join: {e}")))?
}

/// Réutilise une image du presse-papier (`<app_data>/images/<hash>.png`) après
/// validation stricte du `hash` (anti-path traversal).
#[tauri::command]
pub async fn clip_image_to_note_asset(app: AppHandle, hash: String) -> ToolResult<SavedAsset> {
    let src = crate::tools::clipboard::commands::resolve_image_path(&app, &hash)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = std::fs::read(&src)?;
        let (hash, ext) = save_note_asset(&app, &bytes, "png")?;
        Ok(SavedAsset { hash, ext })
    })
    .await
    .map_err(|e| ToolError::Message(format!("clip_image_to_note_asset join: {e}")))?
}

#[tauri::command]
pub fn get_note_asset_path(app: AppHandle, hash: String, ext: String) -> ToolResult<String> {
    let path = note_asset_path(&app, &hash, &ext)?;
    Ok(path.to_string_lossy().into_owned())
}

/// Retourne le dossier `notes_assets` une seule fois afin d'éviter un appel IPC
/// par image embarquée dans les notes.
#[tauri::command]
pub fn get_notes_assets_dir(app: AppHandle) -> ToolResult<String> {
    let dir = assets_dir(&app)?;
    Ok(dir.to_string_lossy().into_owned())
}

// ──── Export sécurisé (dialogue natif piloté côté Rust) ─────────────

/// Ouvre la boîte de dialogue native *Enregistrer sous* côté Rust et écrit le
/// contenu Markdown directement à l'emplacement choisi par l'utilisateur.
/// Retourne `Ok(true)` si le fichier a été enregistré, `Ok(false)` si annulé.
#[tauri::command]
pub async fn export_note_to_markdown_file(
    app: AppHandle,
    window: tauri::WebviewWindow,
    default_filename: String,
    markdown_content: String,
) -> ToolResult<bool> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    if markdown_content.len() > MAX_EXPORT_MARKDOWN_BYTES {
        return Err(ToolError::InvalidInput(
            "contenu de note trop volumineux (max 20 Mo)".into(),
        ));
    }
    let clean_name: String = default_filename
        .trim()
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') && !c.is_control())
        .take(120)
        .collect();
    let final_name = if clean_name.is_empty() {
        "note.md".to_string()
    } else if clean_name.to_ascii_lowercase().ends_with(".md") {
        clean_name
    } else {
        format!("{clean_name}.md")
    };

    tauri::async_runtime::spawn_blocking(move || -> ToolResult<bool> {
        let Some(picked) = app
            .dialog()
            .file()
            .set_file_name(&final_name)
            .add_filter("Markdown", &["md"])
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = picked
            .into_path()
            .map_err(|e| ToolError::Message(format!("chemin invalide: {e}")))?;
        std::fs::write(&path, markdown_content)?;
        Ok(true)
    })
    .await
    .map_err(|e| ToolError::Message(format!("export note join: {e}")))?
}
