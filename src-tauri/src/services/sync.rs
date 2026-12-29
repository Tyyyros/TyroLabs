//! Synchronisation multi-PC chiffrée de bout en bout par dossier local
//! (OneDrive, Google Drive, Syncthing, NAS, clé USB — zéro serveur tiers).
//!
//! Format sur disque : `<sync_folder>/tyrolabs_vault.tyrosync` chiffré via
//! `crypto::encrypt_bytes_with_password` (PBKDF2-SHA256 200k + AES-256-GCM).
//! Écriture atomique (`.tmp` → rename) et fusion non-destructive.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_dialog::DialogExt;

use crate::error::{ToolError, ToolResult};
use crate::models::{Clip, Collection, Note, NoteRevision};
use crate::services::app_settings::{self, Snippet};
use crate::services::crypto::{decrypt_backup_bytes, encrypt_backup_bytes};
use crate::services::store::APP_SETTINGS_STORE_FILE;
use crate::tools::clipboard::state::ClipboardState;
use crate::tools::clipboard::storage::{save_collections, save_history, CollectionSilo};
use crate::tools::notes::state::NotesState;
use crate::tools::notes::storage::{save_note_collections, save_notes};
use tauri_plugin_store::StoreExt;

const VAULT_FILE: &str = "tyrolabs_vault.tyrosync";
const VAULT_TMP_FILE: &str = "tyrolabs_vault.tyrosync.tmp";
const MAX_VAULT_BYTES: usize = 64 * 1024 * 1024; // 64 MiB

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
struct SyncVaultPayload {
    version: u32,
    synced_at: u64,
    clips: Vec<Clip>,
    text_collections: Vec<Collection>,
    link_collections: Vec<Collection>,
    notes: Vec<Note>,
    note_collections: Vec<Collection>,
    snippets: Vec<Snippet>,
}

#[derive(Serialize, Clone, Debug)]
pub struct SyncSummary {
    pub clips_total: usize,
    pub notes_total: usize,
    pub snippets_total: usize,
    pub synced_at: u64,
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn merge_collections(local: &[Collection], remote: &[Collection]) -> Vec<Collection> {
    let mut map: HashMap<String, Collection> = HashMap::new();
    for c in remote {
        map.insert(c.id.clone(), c.clone());
    }
    for c in local {
        map.insert(c.id.clone(), c.clone());
    }
    let mut out: Vec<Collection> = map.into_values().collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

fn merge_clips(local: &[Clip], remote: &[Clip], max_history: usize) -> Vec<Clip> {
    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut out: Vec<Clip> = Vec::with_capacity(local.len() + remote.len());

    // Local d'abord (conserve les images locales + priorité pins), puis remote (texte/liens).
    for c in local {
        let key = (
            c.clip_type.clone(),
            c.hash.clone().unwrap_or_else(|| c.text.clone()),
        );
        if seen.insert(key) {
            out.push(c.clone());
        }
    }
    for c in remote {
        // Les images dépendent de leurs fichiers binaires locaux ; on ne duplique pas de hash fantôme.
        if c.clip_type == "image" {
            continue;
        }
        let key = (c.clip_type.clone(), c.text.clone());
        if seen.insert(key) {
            out.push(c.clone());
        } else if let Some(existing) = out
            .iter_mut()
            .find(|x| x.clip_type == c.clip_type && x.text == c.text)
        {
            if c.pinned {
                existing.pinned = true;
            }
            for nid in &c.linked_note_ids {
                if !existing.linked_note_ids.iter().any(|x| x == nid) {
                    existing.linked_note_ids.push(nid.clone());
                }
            }
            if existing.origin_clip_id.is_none() {
                existing.origin_clip_id = c.origin_clip_id;
            }
        }
    }

    out.sort_by_key(|b| std::cmp::Reverse(b.id));
    if max_history > 0 && out.len() > max_history {
        let mut kept = Vec::with_capacity(max_history);
        for c in out {
            if c.pinned
                || c.collection_id.is_some()
                || !c.linked_note_ids.is_empty()
                || kept.len() < max_history
            {
                kept.push(c);
            }
        }
        out = kept;
    }
    out
}

fn merge_notes(local: &[Note], remote: &[Note]) -> Vec<Note> {
    let mut by_id: HashMap<String, Note> = HashMap::new();
    for n in local {
        by_id.insert(n.id.clone(), n.clone());
    }
    for r in remote {
        match by_id.get_mut(&r.id) {
            None => {
                by_id.insert(r.id.clone(), r.clone());
            }
            Some(loc) => {
                // Fusionne les linked_clips (union par clip_id) et préserve daily_date.
                let mut merged_links = loc.linked_clips.clone();
                for rl in &r.linked_clips {
                    if !merged_links.iter().any(|x| x.clip_id == rl.clip_id) {
                        merged_links.push(rl.clone());
                    }
                }
                let merged_daily = loc.daily_date.clone().or_else(|| r.daily_date.clone());

                if r.updated_at > loc.updated_at {
                    // Si les deux PC ont modifié le corps différemment, conserve l'ancienne
                    // version locale en révision pour ne jamais rien perdre.
                    if loc.body != r.body && !loc.body.trim().is_empty() {
                        let mut next = r.clone();
                        next.revisions.insert(
                            0,
                            NoteRevision {
                                saved_at: loc.updated_at,
                                title: loc.title.clone(),
                                body: loc.body.clone(),
                            },
                        );
                        next.revisions.truncate(15);
                        next.linked_clips = merged_links;
                        next.daily_date = merged_daily;
                        *loc = next;
                    } else {
                        let mut next = r.clone();
                        next.linked_clips = merged_links;
                        next.daily_date = merged_daily;
                        *loc = next;
                    }
                } else {
                    loc.linked_clips = merged_links;
                    loc.daily_date = merged_daily;
                    if loc.updated_at > r.updated_at
                        && loc.body != r.body
                        && !r.body.trim().is_empty()
                        && !loc.revisions.iter().any(|rev| rev.saved_at == r.updated_at)
                    {
                        loc.revisions.push(NoteRevision {
                            saved_at: r.updated_at,
                            title: r.title.clone(),
                            body: r.body.clone(),
                        });
                        loc.revisions.truncate(15);
                    }
                }
            }
        }
    }
    let mut out: Vec<Note> = by_id.into_values().collect();
    out.sort_by_key(|b| std::cmp::Reverse(b.updated_at));
    out
}

fn merge_snippets(local: &[Snippet], remote: &[Snippet]) -> Vec<Snippet> {
    let mut by_id: HashMap<String, Snippet> = HashMap::new();
    for s in local {
        by_id.insert(s.id.clone(), s.clone());
    }
    for r in remote {
        match by_id.get(&r.id) {
            Some(loc) if loc.updated_at >= r.updated_at => {}
            _ => {
                by_id.insert(r.id.clone(), r.clone());
            }
        }
    }
    let mut out: Vec<Snippet> = by_id.into_values().collect();
    out.sort_by_key(|b| std::cmp::Reverse(b.updated_at));
    out.truncate(500);
    out
}

/// Ouvre le sélecteur natif de dossier pour choisir l'emplacement de synchronisation.
#[tauri::command]
pub async fn select_sync_folder(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> ToolResult<Option<String>> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().blocking_pick_folder()
    })
    .await
    .map_err(|e| ToolError::Message(format!("pick folder join: {e}")))?;

    let Some(folder) = picked else {
        return Ok(None);
    };
    let path = folder
        .into_path()
        .map_err(|e| ToolError::Message(format!("dossier invalide: {e}")))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Synchronise de manière bidirectionnelle (fusion + chiffrement AES-256-GCM)
/// avec `<sync_folder>/tyrolabs_vault.tyrosync`.
#[tauri::command]
pub async fn sync_folder_now(
    app: AppHandle,
    window: tauri::WebviewWindow,
    clip_state: tauri::State<'_, ClipboardState>,
    notes_state: tauri::State<'_, NotesState>,
    folder: String,
    password: String,
) -> ToolResult<SyncSummary> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    if password.len() < 6 {
        return Err(ToolError::InvalidInput("SYNC_PASSWORD_SHORT".into()));
    }
    let dir = PathBuf::from(folder.trim());
    if !dir.is_dir() {
        return Err(ToolError::NotFound("dossier de synchronisation introuvable".into()));
    }

    let vault_path = dir.join(VAULT_FILE);
    let tmp_path = dir.join(VAULT_TMP_FILE);

    // 1. Charge éventuellement le coffre distant chiffré
    let remote_opt: Option<SyncVaultPayload> = if vault_path.exists() {
        let vp = vault_path.clone();
        let pw = password.clone();
        tauri::async_runtime::spawn_blocking(move || -> ToolResult<SyncVaultPayload> {
            let meta = std::fs::metadata(&vp)?;
            if meta.len() as usize > MAX_VAULT_BYTES {
                return Err(ToolError::InvalidInput("fichier de synchro trop volumineux".into()));
            }
            let encrypted = std::fs::read(&vp)?;
            let plain = decrypt_backup_bytes(&encrypted, &pw)?;
            serde_json::from_slice(&plain)
                .map_err(|e| ToolError::InvalidInput(format!("coffre corrompu: {e}")))
        })
        .await
        .map_err(|e| ToolError::Message(format!("sync read join: {e}")))??
        .into()
    } else {
        None
    };

    // 2. Capture l'état local et fusionne
    let local_clips = clip_state.clips.lock().expect("clips mutex").clone();
    let max_history = clip_state.settings.lock().expect("settings mutex").max_history;
    let local_text_cols = clip_state.text_collections.lock().expect("text_cols").clone();
    let local_link_cols = clip_state.link_collections.lock().expect("link_cols").clone();
    let local_notes = notes_state.notes.lock().expect("notes mutex").clone();
    let local_note_cols = notes_state.collections.lock().expect("note_cols").clone();
    let mut cfg = app_settings::load_app_settings(&app);

    let (merged_clips, merged_tcols, merged_lcols, merged_notes, merged_ncols, merged_snips) =
        if let Some(remote) = remote_opt {
            (
                merge_clips(&local_clips, &remote.clips, max_history),
                merge_collections(&local_text_cols, &remote.text_collections),
                merge_collections(&local_link_cols, &remote.link_collections),
                merge_notes(&local_notes, &remote.notes),
                merge_collections(&local_note_cols, &remote.note_collections),
                merge_snippets(&cfg.snippets, &remote.snippets),
            )
        } else {
            (
                local_clips,
                local_text_cols,
                local_link_cols,
                local_notes,
                local_note_cols,
                cfg.snippets.clone(),
            )
        };

    // 3. Applique en mémoire + persiste localement
    *clip_state.clips.lock().expect("clips mutex") = merged_clips.clone();
    *clip_state.text_collections.lock().expect("text_cols") = merged_tcols.clone();
    *clip_state.link_collections.lock().expect("link_cols") = merged_lcols.clone();
    *notes_state.notes.lock().expect("notes mutex") = merged_notes.clone();
    *notes_state.collections.lock().expect("note_cols") = merged_ncols.clone();

    save_history(&app, &merged_clips);
    save_collections(&app, CollectionSilo::Text, &merged_tcols);
    save_collections(&app, CollectionSilo::Link, &merged_lcols);
    save_notes(&app, &merged_notes);
    save_note_collections(&app, &merged_ncols);

    cfg.snippets = merged_snips.clone();
    cfg.sync_folder = folder.trim().to_string();
    if let Ok(store) = app.store(APP_SETTINGS_STORE_FILE) {
        if let Ok(val) = serde_json::to_value(&cfg) {
            store.set("app.settings", val);
            let _ = store.save();
        }
    }

    // 4. Écrit le coffre chiffré de façon atomique
    let synced_at = now_millis();
    let payload = SyncVaultPayload {
        version: 1,
        synced_at,
        clips: merged_clips
            .iter()
            .filter(|c| c.clip_type != "image")
            .cloned()
            .collect(),
        text_collections: merged_tcols,
        link_collections: merged_lcols,
        notes: merged_notes.clone(),
        note_collections: merged_ncols,
        snippets: merged_snips.clone(),
    };

    let pw_enc = password;
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<()> {
        let json_bytes = serde_json::to_vec(&payload)?;
        let encrypted = encrypt_backup_bytes(&json_bytes, &pw_enc)?;
        std::fs::write(&tmp_path, &encrypted)?;
        std::fs::rename(&tmp_path, &vault_path)?;
        Ok(())
    })
    .await
    .map_err(|e| ToolError::Message(format!("sync write join: {e}")))??;

    let _ = app.emit("app://backup-restored", ());

    Ok(SyncSummary {
        clips_total: merged_clips.len(),
        notes_total: merged_notes.iter().filter(|n| n.deleted_at.is_none()).count(),
        snippets_total: merged_snips.len(),
        synced_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::NoteFormat;

    #[test]
    fn sync_merge_combines_clips_and_preserves_divergent_note_revision() {
        let local_note = Note {
            id: "n1".into(),
            title: "Local".into(),
            format: NoteFormat::RichText,
            body: "corps local".into(),
            tags: vec![],
            date: "01/01".into(),
            time: "10:00".into(),
            updated_at: 1000,
            cover_hash: None,
            cover_ext: None,
            collection_id: None,
            pinned: false,
            sort_order: 0,
            deleted_at: None,
            revisions: vec![],
            linked_clips: vec![],
            daily_date: None,
        };
        let remote_note = Note {
            updated_at: 2000,
            title: "Remote".into(),
            body: "corps distant".into(),
            ..local_note.clone()
        };
        let merged = merge_notes(&[local_note], &[remote_note]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].body, "corps distant");
        assert_eq!(merged[0].revisions.len(), 1);
        assert_eq!(merged[0].revisions[0].body, "corps local");
    }
}
