# TyroLabs - project context

TyroLabs is a Windows desktop clipboard manager and notebook. The product
surface covers clipboard history (text/image/link silos with collections),
the Notes module (hybrid Rich Text / Markdown editor with bento dashboard,
tags, full-text search and per-note collections), screen capture and system
tray.

## Stack

- Tauri v2 for the native desktop shell.
- Rust backend.
- React 19 + TypeScript frontend.
- Inline multi-tier theme tokens (`--bg`, `--surface-1/2/3`, `--hover`, `--shadow-elevated`), CSS variables, and optional theme-matched `AmbientBackground`.
- Self-hosted WOFF2 Latin/Latin-Ext fonts via `@fontsource/*` (`Space Grotesk`, `JetBrains Mono`, `Outfit`, `Syne`, `IBM Plex Mono`, legacy `.woff` stripped in Vite) — strict CSP compliant (`base-uri/form-action/object-src 'none'`) with zero external font fetches.
- Route- and module-level code splitting via `React.lazy` (`/capture`, `/editor`, `NotesPanel`, `Settings`, `SystemTab`, `EditorPanel`, `PasswordPanel`, `TranslationTab`, `EmojiTab`).
- In-house FR/EN i18n via `src/lib/i18n.tsx` + `src/lib/strings.ts`. Language is
  persisted server-side under `app.settings` in `app_settings.json` (see `services/app_settings.rs`).
- Vite 7 build.
- Local SVG icon set in `src/components/icons.tsx`.
- `@dnd-kit/core` for drag and drop.
- TipTap 2 (`@tiptap/extension-link` included, strict `http`/`https`/`mailto` allowlist) for the Notes Rich Text editor; `tiptap-markdown` only used for the `.md` export pipeline (with `Link` preserved).
- `tauri-plugin-dialog` (Rust-side native dialogs only — no arbitrary file paths over IPC) for `.md` export and `.zip` backup/restore.
- Official Tauri autostart plugin for Windows startup launch control.
- `windows-rs` (features `Media_Ocr` + `Graphics_Imaging` + `Security_Cryptography`)
  with `windows-future::AsyncStatus` for the in-capture OCR command.
- `zxcvbn` + `rand` for the Password generator strength meter (entropy-capped) and randomness;
  2,200+ word EFF-style wordlist embedded for passphrase mode and Win32 `Win+V` / Cloud Sync exclusion formats on copy.
- `local-ip-address`, `ipconfig`, batched PowerShell CIM (`CREATE_NO_WINDOW`), native Win32 DXGI 64-bit VRAM, `GetLogicalProcessorInformationEx` CPU caches, dynamic zero-UAC NVIDIA NVML (`nvml.dll`), `screenshots` monitor info, and `ureq` public IP lookup for the OCCT-style full-page System Info tab.
- `ureq` (2.10, features `json` + `tls`) for the keyless Google Translate tool.

## Current Structure

```text
TyroLabs/
+-- src/
|   +-- App.tsx
|   +-- main.tsx
|   +-- themes.ts
|   +-- types.ts
|   +-- components/
|   |   +-- groups/
|   |   +-- layout/
|   |   +-- overlays/
|   |   +-- settings/
|   |   +-- tabs/
|   |   |   +-- EmojiTab.tsx            (offline Emoji & Unicode picker)
|   |   |   +-- SystemTab.tsx           (OCCT-style full-page System Info & live monitor)
|   |   |   +-- TranslationTab.tsx      (translator UI)
|   |   +-- ui/
|   +-- data/
|   |   +-- unicode-catalog.ts          (lazy FR/EN Emoji & Unicode catalog)
|   +-- components/tools/notes/
|   |   +-- NotesPanel.tsx
|   |   +-- NotesSidebar.tsx
|   |   +-- NotesDashboard.tsx
|   |   +-- NoteEditor.tsx
|   |   +-- TagPicker.tsx
|   |   +-- editor/
|   |       +-- RichTextEditor.tsx     (TipTap, only editor)
|   |       +-- FloatingToolbar.tsx
|   |       +-- SlashMenu.tsx
|   |       +-- extensions/
|   |           +-- ImagePaste.ts
|   |           +-- SlashCommand.ts
|   |           +-- tippyLite.ts
|   +-- hooks/
|   |   +-- useAutostart.ts
|   |   +-- useAppEvents.ts
|   |   +-- useClipboardSelection.ts
|   |   +-- useClipboardShortcuts.ts
|   |   +-- useClipboardViews.ts
|   |   +-- useExternalImageDrop.ts
|   |   +-- useNotesStore.ts
|   |   +-- useNotesViews.ts
|   |   +-- useToast.ts
|   +-- components/tools/password/
|   |   +-- PasswordPanel.tsx           (new — generator UI)
|   +-- lib/
|       +-- clips.ts
|       +-- clipboard-store.ts
|       +-- colors.ts
|       +-- flask-fx.tsx
|       +-- i18n.tsx                    (new — I18nProvider, useI18n)
|       +-- strings.ts                  (new — FR/EN dictionary)
|       +-- image-assets.ts
|       +-- note-assets.ts
|       +-- notes-conversion.ts
|       +-- theme.tsx
+-- src-tauri/
    +-- tauri.conf.json
    +-- capabilities/
    |   +-- autostart.json
    |   +-- capture.json
    |   +-- default.json
    |   +-- image-editor.json
    +-- src/
        +-- main.rs
        +-- lib.rs
        +-- error.rs
        +-- models.rs
        +-- services/
        |   +-- app_settings.rs         (language/theme/shortcuts/emoji/modules/privacy/dpapi preferences)
        |   +-- backup.rs               (.zip & AES-256-GCM encrypted .tyrobackup export/import)
        |   +-- crypto.rs               (native Windows DPAPI & CNG PBKDF2-SHA256 + AES-256-GCM)
        |   +-- hardware.rs             (OCCT hardware inventory, DXGI, caches, live NVML)
        |   +-- maintenance.rs          (disk storage stats, image purge, orphan GC, GitHub update check)
        |   +-- store.rs
        |   +-- system.rs
        |   +-- tray.rs
        +-- tools/
            +-- capture/
            +-- clipboard/
            +-- notes/
            |   +-- mod.rs
            |   +-- state.rs
            |   +-- storage.rs
            |   +-- commands.rs
            |   +-- media.rs
            +-- password/               (new tool)
                +-- mod.rs
                +-- commands.rs
                +-- wordlist.rs
            +-- translator/             (new tool)
                +-- mod.rs
                +-- commands.rs
```

## Backend Conventions

- `src-tauri/src/lib.rs` owns the Tauri builder, managed state and
  `tauri::generate_handler!` command registry.
- `src-tauri/src/tools/clipboard/state.rs` defines shared in-memory clipboard
  state: clips, clipboard settings and collections are held behind `Mutex`.
- `src-tauri/src/services/store.rs` partitions persistence across three JSON stores
  (`clipboard_history.json`, `notes_store.json`, `app_settings.json`) with a
  serialized `CoalescedSaver` background writer and automatic idempotent migration
  from the legacy single-file store.
- `src-tauri/src/tools/clipboard/storage.rs` persists clips/settings/collections,
  hashes images with deterministic SHA-256 (128-bit hex), validates hashes against
  path traversal, and enforces `image::Limits` anti-decompression-bomb caps.
- `src-tauri/src/tools/clipboard/watcher.rs` polls every 300 ms with O(1)
  `GetClipboardSequenceNumber()` fast-path, checks both `GetClipboardOwner()` and
  `GetForegroundWindow()`, releases `clipboard_io_lock()` before decoding/saving,
  and emits `clipboard://new-item`.
- `src-tauri/src/tools/clipboard/commands.rs` exposes clipboard IPC commands
  (including SSRF-protected `import_image_from_url`, `get_clip`, etc.).
- `src-tauri/src/tools/capture/` contains screenshot capture commands (`spawn_blocking`,
  fast PNG encoding, stale `_staging.png` cleanup on boot) and Windows window enumeration.
- `src-tauri/src/tools/notes/` owns the Notes module: `state.rs`, `storage.rs`
  (`notes_store.json`), `commands.rs` (CRUD + async asset save/path + Rust-dialog
  `export_note_to_markdown_file`) and `media.rs` (strict raster magic-byte validation
  and GC ref extraction). Notes emit `notes://changed` and `notes://deleted`.
- Clipboard settings are persisted under `clipboard.settings` with
  `capture_enabled` and `max_history` (`0` = unlimited, otherwise clamped to `50..=50_000`).
- Avoid `unwrap()` for user-driven data and external IO. `expect(...)` is
  acceptable only for internal invariants such as poisoned mutexes.
- IPC command names in Rust must stay synchronized with frontend `invoke`
  string literals. TypeScript does not catch command-name drift.

## Frontend Conventions

- `src/lib/clipboard-store.ts` is the main frontend bridge to clipboard backend commands.
- `src/hooks/useNotesStore.ts` is the Notes IPC bridge (CRUD, collections, assets, export, file write).
- `src/hooks/useClipboardViews.ts` owns filtered text/image/link/favorites
  derivations.
- `src/hooks/useNotesViews.ts` owns notes filtering by collection / tags / search and tag aggregation.
- `src/hooks/useClipboardSelection.ts` owns single, multi and range selection.
- `src/lib/image-assets.ts` caches image hash to `asset://` URL resolution
  for both full-res PNGs (`images/<hash>.png`) and lightweight JPEG thumbnails
  (`images/thumbs/<hash>.jpg`, max 360×240, generated at save time + lazy boot
  backfill, consumed by the `@tanstack/react-virtual` virtualized `ImagesTab`).
- `src/lib/note-assets.ts` mirrors that cache for note assets and exposes
  `saveNoteAsset` and the `note-asset://<hash>.<ext>` reference scheme used
  for backend GC.
- `src/lib/notes-conversion.ts` runs a headless TipTap editor with
  `tiptap-markdown` to convert TipTap JSON to Markdown on `.md` export.
  There is no in-app Markdown editor and no Markdown→TipTap path.
- `src/hooks/useAutostart.ts` owns the frontend autostart state machine.
- `src/types.ts` is the TypeScript contract for serialized Rust models.
- `collection_id` is the active frontend and serialized field name for clip
  collections. Rust may still accept legacy `group_id` on read, but it should
  serialize `collection_id`.
- `pinned` is the active favorite flag. Rust may accept legacy `fav` on read,
  but should not serialize `fav`.
- The custom title bar uses `data-tauri-drag-region`.
- Window controls use `getCurrentWindow().{minimize,toggleMaximize,close}()`.
- Main app route renders `App`; `/capture` renders `CaptureOverlay`.

## Product State

- The app is an advanced clipboard manager with text, links and images views.
  The dedicated "Favorites" tab has been removed; pinned items now float to
  the top of their original tab (see `useClipboardViews.ts:pinnedFirst`).
- Collections are supported with drag and drop and persisted by the backend.
- A Password generator tool ships its own tab (random charset with guaranteed
  inclusion of every enabled class + Fisher-Yates shuffle via `OsRng`, passphrase
  mode with 2,200+ word EFF-style wordlist & uniform digits, entropy-capped
  strength meter via `zxcvbn`, `copy_sensitive_password` writing Win32 `Win+V` &
  Cloud Sync exclusion formats with Rust-managed auto-clear `15s`/`30s`/`60s`,
  and masked ephemeral session history with toggle/clear controls).
- A Translation tool utilizing the free Google Translate API (async POST for
  long texts, detected language badge, language swap, `Ctrl+Enter`, right-click
  "Translate" from clipboard items) allows translating text directly in the app
  without requiring an API key. Password, Translation, and Emoji tabs stay
  mounted across tab switches so in-progress state is preserved.
- An **Emoji & Unicode picker tab** (`EmojiTab.tsx` + `src/data/unicode-catalog.ts`,
  lazy-loaded so 0 bytes hit cold boot) ships a 100% offline bilingual FR/EN
  catalog (9 emoji categories with persistent global skin-tone selector + 7
  Unicode blocks: arrows, math, currency, typography, Greek, scripts/fractions,
  tech/box-drawing), accent-insensitive FR/EN/codepoint search via the unified
  TitleBar search bar, persisted Favorites & Recents (`app_settings.json`),
  silent copy + instant paste, right-click menu (Copy, Favorite, Copy `U+XXXX`,
  Copy HTML entity, Insert into Note), and a configurable global shortcut
  (`shortcut_emoji`, default `Alt+.`).
- Screen capture exposes two **distinct split sidebar buttons** with generous
  34×15 px dropdown chevron pills: a Camera button (normal / 5s-delayed image
  capture with a centered circular countdown overlay `CaptureCountdownOverlay`
  and `capture_keep_window_visible` toggle, default shortcut `Alt+C`) and a
  dedicated **OCR History tab (`OcrTab.tsx`)** button whose primary click opens
  the separated OCR extracts history (excluded from the regular Text tab) while
  its chevron menu triggers immediate or 5s-delayed OCR capture (`Alt+Shift+C`).
  The `/capture` overlay runs with `.shadow(false)` and synchronous physical
  `SetWindowPos` (`HWND_TOPMOST`) + live viewport tracking for zero-offset
  pixel-perfect alignment across monitors. OCR uses a fast multi-pass adaptive
  pipeline (`run_winrt_ocr`: bicubic upscaling, border padding, auto-inverted
  dark-mode luminance normalization, perceptual color-distance separation for
  stylized/colored text, soft Otsu fallback, and line-break preservation via
  `OcrResult.Lines()`), inserts the extracted clip directly into `ClipboardState`
  (`source_app: "OCR"`), copies it to the OS clipboard, and automatically
  switches the UI to the OCR History tab with the new clip selected.
- **Smart Search Bar** (`TitleBar.tsx` + `src/lib/search-query.ts` +
  `HighlightedText.tsx`): live result counter pill, `Ctrl+F` / `Ctrl+K`
  shortcut, and an interactive filter popover featuring 1-click quick filters
  (`is:pinned`, `date:today`, `date:7d`, `date:30d`, `in:all` across all
  collections), dynamic top source-app chips (`app:<name>`), live cross-tab
  result counts with 1-click tab switching (Text / Links / Images / OCR /
  Snippets / Notes), recent searches history, accent-insensitive matching with
  `"phrase"` & `-exclude` operators, and inline match highlighting in Text,
  Links, OCR, and Snippets.
- **Power-User Clipboard (Phase 5)**:
  - **Smart Clips** (`src/lib/smart-clips.ts`): inline color swatches (`#HEX`/
    `rgb`/`hsl`) + 1-click format conversions, Unix timestamp date badges +
    local/ISO copy, JWT expiry/decode, JSON pretty/minify, UUID case toggle, and
    Base64 decode actions in `CtxMenu`.
  - **Snippets & Dynamic Templates** (`SnippetsTab.tsx`, `src/lib/snippets.ts`,
    persisted in `app_settings.json` & optional sidebar module): reusable
    templates resolving `{date}`, `{date:iso}`, `{time}`, `{datetime}`,
    `{clipboard}` (via Rust `read_clipboard_text`), and `{uuid}` on copy/paste,
    plus right-click *"Save as snippet"*.
  - **Sequential Paste Stack** (`PasteStackBar.tsx`, `paste_stack_paste_item`):
    toggleable recording queue (FIFO/LIFO) accessible from `StatusBar` or
    right-click *"Add to paste stack"*, pasting text & image items one-by-one
    into the active window via configurable global shortcut (`Alt+Shift+V`).
  - **Customizable Excluded Apps** (`ClipboardSettings.excluded_apps` +
    `is_custom_excluded_app` in `win_files.rs`): user-managed process/app
    exclusion list in Settings with 1-click suggestions from detected apps.
- **Visual Tools & Capture Pro (Phase 6)**:
  - **Full-screen Eyedropper** (`CaptureOverlay.tsx` `eyedropper` mode + `complete_eyedropper`): ×8 pixel-grid loupe, live HEX/RGB/HSL/OKLCH switching (`1`–`4`), recent picked colors history in Capture menu.
  - **Pin to Screen** (`/pin`, `PinnedImageWindow.tsx`, `open_pinned_image`, `capabilities/pin.json`): borderless always-on-top floating image windows with wheel zoom, `Alt+wheel` opacity, copy, and `Esc` close.
  - **Offline QR Code Generator & Reader** (`QrCodeModal.tsx`, `generate_qr_png`, `decode_qr_from_clip` via `qrcode` + `rqrr`): generate QR from any text/link clip (copy PNG or save to Images) and decode QR codes from any image clip.
  - **Image Editor v2** (`/editor`): numbered step badges/arrows (`① ② ③`), 1-click blackout redaction, share framing (gradient backgrounds, padding, rounded corners, drop shadow), and Pin-to-Screen action.
- **Notes v2 & v2.0.1 Hybrid List/Split + Full Pinned Note Window**:
  - Editorial date-grouped list (`NotesDashboard.tsx`: Pinned / Today / 7 days / This month / Older) with inline quick-create bar + 1-click `List` / `Split` (side-by-side list + live editor) switch in `NotesPanel.tsx` and 1-click hover action to pin any note to a floating window.
  - Full-featured always-on-top Pinned Note Window (`/sticky`, `StickyNoteWindow.tsx`, async `open_sticky_note` avoiding WebView2 sync deadlock, `capabilities/sticky.json`): native TyroLabs titlebar with accent tints, always-on-top toggle, minimize/maximize/close controls, live sync, and the complete `NoteEditor` (collections, tags, full TipTap slash menu/toolbar/tables/checklists/code-copy/images/wikilinks, version history, `.md`/`.html`/PDF export).
  - Interactive checklists (`@tiptap/extension-task-list`/`task-item`), tables (`@tiptap/extension-table*`), code blocks with language input & 1-click copy (`CodeBlockCopy.tsx`), `[[Note]]` internal wikilinks (`WikiLink.ts`), 30-day soft-delete trash (`restore_note`, `permanently_delete_note`, `empty_notes_trash`), automatic version history (up to 15 revisions/note + `restore_note_revision`), and standalone `.html` export (`export_note_to_html_file`) & PDF print.
- **Optional Dev Toolbox & Network Diagnostics (Phase 8)**:
  - Lazy-loaded, toggleable `DevUtilsTab.tsx` (`src/lib/dev-utils.ts`, 100% offline): JWT decoder, live Regex tester, line Diff viewer, UUID/ULID/SHA/MD5/HMAC generator, JSON↔YAML↔TOML↔CSV converter, and Timestamp↔Date converter.
  - On-demand Network Diagnostics card in `SystemTab.tsx` (`net_ping_host`, `net_dns_lookup`, `net_tcp_check` with strict host validation).
- **Extreme Perf, 1-Click Updates, E2EE Sync & Custom Themes (Phase 9)**:
  - Full `@tanstack/react-virtual` virtualization on `TextTab`, `LinksTab`, and `OcrTab` + typo-tolerant fuzzy search (`fuzzyContains`).
  - 1-click GitHub Releases Windows installer download & launch (`download_and_install_update` with strict repo URL allowlist).
  - End-to-end encrypted local folder sync (`services/sync.rs`: `select_sync_folder`, `sync_folder_now`, PBKDF2-SHA256 + AES-256-GCM atomic vault merge preserving conflicting note versions as revisions).
  - Custom Theme Editor (`ThemeEditorModal.tsx`, `resolveTheme`, persisted `app_settings.custom_themes` with JSON import/export).
- **Connected Knowledge Ecosystem, Connections Map & Quick Jump (`v2.0.0`)**:
  - Bidirectional note links (`knowledge-graph.ts`, `NoteConnectionsPanel.tsx`: incoming/outgoing links, unlinked mentions with 1-click link, linked clipboard/OCR/capture traceability via `Note::linked_clips` & `Clip::linked_note_ids`/`origin_clip_id`, protected from history truncation & purge), Daily Note (`Ctrl+J`), TipTap `CalloutBlock` (`/encadre`) & `CollapsibleBlock` (`/repliable`), portal `NoteHoverPreview`, reusable `note-templates.ts`.
  - Lazy-loaded interactive Canvas 2D **Connections Map** (`GraphTab.tsx`, `graph-layout.ts`, `components/tabs/graph/`) with global/local views, grouping by domain/app, and full `privacy_blur` masking.
  - **Quick Jump Palette** (`QuickJumpModal.tsx`, `Ctrl+P`/`Ctrl+O` & TitleBar compass button) with fuzzy search across notes, recent/pinned clips, templates, and actions.
- **Compact / Advanced UI Mode (`ui_mode` in `app_settings.json`, `src/lib/ui-mode.ts`)**:
  - Defaults to persistent `"compact"` mode showing the 10 everyday modules (`text`, `images`, `links`, `notes`, `password`, `translation`, `emoji`, `capture`, `ocr`, `system`), keeping Quick Jump, Eyedropper, color swatches/conversions, and all Settings options untouched while hiding power-user/technical surfaces (`snippets`, `graph`, `devutils`, Paste Stack, technical right-click actions, PKM panels in Notes).
  - Strictly additive `"advanced"` mode toggled in 1 click from `StatusBar` or top of `Settings` without ever overwriting `disabled_tabs` or `sidebar_order`.
- The **System Information tab** (`SystemTab.tsx` + `services/hardware.rs`) displays a full-width **Network Diagnostics ribbon** (live ping latency + on-demand Ping/DNS/TCP port check) directly under the top bar above an aligned 6-card hardware overview (CPU with Win32 load, sparkline & zero-UAC `°C` probe; Memory with per-DIMM specs & live RAM/Swap; Graphics with 64-bit DXGI VRAM, exact Win32 `EnumDisplaySettingsW` monitor refresh rates in `Hz`, live UI FPS & zero-UAC NVIDIA NVML sensors; Motherboard/BIOS/Secure Boot; Storage physical health & partitions; Network/OS with clearly labeled uptime). Serial numbers are masked by default with a 1-click reveal toggle, reports export to Text / Markdown / Rust-dialog `.json`, and live polling (`1.5s`) pauses whenever hidden or unfocused.
- UI is fully bilingual FR/EN via the i18n layer; language, theme,
  `sidebar_order`, `ambient_effects`, `always_on_top`, `autostart_enabled`
  (default `true`, reconciled against Windows Run registry at release boot so
  it stays enabled across fresh installs/reinstalls unless explicitly disabled),
  and `window_bounds` are persisted under `app.settings` via a partial-patch
  setter (`AppSettingsPatch`).
  `Root` awaits `get_app_settings` before mounting so persisted theme/language/
  preferences apply on cold boot without flash.
- The system **tray menu** is built in the active language and rebuilt live
  (`tray::rebuild_tray_menu`) whenever the user changes language in Settings.
- Window resizing is handled responsively down to `480×360` (adaptive
  `NotesPanel`/`NotesDashboard` via `ResizeObserver`, `auto-fill` `ImagesTab`,
  wrapping `TranslationTab` & `EditorPanel`, compact `TitleBar` hiding the
  wordmark on narrow viewports). `AnimatedLogo` renders the theme-tinted
  organic 8-ray TyroLabs starburst in a matte specular-free 3D finish with a
  slow horizontal spin (`rotateY`) that temporarily boosts to 60 FPS on copy-
  particle impact and smoothly decelerates back to idle.
- **Modular Sidebar, Privacy Blur, Storage Maintenance, Local DPAPI & Encrypted Backups**:
  - Optional sidebar modules (`notes`, `password`, `translation`, `emoji`, `system`, `capture`, `ocr`) can be toggled on/off in Settings (`disabled_tabs`).
  - A **Privacy Hide/Blur button** (`Ic.Eye` / `Ic.EyeOff`, aligned at 34×34 / 18px with Pause, Pin & Settings) sits immediately to the left of the Pause button in `TitleBar`, instantly blurring sensitive data across **every tab** — Text, Links, Images, OCR History, Notes (cards & editor), Password (output & history), Translation, System Info (hostname & hardware cards), source-app badges, and drag previews (`privacy_blur`) with optional hover-peek (`privacy_peek_on_hover`).
  - Settings includes a **Disk Storage & Maintenance** panel (`get_storage_stats`, `purge_old_images` 30d/90d preserving pins & collections, `cleanup_orphan_media`).
  - **Transparent Windows DPAPI encryption at rest** (`encrypt_at_rest`, `CryptProtectData`/`CryptUnprotectData` with `CRYPTPROTECT_UI_FORBIDDEN`) protects `clipboard.history` and `notes.entries` on disk without requiring a master password; **password-protected backups** encrypt `.zip` archives using native Windows CNG PBKDF2-HMAC-SHA256 (200k iterations) + AES-256-GCM (`TYROENC1` / `.tyrobackup`, backward-compatible with plain `.zip`).
  - **GitHub Releases Update Checker** (`check_for_updates`) runs silently on boot (displaying a discrete `vX.Y.Z ↗` pill in `TitleBar` when a newer release exists) and on demand in Settings.
- **Sidebar** is a single drag-to-reorder list (no separators, no static
  bottom block). Every icon — tab buttons, Capture, OCR, System —
  is reorderable via `@dnd-kit/sortable` with a 6 px activation distance so
  click and drag don't conflict. Order persists per user. The Capture
  chevron submenu is rendered through `createPortal` to escape the
  sidebar's `overflow-x: hidden`. The Settings button is located on the
  Titlebar to the right of the pin button.
- The system **tray menu** is rebuilt at boot in the active language and
  exposes a Capture submenu (Normal / Delayed / OCR). Capture entries emit
  `tray://capture-*` events the frontend routes to the same handlers as
  the sidebar.
- **Add a clip to a note** lives in the right-click context menu of every
  clipboard item. A modal picker (`NotePickerModal`) lists existing notes,
  exposes "+ New note", and the chosen note opens in the editor with the
  clip(s) appended. Multi-selection is honored: all same-type selected
  clips are appended in one update via `appendToNoteBody` (pure function,
  format-aware: TipTap JSON for RichText, Markdown otherwise). Clipboard
  images are reused server-side via `clip_image_to_note_asset(hash)` which
  delegates to `save_note_asset` for hash-based deduplication.
- **Resizable images in notes**: a custom `ResizableImage` TipTap
  extension (overrides the official Image node) adds a `width` attribute
  and a NodeView with a Notion-style bottom-right resize handle. Default
  cap is `max-height: 360px` until the user resizes. The Tauri asset
  protocol scope must include `$APPDATA/notes_assets/**` for these images
  to render.
- The clipboard watcher polls every 800 ms and tries multiple sources in
  order: CF_DIB via `arboard::get_image()`, then a list of encoded custom
  formats (`PNG`, `image/png`, `image/jpeg`, `JFIF`, `image/gif`, `GIF`,
  `image/webp`, `image/bmp`, `image/tiff`) via `win_files`, then CF_HDROP
  file paths (Explorer copy) for the same set of extensions. Decoding and
  re-encoding to PNG is done via the `image` crate; `image::load_from_memory`
  detects the actual format by magic bytes.
- Images are stored under the app data directory and served through Tauri's
  `asset://` protocol. Copying a single image back to the OS clipboard runs
  asynchronously (`spawn_blocking`) coordinated with the watcher via
  `clipboard_io_lock()`, with retries and a Win32 `PNG` clipboard fallback;
  selecting multiple images (`Ctrl+Click` / `Shift+Click`) and pressing
  `Ctrl+C` or right-click *"Copy N images"* copies all selected `.png` files
  at once via native Windows `CF_HDROP` + `Preferred DropEffect`
  (`copy_images_to_clipboard`), with `SuppressNext::hdrop_paths` preventing
  watcher re-capture.
- **External image drag & drop** (`src/hooks/useExternalImageDrop.ts`,
  `dragDropEnabled: false` on `main` in `tauri.conf.json` so WebView2 handles
  both browser and file drops): users can drag images from web browsers
  (including Google Images `imgres?imgurl=...` high-res extraction with
  `data:image/...` fallback via SSRF-protected `import_image_from_url` /
  `import_image_from_bytes`) or local files from Windows Explorer
  (`import_image_from_bytes`) straight into the
  Images tab or active image collection. Drops inside `.tyrolabs-rte-content`
  are ignored to preserve TipTap `ImagePaste`.
- **Global shortcuts, instant paste & privacy**: `AppSettings` persists configurable `shortcut_toggle` (`Alt+V`), `shortcut_capture` (`Alt+C`), `shortcut_ocr` (`Alt+Shift+C`), `shortcut_emoji` (`Alt+.`), and `instant_paste` (`true`). `services/system.rs` (`toggle_main_window` / `paste_to_previous_window`) tracks `LastExternalWindow` HWND and sends `Ctrl+V` via Win32 `SendInput`. The TitleBar exposes a **Pause** button immediately to the left of the Pin button (toggling `capture_enabled`), while `watcher.rs` + `win_files.rs` always filter Windows privacy clipboard formats (`ExcludeClipboardContentFromMonitorProcessing`, `CanIncludeInClipboardHistory`) and known password managers (`KeePass`, `Bitwarden`, `1Password`, `Dashlane`, `LastPass`, `NordPass`, `Proton Pass`, etc.) and optionally record `source_app` on clips (`ClipboardSettings.track_source_app`, toggleable in Settings).
- **Upgraded `EditorPanel` & multi-select**: multi-selection context menu copy works across text, links (`Copy N items`), and images (`Copy N images`). `EditorPanel` includes a transformation chip bar (clean, trim, dedupe, case/camel/snake, JSON pretty/minify, Base64, URL encode/decode), undo stack, and copy-only mode.
- **Dedicated Image Editor & Collage Window** (`src/components/overlays/ImageEditorWindow.tsx`, route `/editor`, window label `image-editor`): opened via `open_image_editor(clip_id)` from right-click *"Open / Edit"* or `Space` on an image clip into an independent, freely resizable frameless Tauri window so TyroLabs stays usable alongside it. Supports zoom/fit, crop, arrow, rectangle, highlighter, destructive pixelate/blur, inline text, **photo collage layers** (`Ctrl+V` via `read_clipboard_image_png` or drag-and-drop image files, movable/resizable corner handles, `+→` side-by-side / `+↓` stacked paste, canvas expand/fit, canvas background switcher), undo/redo, Windows OCR (`ocr_image_clip`), direct clipboard copy (`copy_png_bytes_to_clipboard`), and replace/copy persistence (`save_edited_image`, emitting `clipboard://clip-updated` for live main-window sync).
- **Full `.zip` Backup & Migration** (`src-tauri/src/services/backup.rs`): `export_backup_zip` / `import_backup_zip` package and restore `clipboard_history.json`, `images/`, and `notes_assets/`, reloading Tauri store and all in-memory Rust + React states live via `app://backup-restored`.
- **Drag & Drop IN & OUT overhaul**: internal `@dnd-kit` draggables no longer translate source DOM nodes (using subtle opacity placeholders + a rich `DragPreviewCard` overlay); dragging one or more images to/past the window edge seamlessly hands off to native Windows OLE `DoDragDrop` (`start_native_image_drag` via `drag` crate) for native `.png` drops into Discord, Twitter/X, Slack, Explorer, Chrome, etc., while suppressing the external drop-in overlay during/right after native drag-out.
- Image garbage collection deletes files removed from history or truncated by
  the history limit.
- The Notes module ships a Rich Text block editor (slash menu, floating
  toolbar) with a bento dashboard, per-note collections (drag and drop),
  tags, full-text search and Markdown export through the Tauri save dialog.
- Inline note media are stored under `<app_data>/notes_assets/` and garbage
  collected when notes change format or are deleted.
- Screen capture is integrated through a dedicated overlay window and Rust
  screenshot commands.
- Windows startup launch is managed through `tauri-plugin-autostart` with
  explicit capability permissions in `src-tauri/capabilities/autostart.json`.
- System commands avoid direct `cmd.exe` shell invocation.

## Repository

- Local source: `C:\Users\lambe\TyroLabs`
- GitHub repository: https://github.com/Tyyyros/tyrolabs
- Product & technical roadmap: [ROADMAP.md](./ROADMAP.md)

## Release Rule

Whenever pushing a release / version bump to GitHub (`Tyyyros/tyrolabs`):

1. Bump the version consistently across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`.
2. Commit, create an annotated tag `v<version>`, and push `main` + `v<version>` to `origin`.
3. Build the Windows release bundles with `npm.cmd run tauri build` (`.exe` NSIS + `.msi` under `src-tauri/target/release/bundle/`).
4. Publish the GitHub Release via `gh release create v<version> ... --title "TyroLabs v<version>"` attaching both installers and structured release notes.

## Sync Rule

Any meaningful app evolution, such as a new module, architecture change, stack
change, persisted data contract change or feature-level behavior change, must be
reflected in both:

1. The README for `Tyyyros/tyrolabs`.
2. This `AGENTS.md` file.

Do not update both files for cosmetic-only changes.
