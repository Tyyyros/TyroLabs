use chrono::Local;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_CAPTURE_ENABLED: bool = true;
pub const DEFAULT_TRACK_SOURCE_APP: bool = true;
pub const DEFAULT_MAX_HISTORY: usize = 500;
pub const MIN_MAX_HISTORY: usize = 50;
pub const MAX_MAX_HISTORY: usize = 50_000;

static LAST_GENERATED_ID: AtomicU64 = AtomicU64::new(0);

/// Génère un identifiant strictement monotone basé sur le timestamp ms,
/// éliminant toute collision lors d'imports ou créations rapides en rafale.
pub fn next_monotonic_id() -> u64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let mut prev = LAST_GENERATED_ID.load(Ordering::Relaxed);
    loop {
        let next = if now > prev { now } else { prev.saturating_add(1) };
        match LAST_GENERATED_ID.compare_exchange_weak(
            prev,
            next,
            Ordering::SeqCst,
            Ordering::Relaxed,
        ) {
            Ok(_) => return next,
            Err(actual) => prev = actual,
        }
    }
}

fn default_capture_enabled() -> bool {
    DEFAULT_CAPTURE_ENABLED
}

fn default_track_source_app() -> bool {
    DEFAULT_TRACK_SOURCE_APP
}

fn default_max_history() -> usize {
    DEFAULT_MAX_HISTORY
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClipboardSettings {
    #[serde(default = "default_capture_enabled")]
    pub capture_enabled: bool,
    #[serde(default = "default_max_history")]
    pub max_history: usize,
    #[serde(default = "default_track_source_app")]
    pub track_source_app: bool,
    /// Liste personnalisée d'applications ignorées par le watcher (ex. `discord.exe`, `signal`).
    #[serde(default)]
    pub excluded_apps: Vec<String>,
}

impl Default for ClipboardSettings {
    fn default() -> Self {
        Self {
            capture_enabled: DEFAULT_CAPTURE_ENABLED,
            max_history: DEFAULT_MAX_HISTORY,
            track_source_app: DEFAULT_TRACK_SOURCE_APP,
            excluded_apps: Vec::new(),
        }
    }
}

impl ClipboardSettings {
    pub fn normalized(mut self) -> Self {
        // 0 signifie historique illimité ; sinon borné entre MIN et MAX.
        if self.max_history != 0 {
            self.max_history = self.max_history.clamp(MIN_MAX_HISTORY, MAX_MAX_HISTORY);
        }
        let mut seen = std::collections::HashSet::new();
        self.excluded_apps = self
            .excluded_apps
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s.len() <= 80 && !s.chars().any(|c| c.is_control()))
            .filter(|s| seen.insert(s.to_ascii_lowercase()))
            .take(100)
            .collect();
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub color: String,
}

impl Collection {
    pub fn new(name: String, icon: String, color: String) -> Self {
        Self {
            id: format!("col_{}", next_monotonic_id()),
            name,
            icon,
            color,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Clip {
    pub id: u64,
    #[serde(default)]
    pub text: String,
    pub date: String,
    pub time: String,
    #[serde(rename = "type")]
    pub clip_type: String,

    #[serde(default)]
    pub pinned: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dims: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hue: Option<u32>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub collection_id: Option<String>,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_app: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub linked_note_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_clip_id: Option<u64>,
}

#[derive(Deserialize)]
struct ClipJson {
    pub id: u64,
    #[serde(default)]
    pub text: String,
    pub date: String,
    pub time: String,
    #[serde(rename = "type")]
    pub clip_type: String,
    #[serde(default)]
    pub fav: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub hash: Option<String>,
    #[serde(default)]
    pub dims: Option<String>,
    #[serde(default)]
    pub hue: Option<u32>,
    #[serde(default)]
    #[serde(rename = "group_id", alias = "collection_id")]
    pub collection_id: Option<String>,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default)]
    pub source_app: Option<String>,
    #[serde(default)]
    pub linked_note_ids: Vec<String>,
    #[serde(default)]
    pub origin_clip_id: Option<u64>,
}

impl<'de> Deserialize<'de> for Clip {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let raw = ClipJson::deserialize(deserializer)?;

        Ok(Self {
            id: raw.id,
            text: raw.text,
            date: raw.date,
            time: raw.time,
            clip_type: raw.clip_type,
            pinned: raw.pinned || raw.fav,
            hash: raw.hash,
            dims: raw.dims,
            hue: raw.hue,
            collection_id: raw.collection_id,
            sort_order: raw.sort_order,
            source_app: raw.source_app,
            linked_note_ids: raw.linked_note_ids,
            origin_clip_id: raw.origin_clip_id,
        })
    }
}

// ── Notes ────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum NoteFormat {
    #[default]
    RichText,
    Markdown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteRevision {
    pub saved_at: u64,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub body: String,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LinkedClipRef {
    pub clip_id: u64,
    pub clip_kind: String,
    #[serde(default)]
    pub preview: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_app: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_hash: Option<String>,
    #[serde(default)]
    pub linked_at: u64,
    #[serde(default = "default_true")]
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Note {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub format: NoteFormat,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub date: String,
    pub time: String,
    #[serde(default)]
    pub updated_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_ext: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection_id: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub revisions: Vec<NoteRevision>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub linked_clips: Vec<LinkedClipRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub daily_date: Option<String>,
}

impl Note {
    pub fn new(title: String, format: NoteFormat, collection_id: Option<String>) -> Self {
        let (date, time) = now_date_time();
        let now_id = next_monotonic_id();
        Self {
            id: format!("note_{now_id}"),
            title,
            format,
            body: String::new(),
            tags: Vec::new(),
            date,
            time,
            updated_at: now_id,
            cover_hash: None,
            cover_ext: None,
            collection_id,
            pinned: false,
            sort_order: 0,
            deleted_at: None,
            revisions: Vec::new(),
            linked_clips: Vec::new(),
            daily_date: None,
        }
    }
}

/// Patch partiel pour `update_note` — chaque champ est optionnel.
/// Pour effacer `cover_hash` ou `collection_id`, passer la chaîne vide "".
#[derive(Debug, Clone, Default, Deserialize)]
pub struct NotePatch {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub format: Option<NoteFormat>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub cover_hash: Option<String>,
    #[serde(default)]
    pub cover_ext: Option<String>,
    #[serde(default)]
    pub collection_id: Option<String>,
    #[serde(default)]
    pub pinned: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WindowRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub title: String,
}

pub fn now_date_time() -> (String, String) {
    let now = Local::now();
    (
        now.format("%d/%m").to_string(),
        now.format("%H:%M").to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::{next_monotonic_id, Clip};

    #[test]
    fn deserializes_legacy_fav_into_pinned_without_reserializing_fav() {
        let clip: Clip = serde_json::from_str(
            r#"{
                "id": 1,
                "text": "legacy",
                "date": "01/01",
                "time": "10:00",
                "type": "text",
                "fav": true,
                "pinned": false
            }"#,
        )
        .expect("legacy clip should deserialize");

        assert!(clip.pinned);

        let serialized = serde_json::to_value(&clip).expect("clip should serialize");
        assert!(serialized.get("fav").is_none());
    }

    #[test]
    fn serializes_collection_id_and_accepts_legacy_group_id() {
        let clip: Clip = serde_json::from_str(
            r#"{
                "id": 2,
                "text": "grouped",
                "date": "01/01",
                "time": "10:00",
                "type": "text",
                "group_id": "col_1"
            }"#,
        )
        .expect("legacy group_id should deserialize");

        assert_eq!(clip.collection_id.as_deref(), Some("col_1"));

        let serialized = serde_json::to_value(&clip).expect("clip should serialize");
        assert_eq!(
            serialized.get("collection_id").and_then(|v| v.as_str()),
            Some("col_1")
        );
        assert!(serialized.get("group_id").is_none());
    }

    #[test]
    fn monotonic_ids_never_collide() {
        let a = next_monotonic_id();
        let b = next_monotonic_id();
        let c = next_monotonic_id();
        assert!(a < b && b < c);
    }

    #[test]
    fn legacy_note_and_clip_deserialize_without_link_fields() {
        let note: super::Note = serde_json::from_str(
            r#"{
                "id": "note_1",
                "title": "Legacy",
                "format": "richtext",
                "body": "",
                "tags": [],
                "date": "01/01",
                "time": "10:00",
                "updated_at": 100
            }"#,
        )
        .expect("legacy note should deserialize");
        assert!(note.linked_clips.is_empty());
        assert!(note.daily_date.is_none());

        let serialized = serde_json::to_value(&note).expect("note should serialize");
        assert!(serialized.get("linked_clips").is_none());
        assert!(serialized.get("daily_date").is_none());

        let clip: Clip = serde_json::from_str(
            r#"{
                "id": 99,
                "text": "hello",
                "date": "01/01",
                "time": "10:00",
                "type": "text"
            }"#,
        )
        .expect("legacy clip should deserialize");
        assert!(clip.linked_note_ids.is_empty());
        assert!(clip.origin_clip_id.is_none());
    }
}
