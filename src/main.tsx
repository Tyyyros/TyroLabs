import { useState, useEffect } from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import App from "./App";
import { CaptureOverlay } from "./components/overlays/CaptureOverlay";
import { I18nProvider } from "./lib/i18n";
import { THEMES } from "./themes";
import type { Lang } from "./lib/strings";
import type { ThemeId } from "./types";
import "./index.css";

const root = document.getElementById("root") as HTMLElement;

if (window.location.pathname === "/capture") {
  // La route /capture n'a pas besoin du thème — I18nProvider fetch seul sa langue.
  document.documentElement.classList.add("capture-mode");
  ReactDOM.createRoot(root).render(
    <I18nProvider>
      <CaptureOverlay />
    </I18nProvider>,
  );
} else {
  // UN seul appel get_app_settings pour la route principale.
  // On rend d'abord avec les valeurs par défaut (fr / command) pour ne pas
  // bloquer l'affichage, puis on re-rend dès que les vraies valeurs arrivent.
  function Root() {
    const [initialLang, setInitialLang] = useState<Lang>("fr");
    const [initialTheme, setInitialTheme] = useState<ThemeId>("command");

    useEffect(() => {
      invoke<{ language?: string; theme?: string }>("get_app_settings")
        .then((s) => {
          if (s.language === "fr" || s.language === "en") setInitialLang(s.language);
          if (s.theme && s.theme in THEMES) setInitialTheme(s.theme as ThemeId);
        })
        .catch(() => {
          // store indisponible → valeurs par défaut déjà actives.
        });
    }, []);

    return (
      <I18nProvider initialLang={initialLang}>
        <App initialTheme={initialTheme} />
      </I18nProvider>
    );
  }

  ReactDOM.createRoot(root).render(<Root />);
}
