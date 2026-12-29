//! Maintenance disque (statistiques d'espace, purge des images anciennes,
//! nettoyage des médias orphelins) et vérification des mises à jour GitHub Releases.

use std::collections::HashSet;
use std::path::Path;
use std::sync::OnceLock;
use std::time::Duration;

use chrono::{Duration as ChronoDuration, Local, NaiveDate};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::error::{ToolError, ToolResult};
use crate::services::store::{
    flush_all_stores, APP_SETTINGS_STORE_FILE, NOTES_STORE_FILE, STORE_FILE,
};
use crate::tools::clipboard::storage::{delete_image_file, save_history};
use crate::tools::clipboard::ClipboardState;
use crate::tools::notes::media::extract_asset_refs;
use crate::tools::notes::NotesState;

#[derive(Serialize, Clone, Debug)]
pub struct StorageStats {
    pub clipboard_store_bytes: u64,
    pub notes_store_bytes: u64,
    pub settings_store_bytes: u64,
    pub images_bytes: u64,
    pub images_count: usize,
    pub thumbs_bytes: u64,
    pub thumbs_count: usize,
    pub notes_assets_bytes: u64,
    pub notes_assets_count: usize,
    pub total_bytes: u64,
}

#[derive(Serialize, Clone, Debug)]
pub struct PurgeResult {
    pub removed_clips: usize,
    pub removed_files: usize,
    pub freed_bytes: u64,
}

#[derive(Serialize, Clone, Debug)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_url: String,
    pub published_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installer_url: Option<String>,
}

fn file_size_or_zero(path: &Path) -> u64 {
    std::fs::symlink_metadata(path)
        .ok()
        .filter(|m| m.file_type().is_file())
        .map(|m| m.len())
        .unwrap_or(0)
}

fn dir_stats_shallow(dir: &Path) -> (u64, usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return (0, 0);
    };
    let mut bytes = 0u64;
    let mut count = 0usize;
    for entry in entries.flatten() {
        if let Ok(meta) = std::fs::symlink_metadata(entry.path()) {
            if meta.file_type().is_file() {
                bytes = bytes.saturating_add(meta.len());
                count += 1;
            }
        }
    }
    (bytes, count)
}

#[tauri::command]
pub async fn get_storage_stats(app: AppHandle) -> ToolResult<StorageStats> {
    let app_data = app.path().app_data_dir()?;
    tauri::async_runtime::spawn_blocking(move || {
        let clipboard_store_bytes = file_size_or_zero(&app_data.join(STORE_FILE));
        let notes_store_bytes = file_size_or_zero(&app_data.join(NOTES_STORE_FILE));
        let settings_store_bytes = file_size_or_zero(&app_data.join(APP_SETTINGS_STORE_FILE));
        let (images_bytes, images_count) = dir_stats_shallow(&app_data.join("images"));
        let (thumbs_bytes, thumbs_count) =
            dir_stats_shallow(&app_data.join("images").join("thumbs"));
        let (notes_assets_bytes, notes_assets_count) =
            dir_stats_shallow(&app_data.join("notes_assets"));

        let total_bytes = clipboard_store_bytes
            .saturating_add(notes_store_bytes)
            .saturating_add(settings_store_bytes)
            .saturating_add(images_bytes)
            .saturating_add(thumbs_bytes)
            .saturating_add(notes_assets_bytes);

        StorageStats {
            clipboard_store_bytes,
            notes_store_bytes,
            settings_store_bytes,
            images_bytes,
            images_count,
            thumbs_bytes,
            thumbs_count,
            notes_assets_bytes,
            notes_assets_count,
            total_bytes,
        }
    })
    .await
    .map_err(|e| ToolError::Message(format!("storage stats join: {e}")))
}

fn parse_clip_date(raw: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(raw.trim(), "%d/%m/%Y")
        .or_else(|_| NaiveDate::parse_from_str(raw.trim(), "%Y-%m-%d"))
        .ok()
}

/// Purge les captures/images **non épinglées et hors collections** plus vieilles
/// que `older_than_days` jours, et supprime leurs fichiers PNG + miniatures.
#[tauri::command]
pub async fn purge_old_images(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, ClipboardState>,
    older_than_days: u32,
) -> ToolResult<PurgeResult> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    let days = older_than_days.clamp(1, 3650) as i64;
    let cutoff = Local::now().date_naive() - ChronoDuration::days(days);

    let (removed_clips, orphan_hashes) = {
        let mut clips = state.clips.lock().expect("clips mutex");
        let mut removed_hashes = Vec::new();
        let before = clips.len();

        let protected_origins: HashSet<u64> =
            clips.iter().filter_map(|c| c.origin_clip_id).collect();

        clips.retain(|c| {
            let is_image = c.clip_type == "image";
            if !is_image
                || c.pinned
                || c.collection_id.is_some()
                || !c.linked_note_ids.is_empty()
                || protected_origins.contains(&c.id)
            {
                return true;
            }
            let Some(date) = parse_clip_date(&c.date) else {
                return true;
            };
            if date < cutoff {
                if let Some(ref h) = c.hash {
                    removed_hashes.push(h.clone());
                }
                false
            } else {
                true
            }
        });

        let removed_count = before.saturating_sub(clips.len());
        let still_referenced: HashSet<String> = clips
            .iter()
            .filter_map(|c| c.hash.clone())
            .collect();
        if removed_count > 0 {
            save_history(&app, &clips);
        }
        let orphans: Vec<String> = removed_hashes
            .into_iter()
            .filter(|h| !still_referenced.contains(h))
            .collect();
        (removed_count, orphans)
    };

    let app_for_gc = app.clone();
    let (removed_files, freed_bytes) = tauri::async_runtime::spawn_blocking(move || {
        let Ok(app_data) = app_for_gc.path().app_data_dir() else {
            return (0usize, 0u64);
        };
        let mut files = 0usize;
        let mut freed = 0u64;
        for hash in orphan_hashes {
            let png = app_data.join("images").join(format!("{hash}.png"));
            let jpg = app_data
                .join("images")
                .join("thumbs")
                .join(format!("{hash}.jpg"));
            let png_sz = file_size_or_zero(&png);
            let jpg_sz = file_size_or_zero(&jpg);
            if png_sz > 0 {
                files += 1;
                freed = freed.saturating_add(png_sz);
            }
            if jpg_sz > 0 {
                files += 1;
                freed = freed.saturating_add(jpg_sz);
            }
            delete_image_file(&app_for_gc, &hash);
        }
        (files, freed)
    })
    .await
    .map_err(|e| ToolError::Message(format!("purge join: {e}")))?;

    if removed_clips > 0 {
        let _ = app.emit("app://backup-restored", ());
    }

    Ok(PurgeResult {
        removed_clips,
        removed_files,
        freed_bytes,
    })
}

/// Supprime tous les fichiers orphelins dans `images/`, `images/thumbs/` et `notes_assets/`
/// qui ne sont référencés par aucun clip ni aucune note.
#[tauri::command]
pub async fn cleanup_orphan_media(
    app: AppHandle,
    window: tauri::WebviewWindow,
    clip_state: tauri::State<'_, ClipboardState>,
    notes_state: tauri::State<'_, NotesState>,
) -> ToolResult<PurgeResult> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    flush_all_stores(&app);

    let live_clip_hashes: HashSet<String> = {
        let clips = clip_state.clips.lock().expect("clips mutex");
        clips.iter().filter_map(|c| c.hash.clone()).collect()
    };

    let live_note_assets: HashSet<String> = {
        let notes = notes_state.notes.lock().expect("notes mutex");
        let mut set = HashSet::new();
        for note in notes.iter() {
            for (h, ext) in extract_asset_refs(&note.body) {
                set.insert(format!("{h}.{ext}"));
            }
            if let (Some(h), Some(ext)) = (&note.cover_hash, &note.cover_ext) {
                set.insert(format!("{h}.{ext}"));
            }
        }
        set
    };

    let app_data = app.path().app_data_dir()?;
    let (removed_files, freed_bytes) = tauri::async_runtime::spawn_blocking(move || {
        let mut removed = 0usize;
        let mut freed = 0u64;

        // 1) images/*.png
        if let Ok(entries) = std::fs::read_dir(app_data.join("images")) {
            for entry in entries.flatten() {
                let p = entry.path();
                let Ok(meta) = std::fs::symlink_metadata(&p) else {
                    continue;
                };
                if !meta.file_type().is_file() {
                    continue;
                }
                let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                if name == "_staging.png" {
                    continue;
                }
                let keep = name
                    .strip_suffix(".png")
                    .map(|stem| live_clip_hashes.contains(stem))
                    .unwrap_or(false);
                if !keep && std::fs::remove_file(&p).is_ok() {
                    removed += 1;
                    freed = freed.saturating_add(meta.len());
                }
            }
        }

        // 2) images/thumbs/*.jpg
        if let Ok(entries) = std::fs::read_dir(app_data.join("images").join("thumbs")) {
            for entry in entries.flatten() {
                let p = entry.path();
                let Ok(meta) = std::fs::symlink_metadata(&p) else {
                    continue;
                };
                if !meta.file_type().is_file() {
                    continue;
                }
                let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                let keep = name
                    .strip_suffix(".jpg")
                    .map(|stem| live_clip_hashes.contains(stem))
                    .unwrap_or(false);
                if !keep && std::fs::remove_file(&p).is_ok() {
                    removed += 1;
                    freed = freed.saturating_add(meta.len());
                }
            }
        }

        // 3) notes_assets/*
        if let Ok(entries) = std::fs::read_dir(app_data.join("notes_assets")) {
            for entry in entries.flatten() {
                let p = entry.path();
                let Ok(meta) = std::fs::symlink_metadata(&p) else {
                    continue;
                };
                if !meta.file_type().is_file() {
                    continue;
                }
                let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                if !live_note_assets.contains(name) && std::fs::remove_file(&p).is_ok() {
                    removed += 1;
                    freed = freed.saturating_add(meta.len());
                }
            }
        }

        (removed, freed)
    })
    .await
    .map_err(|e| ToolError::Message(format!("orphan gc join: {e}")))?;

    Ok(PurgeResult {
        removed_clips: 0,
        removed_files,
        freed_bytes,
    })
}

// ──────────────────── Vérificateur GitHub Releases (4.5) ─────────────────────

static UPDATE_AGENT: OnceLock<ureq::Agent> = OnceLock::new();

#[derive(Deserialize)]
struct GithubReleaseAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Deserialize)]
struct GithubLatestRelease {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    published_at: String,
    #[serde(default)]
    assets: Vec<GithubReleaseAsset>,
}

fn is_allowed_installer_url(url: &str) -> bool {
    let low = url.to_ascii_lowercase();
    low.starts_with("https://github.com/tyyyros/tyrolabs/releases/download/")
        && low.ends_with(".exe")
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let clean = raw.trim().trim_start_matches(['v', 'V']);
    let core = clean.split('-').next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().unwrap_or("0").parse().ok()?;
    let patch = parts.next().unwrap_or("0").parse().ok()?;
    Some((major, minor, patch))
}

fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(c), Some(l)) => l > c,
        _ => false,
    }
}

#[tauri::command]
pub async fn check_for_updates() -> ToolResult<UpdateCheckResult> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    tauri::async_runtime::spawn_blocking(move || -> ToolResult<UpdateCheckResult> {
        let agent = UPDATE_AGENT.get_or_init(|| {
            ureq::AgentBuilder::new()
                .timeout(Duration::from_secs(5))
                .redirects(2)
                .build()
        });
        let resp = agent
            .get("https://api.github.com/repos/Tyyyros/TyroLabs/releases/latest")
            .set("Accept", "application/vnd.github+json")
            .set("User-Agent", &format!("TyroLabs/{current}"))
            .call()
            .map_err(|e| ToolError::Message(format!("update check failed: {e}")))?;

        let release: GithubLatestRelease = resp
            .into_json()
            .map_err(|e| ToolError::Message(format!("update json invalid: {e}")))?;

        let latest = release.tag_name.trim_start_matches(['v', 'V']).to_string();
        let safe_url = if release
            .html_url
            .to_ascii_lowercase()
            .starts_with("https://github.com/tyyyros/tyrolabs/releases/")
        {
            release.html_url
        } else {
            "https://github.com/Tyyyros/tyrolabs/releases".into()
        };

        let installer_url = release
            .assets
            .into_iter()
            .find(|a| {
                let n = a.name.to_ascii_lowercase();
                n.ends_with(".exe") && is_allowed_installer_url(&a.browser_download_url)
            })
            .map(|a| a.browser_download_url);

        Ok(UpdateCheckResult {
            update_available: is_newer_version(&current, &latest),
            current_version: current,
            latest_version: latest,
            release_url: safe_url,
            published_at: release.published_at,
            installer_url,
        })
    })
    .await
    .map_err(|e| ToolError::Message(format!("update join: {e}")))?
}

/// Télécharge l'installeur officiel Windows depuis GitHub Releases (URL strictement vérifiée)
/// dans `%TEMP%` et le lance pour mettre à jour TyroLabs en 1 clic.
#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    window: tauri::WebviewWindow,
    installer_url: String,
) -> ToolResult<()> {
    if window.label() != "main" {
        return Err(ToolError::InvalidInput("fenêtre non autorisée".into()));
    }
    if !is_allowed_installer_url(&installer_url) {
        return Err(ToolError::InvalidInput(
            "URL d'installeur non autorisée".into(),
        ));
    }

    let dest = std::env::temp_dir().join("TyroLabs_Update_Setup.exe");
    let dest_clone = dest.clone();

    tauri::async_runtime::spawn_blocking(move || -> ToolResult<()> {
        use std::io::{Read, Write};

        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(90))
            .redirects(4)
            .build();
        let resp = agent
            .get(&installer_url)
            .set("User-Agent", concat!("TyroLabs/", env!("CARGO_PKG_VERSION")))
            .call()
            .map_err(|e| ToolError::Message(format!("téléchargement MAJ échoué: {e}")))?;

        const MAX_INSTALLER_BYTES: u64 = 150 * 1024 * 1024; // 150 MiB
        let mut reader = resp.into_reader().take(MAX_INSTALLER_BYTES + 1);
        let mut file = std::fs::File::create(&dest_clone)?;
        let mut buf = [0u8; 64 * 1024];
        let mut written = 0u64;
        loop {
            let n = reader.read(&mut buf)?;
            if n == 0 {
                break;
            }
            written = written.saturating_add(n as u64);
            if written > MAX_INSTALLER_BYTES {
                let _ = std::fs::remove_file(&dest_clone);
                return Err(ToolError::InvalidInput("installeur trop volumineux".into()));
            }
            file.write_all(&buf[..n])?;
        }
        file.flush()?;
        Ok(())
    })
    .await
    .map_err(|e| ToolError::Message(format!("update download join: {e}")))??;

    // Lance l'installeur NSIS et quitte proprement TyroLabs pour laisser la MAJ s'appliquer.
    std::process::Command::new(&dest)
        .spawn()
        .map_err(|e| ToolError::Message(format!("lancement installeur échoué: {e}")))?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_accurately() {
        assert!(is_newer_version("0.7.0", "0.8.0"));
        assert!(is_newer_version("0.7.0", "v1.0.0"));
        assert!(is_newer_version("0.7.0", "0.7.1"));
        assert!(!is_newer_version("0.7.0", "0.7.0"));
        assert!(!is_newer_version("0.8.0", "0.7.9"));
        assert!(!is_newer_version("0.7.0", "not-a-version"));
    }

    #[test]
    fn parses_french_and_iso_clip_dates() {
        assert_eq!(
            parse_clip_date("25/12/2026"),
            NaiveDate::from_ymd_opt(2026, 12, 25)
        );
        assert_eq!(
            parse_clip_date("2026-12-25"),
            NaiveDate::from_ymd_opt(2026, 12, 25)
        );
        assert_eq!(parse_clip_date("invalid"), None);
    }
}
