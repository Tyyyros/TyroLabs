export type ItemType = "text" | "image" | "link";
export type TextClipType = "text" | "code" | "link";

export type TabId = "text" | "images" | "links" | "notes" | "password" | "translation" | "emoji";

export type NoteFormat = "richtext" | "markdown";

export interface Note {
  id: string;
  title: string;
  format: NoteFormat;
  body: string;
  tags: string[];
  date: string;
  time: string;
  updated_at: number;
  cover_hash?: string;
  cover_ext?: string;
  collection_id?: string | null;
  pinned: boolean;
  sort_order: number;
}

export interface NotePatch {
  title?: string;
  body?: string;
  format?: NoteFormat;
  tags?: string[];
  cover_hash?: string;
  cover_ext?: string;
  collection_id?: string;
  pinned?: boolean;
}

export interface SavedNoteAsset {
  hash: string;
  ext: string;
}

/** Silo de collections : trois entités totalement cloisonnées (text / image / link). */
export type CollectionSilo = "text" | "image" | "link";

export interface ClipboardSettings {
  capture_enabled: boolean;
  /** 0 = illimité, sinon [50..50000]. */
  max_history: number;
  track_source_app: boolean;
}

interface BaseClip {
  id: number;
  text: string;
  date: string;
  time: string;
  pinned: boolean;
  collection_id?: string | null;
  sort_order?: number;
  source_app?: string;
}

export interface Collection {
  id: string;
  name: string;
  icon: string;
  color: string;
}

export interface TextClip {
  id: BaseClip["id"];
  text: BaseClip["text"];
  date: BaseClip["date"];
  time: BaseClip["time"];
  type: TextClipType;
  pinned: BaseClip["pinned"];
  collection_id?: string | null;
  sort_order?: number;
  source_app?: string;
}

export interface ImageClip {
  id: BaseClip["id"];
  text: BaseClip["text"];
  date: BaseClip["date"];
  time: BaseClip["time"];
  type: "image";
  pinned: BaseClip["pinned"];
  hash: string;
  dims: string;
  hue: number;
  collection_id?: string | null;
  sort_order?: number;
  source_app?: string;
}

export type AnyClip = TextClip | ImageClip;

export function isImageClip(clip: AnyClip): clip is ImageClip {
  return clip.type === "image";
}

export type AmbientPattern = "dots" | "grid" | "grain" | "none";

export interface Theme {
  id: ThemeId;
  name: string;
  accent: string;
  accentRGB: string;
  /** Secondary ambient glow color (hex) for soft radial depth. */
  accentSecondary?: string;
  fontUI: string;
  fontMono: string;
  iconStroke: number;
  bg: string;
  sidebar: string;
  /** Elevated card / input surface. */
  surface2?: string;
  /** Popover / modal / dropdown surface. */
  surface3?: string;
  light?: boolean;
  /** Background micro-pattern style when ambient effects are enabled. */
  pattern?: AmbientPattern;
  /** Override tokens */
  t1?: string;
  t2?: string;
  t3?: string;
  border?: string;
  borderDim?: string;
  rowHov?: string;
}

export type ThemeId =
  | "command"
  | "neon"
  | "obsidian"
  | "arctic"
  | "carbon"
  | "daylight"
  | "cream"
  | "sakura"
  | "mint"
  | "cloud";

export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AppSettings {
  language: string;
  theme: string;
  sidebar_order?: string[] | null;
  ambient_effects?: boolean;
  always_on_top?: boolean;
  autostart_enabled?: boolean;
  window_bounds?: WindowBounds | null;
  shortcut_toggle?: string;
  shortcut_capture?: string;
  shortcut_ocr?: string;
  shortcut_emoji?: string;
  instant_paste?: boolean;
  emoji_favorites?: string[];
  emoji_recents?: string[];
  emoji_skin_tone?: string;
}

export interface AppSettingsPatch {
  language?: string;
  theme?: string;
  sidebar_order?: string[] | null;
  ambient_effects?: boolean;
  always_on_top?: boolean;
  autostart_enabled?: boolean;
  window_bounds?: WindowBounds | null;
  shortcut_toggle?: string;
  shortcut_capture?: string;
  shortcut_ocr?: string;
  shortcut_emoji?: string;
  instant_paste?: boolean;
  emoji_favorites?: string[];
  emoji_recents?: string[];
  emoji_skin_tone?: string;
}

export interface BackupSummary {
  clips_count: number;
  notes_count: number;
  images_count: number;
  note_assets_count: number;
}

export interface TranslationResult {
  translated_text: string;
  detected_lang: string | null;
}
