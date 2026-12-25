export type ItemType = "text" | "image" | "link";
export type TextClipType = "text" | "code" | "link";

export type TabId = "text" | "images" | "links" | "notes" | "password" | "translation" | "emoji" | "system";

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
  disabled_tabs?: string[];
  privacy_blur?: boolean;
  privacy_peek_on_hover?: boolean;
  encrypt_at_rest?: boolean;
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
  disabled_tabs?: string[];
  privacy_blur?: boolean;
  privacy_peek_on_hover?: boolean;
  encrypt_at_rest?: boolean;
}

export interface StorageStats {
  clipboard_store_bytes: number;
  notes_store_bytes: number;
  settings_store_bytes: number;
  images_bytes: number;
  images_count: number;
  thumbs_bytes: number;
  thumbs_count: number;
  notes_assets_bytes: number;
  notes_assets_count: number;
  total_bytes: number;
}

export interface PurgeResult {
  removed_clips: number;
  removed_files: number;
  freed_bytes: number;
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string;
  update_available: boolean;
  release_url: string;
  published_at: string;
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

export interface CpuCacheLevel {
  label: string;
  total_kb: number;
  instances: number;
  per_instance_kb: number;
}

export interface CpuReport {
  name: string;
  manufacturer: string;
  socket: string;
  architecture: string;
  physical_cores: number;
  logical_threads: number;
  base_clock_mhz: number;
  max_clock_mhz: number;
  caches: CpuCacheLevel[];
  instructions: string[];
}

export interface MotherboardReport {
  manufacturer: string;
  product: string;
  version: string;
  serial: string;
  system_manufacturer: string;
  system_model: string;
  bios_vendor: string;
  bios_version: string;
  bios_date: string;
  bios_serial: string;
  boot_mode: string;
  secure_boot: boolean | null;
}

export interface RamModuleInfo {
  slot: string;
  bank: string;
  manufacturer: string;
  part_number: string;
  serial: string;
  capacity_gb: number;
  memory_type: string;
  speed_mts: number;
  configured_mts: number;
  voltage_mv: number | null;
}

export interface MemoryReport {
  total_gb: number;
  swap_total_gb: number;
  slots_used: number;
  slots_total: number;
  memory_type: string;
  max_configured_mts: number;
  modules: RamModuleInfo[];
}

export interface GpuReport {
  name: string;
  vendor: string;
  vram_dedicated_mb: number;
  vram_shared_mb: number;
  driver_version: string;
  driver_date: string;
  video_processor: string;
  resolution: string;
  refresh_hz: number | null;
}

export interface MonitorInfo {
  index: number;
  width: number;
  height: number;
  scale_factor: number;
  refresh_hz: number;
  is_primary: boolean;
}

export interface PhysicalDiskReport {
  model: string;
  media_type: string;
  bus_type: string;
  size_gb: number;
  firmware: string;
  health: string;
  serial: string;
  temperature_c: number | null;
  wear_pct: number | null;
  power_on_hours: number | null;
}

export interface PartitionReport {
  mount: string;
  volume_name: string;
  file_system: string;
  total_gb: number;
  free_gb: number;
  used_gb: number;
  removable: boolean;
}

export interface StorageReport {
  physical_disks: PhysicalDiskReport[];
  partitions: PartitionReport[];
}

export interface NetAdapterReport {
  name: string;
  description: string;
  link_speed: string;
  mac: string;
}

export interface JavaRuntimeInfo {
  path: string;
  version: string;
}

export interface NetworkOsReport {
  hostname: string;
  os_name: string;
  os_version: string;
  kernel_version: string;
  uptime_secs: number;
  app_version: string;
  local_ips: string[];
  mac_addresses: string[];
  dns_servers: string[];
  adapters: NetAdapterReport[];
  javas: JavaRuntimeInfo[];
}

export interface SystemHardwareReport {
  collected_at_epoch: number;
  cpu: CpuReport;
  motherboard: MotherboardReport;
  memory: MemoryReport;
  gpus: GpuReport[];
  monitors: MonitorInfo[];
  storage: StorageReport;
  network_os: NetworkOsReport;
}

export interface GpuLiveSensor {
  name: string;
  temperature_c: number | null;
  util_gpu_pct: number | null;
  util_mem_pct: number | null;
  vram_used_mb: number | null;
  vram_total_mb: number | null;
  clock_core_mhz: number | null;
  clock_mem_mhz: number | null;
  fan_pct: number | null;
  power_watts: number | null;
}

export interface SystemLiveMetrics {
  cpu_total_percent: number;
  cpu_per_core_percent: number[];
  cpu_freq_mhz: number;
  ram_used_gb: number;
  ram_total_gb: number;
  ram_percent: number;
  swap_used_gb: number;
  swap_total_gb: number;
  uptime_secs: number;
  gpu_sensors: GpuLiveSensor[];
}
