//! Stockage disque des médias (images insérées dans les notes).
//!
//! Les fichiers vivent dans `<app_data>/notes_assets/<hash>.<ext>` avec liste
//! blanche stricte de formats image raster et contrôle magic-bytes.

use std::path::PathBuf;

use tauri::{AppHandle, Manager};

use crate::error::{ToolError, ToolResult};
use crate::tools::clipboard::storage::{hash_image_bytes, is_valid_hash, MAX_IMAGE_INPUT_BYTES};

const ASSETS_DIR: &str = "notes_assets";
const ALLOWED_IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "bmp"];

pub fn sanitize_ext(ext: &str) -> ToolResult<String> {
    let trimmed = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    if ALLOWED_IMAGE_EXTS.contains(&trimmed.as_str()) {
        Ok(trimmed)
    } else {
        Err(ToolError::InvalidInput(
            "extension d'image non supportée".into(),
        ))
    }
}

pub fn sanitize_hash(hash: &str) -> ToolResult<()> {
    if is_valid_hash(hash) {
        Ok(())
    } else {
        Err(ToolError::InvalidInput("hash invalide".into()))
    }
}

pub fn assets_dir(app: &AppHandle) -> ToolResult<PathBuf> {
    let dir = app.path().app_data_dir()?.join(ASSETS_DIR);
    if !dir.exists() {
        std::fs::create_dir_all(&dir)?;
    }
    Ok(dir)
}

/// Détecte le format réel via magic bytes et retourne l'extension canonique
/// (empêche le dépôt de fichiers non-images déguisés ou SVG/HTML/EXE).
fn detect_safe_image_ext(bytes: &[u8]) -> ToolResult<&'static str> {
    match image::guess_format(bytes) {
        Ok(image::ImageFormat::Png) => Ok("png"),
        Ok(image::ImageFormat::Jpeg) => Ok("jpg"),
        Ok(image::ImageFormat::WebP) => Ok("webp"),
        Ok(image::ImageFormat::Gif) => Ok("gif"),
        Ok(image::ImageFormat::Bmp) => Ok("bmp"),
        _ => Err(ToolError::InvalidInput(
            "contenu image non reconnu ou format non autorisé".into(),
        )),
    }
}

/// Persiste les bytes sur disque après validation taille + magic-bytes
/// et retourne `(hash, ext_normalisée)`.
pub fn save_note_asset(
    app: &AppHandle,
    bytes: &[u8],
    _ext: &str,
) -> ToolResult<(String, String)> {
    if bytes.is_empty() {
        return Err(ToolError::InvalidInput("contenu vide".into()));
    }
    if bytes.len() > MAX_IMAGE_INPUT_BYTES {
        return Err(ToolError::InvalidInput(
            "image trop volumineuse (max 25 Mo)".into(),
        ));
    }
    let ext = detect_safe_image_ext(bytes)?.to_string();
    let hash = hash_image_bytes(bytes);
    let dir = assets_dir(app)?;
    let path = dir.join(format!("{hash}.{ext}"));
    if !path.exists() {
        std::fs::write(&path, bytes)?;
    }
    Ok((hash, ext))
}

pub fn note_asset_path(app: &AppHandle, hash: &str, ext: &str) -> ToolResult<PathBuf> {
    sanitize_hash(hash)?;
    let ext = sanitize_ext(ext)?;
    let path = assets_dir(app)?.join(format!("{hash}.{ext}"));
    if path.exists() {
        Ok(path)
    } else {
        Err(ToolError::NotFound("asset notes introuvable".into()))
    }
}

/// Tente de supprimer un asset. Silencieux si introuvable ou hash/ext invalide.
pub fn delete_note_asset(app: &AppHandle, hash: &str, ext: &str) {
    if sanitize_hash(hash).is_err() {
        return;
    }
    let Ok(ext) = sanitize_ext(ext) else { return };
    if let Ok(dir) = assets_dir(app) {
        let target = dir.join(format!("{hash}.{ext}"));
        if target.parent() == Some(dir.as_path()) {
            let _ = std::fs::remove_file(target);
        }
    }
}

/// Extrait toutes les paires (hash, ext) référencées dans le body d'une note.
pub fn extract_asset_refs(body: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let needles = [
        "note-asset://",
        "notes_assets/",
        "notes_assets\\",
        "notes_assets%5C",
        "notes_assets%5c",
        "notes_assets%2F",
        "notes_assets%2f",
    ];
    let bytes = body.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let matched = needles
            .iter()
            .find(|n| i + n.len() <= bytes.len() && &bytes[i..i + n.len()] == n.as_bytes());
        if let Some(needle) = matched {
            let start = i + needle.len();
            let mut j = start;
            while j < bytes.len() {
                let c = bytes[j] as char;
                if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                    j += 1;
                } else {
                    break;
                }
            }
            if j > start && j < bytes.len() && bytes[j] == b'.' {
                let hash = body[start..j].to_string();
                let ext_start = j + 1;
                let mut k = ext_start;
                while k < bytes.len() {
                    let c = bytes[k] as char;
                    if c.is_ascii_alphanumeric() {
                        k += 1;
                    } else {
                        break;
                    }
                }
                if k > ext_start {
                    let ext = body[ext_start..k].to_string();
                    out.push((hash, ext));
                    i = k;
                    continue;
                }
            }
        }
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::{extract_asset_refs, sanitize_ext};

    #[test]
    fn extracts_hash_and_ext_from_markdown() {
        let body = "![alt](note-asset://img_12345.png) more text ![](note-asset://abc-9.jpg)";
        let refs = extract_asset_refs(body);
        assert_eq!(
            refs,
            vec![
                ("img_12345".to_string(), "png".to_string()),
                ("abc-9".to_string(), "jpg".to_string()),
            ]
        );
    }

    #[test]
    fn ignores_malformed_refs() {
        let body = "note-asset:// note-asset://no_ext note-asset://has.png trailing";
        let refs = extract_asset_refs(body);
        assert_eq!(refs, vec![("has".to_string(), "png".to_string())]);
    }

    #[test]
    fn extracts_asset_localhost_urls_from_richtext() {
        let body = r#"{"type":"image","attrs":{"src":"http://asset.localhost/C%3A%5CUsers%5Cnotes_assets%5Cimg_999.png"}}"#;
        let refs = extract_asset_refs(body);
        assert_eq!(refs, vec![("img_999".to_string(), "png".to_string())]);
    }

    #[test]
    fn rejects_non_raster_extensions() {
        assert!(sanitize_ext("png").is_ok());
        assert!(sanitize_ext(".JPEG").is_ok());
        assert!(sanitize_ext("svg").is_err());
        assert!(sanitize_ext("exe").is_err());
        assert!(sanitize_ext("html").is_err());
    }
}
