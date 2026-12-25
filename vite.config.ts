import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

/**
 * Retire les fallbacks `.woff` legacy des CSS `@fontsource/*` : WebView2 (Chromium)
 * supporte nativement `.woff2`, économisant ~660 Ko de fichiers de polices dans `dist/`.
 */
function stripLegacyWoffPlugin(): Plugin {
  return {
    name: "tyrolabs-strip-legacy-woff",
    enforce: "pre",
    transform(code, id) {
      if (id.includes("@fontsource") && id.endsWith(".css") && code.includes(".woff)")) {
        return {
          code: code.replace(/,\s*url\([^)]+\.woff\)\s*format\(['"]woff['"]\)/g, ""),
          map: null,
        };
      }
      return null;
    },
  };
}

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [stripLegacyWoffPlugin(), react()],

  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
}));
