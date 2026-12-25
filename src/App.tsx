import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useSensor, useSensors } from "@dnd-kit/core";
import type { DragEndEvent, DragStartEvent, Modifier } from "@dnd-kit/core";
import { invoke } from "@tauri-apps/api/core";

import { Ic } from "./components/icons";
import { CollectionBar } from "./components/groups/CollectionBar";
import { CreateCollectionModal } from "./components/groups/CreateCollectionModal";
import { AmbientBackground } from "./components/layout/AmbientBackground";
import { Sidebar } from "./components/layout/Sidebar";
import { StatusBar } from "./components/layout/StatusBar";
import { TitleBar } from "./components/layout/TitleBar";
import { CtxMenu, type CtxHandlers } from "./components/overlays/CtxMenu";
import { NotePickerModal } from "./components/overlays/NotePickerModal";
import { ImagesTab } from "./components/tabs/ImagesTab";
import { LinksTab } from "./components/tabs/LinksTab";
import { TextTab } from "./components/tabs/TextTab";
import { Toast } from "./components/ui/Toast";

// Code-splitting des modules secondaires lourds (TipTap, Réglages, Traduction, Générateur, Système, Éditeur texte).
const EditorPanel = lazy(() =>
  import("./components/overlays/EditorPanel").then((m) => ({ default: m.EditorPanel })),
);
const Settings = lazy(() =>
  import("./components/overlays/Settings").then((m) => ({ default: m.Settings })),
);
const SystemTab = lazy(() =>
  import("./components/tabs/SystemTab").then((m) => ({ default: m.SystemTab })),
);
const TranslationTab = lazy(() =>
  import("./components/tabs/TranslationTab").then((m) => ({ default: m.TranslationTab })),
);
const EmojiTab = lazy(() =>
  import("./components/tabs/EmojiTab").then((m) => ({ default: m.EmojiTab })),
);
const NotesPanel = lazy(() =>
  import("./components/tools/notes/NotesPanel").then((m) => ({ default: m.NotesPanel })),
);
const PasswordPanel = lazy(() =>
  import("./components/tools/password/PasswordPanel").then((m) => ({ default: m.PasswordPanel })),
);
import { useAppShellEvents, useGlobalShortcuts, useTauriAppEvents } from "./hooks/useAppEvents";
import { useClipboardSelection } from "./hooks/useClipboardSelection";
import { useClipboardShortcuts } from "./hooks/useClipboardShortcuts";
import { useClipboardViews } from "./hooks/useClipboardViews";
import { setInternalNativeDragActive, useExternalImageDrop } from "./hooks/useExternalImageDrop";
import { useNoteAppend } from "./hooks/useNoteAppend";
import { useNotesStore } from "./hooks/useNotesStore";
import { useToast } from "./hooks/useToast";
import { hexToRgba, C } from "./lib/colors";
import { copyTextSilently, useClipboardStore } from "./lib/clipboard-store";
import { FlaskProvider, getElementCenter, useFlaskActions, type CopyOrigin } from "./lib/flask-fx";
import { resolveImageAsset } from "./lib/image-assets";
import { ThemeProvider, useTheme } from "./lib/theme";
import { useI18n } from "./lib/i18n";
import { THEMES } from "./themes";
import type { AnyClip, AppSettings, ClipboardSettings, ImageClip, ItemType, TabId, TextClip, ThemeId, UpdateCheckResult } from "./types";

function getEventClientPoint(event: Event | null) {
  if (event instanceof MouseEvent || event instanceof PointerEvent) {
    return { x: event.clientX, y: event.clientY };
  }

  if (event instanceof TouchEvent) {
    const touch = event.touches[0] ?? event.changedTouches[0];
    if (touch) return { x: touch.clientX, y: touch.clientY };
  }

  return null;
}

const snapOverlayToCursor: Modifier = ({
  activeNodeRect,
  activatorEvent,
  draggingNodeRect,
  overlayNodeRect,
  transform,
}) => {
  const point = getEventClientPoint(activatorEvent);
  const overlayRect = overlayNodeRect ?? draggingNodeRect;
  if (!point || !activeNodeRect || !overlayRect) return transform;

  return {
    ...transform,
    x: transform.x + point.x - activeNodeRect.left - overlayRect.width / 2,
    y: transform.y + point.y - activeNodeRect.top - overlayRect.height / 2,
  };
};

interface AppProps {
  initialTheme?: ThemeId;
  initialAmbientEffects?: boolean;
  initialAlwaysOnTop?: boolean;
  initialShortcutToggle?: string;
  initialShortcutCapture?: string;
  initialShortcutOcr?: string;
  initialShortcutEmoji?: string;
  initialInstantPaste?: boolean;
  initialSidebarOrder?: string[] | null;
  initialEmojiFavorites?: string[];
  initialEmojiRecents?: string[];
  initialEmojiSkinTone?: string;
  initialDisabledTabs?: string[];
  initialPrivacyBlur?: boolean;
  initialPrivacyPeek?: boolean;
  initialEncryptAtRest?: boolean;
}

export default function App(props: AppProps) {
  const [themeName, setThemeName] = useState<ThemeId>(props.initialTheme ?? "command");

  useEffect(() => {
    if (props.initialTheme) setThemeName(props.initialTheme);
  }, [props.initialTheme]);

  const handleThemeChange = useCallback((next: ThemeId) => {
    setThemeName(next);
    invoke("set_app_settings", { settings: { theme: next } }).catch((error) => {
      console.error("[set_app_settings] theme failed:", error);
    });
  }, []);

  const theme = THEMES[themeName];

  return (
    <ThemeProvider theme={theme}>
      <FlaskProvider>
        <AppShell
          {...props}
          themeName={themeName}
          onThemeChange={handleThemeChange}
        />
      </FlaskProvider>
    </ThemeProvider>
  );
}

function AppShell({
  initialAmbientEffects = true,
  initialAlwaysOnTop = true,
  initialShortcutToggle = "Alt+V",
  initialShortcutCapture = "Alt+C",
  initialShortcutOcr = "Alt+Shift+C",
  initialShortcutEmoji = "Alt+.",
  initialInstantPaste = true,
  initialSidebarOrder = null,
  initialEmojiFavorites = [],
  initialEmojiRecents = [],
  initialEmojiSkinTone = "",
  initialDisabledTabs = [],
  initialPrivacyBlur = false,
  initialPrivacyPeek = true,
  initialEncryptAtRest = false,
  themeName,
  onThemeChange,
}: AppProps & {
  themeName: ThemeId;
  onThemeChange: (next: ThemeId) => void;
}) {
  const [activeTab, setActiveTab] = useState<TabId>("text");
  const activeTabRef = useRef<TabId>(activeTab);
  activeTabRef.current = activeTab;
  const [visitedPassword, setVisitedPassword] = useState(false);
  const [visitedTranslation, setVisitedTranslation] = useState(false);
  const [visitedEmoji, setVisitedEmoji] = useState(false);
  const [visitedSystem, setVisitedSystem] = useState(false);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; item: AnyClip; itemType: ItemType } | null>(null);
  const [ambientEffects, setAmbientEffects] = useState<boolean>(initialAmbientEffects);
  const [alwaysOnTop, setAlwaysOnTop] = useState<boolean>(initialAlwaysOnTop);
  const [shortcutToggle, setShortcutToggle] = useState<string>(initialShortcutToggle);
  const [shortcutCapture, setShortcutCapture] = useState<string>(initialShortcutCapture);
  const [shortcutOcr, setShortcutOcr] = useState<string>(initialShortcutOcr);
  const [shortcutEmoji, setShortcutEmoji] = useState<string>(initialShortcutEmoji);
  const [instantPaste, setInstantPaste] = useState<boolean>(initialInstantPaste);
  const [sidebarOrder, setSidebarOrder] = useState<string[] | null>(initialSidebarOrder);
  const [emojiFavorites, setEmojiFavorites] = useState<string[]>(initialEmojiFavorites);
  const [emojiRecents, setEmojiRecents] = useState<string[]>(initialEmojiRecents);
  const [emojiSkinTone, setEmojiSkinTone] = useState<string>(initialEmojiSkinTone);
  const [disabledTabs, setDisabledTabs] = useState<string[]>(initialDisabledTabs);
  const [privacyBlur, setPrivacyBlur] = useState<boolean>(initialPrivacyBlur);
  const [privacyPeek, setPrivacyPeek] = useState<boolean>(initialPrivacyPeek);
  const [encryptAtRest, setEncryptAtRest] = useState<boolean>(initialEncryptAtRest);
  const [updateAvailable, setUpdateAvailable] = useState<{ version: string; url: string } | null>(null);
  const quickPasteSessionRef = useRef<boolean>(false);
  const nativeDragFiredRef = useRef<boolean>(false);
  const { triggerCopyToFlask } = useFlaskActions();

  useEffect(() => {
    if (activeTab === "password") setVisitedPassword(true);
    else if (activeTab === "translation") setVisitedTranslation(true);
    else if (activeTab === "emoji") setVisitedEmoji(true);
    else if (activeTab === "system") setVisitedSystem(true);
  }, [activeTab]);

  // Vérification silencieuse des mises à jour GitHub Releases 4 s après le démarrage
  useEffect(() => {
    const timer = window.setTimeout(() => {
      invoke<UpdateCheckResult>("check_for_updates")
        .then((res) => {
          if (res.update_available) {
            setUpdateAvailable({ version: res.latest_version, url: res.release_url });
          }
        })
        .catch(() => {});
    }, 4000);
    return () => window.clearTimeout(timer);
  }, []);

  const handleDisabledTabsChange = useCallback((next: string[]) => {
    setDisabledTabs(next);
    if (next.includes(activeTabRef.current)) {
      setActiveTab("text");
    }
    invoke("set_app_settings", { settings: { disabled_tabs: next } }).catch((err) => {
      console.error("[set_app_settings] disabled_tabs failed:", err);
    });
  }, []);

  const handleTogglePrivacyBlur = useCallback(() => {
    setPrivacyBlur((prev) => {
      const next = !prev;
      invoke("set_app_settings", { settings: { privacy_blur: next } }).catch((err) => {
        console.error("[set_app_settings] privacy_blur failed:", err);
      });
      return next;
    });
  }, []);

  const handlePrivacyPeekChange = useCallback((enabled: boolean) => {
    setPrivacyPeek(enabled);
    invoke("set_app_settings", { settings: { privacy_peek_on_hover: enabled } }).catch((err) => {
      console.error("[set_app_settings] privacy_peek_on_hover failed:", err);
    });
  }, []);

  const handleEncryptAtRestChange = useCallback((enabled: boolean) => {
    setEncryptAtRest(enabled);
    invoke("set_app_settings", { settings: { encrypt_at_rest: enabled } }).catch((err) => {
      console.error("[set_app_settings] encrypt_at_rest failed:", err);
    });
  }, []);

  const handleOpenUpdate = useCallback(() => {
    if (!updateAvailable) return;
    invoke("open_file_or_url", { path: updateAvailable.url }).catch(console.error);
  }, [updateAvailable]);

  useEffect(() => setAmbientEffects(initialAmbientEffects), [initialAmbientEffects]);
  useEffect(() => setAlwaysOnTop(initialAlwaysOnTop), [initialAlwaysOnTop]);
  useEffect(() => setSidebarOrder(initialSidebarOrder), [initialSidebarOrder]);

  const handleThemeChange = onThemeChange;

  const handleAmbientEffectsChange = useCallback((enabled: boolean) => {
    setAmbientEffects(enabled);
    invoke("set_app_settings", { settings: { ambient_effects: enabled } }).catch((error) => {
      console.error("[set_app_settings] ambient_effects failed:", error);
    });
  }, []);

  const handleToggleAlwaysOnTop = useCallback(() => {
    setAlwaysOnTop((prev) => {
      const next = !prev;
      invoke("set_app_settings", { settings: { always_on_top: next } }).catch((error) => {
        console.error("[set_app_settings] always_on_top failed:", error);
      });
      return next;
    });
  }, []);

  const handleShortcutsChange = useCallback(
    (patch: {
      shortcut_toggle?: string;
      shortcut_capture?: string;
      shortcut_ocr?: string;
      shortcut_emoji?: string;
      instant_paste?: boolean;
    }) => {
      if (patch.shortcut_toggle !== undefined) setShortcutToggle(patch.shortcut_toggle);
      if (patch.shortcut_capture !== undefined) setShortcutCapture(patch.shortcut_capture);
      if (patch.shortcut_ocr !== undefined) setShortcutOcr(patch.shortcut_ocr);
      if (patch.shortcut_emoji !== undefined) setShortcutEmoji(patch.shortcut_emoji);
      if (patch.instant_paste !== undefined) setInstantPaste(patch.instant_paste);
      invoke("set_app_settings", { settings: patch }).catch((error) => {
        console.error("[set_app_settings] shortcuts failed:", error);
      });
    },
    [],
  );

  const [settOpen, setSettOpen] = useState(false);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [createCollectionOpen, setCreateCollectionOpen] = useState(false);
  type DragItem = { id: number | string; type: ItemType | "note" };
  const [activeDragItem, setActiveDragItem] = useState<DragItem | null>(null);
  const [editingItem, setEditingItem] = useState<{ item: AnyClip; type: ItemType } | null>(null);
  const [notePickerClip, setNotePickerClip] = useState<{ items: AnyClip[]; type: ItemType } | null>(null);
  const [pendingOpenNoteId, setPendingOpenNoteId] = useState<string | null>(null);
  const [pendingTranslateText, setPendingTranslateText] = useState<string | null>(null);

  const theme = THEMES[themeName];
  const { toast, fire } = useToast();
  const { t } = useI18n();
  const {
    selectedId,
    selection,
    clearSelection,
    selectOnly,
    selectAll,
    handleSelect,
  } = useClipboardSelection();
  const store = useClipboardStore();
  const notesStore = useNotesStore();
  const {
    textClips,
    imageClips,
    clipboardSettings,
    textCollections,
    imageCollections,
    linkCollections,
    copyPlainText,
    copyMergedClips,
    copyAndPromoteClip,
    togglePinned,
    deleteClips,
    updateTextClip,
    updateClipboardSettings,
    createCollection,
    updateCollection,
    deleteCollection,
    setClipsCollection,
    openClip,
    reloadAll: reloadClipboardAll,
  } = store;

  const views = useClipboardViews({
    activeTab,
    activeCollectionId,
    search: deferredSearch,
    textClips,
    imageClips,
    textCollections,
    imageCollections,
    linkCollections,
  });
  const {
    activeSilo,
    activeCollections,
    collectionCounts,
    filteredText,
    filteredImages,
    filteredLinks,
    activeCollectionName,
    statusCount,
  } = views;

  useEffect(() => {
    setActiveCollectionId(null);
    clearSelection();
  }, [activeTab, clearSelection]);

  const dismissMenus = useCallback(() => {
    setCtx(null);
    clearSelection();
  }, [clearSelection]);

  // Pile Escape hiérarchique : ferme toujours l'overlay/modal le plus au-dessus d'abord.
  const handleEscape = useCallback(() => {
    if (ctx) {
      setCtx(null);
      return;
    }
    if (notePickerClip) {
      setNotePickerClip(null);
      return;
    }
    if (createCollectionOpen) {
      setCreateCollectionOpen(false);
      return;
    }
    if (editingItem) {
      setEditingItem(null);
      return;
    }
    if (settOpen) {
      setSettOpen(false);
      return;
    }
    quickPasteSessionRef.current = false;
    clearSelection();
  }, [clearSelection, createCollectionOpen, ctx, editingItem, notePickerClip, settOpen]);

  useAppShellEvents({ onDismiss: dismissMenus, onEscape: handleEscape });

  useEffect(() => {
    if (!ctx) return;
    const closeOnOutside = (event: globalThis.MouseEvent) => {
      const target = event.target as Element | null;
      if (target && target.closest("[data-ctx-menu]")) return;
      setCtx(null);
    };
    document.addEventListener("mousedown", closeOnOutside);
    return () => document.removeEventListener("mousedown", closeOnOutside);
  }, [ctx]);

  const [delayedCaptureTrigger, setDelayedCaptureTrigger] = useState(0);

  const handleCapture = useCallback(() => {
    invoke("prepare_capture", { mode: "image" }).catch((error) => {
      console.error(error);
      fire(t("capture.prepare.failed"));
    });
  }, [fire, t]);

  const handleOcrCapture = useCallback(() => {
    invoke("prepare_capture", { mode: "ocr" }).catch((error) => {
      console.error(error);
      fire(t("capture.prepare.failed"));
    });
  }, [fire, t]);

  useTauriAppEvents({
    onOpenSettings: useCallback(() => setSettOpen(true), []),
    onCaptureDone: useCallback(() => {
      setActiveTab("images");
      fire(t("capture.save.success"));
    }, [fire, t]),
    onOcrDone: useCallback(
      (count: number) => fire(t("capture.ocr.success", { count })),
      [fire, t],
    ),
    onOcrError: useCallback(
      (kind: "empty" | "failed", message?: string) => {
        if (kind === "empty") {
          fire(t("capture.ocr.empty"));
        } else {
          fire(t("capture.ocr.failed", { error: message ?? "" }));
        }
      },
      [fire, t],
    ),
    onTrayCaptureNormal: handleCapture,
    onTrayCaptureDelayed: useCallback(() => {
      setDelayedCaptureTrigger((n) => n + 1);
    }, []),
    onTrayCaptureOcr: handleOcrCapture,
    onBackupRestored: useCallback(() => {
      reloadClipboardAll();
      notesStore.reloadAll();
      invoke<AppSettings>("get_app_settings")
        .then((s) => {
          if (s.theme && s.theme in THEMES) onThemeChange(s.theme as ThemeId);
          if (s.ambient_effects !== undefined) setAmbientEffects(s.ambient_effects);
          if (s.always_on_top !== undefined) setAlwaysOnTop(s.always_on_top);
          if (s.shortcut_toggle !== undefined) setShortcutToggle(s.shortcut_toggle);
          if (s.shortcut_capture !== undefined) setShortcutCapture(s.shortcut_capture);
          if (s.shortcut_ocr !== undefined) setShortcutOcr(s.shortcut_ocr);
          if (s.shortcut_emoji !== undefined) setShortcutEmoji(s.shortcut_emoji);
          if (s.instant_paste !== undefined) setInstantPaste(s.instant_paste);
          if (s.sidebar_order !== undefined) setSidebarOrder(s.sidebar_order ?? null);
          if (s.emoji_favorites !== undefined) setEmojiFavorites(s.emoji_favorites);
          if (s.emoji_recents !== undefined) setEmojiRecents(s.emoji_recents);
          if (s.emoji_skin_tone !== undefined) setEmojiSkinTone(s.emoji_skin_tone);
          if (s.disabled_tabs !== undefined) setDisabledTabs(s.disabled_tabs);
          if (s.privacy_blur !== undefined) setPrivacyBlur(s.privacy_blur);
          if (s.privacy_peek_on_hover !== undefined) setPrivacyPeek(s.privacy_peek_on_hover);
          if (s.encrypt_at_rest !== undefined) setEncryptAtRest(s.encrypt_at_rest);
        })
        .catch(() => {});
    }, [notesStore, onThemeChange, reloadClipboardAll]),
  });

  const handleToggleWindow = useCallback(() => {
    invoke<string>("toggle_main_window")
      .then((state) => {
        if (state === "shown") {
          quickPasteSessionRef.current = true;
          window.setTimeout(() => {
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
          }, 30);
        } else {
          quickPasteSessionRef.current = false;
        }
      })
      .catch((error) => console.error("[toggle_main_window] failed:", error));
  }, []);

  const handleEmojiShortcut = useCallback(() => {
    if (document.hasFocus() && activeTabRef.current !== "emoji") {
      setActiveTab("emoji");
      window.setTimeout(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }, 30);
      return;
    }
    invoke<string>("toggle_main_window")
      .then((state) => {
        if (state === "shown") {
          quickPasteSessionRef.current = true;
          setActiveTab("emoji");
          window.setTimeout(() => {
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
          }, 30);
        } else {
          quickPasteSessionRef.current = false;
        }
      })
      .catch((error) => console.error("[toggle_main_window] emoji failed:", error));
  }, []);

  const capturePulse = useGlobalShortcuts({
    toggleShortcut: shortcutToggle,
    captureShortcut: shortcutCapture,
    ocrShortcut: shortcutOcr,
    emojiShortcut: shortcutEmoji,
    onToggleWindow: handleToggleWindow,
    onCapture: handleCapture,
    onOcrCapture: handleOcrCapture,
    onEmojiShortcut: handleEmojiShortcut,
  });

  useEffect(() => {
    const onBlur = () => {
      quickPasteSessionRef.current = false;
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const activeClipList = useCallback((): AnyClip[] => {
    if (activeTab === "text") return filteredText;
    if (activeTab === "images") return filteredImages;
    if (activeTab === "links") return filteredLinks;
    return [];
  }, [activeTab, filteredImages, filteredLinks, filteredText]);

  const selectedTextItems = useCallback(() => {
    const source = activeTab === "links" ? filteredLinks : filteredText;
    return source.filter((clip) => selection.has(clip.id));
  }, [activeTab, filteredLinks, filteredText, selection]);

  const selectedImageItems = useCallback(() => {
    const source = activeTab === "images" ? filteredImages : [];
    return source.filter((clip) => selection.has(clip.id));
  }, [activeTab, filteredImages, selection]);

  const handleBatchDelete = useCallback(() => {
    const selectedText = selectedTextItems();
    const selectedImages = selectedImageItems();
    const textType: ItemType = activeTab === "links" ? "link" : "text";
    const total = selectedText.length + selectedImages.length;
    if (total === 0) return;

    Promise.all([
      selectedText.length ? deleteClips(selectedText.map((clip) => clip.id), textType) : Promise.resolve(),
      selectedImages.length ? deleteClips(selectedImages.map((clip) => clip.id), "image") : Promise.resolve(),
    ])
      .then(() => {
        clearSelection();
        fire(t("toast.deleted.batch", { n: total, s: total > 1 ? "s" : "" }));
      })
      .catch((error) => {
        console.error("[delete_clips] failed:", error);
        fire(t("toast.delete.failed"));
      });
  }, [activeTab, clearSelection, deleteClips, fire, selectedImageItems, selectedTextItems, t]);

  const getClipOrigin = useCallback((id: number): CopyOrigin | null => {
    return getElementCenter(document.querySelector(`[data-clip-id="${id}"]`));
  }, []);

  const handleDoubleClick = useCallback(
    (id: number, type: ItemType, origin?: CopyOrigin) => {
      const startPoint = origin ?? getClipOrigin(id);
      const shouldInstantPaste = quickPasteSessionRef.current && instantPaste;
      copyAndPromoteClip(id, type)
        .then((copied) => {
          if (copied) {
            triggerCopyToFlask(startPoint, type);
            if (shouldInstantPaste) {
              quickPasteSessionRef.current = false;
              invoke("paste_to_previous_window").catch(console.error);
            } else {
              fire(type === "image" ? t("toast.image_copied") : t("toast.copied"));
            }
          }
        })
        .catch((error) => {
          console.error("[copy_clip] failed:", error);
          fire(t("toast.copy.failed"));
        });
    },
    [copyAndPromoteClip, fire, getClipOrigin, instantPaste, t, triggerCopyToFlask],
  );

  const handleBatchCopy = useCallback(() => {
    const selectedText = selectedTextItems();
    const selectedImages = selectedImageItems();
    const hasText = selectedText.length > 0;
    const hasImages = selectedImages.length > 0;
    if (!hasText && !hasImages) return;

    if (hasImages && !hasText) {
      if (selectedImages.length === 1) {
        handleDoubleClick(selectedImages[0].id, "image");
        return;
      }
      const origin = getClipOrigin(selectedImages[0].id);
      copyMergedClips(selectedImages, "image")
        .then((copied) => {
          if (copied) {
            selectedImages.slice(0, 5).forEach((img, idx) => {
              window.setTimeout(() => {
                triggerCopyToFlask(getClipOrigin(img.id) ?? origin, "image");
              }, idx * 70);
            });
            fire(t("toast.images_copied", { n: selectedImages.length }));
          }
        })
        .catch((error) => {
          console.error("[copy_image] failed:", error);
          fire(t("toast.copy.failed"));
        });
      return;
    }

    const textType: ItemType = activeTab === "links" ? "link" : "text";
    if (selectedText.length === 1) {
      handleDoubleClick(selectedText[0].id, textType);
      return;
    }
    const origin = getClipOrigin(selectedText[0].id);
    copyMergedClips(selectedText, textType)
      .then((copied) => {
        if (copied) {
          triggerCopyToFlask(origin, textType);
          fire(t("toast.merge.batch", { n: selectedText.length, s: selectedText.length > 1 ? "s" : "" }));
        }
      })
      .catch((error) => {
        console.error("[copy_text] failed:", error);
        fire(t("toast.copy.failed"));
      });
  }, [activeTab, copyMergedClips, fire, getClipOrigin, handleDoubleClick, selectedImageItems, selectedTextItems, t, triggerCopyToFlask]);

  const handleSelectAll = useCallback(() => {
    const list = activeClipList();
    if (list.length === 0) return;
    selectAll(list.map((c) => c.id));
  }, [activeClipList, selectAll]);

  const handleFocusSearch = useCallback(() => {
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, []);

  const handleArrowNavigate = useCallback(
    (direction: "up" | "down") => {
      const list = activeClipList();
      if (list.length === 0) return;
      const currentIdx = selectedId !== null ? list.findIndex((c) => c.id === selectedId) : -1;
      let nextIdx: number;
      if (currentIdx === -1) {
        nextIdx = direction === "down" ? 0 : list.length - 1;
      } else {
        nextIdx = direction === "down"
          ? Math.min(list.length - 1, currentIdx + 1)
          : Math.max(0, currentIdx - 1);
      }
      selectOnly(list[nextIdx].id);
    },
    [activeClipList, selectedId, selectOnly],
  );

  const handleEnterActivate = useCallback(() => {
    if (selectedId === null) return;
    if (activeTab === "images") handleDoubleClick(selectedId, "image");
    else if (activeTab === "links") handleDoubleClick(selectedId, "link");
    else if (activeTab === "text") handleDoubleClick(selectedId, "text");
  }, [activeTab, handleDoubleClick, selectedId]);

  const anyModalOpen = Boolean(
    settOpen || createCollectionOpen || notePickerClip || editingItem,
  );

  const openImageEditorWindow = useCallback(
    (clipId: number) => {
      invoke("open_image_editor", { clipId }).catch((err) => {
        console.error("[open_image_editor] failed:", err);
      });
    },
    [],
  );

  // Touche Espace sur une image sélectionnée → ouvre la fenêtre dédiée d'édition/collage
  useEffect(() => {
    if (anyModalOpen || activeTab !== "images" || selection.size !== 1) return;
    const onSpace = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const el = document.activeElement;
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          (el as HTMLElement).isContentEditable)
      ) {
        return;
      }
      const id = Array.from(selection)[0];
      const img = filteredImages.find((c) => c.id === id);
      if (!img) return;
      e.preventDefault();
      openImageEditorWindow(img.id);
    };
    window.addEventListener("keydown", onSpace);
    return () => window.removeEventListener("keydown", onSpace);
  }, [activeTab, anyModalOpen, filteredImages, openImageEditorWindow, selection]);

  // Drag-OUT natif Windows OLE : dès que l'utilisateur glisse une ou plusieurs
  // images vers le bord ou l'extérieur de la fenêtre, bascule sur DoDragDrop
  // (CF_HDROP) pour déposer directement les vrais .png dans Discord, Twitter/X,
  // Slack, Explorateur, Chrome, etc.
  useEffect(() => {
    if (!activeDragItem || activeDragItem.type !== "image") {
      nativeDragFiredRef.current = false;
      return;
    }

    const triggerNativeDrag = () => {
      if (nativeDragFiredRef.current) return;
      nativeDragFiredRef.current = true;

      const dragId = Number(activeDragItem.id);
      const selectedImgs = selection.has(dragId)
        ? filteredImages.filter((c) => selection.has(c.id))
        : filteredImages.filter((c) => c.id === dragId);
      const hashes = selectedImgs.map((c) => c.hash);
      if (hashes.length === 0) return;

      setInternalNativeDragActive(true);
      setActiveDragItem(null);
      window.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true }));

      invoke("start_native_image_drag", { hashes })
        .catch((err) => console.error("[start_native_image_drag] failed:", err))
        .finally(() => {
          setInternalNativeDragActive(false);
          nativeDragFiredRef.current = false;
        });
    };

    const onPointerMove = (e: PointerEvent) => {
      if ((e.buttons & 1) === 0) return;
      const margin = 8;
      if (
        e.clientX <= margin ||
        e.clientY <= margin ||
        e.clientX >= window.innerWidth - margin ||
        e.clientY >= window.innerHeight - margin
      ) {
        triggerNativeDrag();
      }
    };

    const onMouseLeave = (e: globalThis.MouseEvent) => {
      if ((e.buttons & 1) === 0) return;
      triggerNativeDrag();
    };

    window.addEventListener("pointermove", onPointerMove, true);
    document.documentElement.addEventListener("mouseleave", onMouseLeave);
    return () => {
      window.removeEventListener("pointermove", onPointerMove, true);
      document.documentElement.removeEventListener("mouseleave", onMouseLeave);
    };
  }, [activeDragItem, filteredImages, selection]);

  useClipboardShortcuts({
    selectedCount: selection.size,
    disabled: anyModalOpen,
    onDelete: handleBatchDelete,
    onCopy: handleBatchCopy,
    onSelectAll: activeSilo ? handleSelectAll : undefined,
    onFocusSearch: handleFocusSearch,
    onArrowNavigate: activeSilo ? handleArrowNavigate : undefined,
    onEnterActivate: activeSilo ? handleEnterActivate : undefined,
  });

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current;
    if (!data) return;

    if (data.type === "note" && typeof data.noteId === "string") {
      setActiveDragItem({ id: data.noteId, type: "note" });
      return;
    }

    const clipId = data.clipId;
    const type = data.type;
    if (typeof clipId !== "number" || !type) return;
    setActiveDragItem({ id: clipId, type });
    if (!selection.has(clipId)) {
      selectOnly(clipId);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragItem(null);
    if (!event.over) return;

    const overData = event.over.data.current;
    const activeData = event.active.data.current;
    if (!overData || !activeData) return;

    if (
      activeData.type === "note" &&
      typeof activeData.noteId === "string" &&
      overData.silo === "notes" &&
      typeof overData.collectionId === "string"
    ) {
      notesStore
        .setNotesCollection([activeData.noteId], overData.collectionId)
        .then(() => fire(t("notes.moved")))
        .catch((error) => {
          console.error("[set_notes_collection] failed:", error);
          fire(t("toast.move.failed"));
        });
      return;
    }

    if (!activeSilo) return;
    const collectionId = overData.collectionId;
    const draggedClipId = activeData.clipId;
    if (typeof collectionId !== "string" || typeof draggedClipId !== "number") return;

    const clipIds = selection.has(draggedClipId) ? Array.from(selection) : [draggedClipId];
    setClipsCollection(clipIds, collectionId, activeSilo)
      .then(() => {
        fire(t("toast.move.batch", { n: clipIds.length, s: clipIds.length > 1 ? "s" : "" }));
        clearSelection();
      })
      .catch((error) => {
        console.error("Move failed:", error);
        fire(t("toast.move.failed"));
      });
  };

  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  const handleCtx = useCallback(
    ({ e, item, itemType }: { e: MouseEvent; item: AnyClip; itemType: ItemType }) => {
      e.preventDefault();
      if (!selectionRef.current.has(item.id)) {
        selectOnly(item.id);
      }
      setCtx({ x: e.clientX, y: e.clientY, item, itemType });
    },
    [selectOnly],
  );

  const getHandlers = (item: AnyClip, type: ItemType, ctxOrigin?: CopyOrigin): CtxHandlers => {
    const isTextual = type === "text" || type === "link";
    return {
      copy: () => {
        setCtx(null);
        if (type === "image" && selection.has(item.id)) {
          const selectedImgs = filteredImages.filter((c) => selection.has(c.id));
          if (selectedImgs.length > 1) {
            const origin = ctxOrigin ?? getClipOrigin(item.id);
            copyMergedClips(selectedImgs, "image")
              .then((copied) => {
                if (copied) {
                  selectedImgs.slice(0, 5).forEach((img, idx) => {
                    window.setTimeout(() => {
                      triggerCopyToFlask(getClipOrigin(img.id) ?? origin, "image");
                    }, idx * 70);
                  });
                  fire(t("toast.images_copied", { n: selectedImgs.length }));
                }
              })
              .catch((error) => {
                console.error("[copy_images] failed:", error);
                fire(t("toast.copy.failed"));
              });
            return;
          }
        }
        if (isTextual && selection.has(item.id)) {
          const source = type === "link" ? filteredLinks : filteredText;
          const selectedBatch = source.filter((c) => selection.has(c.id));
          if (selectedBatch.length > 1) {
            const origin = ctxOrigin ?? getClipOrigin(item.id);
            copyMergedClips(selectedBatch, type)
              .then((copied) => {
                if (copied) {
                  triggerCopyToFlask(origin, type);
                  fire(t("toast.merge.batch", { n: selectedBatch.length, s: selectedBatch.length > 1 ? "s" : "" }));
                }
              })
              .catch((error) => {
                console.error("[copy_merged] failed:", error);
                fire(t("toast.copy.failed"));
              });
            return;
          }
        }
        handleDoubleClick(item.id, type, ctxOrigin);
      },
      pin: () => {
        setCtx(null);
        togglePinned(item.id, isTextual ? "text" : "image");
      },
      delete: () => {
        setCtx(null);
        deleteClips([item.id], isTextual ? type : "image")
          .then(() => fire(t("toast.deleted")))
          .catch((error) => {
            console.error("[delete_clip] failed:", error);
            fire(t("toast.delete.failed"));
          });
      },
      edit: () => {
        setCtx(null);
        setEditingItem({ item, type });
      },
      copyPlain: isTextual
        ? () => {
            setCtx(null);
            const origin = ctxOrigin ?? getClipOrigin(item.id);
            copyPlainText((item as TextClip).text)
              .then(() => {
                triggerCopyToFlask(origin, type);
                fire(t("toast.plain.success"));
              })
              .catch((error) => {
                console.error("[copy_plain] failed:", error);
                fire(t("toast.copy.failed"));
              });
          }
        : undefined,
      translate: isTextual
        ? () => {
            setCtx(null);
            const txt = (item as TextClip).text?.trim();
            if (!txt) return;
            setPendingTranslateText(txt);
            setActiveTab("translation");
          }
        : undefined,
      open:
        type === "image"
          ? () => {
              setCtx(null);
              openClip(item, "image");
            }
          : type === "link"
            ? () => {
                setCtx(null);
                openClip(item, "link");
              }
            : undefined,
      viewImage:
        type === "image"
          ? () => {
              setCtx(null);
              openImageEditorWindow(item.id);
            }
          : undefined,
      ocrImage:
        type === "image"
          ? () => {
              setCtx(null);
              const imgItem = item as ImageClip;
              invoke<string>("ocr_image_clip", { hash: imgItem.hash })
                .then(async (text) => {
                  if (!text || !text.trim()) {
                    fire(t("capture.ocr.empty"));
                    return;
                  }
                  await copyTextSilently(text);
                  triggerCopyToFlask(ctxOrigin ?? getClipOrigin(item.id), "text");
                  fire(t("capture.ocr.success", { count: text.trim().length }));
                })
                .catch((error) => {
                  console.error("[ocr_image_clip] failed:", error);
                  fire(t("capture.ocr.failed", { error: String(error) }));
                });
            }
          : undefined,
      addToNote: () => {
        setCtx(null);
        const source =
          type === "image"
            ? filteredImages
            : type === "link"
              ? filteredLinks
              : filteredText;
        const selectedSameType = source.filter((c) => selection.has(c.id));
        const batch = selectedSameType.length > 0 ? selectedSameType : [item];
        setNotePickerClip({ items: batch, type });
      },
    };
  };

  const handleSettingsChange = (settings: ClipboardSettings) => {
    updateClipboardSettings(settings).catch((error) => {
      console.error("[update_clipboard_settings] failed:", error);
      fire(t("toast.settings.failed"));
    });
  };

  const handleTogglePause = useCallback(() => {
    const nextEnabled = !clipboardSettings.capture_enabled;
    updateClipboardSettings({
      ...clipboardSettings,
      capture_enabled: nextEnabled,
    })
      .then(() => {
        fire(nextEnabled ? t("toast.pause.off") : t("toast.pause.on"));
      })
      .catch((error) => {
        console.error("[toggle_pause] failed:", error);
        fire(t("toast.settings.failed"));
      });
  }, [clipboardSettings, fire, t, updateClipboardSettings]);

  const handleSelectEmoji = useCallback(
    (char: string, origin?: CopyOrigin | null) => {
      const shouldInstantPaste = quickPasteSessionRef.current && instantPaste;
      copyTextSilently(char)
        .then(() => {
          triggerCopyToFlask(origin ?? null, "text");
          setEmojiRecents((prev) => {
            const next = [char, ...prev.filter((c) => c !== char)].slice(0, 24);
            invoke("set_app_settings", { settings: { emoji_recents: next } }).catch((err) => {
              console.error("[set_app_settings] emoji_recents failed:", err);
            });
            return next;
          });
          if (shouldInstantPaste) {
            quickPasteSessionRef.current = false;
            invoke("paste_to_previous_window").catch(console.error);
          } else {
            fire(t("emoji.copied", { char }));
          }
        })
        .catch((error) => {
          console.error("[copy_emoji] failed:", error);
          fire(t("toast.copy.failed"));
        });
    },
    [fire, instantPaste, t, triggerCopyToFlask],
  );

  const handleToggleEmojiFavorite = useCallback((char: string) => {
    setEmojiFavorites((prev) => {
      const exists = prev.includes(char);
      const next = exists ? prev.filter((c) => c !== char) : [char, ...prev].slice(0, 64);
      invoke("set_app_settings", { settings: { emoji_favorites: next } }).catch((err) => {
        console.error("[set_app_settings] emoji_favorites failed:", err);
      });
      return next;
    });
  }, []);

  const handleEmojiSkinToneChange = useCallback((tone: string) => {
    setEmojiSkinTone(tone);
    invoke("set_app_settings", { settings: { emoji_skin_tone: tone } }).catch((err) => {
      console.error("[set_app_settings] emoji_skin_tone failed:", err);
    });
  }, []);

  const handleEmojiAddToNote = useCallback((char: string) => {
    const syntheticClip: TextClip = {
      id: Date.now(),
      text: char,
      date: "",
      time: "",
      type: "text",
      pinned: false,
    };
    setNotePickerClip({ items: [syntheticClip], type: "text" });
  }, []);

  const onNavigate = useCallback((noteId: string) => {
    setActiveTab("notes");
    setPendingOpenNoteId(noteId);
  }, []);

  const { appendClipsToNote, createNoteAndAppend } = useNoteAppend({
    notesStore,
    fire,
    t,
    onNavigate,
  });

  const { isDraggingExternal, importing: importingImage } = useExternalImageDrop({
    targetCollectionId: activeTab === "images" ? activeCollectionId : null,
    onImported: useCallback(
      (count: number, origin?: CopyOrigin | null) => {
        setActiveTab("images");
        triggerCopyToFlask(origin, "image");
        fire(
          count > 1
            ? t("drop.images.imported_many", { n: count })
            : t("drop.images.imported"),
        );
      },
      [fire, t, triggerCopyToFlask],
    ),
    onError: useCallback(() => {
      fire(t("drop.images.failed"));
    }, [fire, t]),
  });

  return (
      <div
        style={{
          width: "100vw",
          height: "100vh",
          background: C.bg,
          display: "flex",
          flexDirection: "column",
          fontFamily: theme.fontUI,
          color: C.t1,
          overflow: "hidden",
        }}
      >
        <TitleBar
          privacyBlur={privacyBlur}
          onTogglePrivacyBlur={handleTogglePrivacyBlur}
          paused={!clipboardSettings.capture_enabled}
          onTogglePause={handleTogglePause}
          pinned={alwaysOnTop}
          onPin={handleToggleAlwaysOnTop}
          search={search}
          onSearch={setSearch}
          onSettings={() => setSettOpen(true)}
          updateAvailable={updateAvailable}
          onOpenUpdate={handleOpenUpdate}
          searchInputRef={searchInputRef}
        />
        <div style={{ flex: 1, display: "flex", minHeight: 0, minWidth: 0 }}>
          <Sidebar
            activeTab={activeTab}
            onTab={setActiveTab}
            onCapture={handleCapture}
            onOcrCapture={handleOcrCapture}
            capturePulse={capturePulse}
            delayedCaptureTrigger={delayedCaptureTrigger}
            shortcutCapture={shortcutCapture}
            initialOrder={sidebarOrder}
            disabledTabs={disabledTabs}
          />
          <main
            style={{
              flex: 1,
              position: "relative",
              display: "flex",
              flexDirection: "column",
              minWidth: 0,
              minHeight: 0,
              background: C.bg,
              overflow: "hidden",
            }}
          >
            <AmbientBackground enabled={ambientEffects} />

            <div
              style={{
                flex: 1,
                position: "relative",
                zIndex: 1,
                display: "flex",
                flexDirection: "column",
                minWidth: 0,
                minHeight: 0,
              }}
            >
              <DndContext
                sensors={sensors}
                autoScroll={false}
                collisionDetection={pointerWithin}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
              >
                {activeSilo && (
                  <CollectionBar
                    collections={activeCollections}
                    activeCollectionId={activeCollectionId}
                    onSelectCollection={setActiveCollectionId}
                    onCreateCollection={() => setCreateCollectionOpen(true)}
                    onDeleteCollection={(id) => {
                      deleteCollection(activeSilo, id);
                      if (activeCollectionId === id) setActiveCollectionId(null);
                    }}
                    onRenameCollection={(id, name) => {
                      const current = activeCollections.find((collection) => collection.id === id);
                      if (current) updateCollection(activeSilo, id, name, current.icon, current.color);
                    }}
                    collectionClipCounts={collectionCounts}
                  />
                )}
                <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0 }}>
                  {activeTab === "text" && (
                    <TextTab
                      clips={filteredText}
                      onCtx={handleCtx}
                      onDoubleClick={handleDoubleClick}
                      selection={selection}
                      onSelect={handleSelect}
                      privacyBlur={privacyBlur}
                      privacyPeek={privacyPeek}
                    />
                  )}
                  {activeTab === "images" && (
                    <ImagesTab
                      images={filteredImages}
                      onCtx={handleCtx}
                      onDoubleClick={handleDoubleClick}
                      selection={selection}
                      onSelect={handleSelect}
                      privacyBlur={privacyBlur}
                      privacyPeek={privacyPeek}
                    />
                  )}
                  {activeTab === "links" && (
                    <LinksTab
                      links={filteredLinks}
                      onCtx={handleCtx}
                      onDoubleClick={handleDoubleClick}
                      selection={selection}
                      onSelect={handleSelect}
                      privacyBlur={privacyBlur}
                      privacyPeek={privacyPeek}
                    />
                  )}
                  {activeTab === "notes" && (
                    <Suspense fallback={null}>
                      <NotesPanel
                        store={notesStore}
                        search={deferredSearch}
                        fire={fire}
                        pendingOpenNoteId={pendingOpenNoteId}
                        onPendingOpenConsumed={() => setPendingOpenNoteId(null)}
                      />
                    </Suspense>
                  )}

                  {/* Montés paresseusement au premier accès, puis gardés montés pour préserver l'état */}
                  {visitedPassword && (
                    <div
                      style={{
                        flex: 1,
                        minHeight: 0,
                        minWidth: 0,
                        display: activeTab === "password" ? "flex" : "none",
                        flexDirection: "column",
                      }}
                    >
                      <Suspense fallback={null}>
                        <PasswordPanel fire={fire} />
                      </Suspense>
                    </div>
                  )}
                  {visitedTranslation && (
                    <div
                      style={{
                        flex: 1,
                        minHeight: 0,
                        minWidth: 0,
                        display: activeTab === "translation" ? "flex" : "none",
                        flexDirection: "column",
                      }}
                    >
                      <Suspense fallback={null}>
                        <TranslationTab
                          pendingText={pendingTranslateText}
                          onPendingConsumed={() => setPendingTranslateText(null)}
                        />
                      </Suspense>
                    </div>
                  )}
                  {visitedEmoji && (
                    <div
                      style={{
                        flex: 1,
                        minHeight: 0,
                        minWidth: 0,
                        display: activeTab === "emoji" ? "flex" : "none",
                        flexDirection: "column",
                      }}
                    >
                      <Suspense fallback={null}>
                        <EmojiTab
                          search={deferredSearch}
                          favorites={emojiFavorites}
                          recents={emojiRecents}
                          skinTone={emojiSkinTone}
                          onSelectChar={handleSelectEmoji}
                          onToggleFavorite={handleToggleEmojiFavorite}
                          onSkinToneChange={handleEmojiSkinToneChange}
                          onAddToNote={handleEmojiAddToNote}
                          fire={fire}
                        />
                      </Suspense>
                    </div>
                  )}
                  {visitedSystem && (
                    <div
                      style={{
                        flex: 1,
                        minHeight: 0,
                        minWidth: 0,
                        display: activeTab === "system" ? "flex" : "none",
                        flexDirection: "column",
                      }}
                    >
                      <Suspense fallback={null}>
                        <SystemTab active={activeTab === "system"} fire={fire} />
                      </Suspense>
                    </div>
                  )}

                  <DragOverlay dropAnimation={null} adjustScale={false} modifiers={[snapOverlayToCursor]}>
                    {activeDragItem && (
                      <DragPreviewCard
                        activeDragItem={activeDragItem}
                        count={
                          activeDragItem.type === "note"
                            ? 1
                            : selection.size > 1
                              ? selection.size
                              : 1
                        }
                        textClips={filteredText}
                        imageClips={filteredImages}
                        linkClips={filteredLinks}
                        notes={notesStore.notes}
                        privacyBlur={privacyBlur}
                      />
                    )}
                  </DragOverlay>
                </div>
                {editingItem && (
                  <Suspense fallback={null}>
                    <EditorPanel
                      item={editingItem.item}
                      itemType={editingItem.type}
                      onClose={() => setEditingItem(null)}
                      onCopyOnly={(text) => {
                        copyPlainText(text)
                          .then(() => {
                            triggerCopyToFlask(null, editingItem.type);
                            fire(t("toast.copied"));
                          })
                          .catch(() => fire(t("toast.copy.failed")));
                      }}
                      onSave={(id, text, type, copyAfter) => {
                        updateTextClip(id, text, type, copyAfter)
                          .then(() => fire(t("toast.save.success")))
                          .catch((error) => {
                            console.error("[update_clip] failed:", error);
                            fire(t("toast.save.failed"));
                          });
                      }}
                    />
                  </Suspense>
                )}
              </DndContext>
            </div>
          </main>
        </div>
        <StatusBar
          tab={activeTab}
          visibleCount={activeTab === "notes" ? notesStore.notes.length : statusCount}
          selectedCount={activeTab === "notes" || !activeSilo ? 0 : selection.size}
          collectionName={activeTab === "notes" ? null : activeCollectionName}
        />
        {ctx && (
          <CtxMenu
            x={ctx.x}
            y={ctx.y}
            item={ctx.item}
            itemType={ctx.itemType}
            selectedCount={
              selection.has(ctx.item.id)
                ? ctx.itemType === "image"
                  ? filteredImages.filter((c) => selection.has(c.id)).length
                  : ctx.itemType === "link"
                    ? filteredLinks.filter((c) => selection.has(c.id)).length
                    : filteredText.filter((c) => selection.has(c.id)).length
                : 1
            }
            handlers={getHandlers(ctx.item, ctx.itemType, { x: ctx.x, y: ctx.y })}
          />
        )}
        {settOpen && (
          <Suspense fallback={null}>
            <Settings
              onClose={() => setSettOpen(false)}
              themeName={themeName}
              onThemeChange={handleThemeChange}
              ambientEffects={ambientEffects}
              onAmbientEffectsChange={handleAmbientEffectsChange}
              clipboardSettings={clipboardSettings}
              onClipboardSettingsChange={handleSettingsChange}
              shortcutToggle={shortcutToggle}
              shortcutCapture={shortcutCapture}
              shortcutOcr={shortcutOcr}
              shortcutEmoji={shortcutEmoji}
              instantPaste={instantPaste}
              onShortcutsChange={handleShortcutsChange}
              disabledTabs={disabledTabs}
              onDisabledTabsChange={handleDisabledTabsChange}
              privacyPeek={privacyPeek}
              onPrivacyPeekChange={handlePrivacyPeekChange}
              encryptAtRest={encryptAtRest}
              onEncryptAtRestChange={handleEncryptAtRestChange}
              onUpdateFound={(info) => setUpdateAvailable(info)}
              fire={fire}
            />
          </Suspense>
        )}
        <CreateCollectionModal
          open={createCollectionOpen && activeSilo !== null}
          silo={activeSilo}
          onClose={() => setCreateCollectionOpen(false)}
          onCreate={(name, icon, color) => {
            if (activeSilo) createCollection(activeSilo, name, icon, color);
          }}
        />
        {notePickerClip && (
          <NotePickerModal
            onClose={() => setNotePickerClip(null)}
            notes={notesStore.notes}
            onPick={(id) => {
              const target = notePickerClip;
              setNotePickerClip(null);
              appendClipsToNote(id, target.items, target.type);
            }}
            onCreate={() => {
              const target = notePickerClip;
              setNotePickerClip(null);
              createNoteAndAppend(target.items, target.type);
            }}
          />
        )}
        {(isDraggingExternal || importingImage) && (
          <div
            style={{
              position: "fixed",
              inset: 10,
              zIndex: 750,
              borderRadius: 14,
              border: `2px dashed ${theme.accent}`,
              background: hexToRgba(theme.accent, theme.light ? 0.1 : 0.12),
              boxShadow: `inset 0 0 40px ${hexToRgba(theme.accent, 0.16)}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 20,
              pointerEvents: "none",
              animation: "dragOverlayFadeIn 120ms cubic-bezier(.22,1,.36,1)",
            }}
          >
            <div
              style={{
                padding: "14px 20px",
                borderRadius: 12,
                background: C.surface3,
                border: `1px solid ${hexToRgba(theme.accent, 0.5)}`,
                boxShadow: C.shadowElevated,
                display: "flex",
                alignItems: "center",
                gap: 12,
              }}
            >
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 9,
                  background: hexToRgba(theme.accent, 0.16),
                  color: theme.accent,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Ic.Image width={18} height={18} strokeWidth={1.9} />
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: 13.5, fontWeight: 600, color: C.t1 }}>
                  {importingImage ? t("drop.images.importing") : t("drop.images.title")}
                </span>
                <span style={{ fontSize: 11, color: C.t2 }}>
                  {t("drop.images.sub")}
                </span>
              </div>
            </div>
          </div>
        )}
        {toast && <Toast msg={toast} />}
      </div>
  );
}

function DragPreviewCard({
  activeDragItem,
  count,
  textClips,
  imageClips,
  linkClips,
  notes,
  privacyBlur,
}: {
  activeDragItem: { id: number | string; type: ItemType | "note" };
  count: number;
  textClips: TextClip[];
  imageClips: ImageClip[];
  linkClips: TextClip[];
  notes: { id: string; title: string }[];
  privacyBlur?: boolean;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  const imgClip =
    activeDragItem.type === "image"
      ? imageClips.find((c) => c.id === activeDragItem.id) ?? null
      : null;

  useEffect(() => {
    if (!imgClip) {
      setThumbUrl(null);
      return;
    }
    let alive = true;
    resolveImageAsset(imgClip.hash)
      .then((url) => {
        if (alive) setThumbUrl(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [imgClip]);

  const label = (() => {
    if (activeDragItem.type === "image") {
      return imgClip?.text?.trim() || imgClip?.dims || "Image";
    }
    if (activeDragItem.type === "note") {
      return notes.find((n) => n.id === activeDragItem.id)?.title || "Note";
    }
    const list = activeDragItem.type === "link" ? linkClips : textClips;
    const raw = list.find((c) => c.id === activeDragItem.id)?.text?.trim() || "";
    return raw.length > 34 ? `${raw.slice(0, 34)}…` : raw || "Clip";
  })();

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: imgClip ? "5px 10px 5px 5px" : "6px 11px",
        background: C.surface3,
        color: C.t1,
        border: `1.5px solid ${theme.accent}`,
        borderRadius: 10,
        boxShadow: `0 10px 26px rgba(0,0,0,0.42), 0 0 0 2px ${hexToRgba(theme.accent, 0.2)}`,
        pointerEvents: "none",
        maxWidth: 230,
        animation: "dragOverlayFadeIn 90ms cubic-bezier(.22,1,.36,1)",
      }}
    >
      {imgClip ? (
        <div
          style={{
            width: 42,
            height: 28,
            borderRadius: 6,
            overflow: "hidden",
            background: C.surface2,
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt=""
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                display: "block",
                filter: privacyBlur ? "blur(10px)" : "none",
              }}
            />
          ) : (
            <Ic.Image width={14} height={14} style={{ color: C.t3 }} />
          )}
        </div>
      ) : activeDragItem.type === "note" ? (
        <Ic.Note width={13} height={13} style={{ color: C.accent, flexShrink: 0 }} />
      ) : activeDragItem.type === "link" ? (
        <Ic.Link width={13} height={13} style={{ color: C.accent, flexShrink: 0 }} />
      ) : (
        <Ic.Text width={13} height={13} style={{ color: C.accent, flexShrink: 0 }} />
      )}

      <div style={{ display: "flex", flexDirection: "column", minWidth: 0, gap: 1 }}>
        <span
          style={{
            fontSize: 11.5,
            fontWeight: 600,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            filter: privacyBlur ? "blur(5px)" : "none",
          }}
        >
          {label}
        </span>
        {imgClip && (
          <span style={{ fontSize: 9, color: C.t3, whiteSpace: "nowrap" }}>
            ↗ {t("drag.out.hint")}
          </span>
        )}
      </div>

      {count > 1 && (
        <span
          style={{
            padding: "1px 6px",
            borderRadius: 99,
            background: C.accent,
            color: "#fff",
            fontSize: 10,
            fontWeight: 700,
            flexShrink: 0,
          }}
        >
          +{count}
        </span>
      )}
    </div>
  );
}
