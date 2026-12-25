import { useState, useEffect } from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";

// Polices embarquées localement (aucune requête externe, conformes CSP strict).
import "@fontsource/space-grotesk/400.css";
import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/600.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "@fontsource/outfit/400.css";
import "@fontsource/outfit/500.css";
import "@fontsource/outfit/600.css";
import "@fontsource/outfit/700.css";
import "@fontsource/syne/500.css";
import "@fontsource/syne/600.css";
import "@fontsource/syne/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";

import App from "./App";
import { CaptureOverlay } from "./components/overlays/CaptureOverlay";
import { ImageEditorWindowRoot } from "./components/overlays/ImageEditorWindow";
import { I18nProvider } from "./lib/i18n";
import { THEMES } from "./themes";
import type { Lang } from "./lib/strings";
import type { AppSettings, ThemeId } from "./types";
import "./index.css";

const root = document.getElementById("root") as HTMLElement;

if (window.location.pathname === "/capture") {
  document.documentElement.classList.add("capture-mode");
  ReactDOM.createRoot(root).render(
    <I18nProvider>
      <CaptureOverlay />
    </I18nProvider>,
  );
} else if (window.location.pathname === "/editor") {
  ReactDOM.createRoot(root).render(<ImageEditorWindowRoot />);
} else {
  interface BootConfig {
    lang: Lang;
    theme: ThemeId;
    ambientEffects: boolean;
    alwaysOnTop: boolean;
    shortcutToggle: string;
    shortcutCapture: string;
    shortcutOcr: string;
    instantPaste: boolean;
  }

  function Root() {
    const [config, setConfig] = useState<BootConfig | null>(null);

    useEffect(() => {
      invoke<AppSettings>("get_app_settings")
        .then((s) => {
          const lang: Lang = s.language === "en" ? "en" : "fr";
          const theme: ThemeId =
            s.theme && s.theme in THEMES ? (s.theme as ThemeId) : "command";
          const ambientEffects = s.ambient_effects ?? true;
          const alwaysOnTop = s.always_on_top ?? true;
          const shortcutToggle = s.shortcut_toggle ?? "Alt+V";
          const shortcutCapture = s.shortcut_capture ?? "Alt+C";
          const shortcutOcr = s.shortcut_ocr ?? "Alt+Shift+C";
          const instantPaste = s.instant_paste ?? true;
          setConfig({
            lang,
            theme,
            ambientEffects,
            alwaysOnTop,
            shortcutToggle,
            shortcutCapture,
            shortcutOcr,
            instantPaste,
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
            instantPaste: true,
          });
        });
    }, []);

    if (!config) return null;

    return (
      <I18nProvider initialLang={config.lang}>
        <App
          initialTheme={config.theme}
          initialAmbientEffects={config.ambientEffects}
          initialAlwaysOnTop={config.alwaysOnTop}
          initialShortcutToggle={config.shortcutToggle}
          initialShortcutCapture={config.shortcutCapture}
          initialShortcutOcr={config.shortcutOcr}
          initialInstantPaste={config.instantPaste}
        />
      </I18nProvider>
    );
  }

  ReactDOM.createRoot(root).render(<Root />);
}
