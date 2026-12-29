# TyroLabs Toolbox

Desktop clipboard manager for Windows, built with Tauri v2, Rust, React 19,
TypeScript and Vite 7.

## Features

- Clipboard history for text, code-like snippets, links and images. Pinned
  items float to the top of their tab (no separate "Favorites" tab). The
  watcher captures images from CF_DIB (decoded bitmaps), the encoded
  custom formats `PNG` / `image/png` / `image/jpeg` / `JFIF` / `image/gif` /
  `GIF` / `image/webp` / `image/bmp` / `image/tiff` (modern web apps,
  Notion, Claude, Slack, Discord), and CF_HDROP file lists (Ctrl+C on an
  image file in Explorer).
- Notes module with a Rich Text block editor (slash menu, floating toolbar), bento dashboard, tags, full-text search, per-note collections, and Markdown export. **Resizable images**: paste an image into a note (or use "Add to a note" from a clip) and drag the bottom-right handle to resize, Notion / Word style. Width persists in the document.
- **Add to a note** from the right-click context menu on any clip (text, link, image). Opens a centered picker with search + recent notes + "+ New note". Multi-selection of same-type items is honored — every selected clip is appended in one update, in visible order.
- Password generator tool: random charset mode (length, classes with guaranteed
  inclusion of every enabled class + Fisher-Yates shuffle via `OsRng`, custom chars,
  ambiguous-char filter) and passphrase mode (2,200+ word EFF-style wordlist,
  separator, uniform digits, symbol). Entropy-capped strength meter via `zxcvbn`,
  privacy-safe clipboard copy (`copy_sensitive_password` setting Windows `Win+V` &
  Cloud Sync exclusion formats), Rust-managed smart clipboard auto-clear (`15s` /
  `30s` / `60s`, enabled by default with live countdown), and masked ephemeral
  session history with reveal/clear controls.
- **Translation tool**: Translate text directly within the application using the free Google Translate API (no API key required, async POST for long texts). Features automatic source language detection with detected-language badge, language swap, copy without polluting clipboard history, `Ctrl+Enter` shortcut, and right-click "Translate" from clipboard items.
- **Emoji & Unicode picker**: 100% offline bilingual FR/EN catalog (lazy-loaded with zero cold-boot overhead) covering 9 emoji categories (with persistent global skin-tone selector) and 7 everyday Unicode blocks (arrows, math/logic, currency, typography, Greek letters, superscripts/subscripts/fractions, technical & box-drawing symbols). Features accent-insensitive FR/EN/codepoint search via the TitleBar search bar, persisted Favorites & Recents, silent click-to-copy (does not pollute text history) with instant paste, hover inspector (`U+XXXX` + HTML entity), right-click actions (favorite, copy codepoint, copy HTML entity, insert into a note), and a dedicated configurable global shortcut (`Alt+.` by default).
- Screen capture with two **dedicated split sidebar buttons** featuring wide
  dropdown chevron bars: regular image capture (normal / 5s-delayed with a
  centered circular progress countdown overlay and a toggle to keep TyroLabs
  visible during capture) and a dedicated **OCR History tab** (primary click
  opens the dedicated OCR extracts history, separated from regular Text; arrow
  menu launches immediate or 5s-delayed **OCR capture** powered by a multi-pass
  adaptive `Windows.Media.Ocr` pipeline with bicubic upscaling, auto-inverted
  dark mode, perceptual color-distance separation for stylized/colored text,
  soft Otsu fallback, and preserved line breaks, auto-switching to OCR History
  when done). The borderless capture overlay uses zero-shadow physical
  positioning for pixel-perfect alignment on single and multi-monitor setups.
- **Smart Search Bar** (`Ctrl+F` / `Ctrl+K`): live match count badge, inline
  match highlighting, recent searches, cross-tab live result counts (Text /
  Links / Images / OCR / Snippets / Notes) with one-click tab switching, and a
  quick-filter popover supporting `is:pinned`, `date:today` / `date:7d` /
  `date:30d`, `in:all` (search across all collections), dynamic `app:<name>`
  source-app chips, `"exact phrase"`, and `-exclude` operators
  (accent-insensitive).
- **Power-User Clipboard tools**:
  - **Inline Smart Clips**: automatic detection of colors (inline swatch + HEX/RGB/HSL conversion), Unix timestamps (readable date preview + local/ISO copy), JWTs (expiration hint + decoded payload copy), JSON (format/minify), UUIDs, and Base64 directly in Text rows and the right-click menu.
  - **Snippets & Dynamic Templates**: optional Snippets tab with live-resolved variables (`{date}`, `{date:iso}`, `{time}`, `{datetime}`, `{clipboard}`, `{uuid}`), keywords, pinning, privacy blur, and right-click *"Save as snippet"*.
  - **Sequential Paste Stack**: queue multiple copies (FIFO/LIFO) via the StatusBar toggle or right-click *"Add to paste stack"*, then paste them one by one directly into any app with `Alt+Shift+V`.
  - **Custom Excluded Applications**: exclude any process or app (`discord.exe`, `signal`, etc.) from clipboard recording in Settings (with 1-click suggestions), alongside automatic password manager filtering.
- **Visual Tools & Capture Pro**:
  - **Full-Screen Color Picker (Eyedropper)**: ×8 pixel loupe with live `HEX` / `RGB` / `HSL` / `OKLCH` switching (`1`–`4`) and recent colors swatch bar in the Capture menu.
  - **Pin to Screen** (Snipaste-style): pin any image clip or editor canvas into a borderless always-on-top floating window with mouse-wheel zoom and `Alt+wheel` opacity.
  - **100% Offline QR Code Generator & Reader**: generate crisp QR codes from any text/link clip (copy PNG or save to Images) and decode QR codes directly from any image clip.
  - **Image Editor v2**: numbered steps (`① ② ③`) with optional arrows, 1-click blackout redaction, and share framing (gradient backdrops, padding, rounded corners, drop shadow).
- **Notes v2 (Editorial List, Split View & Full Pinned Note Windows)**: clean date-grouped editorial list (*Pinned / Today / Last 7 days / This month / Older*) with inline quick-note bar, 1-click **List / Split** (side-by-side live editor) toggle, interactive checklists, tables, code blocks with 1-click Copy, `[[Note]]` internal wikilinks, 30-day trash with restore, automatic version history (up to 15 revisions per note), standalone `.html` & PDF export, and **always-on-top Pinned Note Windows** in full TyroLabs style with complete editing (collections, tags, full TipTap editor, version history, exports, minimize/maximize/close, accent tints, and real-time sync).
- **Optional Dev Toolbox & On-Demand Network Diagnostics**: lazy-loaded offline Dev Toolbox (JWT, Regex, Text Diff, UUID/ULID/SHA/MD5/HMAC, JSON↔YAML↔TOML↔CSV, Timestamp↔Date) and on-demand Ping / DNS / TCP port checks in the System tab.
- **Extreme Performance, 1-Click Updates, E2EE Folder Sync & Custom Theme Editor**: full virtualization (`@tanstack/react-virtual`) on Text, Links, OCR, and Images tabs; typo-tolerant fuzzy search; 1-click in-app GitHub Releases updater; AES-256-GCM encrypted multi-PC folder sync (OneDrive / Google Drive / Syncthing / NAS); and a built-in Custom Theme Editor with JSON import/export.
- **Connected Knowledge Ecosystem, Connections Map & Quick Jump**: bidirectional note links (*Cited in*, *Links*, *Unlinked mentions* with 1-click link), Note ↔ Clipboard/OCR/Capture traceability (protected from history truncation & purge), Daily Note (`Ctrl+J`), `/encadre` callout boxes, `/repliable` collapsible sections, floating hover previews on `[[Note]]`, reusable note templates, lazy-loaded interactive 2D Canvas **Connections Map** (global/local views, grouping by website or app, full privacy blur), and a unified **Quick Jump** palette (`Ctrl+P` / `Ctrl+O` & TitleBar compass).
- **Persistent Compact / Advanced UI Mode**: defaults to a clean **Compact** mode (10 everyday modules: Text, Images, Links, Notes, Passwords, Translation, Emoji, Capture, OCR, System; streamlined right-click menu; keeps Quick Jump, Eyedropper, color swatches, and all Settings intact) with a 1-click additive switch in the StatusBar & Settings to reveal **Advanced** modules and power-user actions (Text templates, Connections map, Dev tools, Paste stack, QR codes, PKM panels) without ever losing data or custom preferences.
- **System Information tab & Network Diagnostics ribbon**: full-width **Network Diagnostics** banner (live ping latency + on-demand Ping / DNS / TCP port checks) above a 6-card aligned hardware overview — **CPU** (accurate Win32 load, sparkline & zero-UAC `°C` sensor probe), **Memory** (per-DIMM slot/capacity/DDR generation/MT/s/voltage + live RAM & Swap gauges), **Graphics & Displays** (true 64-bit DXGI dedicated VRAM, exact Win32 `EnumDisplaySettingsW` monitor refresh rates in `Hz`, live UI FPS, and zero-UAC dynamic NVIDIA NVML live sensors), **Motherboard & BIOS** (UEFI/Secure Boot, masked serial numbers with 1-click reveal), **Storage** (physical NVMe/SATA/HDD health, firmware, temp/wear + logical volume bars), and **Network / OS** (clearly labeled Windows uptime, active adapters, local/public IP, DNS). Supports 1-click report export (Plain Text, Markdown, or native Rust `.json` save dialog) and pauses live telemetry automatically when inactive.
- Bilingual interface: full FR/EN i18n with the language toggle in Settings (updates the system tray menu live without restart).
- Collections with drag and drop through `@dnd-kit/core` (clipboard silos and notes silo) with confirmation modals and inline rename.
- In-memory Rust state synchronized asynchronously to domain-partitioned JSON stores (`clipboard_history.json`, `notes_store.json`, `app_settings.json`) via a coalesced background writer.
- Persisted clipboard settings for automatic capture and extended history limits (presets up to 25,000 items or Unlimited).
- Image clipboard support with files stored under the app data directory and served through Tauri's `asset://` protocol, with automatic lightweight JPEG thumbnails (`images/thumbs/`, max 360×240 + lazy background backfill & synchronized GC), `@tanstack/react-virtual` virtualized grid for smooth 60 FPS scrolling, editable captions, reliable async clipboard copy (shared watcher lock + retries + Win32 PNG fallback), **multi-image clipboard copy** (`Ctrl+Click` / `Shift+Click` + `Ctrl+C` or right-click *"Copy N images"* via native Windows `CF_HDROP` + `DROPEFFECT_COPY`), and **external image drag & drop** from web browsers (including Google Images high-res `imgurl` extraction with base64 thumbnail fallback) or Windows Explorer directly into the Images tab / active collection.
- Inline image paste / drop in notes, persisted under `notes_assets/` and garbage collected (for both `note-asset://` and resolved `asset.localhost` URLs) when notes change or are deleted.
- Automatic cleanup for image files removed from history or truncated by history limits.
- Markdown export through the Tauri save dialog.
- Windows startup launch control through the official Tauri autostart plugin (enabled by default and persisted in `app.settings.autostart_enabled` so it stays active across reinstalls/upgrades unless explicitly turned off).
- Custom title bar with the theme-tinted 3D slow-spinning organic 8-ray TyroLabs starburst (`AnimatedLogo`, also used as the borderless high-legibility Windows app & tray icon), persisted window bounds & always-on-top state, responsive layout down to `480×360`, tray integration and system info drawer.
- Multi-tier surface design tokens with 10 themes (5 dark, 5 crisp light), locally bundled WOFF2 fonts (`@fontsource/*`), and toggleable theme-matched `AmbientBackground` glows and micro-patterns.
- **Unified, sortable sidebar**: every navigation icon — clipboard tabs,
  Notes, Password, Translation, Capture (with normal/delayed sub-options), OCR,
  System — lives in a single drag-to-reorder column. Order persists per
  user. Settings is located on the Titlebar to the right of the pin button.
- **Global shortcuts & instant paste**: configurable global shortcuts for showing/hiding TyroLabs (`Alt+V` by default), screen capture (`Alt+C`), OCR capture (`Alt+Shift+C`), and opening Emoji & Unicode directly (`Alt+.`). When opened via shortcut, `Enter`, click (Emoji), or double-click copies the item, hides TyroLabs, restores focus to the previous window, and automatically sends `Ctrl+V` (toggleable in Settings).
- **Privacy controls, Hide/Blur mode & source app tracking**: dedicated **Privacy Hide/Blur** button (`Eye` / `EyeOff`) right next to the **Pause** button in the TitleBar to instantly blur sensitive content across all tabs — Text, Links, Images, OCR History, Notes, Password, Translation, System Info, source-app tags, and drag previews during screen sharing (with optional peek-on-hover in Settings), automatic filtering of password managers (`KeePass`, `KeePassXC`, `Bitwarden`, `1Password`, `Dashlane`, `LastPass`, `NordPass`, `Proton Pass`, `Enpass`, `Keeper`, etc.) and Windows clipboard exclusion formats (`ExcludeClipboardContentFromMonitorProcessing` / `CanIncludeInClipboardHistory`), plus optional **source application tracking** on every clip (searchable, toggleable in Settings).
- **Modular sidebar & disk maintenance**: toggle optional tools (`Notes`, `Password`, `Translation`, `Emoji`, `System`, `Capture`, `OCR`) on/off in Settings; inspect exact disk usage across stores, images, thumbnails, and note assets; purge unpinned/ungrouped images older than 30 or 90 days; and clean orphaned media files in one click.
- **Local DPAPI encryption at rest, encrypted backups & update checker**: opt-in transparent Windows DPAPI encryption (`CryptProtectData`) for clipboard history and notes on disk with zero password prompt, optional password-protected **AES-256-GCM + PBKDF2-HMAC-SHA256** encrypted `.tyrobackup` archives (backward-compatible with plain `.zip`), and a built-in GitHub Releases update checker (silent boot check + manual button in Settings).
- **Upgraded text editor & multi-select**: multi-select merge copy (`Ctrl+C` or right-click *"Copy N items"*) for text, links, and images; enhanced inline text editor (`EditorPanel`) with one-click transforms (clean lines, trim, deduplicate, UPPER/lower/Title/camelCase/snake_case, JSON format/minify, Base64, URL encode/decode), undo history, and copy-without-saving.
- **Dedicated Image Editor & Collage Window** (Screenpresso-inspired): open any image clip via right-click *"Open / Edit"* or `Space` in a separate, freely resizable native window (`/editor`) so TyroLabs remains usable side-by-side. Supports zoom/fit, crop, annotations (arrows, rectangles, highlighter, text), destructive pixelate/blur redaction, **multi-photo collages** (`Ctrl+V` paste from clipboard or drag-and-drop images directly from TyroLabs/Explorer, movable & resizable photo layers, one-click side-by-side `+→` / stacked `+↓` / canvas expand & fit, transparent/white/dark canvas background), Windows OCR on existing images, copy, overwrite (live-synced to TyroLabs), or save as a new copy.
- **Security hardening**: strict `http`/`https`/`mailto` URL allowlist on external link opens (local paths revealed safely in Explorer via `/select` instead of executed), Rust-driven native file dialogs for `.md` exports and `.zip` backups (no arbitrary filesystem paths over IPC), anti-Zip-Bomb & atomic staging on backup import, SSRF protection on image URL drops, SHA-256 media hashing + decompression limits, least-privilege per-window Tauri capabilities, and strict CSP (`base-uri`/`form-action`/`object-src 'none'`).
- **Full `.zip` backup & migration**: export all TyroLabs data (`store.json`, `images/`, `notes_assets/`) into a single `.zip` archive from Settings and import it on any other PC with live in-memory reload (no restart required).
- **Native Drag & Drop IN & OUT**: smooth non-jumping internal drag-to-collections with live thumbnail/snippet preview cards, external image drop-in from browsers (including Google Images high-res extraction) & Explorer, and **native Windows OLE `DoDragDrop` (`CF_HDROP`) drag-out** — drag one or multiple images past the TyroLabs window edge to drop the real `.png` files straight into Discord, Twitter/X, Slack, Chrome, Explorer, or Notion.
- **System tray menu**: redesigned with a Capture submenu (Normal / Delayed
  / OCR) and labels updated live when switching language.

## Stack

| Layer | Technology |
|---|---|
| Desktop framework | Tauri v2 |
| Backend | Rust |
| Frontend | React 19 + TypeScript |
| Build tool | Vite 7 |
| Styling | Inline multi-tier theme tokens, CSS variables, optional `AmbientBackground` |
| Fonts | Self-hosted WOFF2 via `@fontsource/*` (`Space Grotesk`, `JetBrains Mono`, `Outfit`, `Syne`, `IBM Plex Mono`) |
| Icons | Local SVG icon set in `src/components/icons.tsx` |
| Drag and drop | `@dnd-kit/core` (internal) + `drag` crate (native Windows OLE `DoDragDrop` / `CF_HDROP` drag-out) |
| Backup archive | `zip` (`deflate` + `stored` for media) |
| Notes Rich Text editor | TipTap 2 (`@tiptap/core`, `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/extension-image`, `@tiptap/extension-link`, `@tiptap/suggestion`) |
| Notes Markdown export | `tiptap-markdown` (TipTap JSON → Markdown for `.md` export only) |
| Save dialog | `tauri-plugin-dialog` (Rust-side native dialogs) |
| Startup integration | `tauri-plugin-autostart`, `@tauri-apps/plugin-autostart` |
| OCR | `windows` (features `Media_Ocr` + `Graphics_Imaging` + `Security_Cryptography`) + `windows-future` |
| Password generator | `rand`, `zxcvbn`, embedded EFF-style wordlist |
| Translator | `ureq` (version 2.10, with JSON and TLS features) |
| System diagnostics | `sysinfo`, Win32 DXGI (64-bit VRAM), `GetLogicalProcessorInformationEx` (CPU caches), dynamic NVIDIA NVML (`nvml.dll`, zero-UAC), `local-ip-address`, `ipconfig` + batched PowerShell CIM (`CREATE_NO_WINDOW`), `ureq` public IP |
| i18n | In-house `useI18n()` hook + `STRINGS` dictionary (`src/lib/i18n.tsx`, `src/lib/strings.ts`) |

## Requirements

- Node.js 18 or newer
- Rust stable
- Microsoft C++ Build Tools on Windows
- WebView2 runtime on Windows

## Install

```bash
git clone https://github.com/Tyyyros/tyrolabs.git
cd tyrolabs
npm install
```

## Development

```bash
npm run tauri dev
```

The Vite frontend runs on `http://localhost:1420` when launched through Tauri.

## Build

```bash
npm run build
npm run tauri build
```

Production bundles are emitted under `src-tauri/target/release/bundle/`.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Run Vite only |
| `npm run build` | Type-check and build the frontend |
| `npm run tauri dev` | Run the full Tauri app in development |
| `npm run tauri build` | Build the desktop app |

## Project Structure

```text
tyrolabs/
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
|   |   +-- ui/
|   +-- components/tools/notes/
|   |   +-- NotesPanel.tsx
|   |   +-- NotesSidebar.tsx
|   |   +-- NotesDashboard.tsx
|   |   +-- NoteCard.tsx
|   |   +-- NoteEditor.tsx
|   |   +-- TagPicker.tsx
|   |   +-- editor/
|   |       +-- RichTextEditor.tsx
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
|   |   +-- PasswordPanel.tsx
|   +-- lib/
|       +-- clips.ts
|       +-- clipboard-store.ts
|       +-- colors.ts
|       +-- flask-fx.tsx
|       +-- i18n.tsx
|       +-- strings.ts
|       +-- image-assets.ts
|       +-- note-assets.ts
|       +-- notes-conversion.ts
|       +-- theme.tsx
+-- src-tauri/
|   +-- src/
|   |   +-- error.rs
|   |   +-- lib.rs
|   |   +-- main.rs
|   |   +-- models.rs
|   |   +-- services/
|   |   |   +-- app_settings.rs
|   |   |   +-- store.rs
|   |   |   +-- system.rs
|   |   |   +-- tray.rs
|   |   +-- tools/
|   |       +-- capture/
|   |       +-- clipboard/
|   |       +-- notes/
|   |       +-- password/
|   |       +-- translator/
|   +-- capabilities/
|   |   +-- autostart.json
|   |   +-- default.json
|   +-- Cargo.toml
|   +-- tauri.conf.json
+-- package.json
+-- vite.config.ts
```

## Architecture Notes

The backend owns clipboard history, clipboard settings and collections through
`ClipboardState` in `src-tauri/src/tools/clipboard/state.rs`. Commands in
`src-tauri/src/tools/clipboard/commands.rs` mutate that state and persist
through `src-tauri/src/tools/clipboard/storage.rs`.

The frontend talks to Rust through Tauri `invoke` calls in
`src/lib/clipboard-store.ts`. Runtime IPC command names must stay synchronized
with `tauri::generate_handler!` in `src-tauri/src/lib.rs`.

Clipboard settings are persisted under `clipboard.settings` in the shared store.
`capture_enabled` controls automatic watcher inserts, and `max_history` clamps
ungrouped history while preserving collection items.

Image clips are identified by a hash and resolved to app-data files by Rust.
The frontend caches resolved `asset://` URLs in `src/lib/image-assets.ts` before
showing image thumbnails.

Notes live under `src-tauri/src/tools/notes/`. They share the persistence file
(`clipboard_history.json`) but use disjoint keys (`notes.entries`,
`notes.collections`). Inline note media are stored under
`<app_data>/notes_assets/<hash>.<ext>` — the backend extracts referenced
hashes from each note body to garbage-collect orphaned files on update or
delete. Notes are edited as a single Rich Text format (TipTap JSON in `body`).
Markdown is only used at the boundary: on `.md` export the body is converted
through `tiptap-markdown` (`src/lib/notes-conversion.ts`).

Autostart is managed by the official Tauri autostart plugin. The frontend uses
`src/hooks/useAutostart.ts`, and permissions are scoped through
`src-tauri/capabilities/autostart.json`.

## Releases Link

https://github.com/Tyyyros/tyrolabs/releases

## Author

Tyyyros - https://github.com/Tyyyros

