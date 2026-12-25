import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { register, unregister } from "@tauri-apps/plugin-global-shortcut";

interface DismissArgs {
  onDismiss: () => void;
  onEscape: () => void;
}

export function useAppShellEvents({ onDismiss, onEscape }: DismissArgs) {
  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || !target.closest("[data-keep-selection]")) {
        onDismiss();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onEscape();
    };

    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onDismiss, onEscape]);
}

export function useTauriAppEvents({
  onOpenSettings,
  onCaptureDone,
  onOcrDone,
  onOcrError,
  onTrayCaptureNormal,
  onTrayCaptureDelayed,
  onTrayCaptureOcr,
  onBackupRestored,
}: {
  onOpenSettings: () => void;
  onCaptureDone: () => void;
  onOcrDone: (count: number) => void;
  onOcrError: (kind: "empty" | "failed", message?: string) => void;
  onTrayCaptureNormal: () => void;
  onTrayCaptureDelayed: () => void;
  onTrayCaptureOcr: () => void;
  onBackupRestored?: () => void;
}) {
  useEffect(() => {
    const unlisten = listen("open-settings", onOpenSettings);
    return () => { unlisten.then((fn) => fn()); };
  }, [onOpenSettings]);

  useEffect(() => {
    const unlisten = listen("capture://done", onCaptureDone);
    return () => { unlisten.then((fn) => fn()); };
  }, [onCaptureDone]);

  useEffect(() => {
    const unlisten = listen<{ count: number }>("capture://ocr-done", (e) => {
      onOcrDone(e.payload.count);
    });
    return () => { unlisten.then((fn) => fn()); };
  }, [onOcrDone]);

  useEffect(() => {
    const unlisten = listen<{ kind: "empty" | "failed"; message?: string }>(
      "capture://ocr-error",
      (e) => {
        onOcrError(e.payload.kind, e.payload.message);
      },
    );
    return () => { unlisten.then((fn) => fn()); };
  }, [onOcrError]);

  useEffect(() => {
    const unlisten = listen("tray://capture-normal", onTrayCaptureNormal);
    return () => { unlisten.then((fn) => fn()); };
  }, [onTrayCaptureNormal]);

  useEffect(() => {
    const unlisten = listen("tray://capture-delayed", onTrayCaptureDelayed);
    return () => { unlisten.then((fn) => fn()); };
  }, [onTrayCaptureDelayed]);

  useEffect(() => {
    const unlisten = listen("tray://capture-ocr", onTrayCaptureOcr);
    return () => { unlisten.then((fn) => fn()); };
  }, [onTrayCaptureOcr]);

  useEffect(() => {
    if (!onBackupRestored) return;
    const unlisten = listen("app://backup-restored", onBackupRestored);
    return () => { unlisten.then((fn) => fn()); };
  }, [onBackupRestored]);
}

export function useGlobalShortcuts({
  toggleShortcut,
  captureShortcut,
  ocrShortcut,
  onToggleWindow,
  onCapture,
  onOcrCapture,
}: {
  toggleShortcut: string;
  captureShortcut: string;
  ocrShortcut: string;
  onToggleWindow: () => void;
  onCapture: () => void;
  onOcrCapture: () => void;
}) {
  const [capturePulse, setCapturePulse] = useState(0);

  useEffect(() => {
    const registeredShortcuts: string[] = [];
    let cancelled = false;

    const entries: Array<{ key: string; handler: () => void }> = [];
    const seen = new Set<string>();
    const addEntry = (raw: string, handler: () => void) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      const norm = cleaned.toLowerCase();
      if (seen.has(norm)) return;
      seen.add(norm);
      entries.push({ key: cleaned, handler });
    };

    addEntry(toggleShortcut, onToggleWindow);
    addEntry(captureShortcut, () => {
      onCapture();
      setCapturePulse((n) => n + 1);
    });
    addEntry(ocrShortcut, onOcrCapture);

    (async () => {
      for (const entry of entries) {
        if (cancelled) break;
        try {
          await register(entry.key, (event) => {
            if (event.state === "Pressed") {
              entry.handler();
            }
          });
          if (cancelled) {
            await unregister(entry.key).catch(() => {});
          } else {
            registeredShortcuts.push(entry.key);
          }
        } catch (error) {
          console.error(`[global-shortcut] register(${entry.key}) failed:`, error);
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const sc of registeredShortcuts) {
        unregister(sc).catch((error) =>
          console.error(`[global-shortcut] unregister(${sc}) failed:`, error),
        );
      }
    };
  }, [toggleShortcut, captureShortcut, ocrShortcut, onToggleWindow, onCapture, onOcrCapture]);

  return capturePulse;
}
