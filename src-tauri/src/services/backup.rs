//! Sauvegarde et restauration complètes des données TyroLabs au format `.zip`.
//!
//! Sécurité :
//! - Les boîtes de dialogue Save/Open sont pilotées **côté Rust** (aucun chemin
//!   arbitraire accepté depuis la webview).
//! - Plafonds stricts anti-Zip Bomb (taille par fichier, taille totale, nb d'entrées).
//! - Liste blanche d'extensions image + validation des noms de fichiers (pas de
//!   Zip-Slip, pas d'ADS NTFS `:`, pas de noms réservés Windows).
//! - Extraction atomique en dossier temporaire + assainissement des hashes avant commit.

use std::fs::File;
use std::io::{Cursor, Read, Seek, Write};
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_store::StoreExt;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::error::{ToolError, ToolResult};
use crate::models::{Clip, Note};
use crate::services::store::{
    flush_all_stores, APP_SETTINGS_STORE_FILE, NOTES_STORE_FILE, STORE_FILE,
};
use crate::services::{app_settings, tray};
use crate::tools::clipboard::storage::{
    is_valid_hash, load_collections, load_history, load_settings, migrate_unified_collections,
    spawn_thumbnail_backfill, CollectionSilo,
};
use crate::tools::clipboard::ClipboardState;
use crate::tools::notes::media::sanitize_ext;
use crate::tools::notes::storage::{load_note_collections, load_notes};
use crate::tools::notes::NotesState;

const MAX_STORE_JSON_BYTES: u64 = 50 * 1024 * 1024; // 50 MiB
const MAX_SINGLE_ASSET_BYTES: u64 = 25 * 1024 * 1024; // 25 MiB
const MAX_TOTAL_EXTRACT_BYTES: u64 = 1024 * 1024 * 1024; // 1 GiB
const MAX_ZIP_ENTRIES: usize = 20_000;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BackupSummary {
    pub clips_count: usize,
    pub notes_count: usize,
    pub images_count: usize,
    pub note_assets_count: usize,
}

#[derive(Serialize, Deserialize)]
struct BackupManifest {
    app: String,
    version: String,
    exported_at: String,
    summary: BackupSummary,
}

/// Stream chaque fichier normal (en ignorant les liens symboliques) dans le zip.
fn add_directory_to_zip<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    dir: &Path,
    prefix: &str,
    options: SimpleFileOptions,
) -> ToolResult<usize> {
    if !dir.exists() {
        return Ok(0);
    }
    let mut count = 0usize;
    let entries = std::fs::read_dir(dir)?;
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.file_type().is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let entry_name = format!("{prefix}/{name}");
        zip.start_file(&entry_name, options)
            .map_err(|e| ToolError::Message(format!("zip start_file {entry_name}: {e}")))?;
        let mut src = File::open(&path)?;
        std::io::copy(&mut src, zip)?;
        count += 1;
    }
    Ok(count)
}

fn safe_relative_path(raw: &str) -> Option<PathBuf> {
    let p = Path::new(raw);
    let mut clean = PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::Normal(seg) => clean.push(seg),
            Component::CurDir => {}
            _ => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        None
    } else {
        Some(clean)
    }
}

/// Valide strictement `<hash>.<ext>` pour un fichier extrait dans `images/` ou `notes_assets/`.
fn is_safe_asset_filename(filename: &str, png_only: bool) -> bool {
    if filename.is_empty() || filename.len() > 140 || filename.contains(':') {
        return false;
    }
    let Some((stem, ext)) = filename.rsplit_once('.') else {
        return false;
    };
    if !is_valid_hash(stem) {
        return false;
    }
    // Bloque les noms de périphériques réservés Windows.
    let upper = stem.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        return false;
    }
    if png_only {
        ext.eq_ignore_ascii_case("png")
    } else {
        sanitize_ext(ext).is_ok()
    }
}

fn read_zip_json_limited<R: Read + Seek>(
    archive: &mut ZipArchive<R>,
    name: &str,
) -> ToolResult<Option<serde_json::Map<String, serde_json::Value>>> {
    let mut entry = match archive.by_name(name) {
        Ok(e) => e,
        Err(_) => return Ok(None),
    };
    let mut bytes = Vec::new();
    entry
        .by_ref()
        .take(MAX_STORE_JSON_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_STORE_JSON_BYTES {
        return Err(ToolError::InvalidInput(format!(
            "{name} dépasse la taille maximale autorisée (50 Mo)"
        )));
    }
    let parsed: serde_json::Value = serde_json::from_slice(&bytes)
        .map_err(|e| ToolError::InvalidInput(format!("{name} corrompu: {e}")))?;
    let Some(obj) = parsed.as_object() else {
        return Err(ToolError::InvalidInput(format!(
            "{name} invalide (objet JSON attendu)"
        )));
    };
    Ok(Some(obj.clone()))
}

/// Assainit les hashes de clips et couvertures de notes dans un objet JSON de store
/// pour empêcher toute injection de chemin via une archive externe.
fn sanitize_store_object(obj: &mut serde_json::Map<String, serde_json::Value>) {
    if let Some(val) = obj.get("clipboard.history") {
        if let Ok(mut clips) = serde_json::from_value::<Vec<Clip>>(val.clone()) {
            for clip in &mut clips {
                if let Some(ref h) = clip.hash {
                    if !is_valid_hash(h) {
                        clip.hash = None;
                    }
                }
            }
            if let Ok(cleaned) = serde_json::to_value(&clips) {
                obj.insert("clipboard.history".into(), cleaned);
            }
        }
    }
    if let Some(val) = obj.get("notes.entries") {
        if let Ok(mut notes) = serde_json::from_value::<Vec<Note>>(val.clone()) {
            for note in &mut notes {
                if let Some(ref h) = note.cover_hash {
                    if !is_valid_hash(h) {
                        note.cover_hash = None;
                        note.cover_ext = None;
                    }
                }
                if let Some(ref ext) = note.cover_ext {
                    if sanitize_ext(ext).is_err() {
                        note.cover_hash = None;
                        note.cover_ext = None;
                    }
                }
            }
            if let Ok(cleaned) = serde_json::to_value(&notes) {
                obj.insert("notes.entries".into(), cleaned);
            }
        }
    }
}

/// Exporte toutes les données de TyroLabs (stores, images, médias de notes)
/// dans une archive `.zip` (ou `.tyrobackup` chiffrée AES-256-GCM si un mot de passe
/// est fourni) à l'emplacement choisi via le dialogue système natif.
/// Retourne `Ok(None)` si l'utilisateur annule la boîte de dialogue.
#[tauri::command]
pub async fn export_backup_zip(
    app: AppHandle,
    window: tauri::WebviewWindow,
    password: Option<String>,
) -> ToolResult<Option<BackupSummary>> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }

    let password = password
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(ref pw) = password {
        if pw.chars().count() < 6 {
            return Err(ToolError::InvalidInput("BACKUP_PASSWORD_TOO_SHORT".into()));
        }
    }

    flush_all_stores(&app);

    let clips_count = app
        .state::<ClipboardState>()
        .clips
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .len();
    let notes_count = app
        .state::<NotesState>()
        .notes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .len();
    let app_data = app.path().app_data_dir()?;
    let encrypted = password.is_some();
    let default_name = format!(
        "tyrolabs-backup-{}.{}",
        chrono::Local::now().format("%Y-%m-%d"),
        if encrypted { "tyrobackup" } else { "zip" }
    );
    let app_for_dialog = app.clone();

    tauri::async_runtime::spawn_blocking(move || -> ToolResult<Option<BackupSummary>> {
        let mut dialog = app_for_dialog
            .dialog()
            .file()
            .set_file_name(&default_name);
        dialog = if encrypted {
            dialog.add_filter("TyroLabs Encrypted Backup", &["tyrobackup", "zip"])
        } else {
            dialog.add_filter("TyroLabs Backup", &["zip"])
        };
        let Some(picked) = dialog.blocking_save_file() else {
            return Ok(None);
        };
        let dest_path = picked
            .into_path()
            .map_err(|e| ToolError::Message(format!("chemin invalide: {e}")))?;

        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

        // Fusionne les 3 stores dans `store.json` (en déchiffrant toute enveloppe DPAPI
        // afin que la sauvegarde reste portable vers un autre PC).
        let mut merged = serde_json::Map::new();
        for store_file in [STORE_FILE, NOTES_STORE_FILE, APP_SETTINGS_STORE_FILE] {
            let p = app_data.join(store_file);
            if p.exists() {
                if let Ok(bytes) = std::fs::read(&p) {
                    if let Ok(serde_json::Value::Object(map)) = serde_json::from_slice(&bytes) {
                        for (k, v) in map {
                            let plain = crate::services::crypto::unprotect_json_value(v)
                                .unwrap_or(serde_json::Value::Null);
                            merged.insert(k, plain);
                        }
                    }
                }
            }
        }
        let store_bytes = serde_json::to_vec(&serde_json::Value::Object(merged))?;

        let build_zip = |writer: &mut ZipWriter<&mut dyn WriteSeek>| -> ToolResult<BackupSummary> {
            writer
                .start_file("store.json", deflated)
                .map_err(|e| ToolError::Message(format!("zip store.json: {e}")))?;
            writer.write_all(&store_bytes)?;

            let images_count =
                add_directory_to_zip(writer, &app_data.join("images"), "images", stored)?;
            let note_assets_count = add_directory_to_zip(
                writer,
                &app_data.join("notes_assets"),
                "notes_assets",
                stored,
            )?;

            let summary = BackupSummary {
                clips_count,
                notes_count,
                images_count,
                note_assets_count,
            };
            let manifest = BackupManifest {
                app: "TyroLabs".into(),
                version: env!("CARGO_PKG_VERSION").into(),
                exported_at: chrono::Local::now().to_rfc3339(),
                summary: summary.clone(),
            };
            let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
            writer
                .start_file("manifest.json", deflated)
                .map_err(|e| ToolError::Message(format!("zip manifest.json: {e}")))?;
            writer.write_all(&manifest_bytes)?;
            Ok(summary)
        };

        let summary = if let Some(ref pw) = password {
            let mut cursor = Cursor::new(Vec::<u8>::new());
            let summary = {
                let dyn_writer: &mut dyn WriteSeek = &mut cursor;
                let mut zip = ZipWriter::new(dyn_writer);
                let s = build_zip(&mut zip)?;
                zip.finish()
                    .map_err(|e| ToolError::Message(format!("zip finish: {e}")))?;
                s
            };
            let encrypted_bytes =
                crate::services::crypto::encrypt_backup_bytes(cursor.get_ref(), pw)?;
            std::fs::write(&dest_path, &encrypted_bytes)
                .map_err(|e| ToolError::Message(format!("écriture sauvegarde chiffrée: {e}")))?;
            summary
        } else {
            let mut out_file = File::create(&dest_path)
                .map_err(|e| ToolError::Message(format!("création zip: {e}")))?;
            let dyn_writer: &mut dyn WriteSeek = &mut out_file;
            let mut zip = ZipWriter::new(dyn_writer);
            let s = build_zip(&mut zip)?;
            zip.finish()
                .map_err(|e| ToolError::Message(format!("zip finish: {e}")))?;
            s
        };

        Ok(Some(summary))
    })
    .await
    .map_err(|e| ToolError::Message(format!("export join: {e}")))?
}

trait WriteSeek: Write + Seek {}
impl<T: Write + Seek> WriteSeek for T {}

trait ReadSeek: Read + Seek {}
impl<T: Read + Seek> ReadSeek for T {}

/// Restaure une archive `.zip` ou `.tyrobackup` sélectionnée via le dialogue système
/// natif, avec déchiffrement AES-256-GCM si nécessaire, validation stricte
/// anti-Zip Bomb et permutation atomique. Retourne `Ok(None)` si l'utilisateur annule.
#[tauri::command]
pub async fn import_backup_zip(
    app: AppHandle,
    window: tauri::WebviewWindow,
    password: Option<String>,
) -> ToolResult<Option<BackupSummary>> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }

    let password = password
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    flush_all_stores(&app);
    let app_data = app.path().app_data_dir()?;
    let app_for_dialog = app.clone();

    let extracted = tauri::async_runtime::spawn_blocking(
        move || -> ToolResult<Option<(usize, usize)>> {
            let Some(picked) = app_for_dialog
                .dialog()
                .file()
                .add_filter("TyroLabs Backup", &["zip", "tyrobackup"])
                .blocking_pick_file()
            else {
                return Ok(None);
            };
            let src_path = picked
                .into_path()
                .map_err(|e| ToolError::Message(format!("chemin invalide: {e}")))?;

            let mut header = [0u8; 8];
            {
                let mut f = File::open(&src_path)
                    .map_err(|e| ToolError::Message(format!("ouverture sauvegarde: {e}")))?;
                let _ = f.read(&mut header);
            }

            let mut zip_bytes_opt: Option<Vec<u8>> = None;
            if &header == crate::services::crypto::BACKUP_ENC_MAGIC {
                let Some(ref pw) = password else {
                    return Err(ToolError::InvalidInput("BACKUP_PASSWORD_REQUIRED".into()));
                };
                let raw = std::fs::read(&src_path)
                    .map_err(|e| ToolError::Message(format!("lecture sauvegarde chiffrée: {e}")))?;
                let decrypted = crate::services::crypto::decrypt_backup_bytes(&raw, pw)?;
                zip_bytes_opt = Some(decrypted);
            }

            let mut file_holder;
            let mut cursor_holder;
            let mut archive: ZipArchive<&mut dyn ReadSeek> = if let Some(bytes) = zip_bytes_opt {
                cursor_holder = Cursor::new(bytes);
                let r: &mut dyn ReadSeek = &mut cursor_holder;
                ZipArchive::new(r)
                    .map_err(|e| ToolError::Message(format!("archive zip invalide: {e}")))?
            } else {
                file_holder = File::open(&src_path)
                    .map_err(|e| ToolError::Message(format!("ouverture zip: {e}")))?;
                let r: &mut dyn ReadSeek = &mut file_holder;
                ZipArchive::new(r)
                    .map_err(|e| ToolError::Message(format!("archive zip invalide: {e}")))?
            };

            if archive.len() > MAX_ZIP_ENTRIES {
                return Err(ToolError::InvalidInput(
                    "archive trop volumineuse (trop d'entrées)".into(),
                ));
            }

            // 1) Lire et valider `store.json` (ou legacy `clipboard_history.json`).
            let mut merged_obj = match read_zip_json_limited(&mut archive, "store.json")? {
                Some(obj) => obj,
                None => match read_zip_json_limited(&mut archive, STORE_FILE)? {
                    Some(obj) => obj,
                    None => {
                        return Err(ToolError::InvalidInput(
                            "archive invalide : store.json introuvable".into(),
                        ));
                    }
                },
            };
            sanitize_store_object(&mut merged_obj);

            // Partitionne les clés dans les 3 stores dédiés.
            let mut clip_map = serde_json::Map::new();
            let mut notes_map = serde_json::Map::new();
            let mut settings_map = serde_json::Map::new();
            for (k, v) in merged_obj {
                if k == "app.settings" {
                    settings_map.insert(k, v);
                } else if k.starts_with("notes.") {
                    notes_map.insert(k, v);
                } else {
                    clip_map.insert(k, v);
                }
            }

            // 2) Extraire les médias dans des dossiers temporaires (atomique + limites anti-Zip Bomb).
            std::fs::create_dir_all(&app_data)?;
            let stamp = chrono::Local::now().timestamp_millis();
            let tmp_root = app_data.join(format!("_restore_tmp_{stamp}"));
            let tmp_images = tmp_root.join("images");
            let tmp_assets = tmp_root.join("notes_assets");
            std::fs::create_dir_all(&tmp_images)?;
            std::fs::create_dir_all(&tmp_assets)?;

            let extract_res = (|| -> ToolResult<(usize, usize)> {
                let mut images_count = 0usize;
                let mut note_assets_count = 0usize;
                let mut total_bytes: u64 = 0;

                for i in 0..archive.len() {
                    let mut entry = archive
                        .by_index(i)
                        .map_err(|e| ToolError::Message(format!("zip entry {i}: {e}")))?;
                    if entry.is_dir() {
                        continue;
                    }
                    let Some(rel) = safe_relative_path(entry.name()) else {
                        continue;
                    };
                    let mut comps = rel.components();
                    let Some(Component::Normal(root)) = comps.next() else {
                        continue;
                    };
                    let Some(Component::Normal(filename_os)) = comps.next() else {
                        continue;
                    };
                    if comps.next().is_some() {
                        continue;
                    }
                    let Some(filename) = filename_os.to_str() else {
                        continue;
                    };

                    let (target, is_image) = if root == "images" {
                        if !is_safe_asset_filename(filename, true) {
                            continue;
                        }
                        (tmp_images.join(filename), true)
                    } else if root == "notes_assets" {
                        if !is_safe_asset_filename(filename, false) {
                            continue;
                        }
                        (tmp_assets.join(filename), false)
                    } else {
                        continue;
                    };

                    let mut out = File::create(&target)?;
                    let copied = std::io::copy(
                        &mut entry.by_ref().take(MAX_SINGLE_ASSET_BYTES + 1),
                        &mut out,
                    )?;
                    if copied > MAX_SINGLE_ASSET_BYTES {
                        return Err(ToolError::InvalidInput(
                            "un fichier de l'archive dépasse 25 Mo".into(),
                        ));
                    }
                    total_bytes = total_bytes.saturating_add(copied);
                    if total_bytes > MAX_TOTAL_EXTRACT_BYTES {
                        return Err(ToolError::InvalidInput(
                            "taille totale décompressée dépassée (max 1 Go)".into(),
                        ));
                    }

                    if is_image {
                        images_count += 1;
                    } else {
                        note_assets_count += 1;
                    }
                }
                Ok((images_count, note_assets_count))
            })();

            let (images_count, note_assets_count) = match extract_res {
                Ok(counts) => counts,
                Err(e) => {
                    let _ = std::fs::remove_dir_all(&tmp_root);
                    return Err(e);
                }
            };

            // 3) Commit : remplace les dossiers médias (purge les anciens fichiers orphelins)
            //    et écrit les trois stores JSON validés.
            let img_dir = app_data.join("images");
            let assets_dir = app_data.join("notes_assets");
            let _ = std::fs::remove_dir_all(&img_dir);
            let _ = std::fs::remove_dir_all(&assets_dir);
            std::fs::rename(&tmp_images, &img_dir)?;
            std::fs::rename(&tmp_assets, &assets_dir)?;
            let _ = std::fs::remove_dir_all(&tmp_root);

            std::fs::write(
                app_data.join(STORE_FILE),
                serde_json::to_vec(&serde_json::Value::Object(clip_map))?,
            )?;
            std::fs::write(
                app_data.join(NOTES_STORE_FILE),
                serde_json::to_vec(&serde_json::Value::Object(notes_map))?,
            )?;
            std::fs::write(
                app_data.join(APP_SETTINGS_STORE_FILE),
                serde_json::to_vec(&serde_json::Value::Object(settings_map))?,
            )?;

            Ok(Some((images_count, note_assets_count)))
        },
    )
    .await
    .map_err(|e| ToolError::Message(format!("import join: {e}")))??;

    let Some((images_count, note_assets_count)) = extracted else {
        return Ok(None);
    };

    // 4) Recharger les trois stores Tauri depuis le disque puis hydrater tous les états en mémoire.
    for file in [STORE_FILE, NOTES_STORE_FILE, APP_SETTINGS_STORE_FILE] {
        if let Ok(store) = app.store(file) {
            let _ = store.reload();
        }
    }

    migrate_unified_collections(&app);
    let clips = load_history(&app);
    let clips_count = clips.len();
    let restored_hashes: Vec<String> = clips.iter().filter_map(|c| c.hash.clone()).collect();
    let clip_settings = load_settings(&app);
    let text_cols = load_collections(&app, CollectionSilo::Text);
    let img_cols = load_collections(&app, CollectionSilo::Image);
    let link_cols = load_collections(&app, CollectionSilo::Link);

    {
        let cb_state = app.state::<ClipboardState>();
        *cb_state.clips.lock().unwrap_or_else(|e| e.into_inner()) = clips;
        *cb_state.settings.lock().unwrap_or_else(|e| e.into_inner()) = clip_settings;
        *cb_state
            .text_collections
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = text_cols;
        *cb_state
            .image_collections
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = img_cols;
        *cb_state
            .link_collections
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = link_cols;
    }

    let notes = load_notes(&app);
    let notes_count = notes.len();
    let note_cols = load_note_collections(&app);
    {
        let n_state = app.state::<NotesState>();
        *n_state.notes.lock().unwrap_or_else(|e| e.into_inner()) = notes;
        *n_state
            .collections
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = note_cols;
    }

    let cfg = app_settings::load_app_settings(&app);
    tray::rebuild_tray_menu(&app, &cfg.language);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(cfg.always_on_top);
    }

    spawn_thumbnail_backfill(app.clone(), restored_hashes);

    let _ = app.emit("app://backup-restored", ());

    Ok(Some(BackupSummary {
        clips_count,
        notes_count,
        images_count,
        note_assets_count,
    }))
}
