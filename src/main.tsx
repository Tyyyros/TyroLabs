import { lazy, Suspense, useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";

// Polices embarquées localement (subsets latin + latin-ext uniquement, .woff2 seulement).
import "@fontsource/space-grotesk/latin-400.css";
import "@fontsource/space-grotesk/latin-500.css";
import "@fontsource/space-grotesk/latin-600.css";
import "@fontsource/space-grotesk/latin-700.css";
import "@fontsource/space-grotesk/latin-ext-400.css";
import "@fontsource/space-grotesk/latin-ext-500.css";
import "@fontsource/space-grotesk/latin-ext-600.css";
import "@fontsource/space-grotesk/latin-ext-700.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "@fontsource/jetbrains-mono/latin-600.css";
import "@fontsource/jetbrains-mono/latin-ext-400.css";
import "@fontsource/jetbrains-mono/latin-ext-500.css";
import "@fontsource/jetbrains-mono/latin-ext-600.css";
import "@fontsource/outfit/latin-400.css";
import "@fontsource/outfit/latin-500.css";
import "@fontsource/outfit/latin-600.css";
import "@fontsource/outfit/latin-700.css";
import "@fontsource/outfit/latin-ext-400.css";
import "@fontsource/outfit/latin-ext-500.css";
import "@fontsource/outfit/latin-ext-600.css";
import "@fontsource/outfit/latin-ext-700.css";
import "@fontsource/syne/latin-500.css";
import "@fontsource/syne/latin-600.css";
import "@fontsource/syne/latin-700.css";
import "@fontsource/syne/latin-ext-500.css";
import "@fontsource/syne/latin-ext-600.css";
import "@fontsource/syne/latin-ext-700.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "@fontsource/ibm-plex-mono/latin-600.css";
import "@fontsource/ibm-plex-mono/latin-ext-400.css";
import "@fontsource/ibm-plex-mono/latin-ext-500.css";
import "@fontsource/ibm-plex-mono/latin-ext-600.css";

import { I18nProvider } from "./lib/i18n";
import { resolveTheme } from "./themes";
import type { Lang } from "./lib/strings";
import type { AppSettings, CustomTheme, Snippet, ThemeId, UiMode } from "./types";
import "./index.css";

// Code-splitting par fenêtre : `/capture` et `/editor` ne chargent pas `App`, TipTap ni dnd-kit.
const LazyApp = lazy(() => import("./App"));
const LazyCaptureOverlay = lazy(() =>
  import("./components/overlays/CaptureOverlay").then((m) => ({ default: m.CaptureOverlay })),
);
const LazyImageEditorWindowRoot = lazy(() =>
  import("./components/overlays/ImageEditorWindow").then((m) => ({
    default: m.ImageEditorWindowRoot,
  })),
);
const LazyPinnedImageWindowRoot = lazy(() =>
  import("./components/overlays/PinnedImageWindow").then((m) => ({
    default: m.PinnedImageWindowRoot,
  })),
);
const LazyStickyNoteWindowRoot = lazy(() =>
  import("./components/overlays/StickyNoteWindow").then((m) => ({
    default: m.StickyNoteWindowRoot,
  })),
);

const root = document.getElementById("root") as HTMLElement;

if (window.location.pathname === "/capture") {
  document.documentElement.classList.add("capture-mode");
  ReactDOM.createRoot(root).render(
    <I18nProvider>
      <Suspense fallback={null}>
        <LazyCaptureOverlay />
      </Suspense>
    </I18nProvider>,
  );
} else if (window.location.pathname === "/editor") {
  ReactDOM.createRoot(root).render(
    <Suspense fallback={null}>
      <LazyImageEditorWindowRoot />
    </Suspense>,
  );
} else if (window.location.pathname.startsWith("/pin")) {
  ReactDOM.createRoot(root).render(
    <Suspense fallback={null}>
      <LazyPinnedImageWindowRoot />
    </Suspense>,
  );
} else if (window.location.pathname.startsWith("/sticky")) {
  ReactDOM.createRoot(root).render(
    <Suspense fallback={null}>
      <LazyStickyNoteWindowRoot />
    </Suspense>,
  );
} else {
  interface BootConfig {
    lang: Lang;
    theme: ThemeId;
    ambientEffects: boolean;
    alwaysOnTop: boolean;
    shortcutToggle: string;
    shortcutCapture: string;
    shortcutOcr: string;
    shortcutEmoji: string;
    shortcutPasteStack: string;
    instantPaste: boolean;
    sidebarOrder: string[] | null;
    emojiFavorites: string[];
    emojiRecents: string[];
    emojiSkinTone: string;
    disabledTabs: string[];
    privacyBlur: boolean;
    privacyPeek: boolean;
    encryptAtRest: boolean;
    captureKeepVisible: boolean;
    snippets: Snippet[];
    syncFolder: string;
    customThemes: CustomTheme[];
    uiMode: UiMode;
  }

  function Root() {
    const [config, setConfig] = useState<BootConfig | null>(null);

    useEffect(() => {
      invoke<AppSettings>("get_app_settings")
        .then((s) => {
          const lang: Lang = s.language === "en" ? "en" : "fr";
          const customThemes = s.custom_themes ?? [];
          const theme: ThemeId = resolveTheme(s.theme ?? "command", customThemes).id;
          setConfig({
            lang,
            theme,
            ambientEffects: s.ambient_effects ?? true,
            alwaysOnTop: s.always_on_top ?? true,
            shortcutToggle: s.shortcut_toggle ?? "Alt+V",
            shortcutCapture: s.shortcut_capture ?? "Alt+C",
            shortcutOcr: s.shortcut_ocr ?? "Alt+Shift+C",
            shortcutEmoji: s.shortcut_emoji ?? "Alt+.",
            shortcutPasteStack: s.shortcut_paste_stack ?? "Alt+Shift+V",
            instantPaste: s.instant_paste ?? true,
            sidebarOrder: s.sidebar_order ?? null,
            emojiFavorites: s.emoji_favorites ?? [],
            emojiRecents: s.emoji_recents ?? [],
            emojiSkinTone: s.emoji_skin_tone ?? "",
            disabledTabs: s.disabled_tabs ?? [],
            privacyBlur: s.privacy_blur ?? false,
            privacyPeek: s.privacy_peek_on_hover ?? true,
            encryptAtRest: s.encrypt_at_rest ?? false,
            captureKeepVisible: s.capture_keep_window_visible ?? false,
            snippets: s.snippets ?? [],
            syncFolder: s.sync_folder ?? "",
            customThemes,
            uiMode: s.ui_mode === "advanced" ? "advanced" : "compact",
          });
        })
        .catch(() => {
          setConfig({
            lang: "fr",
            theme: "command",
            ambientEffects: true,
            alwaysOnTop: true,
            shortcutToggle: "Alt+V",
            shortcutCapture: "Alt+C",
            shortcutOcr: "Alt+Shift+C",
            shortcutEmoji: "Alt+.",
            shortcutPasteStack: "Alt+Shift+V",
            instantPaste: true,
            sidebarOrder: null,
            emojiFavorites: [],
            emojiRecents: [],
            emojiSkinTone: "",
            disabledTabs: [],
            privacyBlur: false,
            privacyPeek: true,
            encryptAtRest: false,
            captureKeepVisible: false,
            snippets: [],
            syncFolder: "",
            customThemes: [],
            uiMode: "compact",
          });
        });
    }, []);

    if (!config) return null;

    return (
      <I18nProvider initialLang={config.lang}>
        <Suspense fallback={null}>
          <LazyApp
            initialTheme={config.theme}
            initialAmbientEffects={config.ambientEffects}
            initialAlwaysOnTop={config.alwaysOnTop}
            initialShortcutToggle={config.shortcutToggle}
            initialShortcutCapture={config.shortcutCapture}
            initialShortcutOcr={config.shortcutOcr}
            initialShortcutEmoji={config.shortcutEmoji}
            initialShortcutPasteStack={config.shortcutPasteStack}
            initialInstantPaste={config.instantPaste}
            initialSidebarOrder={config.sidebarOrder}
            initialEmojiFavorites={config.emojiFavorites}
            initialEmojiRecents={config.emojiRecents}
            initialEmojiSkinTone={config.emojiSkinTone}
            initialDisabledTabs={config.disabledTabs}
            initialPrivacyBlur={config.privacyBlur}
            initialPrivacyPeek={config.privacyPeek}
            initialEncryptAtRest={config.encryptAtRest}
            initialCaptureKeepVisible={config.captureKeepVisible}
            initialSnippets={config.snippets}
            initialSyncFolder={config.syncFolder}
            initialCustomThemes={config.customThemes}
            initialUiMode={config.uiMode}
          />
        </Suspense>
      </I18nProvider>
    );
  }

  ReactDOM.createRoot(root).render(<Root />);
}
