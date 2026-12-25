import { useEffect, useRef, useState } from "react";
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
  const handlersRef = useRef({
    onOpenSettings,
    onCaptureDone,
    onOcrDone,
    onOcrError,
    onTrayCaptureNormal,
    onTrayCaptureDelayed,
    onTrayCaptureOcr,
    onBackupRestored,
  });
  handlersRef.current = {
    onOpenSettings,
    onCaptureDone,
    onOcrDone,
    onOcrError,
    onTrayCaptureNormal,
    onTrayCaptureDelayed,
    onTrayCaptureOcr,
    onBackupRestored,
  };

  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    const bind = <T,>(event: string, cb: (payload: T) => void) => {
      listen<T>(event, (e) => {
        if (!cancelled) cb(e.payload);
      }).then((fn) => {
        if (cancelled) fn();
        else unlisteners.push(fn);
      });
    };

    bind<void>("open-settings", () => handlersRef.current.onOpenSettings());
    bind<void>("capture://done", () => handlersRef.current.onCaptureDone());
    bind<{ count: number }>("capture://ocr-done", (p) => handlersRef.current.onOcrDone(p.count));
    bind<{ kind: "empty" | "failed"; message?: string }>("capture://ocr-error", (p) =>
      handlersRef.current.onOcrError(p.kind, p.message),
    );
    bind<void>("tray://capture-normal", () => handlersRef.current.onTrayCaptureNormal());
    bind<void>("tray://capture-delayed", () => handlersRef.current.onTrayCaptureDelayed());
    bind<void>("tray://capture-ocr", () => handlersRef.current.onTrayCaptureOcr());
    bind<void>("app://backup-restored", () => handlersRef.current.onBackupRestored?.());

    return () => {
      cancelled = true;
      for (const fn of unlisteners) fn();
    };
  }, []);
}

let shortcutOpQueue: Promise<void> = Promise.resolve();

export function useGlobalShortcuts({
  toggleShortcut,
  captureShortcut,
  ocrShortcut,
  emojiShortcut,
  onToggleWindow,
  onCapture,
  onOcrCapture,
  onEmojiShortcut,
}: {
  toggleShortcut: string;
  captureShortcut: string;
  ocrShortcut: string;
  emojiShortcut: string;
  onToggleWindow: () => void;
  onCapture: () => void;
  onOcrCapture: () => void;
  onEmojiShortcut: () => void;
}) {
  const [capturePulse, setCapturePulse] = useState(0);

  // Stocke les handlers dans une ref afin que changer de langue ne désenregistre
  // ni ne ré-enregistre les raccourcis globaux.
  const callbacksRef = useRef({ onToggleWindow, onCapture, onOcrCapture, onEmojiShortcut });
  callbacksRef.current = { onToggleWindow, onCapture, onOcrCapture, onEmojiShortcut };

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

    addEntry(toggleShortcut, () => callbacksRef.current.onToggleWindow());
    addEntry(captureShortcut, () => {
      callbacksRef.current.onCapture();
      setCapturePulse((n) => n + 1);
    });
    addEntry(ocrShortcut, () => callbacksRef.current.onOcrCapture());
    addEntry(emojiShortcut, () => callbacksRef.current.onEmojiShortcut());

    // Sérialise unregister → register dans une queue globale pour éliminer les races.
    shortcutOpQueue = shortcutOpQueue.then(async () => {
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
    });

    return () => {
      cancelled = true;
      const toUnregister = registeredShortcuts.splice(0);
      shortcutOpQueue = shortcutOpQueue.then(async () => {
        for (const sc of toUnregister) {
          await unregister(sc).catch((error) =>
            console.error(`[global-shortcut] unregister(${sc}) failed:`, error),
          );
        }
      });
    };
  }, [toggleShortcut, captureShortcut, ocrShortcut, emojiShortcut]);

  return capturePulse;
}
