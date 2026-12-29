//! Persistance et opérations sur la liste des clips et des collections.
//!
//! Les collections sont stockées dans **trois clés distinctes** (silos) :
//! - `clipboard.collections.text`
//! - `clipboard.collections.image`
//! - `clipboard.collections.link`

use serde::Deserialize;
use std::io::Cursor;
use tauri::{AppHandle, Manager};
use tauri_plugin_store::StoreExt;

use crate::error::{ToolError, ToolResult};
use crate::models::{Clip, ClipboardSettings, Collection};
use crate::services::store::{migrate_key, CoalescedSaver, STORE_FILE};

const HISTORY_KEY: &str = "clipboard.history";
const SETTINGS_KEY: &str = "clipboard.settings";

// Anciennes clés (avant namespacing) — migrées au premier load.
const LEGACY_HISTORY_KEY: &str = "history";
const LEGACY_COLLECTIONS_UNIFIED_KEY: &str = "clipboard.collections";
const LEGACY_COLLECTIONS_GROUPS_KEY: &str = "groups";

/// Plafonds anti-bombe de décompression image (16384×16384 max, 128 MiB alloc max).
pub const MAX_IMAGE_INPUT_BYTES: usize = 25 * 1024 * 1024;
const MAX_IMAGE_DIM: u32 = 16_384;
const MAX_IMAGE_DECODE_ALLOC: u64 = 128 * 1024 * 1024;

static HISTORY_SAVER: CoalescedSaver = CoalescedSaver::new();
static SETTINGS_SAVER: CoalescedSaver = CoalescedSaver::new();
static TEXT_COL_SAVER: CoalescedSaver = CoalescedSaver::new();
static IMAGE_COL_SAVER: CoalescedSaver = CoalescedSaver::new();
static LINK_COL_SAVER: CoalescedSaver = CoalescedSaver::new();

pub fn wait_pending_saves() {
    HISTORY_SAVER.wait_idle();
    SETTINGS_SAVER.wait_idle();
    TEXT_COL_SAVER.wait_idle();
    IMAGE_COL_SAVER.wait_idle();
    LINK_COL_SAVER.wait_idle();
}

/// Identifie un silo de collections.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CollectionSilo {
    Text,
    Image,
    Link,
}

impl CollectionSilo {
    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "text" => Some(Self::Text),
            "image" | "images" => Some(Self::Image),
            "link" | "links" => Some(Self::Link),
            _ => None,
        }
    }

    pub fn store_key(self) -> &'static str {
        match self {
            Self::Text => "clipboard.collections.text",
            Self::Image => "clipboard.collections.image",
            Self::Link => "clipboard.collections.link",
        }
    }

    fn saver(self) -> &'static CoalescedSaver {
        match self {
            Self::Text => &TEXT_COL_SAVER,
            Self::Image => &IMAGE_COL_SAVER,
            Self::Link => &LINK_COL_SAVER,
        }
    }
}

/// Valide qu'un hash d'image est un identifiant sûr (pas de `..`, `/`, `\`, `:`).
pub fn is_valid_hash(hash: &str) -> bool {
    !hash.is_empty()
        && hash.len() <= 128
        && hash
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
}

/// Décode une image en mémoire avec plafonds de dimensions et d'allocation
/// mémoire pour prévenir les bombes de décompression PNG/WebP/JPEG.
pub fn decode_image_limited(raw_bytes: &[u8]) -> ToolResult<image::DynamicImage> {
    if raw_bytes.is_empty() {
        return Err(ToolError::InvalidInput("image vide".into()));
    }
    if raw_bytes.len() > MAX_IMAGE_INPUT_BYTES {
        return Err(ToolError::InvalidInput(
            "image trop volumineuse (max 25 Mo)".into(),
        ));
    }

    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_IMAGE_DIM);
    limits.max_image_height = Some(MAX_IMAGE_DIM);
    limits.max_alloc = Some(MAX_IMAGE_DECODE_ALLOC);

    let mut reader = image::ImageReader::new(Cursor::new(raw_bytes))
        .with_guessed_format()
        .map_err(|e| ToolError::Message(format!("format d'image non reconnu: {e}")))?;
    reader.limits(limits);
    reader
        .decode()
        .map_err(|e| ToolError::Message(format!("décodage image impossible: {e}")))
}

// ── History ──────────────────────────────────────────────────────────

pub fn load_history(app: &AppHandle) -> Vec<Clip> {
    migrate_key(app, LEGACY_HISTORY_KEY, HISTORY_KEY);
    let store = match app.store(STORE_FILE) {
        Ok(s) => s,
        Err(_) => return vec![],
    };
    let mut clips: Vec<Clip> = store
        .get(HISTORY_KEY)
        .and_then(crate::services::crypto::unprotect_json_value)
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    // Assainit tout hash invalide éventuellement issu d'un store corrompu/externe.
    for clip in &mut clips {
        if let Some(ref h) = clip.hash {
            if !is_valid_hash(h) {
                clip.hash = None;
            }
        }
    }
    clips
}

pub fn save_history(app: &AppHandle, history: &[Clip]) {
    HISTORY_SAVER.enqueue_sensitive(app, STORE_FILE, HISTORY_KEY, history.to_vec());
}

pub fn load_settings(app: &AppHandle) -> ClipboardSettings {
    let store = match app.store(STORE_FILE) {
        Ok(s) => s,
        Err(_) => return ClipboardSettings::default(),
    };
    store
        .get(SETTINGS_KEY)
        .and_then(|v| serde_json::from_value::<ClipboardSettings>(v).ok())
        .unwrap_or_default()
        .normalized()
}

pub fn save_settings(app: &AppHandle, settings: &ClipboardSettings) {
    SETTINGS_SAVER.enqueue(app, STORE_FILE, SETTINGS_KEY, settings.clone());
}

/// Truncate history while preserving grouped (permanent), note-linked,
/// and OCR-origin items.
/// `max_history == 0` disables truncation (unlimited history).
/// Returns the list of hashes for images that were removed.
pub fn truncate_history(history: &mut Vec<Clip>, max_history: usize) -> Vec<String> {
    let mut removed_hashes = Vec::new();
    if max_history == 0 {
        return removed_hashes;
    }

    let protected_origin_ids: std::collections::HashSet<u64> = history
        .iter()
        .filter_map(|c| c.origin_clip_id)
        .collect();

    let (mut ungrouped, protected): (Vec<_>, Vec<_>) = std::mem::take(history)
        .into_iter()
        .partition(|c| {
            c.collection_id.is_none()
                && c.linked_note_ids.is_empty()
                && !protected_origin_ids.contains(&c.id)
        });

    if ungrouped.len() > max_history {
        let removed = ungrouped.split_off(max_history);
        for r in removed {
            if let Some(h) = r.hash {
                removed_hashes.push(h);
            }
        }
    }

    *history = ungrouped;
    for p in protected {
        if !history.iter().any(|c| c.id == p.id) {
            history.push(p);
        }
    }

    removed_hashes
}

/// SHA-256 (FIPS 180-4) autonome, déterministe et stable entre versions Rust.
fn sha256_digest(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let process_block = |state: &mut [u32; 8], block: &[u8; 64]| {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(hh);
    };

    let mut chunks = data.chunks_exact(64);
    for chunk in &mut chunks {
        let block: &[u8; 64] = chunk.try_into().expect("64-byte chunk");
        process_block(&mut h, block);
    }

    let rem = chunks.remainder();
    let mut pad = [0u8; 128];
    pad[..rem.len()].copy_from_slice(rem);
    pad[rem.len()] = 0x80;
    let total_len = if rem.len() < 56 { 64 } else { 128 };
    let bit_len = (data.len() as u64).wrapping_mul(8);
    pad[total_len - 8..total_len].copy_from_slice(&bit_len.to_be_bytes());

    let b0: &[u8; 64] = pad[..64].try_into().expect("block 0");
    process_block(&mut h, b0);
    if total_len == 128 {
        let b1: &[u8; 64] = pad[64..128].try_into().expect("block 1");
        process_block(&mut h, b1);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

/// Empreinte SHA-256 tronquée à 128 bits (32 car. hex) : cryptographiquement
/// sûre contre les collisions et 100 % stable entre versions du compilateur.
pub fn hash_image_bytes(bytes: &[u8]) -> String {
    let digest = sha256_digest(bytes);
    let mut out = String::with_capacity(36);
    out.push_str("img_");
    for b in &digest[..16] {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

/// Supprime `<app_data>/images/<hash>.png` et sa miniature `<app_data>/images/thumbs/<hash>.jpg`
/// après validation stricte du hash.
pub fn delete_image_file(app: &AppHandle, hash: &str) {
    if !is_valid_hash(hash) {
        return;
    }
    if let Ok(app_data) = app.path().app_data_dir() {
        let images_dir = app_data.join("images");
        let file_path = images_dir.join(format!("{hash}.png"));
        if file_path.parent() == Some(images_dir.as_path()) {
            let _ = std::fs::remove_file(file_path);
        }
        let thumbs_dir = images_dir.join("thumbs");
        let thumb_path = thumbs_dir.join(format!("{hash}.jpg"));
        if thumb_path.parent() == Some(thumbs_dir.as_path()) {
            let _ = std::fs::remove_file(thumb_path);
        }
    }
}

/// Supprime uniquement les fichiers image qui ne sont plus référencés par aucun
/// clip encore présent dans `history`.
pub fn delete_unreferenced_image_files(
    app: &AppHandle,
    history: &[Clip],
    candidate_hashes: Vec<String>,
) {
    for hash in candidate_hashes {
        let still_used = history
            .iter()
            .any(|c| c.hash.as_deref() == Some(hash.as_str()));
        if !still_used {
            delete_image_file(app, &hash);
        }
    }
}

/// Écrit une image RGBA8 en PNG avec compression rapide (~3-5× plus rapide que
/// le PNG par défaut d'`image::RgbaImage::save`).
pub fn save_rgba_fast_png(
    path: &std::path::Path,
    width: u32,
    height: u32,
    rgba: &[u8],
) -> Result<(), String> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    use image::{ExtendedColorType, ImageEncoder};

    let file = std::io::BufWriter::new(std::fs::File::create(path).map_err(|e| e.to_string())?);
    PngEncoder::new_with_quality(file, CompressionType::Fast, FilterType::NoFilter)
        .write_image(rgba, width, height, ExtendedColorType::Rgba8)
        .map_err(|e| e.to_string())
}

const THUMB_MAX_W: u32 = 360;
const THUMB_MAX_H: u32 = 240;
const THUMB_JPEG_QUALITY: u8 = 82;

/// Génère une miniature JPEG légère (~10–20 Ko, max 360×240) sous
/// `<app_data>/images/thumbs/<hash>.jpg` directement depuis un buffer RGBA en mémoire.
/// Les pixels transparents sont composites sur un discret damier neutre pour
/// rester lisibles dans la grille d'images.
pub fn save_thumbnail_from_rgba(
    app_data: &std::path::Path,
    hash: &str,
    width: u32,
    height: u32,
    rgba: &[u8],
) -> Result<(), String> {
    if !is_valid_hash(hash) || width == 0 || height == 0 {
        return Err("invalid thumbnail parameters".into());
    }
    let thumbs_dir = app_data.join("images").join("thumbs");
    std::fs::create_dir_all(&thumbs_dir).map_err(|e| e.to_string())?;
    let thumb_path = thumbs_dir.join(format!("{hash}.jpg"));

    let src = image::RgbaImage::from_raw(width, height, rgba.to_vec())
        .ok_or_else(|| "invalid rgba dimensions".to_string())?;

    let resized = if width > THUMB_MAX_W || height > THUMB_MAX_H {
        let scale = (THUMB_MAX_W as f64 / width as f64).min(THUMB_MAX_H as f64 / height as f64);
        let tw = ((width as f64 * scale).round() as u32).max(1);
        let th = ((height as f64 * scale).round() as u32).max(1);
        image::imageops::thumbnail(&src, tw, th)
    } else {
        src
    };

    let (tw, th) = (resized.width(), resized.height());
    let mut rgb = Vec::with_capacity((tw as usize) * (th as usize) * 3);
    for (idx, px) in resized.as_raw().chunks_exact(4).enumerate() {
        let a = px[3] as u16;
        if a == 255 {
            rgb.push(px[0]);
            rgb.push(px[1]);
            rgb.push(px[2]);
        } else {
            let x = (idx as u32) % tw;
            let y = (idx as u32) / tw;
            let bg: u16 = if ((x / 8) + (y / 8)).is_multiple_of(2) {
                36
            } else {
                48
            };
            let inv = 255 - a;
            rgb.push(((px[0] as u16 * a + bg * inv) / 255) as u8);
            rgb.push(((px[1] as u16 * a + bg * inv) / 255) as u8);
            rgb.push(((px[2] as u16 * a + bg * inv) / 255) as u8);
        }
    }

    let file =
        std::io::BufWriter::new(std::fs::File::create(&thumb_path).map_err(|e| e.to_string())?);
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(file, THUMB_JPEG_QUALITY);
    encoder
        .encode(&rgb, tw, th, image::ExtendedColorType::Rgb8)
        .map_err(|e| e.to_string())
}

/// Génère en arrière-plan (basse priorité, non bloquant) les miniatures
/// manquantes pour les images déjà présentes dans l'historique (migration /
/// restauration de backup).
pub fn spawn_thumbnail_backfill(app: AppHandle, hashes: Vec<String>) {
    if hashes.is_empty() {
        return;
    }
    std::thread::spawn(move || {
        let Ok(app_data) = app.path().app_data_dir() else {
            return;
        };
        let images_dir = app_data.join("images");
        let thumbs_dir = images_dir.join("thumbs");
        if std::fs::create_dir_all(&thumbs_dir).is_err() {
            return;
        }
        for hash in hashes {
            if !is_valid_hash(&hash) {
                continue;
            }
            let thumb_path = thumbs_dir.join(format!("{hash}.jpg"));
            if thumb_path.exists() {
                continue;
            }
            let src_path = images_dir.join(format!("{hash}.png"));
            if !src_path.exists() {
                continue;
            }
            if let Ok(bytes) = std::fs::read(&src_path) {
                if let Ok(img) = decode_image_limited(&bytes) {
                    let rgba = img.to_rgba8();
                    let _ = save_thumbnail_from_rgba(
                        &app_data,
                        &hash,
                        rgba.width(),
                        rgba.height(),
                        rgba.as_raw(),
                    );
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(4));
        }
    });
}

// ── Collections (silo-bound) ─────────────────────────────────────────

/// Migre l'ancienne liste unifiée `clipboard.collections` vers les trois clés
/// silos. À appeler **une seule fois** au démarrage ou après restauration backup.
pub fn migrate_unified_collections(app: &AppHandle) {
    migrate_key(
        app,
        LEGACY_COLLECTIONS_GROUPS_KEY,
        LEGACY_COLLECTIONS_UNIFIED_KEY,
    );

    let Ok(store) = app.store(STORE_FILE) else {
        return;
    };

    let has_silo_data = [
        CollectionSilo::Text,
        CollectionSilo::Image,
        CollectionSilo::Link,
    ]
    .iter()
    .any(|silo| store.get(silo.store_key()).is_some());

    if has_silo_data {
        if store.get(LEGACY_COLLECTIONS_UNIFIED_KEY).is_some() {
            store.delete(LEGACY_COLLECTIONS_UNIFIED_KEY);
            let _ = store.save();
        }
        return;
    }

    let Some(value) = store.get(LEGACY_COLLECTIONS_UNIFIED_KEY) else {
        return;
    };

    #[derive(Deserialize)]
    struct UnifiedCollection {
        id: String,
        name: String,
        icon: String,
        color: String,
        #[serde(default)]
        origin_tab: String,
    }

    let Ok(items) = serde_json::from_value::<Vec<UnifiedCollection>>(value) else {
        return;
    };

    let (mut text, mut image, mut link) = (Vec::new(), Vec::new(), Vec::new());
    for item in items {
        let collection = Collection {
            id: item.id,
            name: item.name,
            icon: item.icon,
            color: item.color,
        };
        match item.origin_tab.as_str() {
            "image" | "images" => image.push(collection),
            "link" | "links" => link.push(collection),
            _ => text.push(collection),
        }
    }

    store.set(
        CollectionSilo::Text.store_key(),
        serde_json::to_value(&text).unwrap_or_default(),
    );
    store.set(
        CollectionSilo::Image.store_key(),
        serde_json::to_value(&image).unwrap_or_default(),
    );
    store.set(
        CollectionSilo::Link.store_key(),
        serde_json::to_value(&link).unwrap_or_default(),
    );
    store.delete(LEGACY_COLLECTIONS_UNIFIED_KEY);
    let _ = store.save();
}

pub fn load_collections(app: &AppHandle, silo: CollectionSilo) -> Vec<Collection> {
    let Ok(store) = app.store(STORE_FILE) else {
        return vec![];
    };
    store
        .get(silo.store_key())
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

pub fn save_collections(app: &AppHandle, silo: CollectionSilo, collections: &[Collection]) {
    silo.saver()
        .enqueue(app, STORE_FILE, silo.store_key(), collections.to_vec());
}

#[cfg(test)]
mod tests {
    use super::{hash_image_bytes, is_valid_hash, save_thumbnail_from_rgba, sha256_digest};

    #[test]
    fn sha256_matches_nist_abc_vector() {
        let digest = sha256_digest(b"abc");
        let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(
            hex,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn hash_image_bytes_is_deterministic_and_valid() {
        let h1 = hash_image_bytes(b"tyrolabs-image-sample");
        let h2 = hash_image_bytes(b"tyrolabs-image-sample");
        assert_eq!(h1, h2);
        assert!(h1.starts_with("img_"));
        assert!(is_valid_hash(&h1));
        assert!(!is_valid_hash("../evil"));
        assert!(!is_valid_hash(r"C:\Windows\foo"));
        assert!(!is_valid_hash(""));
    }

    #[test]
    fn thumbnail_generator_resizes_and_writes_valid_jpeg() {
        let tmp = std::env::temp_dir().join("tyrolabs_thumb_test");
        let _ = std::fs::remove_dir_all(&tmp);
        let rgba = vec![120u8; 800 * 600 * 4];
        save_thumbnail_from_rgba(&tmp, "img_test_thumb", 800, 600, &rgba)
            .expect("thumbnail should generate");
        let thumb_path = tmp.join("images").join("thumbs").join("img_test_thumb.jpg");
        let bytes = std::fs::read(&thumb_path).expect("thumb file exists");
        assert!(bytes.starts_with(&[0xFF, 0xD8, 0xFF]), "valid JPEG SOI");
        let decoded = image::load_from_memory(&bytes).expect("decodes cleanly");
        assert!(decoded.width() <= 360 && decoded.height() <= 240);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn truncate_history_preserves_note_linked_and_ocr_origin_clips() {
        use crate::models::Clip;
        let make = |id: u64, linked: bool, origin: Option<u64>| Clip {
            id,
            text: format!("clip {id}"),
            date: "01/01".into(),
            time: "10:00".into(),
            clip_type: "text".into(),
            pinned: false,
            hash: None,
            dims: None,
            hue: None,
            collection_id: None,
            sort_order: 0,
            source_app: None,
            linked_note_ids: if linked { vec!["note_1".into()] } else { vec![] },
            origin_clip_id: origin,
        };
        let mut history = vec![
            make(1, false, Some(4)), // OCR referencing clip 4
            make(2, false, None),
            make(3, true, None),     // linked to a note
            make(4, false, None),    // target of origin_clip_id
            make(5, false, None),    // should be truncated
        ];
        super::truncate_history(&mut history, 2);
        let ids: Vec<u64> = history.iter().map(|c| c.id).collect();
        assert!(ids.contains(&1));
        assert!(ids.contains(&2));
        assert!(ids.contains(&3), "note-linked clip must be preserved");
        assert!(ids.contains(&4), "origin target clip must be preserved");
        assert!(!ids.contains(&5), "old unlinked clip should be truncated");
    }
}
