//! Commandes IPC du module Notes (CRUD, collections, assets, export sécurisé).

use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::error::{ToolError, ToolResult};
use crate::models::{Clip, Collection, LinkedClipRef, Note, NoteFormat, NotePatch, NoteRevision};
use crate::tools::clipboard::state::ClipboardState;
use crate::tools::clipboard::storage::save_history;
use crate::tools::notes::media::{
    assets_dir, delete_note_asset, extract_asset_refs, note_asset_path, save_note_asset,
};
use crate::tools::notes::state::NotesState;
use crate::tools::notes::storage::{save_note_collections, save_notes};

const MAX_EXPORT_MARKDOWN_BYTES: usize = 20 * 1024 * 1024; // 20 MiB
const MAX_NOTE_REVISIONS: usize = 15;
const REVISION_MIN_INTERVAL_MS: u64 = 90_000; // 90 s entre 2 snapshots auto

fn push_revision_if_needed(note: &mut Note, prev_title: &str, prev_body: &str, now_ms: u64) {
    if prev_title == note.title && prev_body == note.body {
        return;
    }
    if prev_body.trim().is_empty() && prev_title.trim().is_empty() {
        return;
    }
    let last_ts = note.revisions.first().map(|r| r.saved_at).unwrap_or(0);
    let len_delta = (prev_body.len() as isize - note.body.len() as isize).unsigned_abs();
    if last_ts != 0 && now_ms.saturating_sub(last_ts) < REVISION_MIN_INTERVAL_MS && len_delta < 140 {
        return;
    }
    note.revisions.insert(
        0,
        NoteRevision {
            saved_at: now_ms,
            title: prev_title.to_string(),
            body: prev_body.to_string(),
        },
    );
    note.revisions.truncate(MAX_NOTE_REVISIONS);
}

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
            let prev_title = note.title.clone();
            let prev_body = note.body.clone();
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
            let now = now_millis();
            push_revision_if_needed(note, &prev_title, &prev_body, now);
            note.updated_at = now;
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

/// Déplace la note dans la corbeille (conservée 30 jours avant suppression auto).
#[tauri::command]
pub fn delete_note(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    id: String,
) -> ToolResult<Note> {
    let (updated, snapshot) = {
        let mut notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        let Some(note) = notes.iter_mut().find(|n| n.id == id) else {
            return Err(ToolError::NotFound("note introuvable".into()));
        };
        let now = now_millis();
        note.deleted_at = Some(now);
        note.pinned = false;
        note.updated_at = now;
        (note.clone(), notes.clone())
    };
    save_notes(&app, &snapshot);
    let _ = app.emit("notes://changed", &updated);
    Ok(updated)
}

/// Restaure une note depuis la corbeille.
#[tauri::command]
pub fn restore_note(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    id: String,
) -> ToolResult<Note> {
    let (updated, snapshot) = {
        let mut notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        let Some(note) = notes.iter_mut().find(|n| n.id == id) else {
            return Err(ToolError::NotFound("note introuvable".into()));
        };
        note.deleted_at = None;
        note.updated_at = now_millis();
        (note.clone(), notes.clone())
    };
    save_notes(&app, &snapshot);
    let _ = app.emit("notes://changed", &updated);
    Ok(updated)
}

/// Supprime définitivement une note et nettoie ses médias non référencés
/// ainsi que les `Clip::linked_note_ids` qui y pointaient.
#[tauri::command]
pub fn permanently_delete_note(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    clip_state: tauri::State<'_, ClipboardState>,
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
    cleanup_clip_note_refs(&app, &clip_state, std::slice::from_ref(&id));
    let _ = app.emit("notes://deleted", &id);
    Ok(())
}

/// Vide entièrement la corbeille des notes et nettoie les `Clip::linked_note_ids`.
#[tauri::command]
pub fn empty_notes_trash(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    clip_state: tauri::State<'_, ClipboardState>,
) -> ToolResult<usize> {
    let (removed_ids, snapshot, files_to_delete) = {
        let mut notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        let mut candidates: HashSet<(String, String)> = HashSet::new();
        let mut removed_ids = Vec::new();
        notes.retain(|n| {
            if n.deleted_at.is_some() {
                removed_ids.push(n.id.clone());
                for pair in extract_asset_refs(&n.body) {
                    candidates.insert(pair);
                }
                if let (Some(h), Some(e)) = (&n.cover_hash, &n.cover_ext) {
                    candidates.insert((h.clone(), e.clone()));
                }
                false
            } else {
                true
            }
        });
        let files_to_delete = if candidates.is_empty() {
            Vec::new()
        } else {
            let active = collect_refs_excluding(&notes, "");
            candidates
                .into_iter()
                .filter(|pair| !active.contains(pair))
                .collect()
        };
        (removed_ids, notes.clone(), files_to_delete)
    };

    let count = removed_ids.len();
    for (h, e) in files_to_delete {
        delete_note_asset(&app, &h, &e);
    }
    save_notes(&app, &snapshot);
    cleanup_clip_note_refs(&app, &clip_state, &removed_ids);
    for id in removed_ids {
        let _ = app.emit("notes://deleted", &id);
    }
    Ok(count)
}

fn cleanup_clip_note_refs(app: &AppHandle, clip_state: &ClipboardState, removed_note_ids: &[String]) {
    if removed_note_ids.is_empty() {
        return;
    }
    let removed_set: HashSet<&str> = removed_note_ids.iter().map(String::as_str).collect();
    let updated_snapshot = {
        let mut clips = clip_state.clips.lock().unwrap_or_else(|e| e.into_inner());
        let mut changed = false;
        for clip in clips.iter_mut() {
            let before = clip.linked_note_ids.len();
            clip.linked_note_ids
                .retain(|nid| !removed_set.contains(nid.as_str()));
            if clip.linked_note_ids.len() != before {
                changed = true;
            }
        }
        if changed {
            Some(clips.clone())
        } else {
            None
        }
    };
    if let Some(snap) = updated_snapshot {
        save_history(app, &snap);
        let _ = app.emit("clipboard://links-changed", ());
    }
}

fn classify_clip_kind(clip: &Clip) -> &'static str {
    if clip.clip_type == "image" {
        return "image";
    }
    if clip
        .source_app
        .as_deref()
        .is_some_and(|s| s.eq_ignore_ascii_case("OCR"))
    {
        return "ocr";
    }
    let t = clip.text.trim();
    if (t.starts_with("http://") || t.starts_with("https://"))
        && !t.chars().any(char::is_whitespace)
    {
        return "link";
    }
    "text"
}

fn build_clip_preview(clip: &Clip) -> String {
    if clip.clip_type == "image" {
        let label = clip.text.trim();
        if !label.is_empty() {
            return label.chars().take(120).collect();
        }
        return clip
            .dims
            .clone()
            .unwrap_or_else(|| "Image".to_string());
    }
    let single_line: String = clip
        .text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut preview: String = single_line.chars().take(140).collect();
    if single_line.chars().count() > 140 {
        preview.push('…');
    }
    preview
}

/// Associe un ou plusieurs clips du presse-papiers à une note (relation bidirectionnelle).
#[tauri::command]
pub fn link_clip_to_note(
    app: AppHandle,
    notes_state: tauri::State<'_, NotesState>,
    clip_state: tauri::State<'_, ClipboardState>,
    note_id: String,
    clip_ids: Vec<u64>,
) -> ToolResult<Note> {
    if clip_ids.is_empty() {
        let notes = notes_state.notes.lock().unwrap_or_else(|e| e.into_inner());
        return notes
            .iter()
            .find(|n| n.id == note_id)
            .cloned()
            .ok_or_else(|| ToolError::NotFound("note introuvable".into()));
    }

    let now = now_millis();
    let unique_ids: Vec<u64> = {
        let mut seen = HashSet::new();
        clip_ids
            .into_iter()
            .filter(|id| seen.insert(*id))
            .collect()
    };

    // 1. Collecte les références depuis ClipboardState et ajoute `note_id` sur chaque clip existant.
    let (refs_to_add, clips_snapshot) = {
        let mut clips = clip_state.clips.lock().unwrap_or_else(|e| e.into_inner());
        let mut refs = Vec::new();
        let mut clips_changed = false;
        for cid in &unique_ids {
            if let Some(clip) = clips.iter_mut().find(|c| c.id == *cid) {
                if !clip.linked_note_ids.iter().any(|n| n == &note_id) {
                    clip.linked_note_ids.push(note_id.clone());
                    clips_changed = true;
                }
                refs.push(LinkedClipRef {
                    clip_id: clip.id,
                    clip_kind: classify_clip_kind(clip).to_string(),
                    preview: build_clip_preview(clip),
                    source_app: clip.source_app.clone(),
                    image_hash: clip.hash.clone(),
                    linked_at: now,
                    available: true,
                });
            }
        }
        let snap = if clips_changed {
            Some(clips.clone())
        } else {
            None
        };
        (refs, snap)
    };

    // 2. Met à jour Note::linked_clips.
    let (updated_note, notes_snapshot) = {
        let mut notes = notes_state.notes.lock().unwrap_or_else(|e| e.into_inner());
        let Some(note) = notes.iter_mut().find(|n| n.id == note_id) else {
            return Err(ToolError::NotFound("note introuvable".into()));
        };
        let mut changed = false;
        for r in refs_to_add {
            if let Some(existing) = note
                .linked_clips
                .iter_mut()
                .find(|x| x.clip_id == r.clip_id)
            {
                if !existing.available || existing.preview != r.preview {
                    existing.available = true;
                    existing.preview = r.preview;
                    existing.image_hash = r.image_hash;
                    existing.source_app = r.source_app;
                    changed = true;
                }
            } else {
                note.linked_clips.insert(0, r);
                changed = true;
            }
        }
        if changed {
            note.updated_at = now;
        }
        let updated = note.clone();
        let snap = if changed { Some(notes.clone()) } else { None };
        (updated, snap)
    };

    if let Some(snap) = clips_snapshot {
        save_history(&app, &snap);
        let _ = app.emit("clipboard://links-changed", ());
    }
    if let Some(snap) = notes_snapshot {
        save_notes(&app, &snap);
        let _ = app.emit("notes://changed", &updated_note);
    }

    Ok(updated_note)
}

/// Dissocie un clip d'une note (retire uniquement la liaison de métadonnées, sans toucher à `note.body`).
#[tauri::command]
pub fn unlink_clip_from_note(
    app: AppHandle,
    notes_state: tauri::State<'_, NotesState>,
    clip_state: tauri::State<'_, ClipboardState>,
    note_id: String,
    clip_id: u64,
) -> ToolResult<Note> {
    let now = now_millis();

    let (updated_note, notes_snapshot) = {
        let mut notes = notes_state.notes.lock().unwrap_or_else(|e| e.into_inner());
        let Some(note) = notes.iter_mut().find(|n| n.id == note_id) else {
            return Err(ToolError::NotFound("note introuvable".into()));
        };
        let before = note.linked_clips.len();
        note.linked_clips.retain(|l| l.clip_id != clip_id);
        let changed = note.linked_clips.len() != before;
        if changed {
            note.updated_at = now;
        }
        let updated = note.clone();
        let snap = if changed { Some(notes.clone()) } else { None };
        (updated, snap)
    };

    let clips_snapshot = {
        let mut clips = clip_state.clips.lock().unwrap_or_else(|e| e.into_inner());
        let mut changed = false;
        if let Some(clip) = clips.iter_mut().find(|c| c.id == clip_id) {
            let before = clip.linked_note_ids.len();
            clip.linked_note_ids.retain(|nid| nid != &note_id);
            changed = clip.linked_note_ids.len() != before;
        }
        if changed { Some(clips.clone()) } else { None }
    };

    if let Some(snap) = notes_snapshot {
        save_notes(&app, &snap);
        let _ = app.emit("notes://changed", &updated_note);
    }
    if let Some(snap) = clips_snapshot {
        save_history(&app, &snap);
        let _ = app.emit("clipboard://links-changed", ());
    }

    Ok(updated_note)
}

/// Ouvre la Note du jour locale (`YYYY-MM-DD`) de façon idempotente, ou la crée si absente.
#[tauri::command]
pub fn open_or_create_daily_note(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    title: Option<String>,
    default_body: Option<String>,
    tag: Option<String>,
) -> ToolResult<Note> {
    let now_local = chrono::Local::now();
    let iso_day = now_local.format("%Y-%m-%d").to_string();
    let display_day = now_local.format("%d/%m/%Y").to_string();

    let (note, created_snapshot) = {
        let mut notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(existing) = notes
            .iter()
            .filter(|n| n.deleted_at.is_none() && n.daily_date.as_deref() == Some(&iso_day))
            .max_by_key(|n| n.updated_at)
            .cloned()
        {
            (existing, None)
        } else {
            let note_title = title
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("Journal du {display_day}"));
            let mut n = Note::new(note_title, NoteFormat::RichText, None);
            n.daily_date = Some(iso_day);
            if let Some(body) = default_body {
                n.body = body;
            }
            let clean_tag = tag
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "journal".to_string());
            n.tags.push(clean_tag);
            notes.insert(0, n.clone());
            (n, Some(notes.clone()))
        }
    };

    if let Some(snap) = created_snapshot {
        save_notes(&app, &snap);
        let _ = app.emit("notes://changed", &note);
    }
    Ok(note)
}

/// Relaie un clip depuis la fenêtre `/editor` vers la fenêtre principale `"main"`
/// pour ouvrir `NotePickerModal` sans dupliquer la modale dans l'éditeur.
#[tauri::command]
pub fn send_editor_clip_to_note(app: AppHandle, clip_id: u64) -> ToolResult<()> {
    let _ = app.emit_to("main", "editor://send-to-note", clip_id);
    if let Some(main) = app.get_webview_window("main") {
        if main.is_minimized().unwrap_or(false) {
            let _ = main.unminimize();
        }
        let _ = main.show();
        let _ = main.set_focus();
    }
    Ok(())
}

/// Restaure une révision antérieure d'une note (en sauvegardant d'abord la version actuelle).
#[tauri::command]
pub fn restore_note_revision(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    id: String,
    saved_at: u64,
) -> ToolResult<Note> {
    let (updated, snapshot) = {
        let mut notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        let Some(note) = notes.iter_mut().find(|n| n.id == id) else {
            return Err(ToolError::NotFound("note introuvable".into()));
        };
        let Some(rev) = note
            .revisions
            .iter()
            .find(|r| r.saved_at == saved_at)
            .cloned()
        else {
            return Err(ToolError::NotFound("version introuvable".into()));
        };
        let now = now_millis();
        let prev_title = note.title.clone();
        let prev_body = note.body.clone();
        note.title = rev.title;
        note.body = rev.body;
        note.updated_at = now;
        note.revisions.insert(
            0,
            NoteRevision {
                saved_at: now,
                title: prev_title,
                body: prev_body,
            },
        );
        note.revisions.truncate(MAX_NOTE_REVISIONS);
        (note.clone(), notes.clone())
    };
    save_notes(&app, &snapshot);
    let _ = app.emit("notes://changed", &updated);
    Ok(updated)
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
    if window.label() != "main" && !window.label().starts_with("sticky-") {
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

/// Exporte une note en document HTML autonome propre via dialogue natif Rust.
#[tauri::command]
pub async fn export_note_to_html_file(
    app: AppHandle,
    window: tauri::WebviewWindow,
    default_filename: String,
    html_content: String,
) -> ToolResult<bool> {
    if window.label() != "main" && !window.label().starts_with("sticky-") {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    if html_content.len() > MAX_EXPORT_MARKDOWN_BYTES {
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
        "note.html".to_string()
    } else if clean_name.to_ascii_lowercase().ends_with(".html") {
        clean_name
    } else {
        format!("{clean_name}.html")
    };

    tauri::async_runtime::spawn_blocking(move || -> ToolResult<bool> {
        let Some(picked) = app
            .dialog()
            .file()
            .set_file_name(&final_name)
            .add_filter("HTML", &["html"])
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = picked
            .into_path()
            .map_err(|e| ToolError::Message(format!("chemin invalide: {e}")))?;
        std::fs::write(&path, html_content)?;
        Ok(true)
    })
    .await
    .map_err(|e| ToolError::Message(format!("export html join: {e}")))?
}

/// Ouvre une note détachée en fenêtre flottante toujours au premier plan (Post-it).
/// DOIT être `async` : sous Windows (WebView2), créer une fenêtre dans une commande
/// synchrone bloque le thread UI et provoque une fenêtre blanche figée.
#[tauri::command]
pub async fn open_sticky_note(
    app: AppHandle,
    state: tauri::State<'_, NotesState>,
    note_id: String,
) -> ToolResult<()> {
    let clean_id: String = note_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect();
    if clean_id.is_empty() {
        return Err(ToolError::InvalidInput("identifiant note invalide".into()));
    }
    let note_title = {
        let notes = state.notes.lock().unwrap_or_else(|e| e.into_inner());
        let Some(found) = notes.iter().find(|n| n.id == clean_id) else {
            return Err(ToolError::NotFound("note introuvable".into()));
        };
        found.title.trim().to_string()
    };

    let label = format!("sticky-{clean_id}");
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let window_title = if note_title.is_empty() {
        "TyroLabs — Note".to_string()
    } else {
        format!("TyroLabs — {note_title}")
    };

    let sticky_win = tauri::WebviewWindowBuilder::new(
        &app,
        &label,
        tauri::WebviewUrl::App("/sticky".into()),
    )
    .title(&window_title)
    .inner_size(480.0, 560.0)
    .min_inner_size(320.0, 280.0)
    .center()
    .decorations(false)
    .resizable(true)
    .always_on_top(true)
    .disable_drag_drop_handler()
    .visible(true)
    .build()?;

    if let Some(app_icon) = crate::services::tray::load_app_icon() {
        let _ = sticky_win.set_icon(app_icon);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{push_revision_if_needed, MAX_NOTE_REVISIONS};
    use crate::models::{Note, NoteFormat};

    #[test]
    fn note_revisions_capture_changes_and_enforce_cap() {
        let mut note = Note::new("Initial".into(), NoteFormat::RichText, None);
        note.body = "v0".into();
        for i in 1..=20u64 {
            let prev_t = note.title.clone();
            let prev_b = note.body.clone();
            note.body = format!("version {i}");
            push_revision_if_needed(&mut note, &prev_t, &prev_b, i * 120_000);
        }
        assert_eq!(note.revisions.len(), MAX_NOTE_REVISIONS);
        assert_eq!(note.revisions[0].body, "version 19");
    }
}
