import { createContext, useContext, useEffect, type ReactNode } from "react";
import type { Theme } from "../types";
import { hexToRgba, DARK_TOKENS, LIGHT_DEFAULTS } from "./colors";
import { THEMES } from "../themes";

const ThemeCtx = createContext<Theme>(THEMES.command);

export const useTheme = () => useContext(ThemeCtx);

interface Props {
  theme: Theme;
  children: ReactNode;
}

/** Injecte les CSS vars de thème et de hiérarchie de surfaces à chaque changement de thème. */
export function ThemeProvider({ theme, children }: Props) {
  useEffect(() => {
    const root = document.documentElement;
    const isLight = Boolean(theme.light);

    root.style.setProperty("--accent", theme.accent);
    root.style.setProperty("--accent-dim", hexToRgba(theme.accent, isLight ? 0.13 : 0.14));
    root.style.setProperty("--accent-rgb", theme.accentRGB);
    root.style.setProperty("--bg", theme.bg);
    root.style.setProperty("--sidebar", theme.sidebar);
    root.style.setProperty("--surface-1", theme.sidebar);
    root.style.setProperty(
      "--surface-2",
      theme.surface2 || (isLight ? LIGHT_DEFAULTS.surface2 : DARK_TOKENS.surface2),
    );
    root.style.setProperty(
      "--surface-3",
      theme.surface3 || (isLight ? LIGHT_DEFAULTS.surface3 : DARK_TOKENS.surface3),
    );
    root.style.setProperty("--font-ui", theme.fontUI);
    root.style.setProperty("--font-mono", theme.fontMono);

    root.style.setProperty("--t1", theme.t1 || DARK_TOKENS.t1);
    root.style.setProperty("--t2", theme.t2 || DARK_TOKENS.t2);
    root.style.setProperty("--t3", theme.t3 || DARK_TOKENS.t3);
    root.style.setProperty("--border", theme.border || DARK_TOKENS.border);
    root.style.setProperty("--border-dim", theme.borderDim || DARK_TOKENS.borderDim);
    root.style.setProperty("--row-hov", theme.rowHov || DARK_TOKENS.rowHov);
    root.style.setProperty("--hover", isLight ? LIGHT_DEFAULTS.hover : DARK_TOKENS.hover);
    root.style.setProperty(
      "--shadow-elevated",
      isLight ? LIGHT_DEFAULTS.shadowElevated : DARK_TOKENS.shadowElevated,
    );

    document.documentElement.style.background = theme.bg;
    document.body.style.background = theme.bg;
    document.body.style.fontFamily = theme.fontUI;
    document.documentElement.style.colorScheme = isLight ? "light" : "dark";
  }, [theme]);

  return <ThemeCtx.Provider value={theme}>{children}</ThemeCtx.Provider>;
}
