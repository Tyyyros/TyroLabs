//! Sauvegarde et restauration complètes des données TyroLabs au format `.zip`.
//!
//! L'archive contient :
//! - `manifest.json` (version, date d'export, compteurs)
//! - `store.json` (copie exacte de `clipboard_history.json` : historique, collections, notes, réglages)
//! - `images/*` (fichiers PNG de l'historique d'images)
//! - `notes_assets/*` (médias embarqués dans les notes)

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_store::StoreExt;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::error::{ToolError, ToolResult};
use crate::services::{app_settings, store::STORE_FILE, tray};
use crate::tools::clipboard::storage::{
    load_collections, load_history, load_settings, CollectionSilo,
};
use crate::tools::clipboard::ClipboardState;
use crate::tools::notes::storage::{load_note_collections, load_notes};
use crate::tools::notes::NotesState;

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

fn add_directory_to_zip(
    zip: &mut ZipWriter<File>,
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
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let entry_name = format!("{prefix}/{name}");
        zip.start_file(&entry_name, options)
            .map_err(|e| ToolError::Message(format!("zip start_file {entry_name}: {e}")))?;
        let bytes = std::fs::read(&path)?;
        zip.write_all(&bytes)?;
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

/// Exporte toutes les données de TyroLabs (store, images, médias de notes)
/// dans une archive `.zip` à l'emplacement choisi par l'utilisateur.
#[tauri::command]
pub async fn export_backup_zip(app: AppHandle, dest_path: String) -> ToolResult<BackupSummary> {
    if dest_path.trim().is_empty() {
        return Err(ToolError::InvalidInput("chemin de destination vide".into()));
    }

    // S'assure que le store disque est parfaitement synchronisé avant lecture.
    if let Ok(store) = app.store(STORE_FILE) {
        let _ = store.save();
    }

    let clips_count = app.state::<ClipboardState>().clips.lock().unwrap().len();
    let notes_count = app.state::<NotesState>().notes.lock().unwrap().len();
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| ToolError::Message(e.to_string()))?;

    tauri::async_runtime::spawn_blocking(move || -> ToolResult<BackupSummary> {
        let out_file = File::create(&dest_path)
            .map_err(|e| ToolError::Message(format!("création zip: {e}")))?;
        let mut zip = ZipWriter::new(out_file);
        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        // Les PNG sont déjà compressés → Stored est beaucoup plus rapide.
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

        let store_path = app_data.join(STORE_FILE);
        let store_bytes = if store_path.exists() {
            std::fs::read(&store_path)?
        } else {
            b"{}".to_vec()
        };
        zip.start_file("store.json", deflated)
            .map_err(|e| ToolError::Message(format!("zip store.json: {e}")))?;
        zip.write_all(&store_bytes)?;

        let images_count = add_directory_to_zip(&mut zip, &app_data.join("images"), "images", stored)?;
        let note_assets_count =
            add_directory_to_zip(&mut zip, &app_data.join("notes_assets"), "notes_assets", stored)?;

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
        zip.start_file("manifest.json", deflated)
            .map_err(|e| ToolError::Message(format!("zip manifest.json: {e}")))?;
        zip.write_all(&manifest_bytes)?;

        zip.finish()
            .map_err(|e| ToolError::Message(format!("zip finish: {e}")))?;

        Ok(summary)
    })
    .await
    .map_err(|e| ToolError::Message(format!("export join: {e}")))?
}

/// Restaure une archive `.zip` précédemment exportée par TyroLabs et recharge
/// tout l'état en mémoire (clips, collections, notes, réglages) sans redémarrer.
#[tauri::command]
pub async fn import_backup_zip(app: AppHandle, src_path: String) -> ToolResult<BackupSummary> {
    if src_path.trim().is_empty() {
        return Err(ToolError::InvalidInput("chemin source vide".into()));
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| ToolError::Message(e.to_string()))?;

    let (images_count, note_assets_count) = tauri::async_runtime::spawn_blocking(move || -> ToolResult<(usize, usize)> {
        let file = File::open(&src_path)
            .map_err(|e| ToolError::Message(format!("ouverture zip: {e}")))?;
        let mut archive = ZipArchive::new(file)
            .map_err(|e| ToolError::Message(format!("archive zip invalide: {e}")))?;

        // 1) Valider la présence et la syntaxe JSON de `store.json` (ou legacy `clipboard_history.json`).
        let store_entry_name = if archive.by_name("store.json").is_ok() {
            "store.json"
        } else if archive.by_name(STORE_FILE).is_ok() {
            STORE_FILE
        } else {
            return Err(ToolError::InvalidInput(
                "archive invalide : store.json introuvable".into(),
            ));
        };

        let mut store_bytes = Vec::new();
        {
            let mut entry = archive
                .by_name(store_entry_name)
                .map_err(|e| ToolError::Message(format!("lecture store.json: {e}")))?;
            entry.read_to_end(&mut store_bytes)?;
        }
        let parsed: serde_json::Value = serde_json::from_slice(&store_bytes)
            .map_err(|e| ToolError::InvalidInput(format!("store.json corrompu: {e}")))?;
        if !parsed.is_object() {
            return Err(ToolError::InvalidInput(
                "store.json invalide (objet attendu)".into(),
            ));
        }

        // 2) Écrire le nouveau store + extraire `images/` et `notes_assets/`.
        std::fs::create_dir_all(&app_data)?;
        std::fs::write(app_data.join(STORE_FILE), &store_bytes)?;

        let img_dir = app_data.join("images");
        let assets_dir = app_data.join("notes_assets");
        std::fs::create_dir_all(&img_dir)?;
        std::fs::create_dir_all(&assets_dir)?;

        let mut images_count = 0usize;
        let mut note_assets_count = 0usize;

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
            let Some(Component::Normal(filename)) = comps.next() else {
                continue;
            };
            // On n'accepte que des fichiers plats dans `images/` et `notes_assets/`.
            if comps.next().is_some() {
                continue;
            }

            let target = if root == "images" {
                images_count += 1;
                img_dir.join(filename)
            } else if root == "notes_assets" {
                note_assets_count += 1;
                assets_dir.join(filename)
            } else {
                continue;
            };

            let mut out = File::create(&target)?;
            std::io::copy(&mut entry, &mut out)?;
        }

        Ok((images_count, note_assets_count))
    })
    .await
    .map_err(|e| ToolError::Message(format!("import join: {e}")))??;

    // 3) Recharger le store Tauri depuis le disque puis hydrater tous les états en mémoire.
    if let Ok(store) = app.store(STORE_FILE) {
        let _ = store.reload();
    }

    let clips = load_history(&app);
    let clips_count = clips.len();
    let clip_settings = load_settings(&app);
    let text_cols = load_collections(&app, CollectionSilo::Text);
    let img_cols = load_collections(&app, CollectionSilo::Image);
    let link_cols = load_collections(&app, CollectionSilo::Link);

    {
        let cb_state = app.state::<ClipboardState>();
        *cb_state.clips.lock().unwrap() = clips;
        *cb_state.settings.lock().unwrap() = clip_settings;
        *cb_state.text_collections.lock().unwrap() = text_cols;
        *cb_state.image_collections.lock().unwrap() = img_cols;
        *cb_state.link_collections.lock().unwrap() = link_cols;
    }

    let notes = load_notes(&app);
    let notes_count = notes.len();
    let note_cols = load_note_collections(&app);
    {
        let n_state = app.state::<NotesState>();
        *n_state.notes.lock().unwrap() = notes;
        *n_state.collections.lock().unwrap() = note_cols;
    }

    let cfg = app_settings::load_app_settings(&app);
    tray::rebuild_tray_menu(&app, &cfg.language);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(cfg.always_on_top);
    }

    let _ = app.emit("app://backup-restored", ());

    Ok(BackupSummary {
        clips_count,
        notes_count,
        images_count,
        note_assets_count,
    })
}
