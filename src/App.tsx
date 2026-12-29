import { useCallback, lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useSensor, useSensors } from "@dnd-kit/core";
import type { DragEndEvent, DragStartEvent, Modifier } from "@dnd-kit/core";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import { Ic } from "./components/icons";
import { CollectionBar } from "./components/groups/CollectionBar";
import { CreateCollectionModal } from "./components/groups/CreateCollectionModal";
import { AmbientBackground } from "./components/layout/AmbientBackground";
import { Sidebar } from "./components/layout/Sidebar";
import { StatusBar } from "./components/layout/StatusBar";
import { TitleBar } from "./components/layout/TitleBar";
import { CtxMenu, type CtxHandlers } from "./components/overlays/CtxMenu";
import {
  CaptureCountdownOverlay,
  type CaptureCountdownState,
} from "./components/overlays/CaptureCountdownOverlay";
import { NotePickerModal } from "./components/overlays/NotePickerModal";
import { PasteStackBar } from "./components/overlays/PasteStackBar";
import { ImagesTab } from "./components/tabs/ImagesTab";
import { LinksTab } from "./components/tabs/LinksTab";
import { OcrTab } from "./components/tabs/OcrTab";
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
const DevUtilsTab = lazy(() =>
  import("./components/tabs/DevUtilsTab").then((m) => ({ default: m.DevUtilsTab })),
);
const SnippetsTab = lazy(() =>
  import("./components/tabs/SnippetsTab").then((m) => ({ default: m.SnippetsTab })),
);
const NotesPanel = lazy(() =>
  import("./components/tools/notes/NotesPanel").then((m) => ({ default: m.NotesPanel })),
);
const PasswordPanel = lazy(() =>
  import("./components/tools/password/PasswordPanel").then((m) => ({ default: m.PasswordPanel })),
);
const QrCodeModal = lazy(() =>
  import("./components/overlays/QrCodeModal").then((m) => ({ default: m.QrCodeModal })),
);
const GraphTab = lazy(() =>
  import("./components/tabs/GraphTab").then((m) => ({ default: m.GraphTab })),
);
const QuickJumpModal = lazy(() =>
  import("./components/overlays/QuickJumpModal").then((m) => ({ default: m.QuickJumpModal })),
);
import { useAppShellEvents, useGlobalShortcuts, useTauriAppEvents } from "./hooks/useAppEvents";
import { useClipboardSelection } from "./hooks/useClipboardSelection";
import { useClipboardShortcuts } from "./hooks/useClipboardShortcuts";
import { useClipboardViews } from "./hooks/useClipboardViews";
import { setInternalNativeDragActive, useExternalImageDrop } from "./hooks/useExternalImageDrop";
import { useNoteAppend } from "./hooks/useNoteAppend";
import { useNotesStore } from "./hooks/useNotesStore";
import { countMatchingNotes } from "./hooks/useNotesViews";
import { useToast } from "./hooks/useToast";
import { hexToRgba, C } from "./lib/colors";
import { copyTextSilently, useClipboardStore } from "./lib/clipboard-store";
import { FlaskProvider, getElementCenter, useFlaskActions, type CopyOrigin } from "./lib/flask-fx";
import { resolveImageAsset } from "./lib/image-assets";
import { isLinkText } from "./lib/clips";
import {
  appendWikiLinkToNoteBody,
  graphClipNodeId,
  graphNoteNodeId,
} from "./lib/knowledge-graph";
import { matchesSnippetQuery, resolveSnippetTemplate } from "./lib/snippets";
import { computeEffectiveDisabledTabs, isAdvancedOnlyTab } from "./lib/ui-mode";
import { ThemeProvider, useTheme } from "./lib/theme";
import { useI18n } from "./lib/i18n";
import { resolveTheme } from "./themes";
import type {
  AnyClip,
  AppSettings,
  ClipboardSettings,
  CustomTheme,
  ImageClip,
  ItemType,
  LinkedClipRef,
  PasteStackItem,
  Snippet,
  TabId,
  TextClip,
  ThemeId,
  UiMode,
  UpdateCheckResult,
} from "./types";
import { isImageClip } from "./types";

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
  initialShortcutPasteStack?: string;
  initialInstantPaste?: boolean;
  initialSidebarOrder?: string[] | null;
  initialEmojiFavorites?: string[];
  initialEmojiRecents?: string[];
  initialEmojiSkinTone?: string;
  initialDisabledTabs?: string[];
  initialPrivacyBlur?: boolean;
  initialPrivacyPeek?: boolean;
  initialEncryptAtRest?: boolean;
  initialCaptureKeepVisible?: boolean;
  initialSnippets?: Snippet[];
  initialSyncFolder?: string;
  initialCustomThemes?: CustomTheme[];
  initialUiMode?: UiMode;
}

export default function App(props: AppProps) {
  const [themeName, setThemeName] = useState<ThemeId>(props.initialTheme ?? "command");
  const [customThemes, setCustomThemes] = useState<CustomTheme[]>(props.initialCustomThemes ?? []);

  useEffect(() => {
    if (props.initialTheme) setThemeName(props.initialTheme);
  }, [props.initialTheme]);

  useEffect(() => {
    if (props.initialCustomThemes) setCustomThemes(props.initialCustomThemes);
  }, [props.initialCustomThemes]);

  const handleThemeChange = useCallback((next: ThemeId) => {
    setThemeName(next);
    invoke("set_app_settings", { settings: { theme: next } }).catch((error) => {
      console.error("[set_app_settings] theme failed:", error);
    });
  }, []);

  const handleCustomThemesChange = useCallback((next: CustomTheme[]) => {
    setCustomThemes(next);
    invoke("set_app_settings", { settings: { custom_themes: next } }).catch((error) => {
      console.error("[set_app_settings] custom_themes failed:", error);
    });
  }, []);

  const theme = useMemo(() => resolveTheme(themeName, customThemes), [themeName, customThemes]);

  return (
    <ThemeProvider theme={theme}>
      <FlaskProvider>
        <AppShell
          {...props}
          themeName={themeName}
          onThemeChange={handleThemeChange}
          customThemes={customThemes}
          onCustomThemesChange={handleCustomThemesChange}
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
  initialShortcutPasteStack = "Alt+Shift+V",
  initialInstantPaste = true,
  initialSidebarOrder = null,
  initialEmojiFavorites = [],
  initialEmojiRecents = [],
  initialEmojiSkinTone = "",
  initialDisabledTabs = [],
  initialPrivacyBlur = false,
  initialPrivacyPeek = true,
  initialEncryptAtRest = false,
  initialCaptureKeepVisible = false,
  initialSnippets = [],
  initialSyncFolder = "",
  initialUiMode = "compact",
  themeName,
  onThemeChange,
  customThemes,
  onCustomThemesChange,
}: AppProps & {
  themeName: ThemeId;
  onThemeChange: (next: ThemeId) => void;
  customThemes: CustomTheme[];
  onCustomThemesChange: (next: CustomTheme[]) => void;
}) {
  const [activeTab, setActiveTab] = useState<TabId>("text");
  const activeTabRef = useRef<TabId>(activeTab);
  activeTabRef.current = activeTab;
  const [visitedPassword, setVisitedPassword] = useState(false);
  const [visitedTranslation, setVisitedTranslation] = useState(false);
  const [visitedEmoji, setVisitedEmoji] = useState(false);
  const [visitedDevUtils, setVisitedDevUtils] = useState(false);
  const [visitedSystem, setVisitedSystem] = useState(false);
  const [visitedSnippets, setVisitedSnippets] = useState(false);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; item: AnyClip; itemType: ItemType } | null>(null);
  const [qrModalText, setQrModalText] = useState<string | null>(null);
  const [ambientEffects, setAmbientEffects] = useState<boolean>(initialAmbientEffects);
  const [alwaysOnTop, setAlwaysOnTop] = useState<boolean>(initialAlwaysOnTop);
  const [shortcutToggle, setShortcutToggle] = useState<string>(initialShortcutToggle);
  const [shortcutCapture, setShortcutCapture] = useState<string>(initialShortcutCapture);
  const [shortcutOcr, setShortcutOcr] = useState<string>(initialShortcutOcr);
  const [shortcutEmoji, setShortcutEmoji] = useState<string>(initialShortcutEmoji);
  const [shortcutPasteStack, setShortcutPasteStack] = useState<string>(initialShortcutPasteStack);
  const [instantPaste, setInstantPaste] = useState<boolean>(initialInstantPaste);
  const [sidebarOrder, setSidebarOrder] = useState<string[] | null>(initialSidebarOrder);
  const [emojiFavorites, setEmojiFavorites] = useState<string[]>(initialEmojiFavorites);
  const [emojiRecents, setEmojiRecents] = useState<string[]>(initialEmojiRecents);
  const [emojiSkinTone, setEmojiSkinTone] = useState<string>(initialEmojiSkinTone);
  const [disabledTabs, setDisabledTabs] = useState<string[]>(initialDisabledTabs);
  const [uiMode, setUiMode] = useState<UiMode>(initialUiMode);
  const isAdvanced = uiMode === "advanced";
  const effectiveDisabledTabs = useMemo(
    () => computeEffectiveDisabledTabs(uiMode, disabledTabs),
    [uiMode, disabledTabs],
  );
  const [privacyBlur, setPrivacyBlur] = useState<boolean>(initialPrivacyBlur);
  const [privacyPeek, setPrivacyPeek] = useState<boolean>(initialPrivacyPeek);
  const [encryptAtRest, setEncryptAtRest] = useState<boolean>(initialEncryptAtRest);
  const [captureKeepVisible, setCaptureKeepVisible] = useState<boolean>(initialCaptureKeepVisible);
  const [snippets, setSnippets] = useState<Snippet[]>(initialSnippets);
  const [syncFolder, setSyncFolder] = useState<string>(initialSyncFolder);
  const [pendingSnippetDraft, setPendingSnippetDraft] = useState<string | null>(null);
  const [pasteStackItems, setPasteStackItems] = useState<PasteStackItem[]>([]);
  const [pasteStackRecording, setPasteStackRecording] = useState<boolean>(false);
  const [pasteStackLifo, setPasteStackLifo] = useState<boolean>(false);
  const pasteStackRef = useRef<{ items: PasteStackItem[]; lifo: boolean }>({
    items: [],
    lifo: false,
  });
  pasteStackRef.current = { items: pasteStackItems, lifo: pasteStackLifo };
  const [updateAvailable, setUpdateAvailable] = useState<{ version: string; url: string } | null>(null);
  const quickPasteSessionRef = useRef<boolean>(false);
  const nativeDragFiredRef = useRef<boolean>(false);
  const { triggerCopyToFlask } = useFlaskActions();

  useEffect(() => {
    if (activeTab === "password") setVisitedPassword(true);
    else if (activeTab === "translation") setVisitedTranslation(true);
    else if (activeTab === "emoji") setVisitedEmoji(true);
    else if (activeTab === "devutils") setVisitedDevUtils(true);
    else if (activeTab === "system") setVisitedSystem(true);
    else if (activeTab === "snippets") setVisitedSnippets(true);
  }, [activeTab]);

  // Enregistrement automatique dans la file séquentielle (Paste Stack) lorsque le mode est actif.
  useEffect(() => {
    if (!pasteStackRecording) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    listen<AnyClip>("clipboard://new-item", (event) => {
      if (!alive) return;
      const clip = event.payload;
      const item: PasteStackItem = isImageClip(clip)
        ? {
            uid: `stk_${clip.id}_${Date.now()}`,
            clip_type: "image",
            text: clip.text || "",
            hash: clip.hash,
            dims: clip.dims,
          }
        : {
            uid: `stk_${clip.id}_${Date.now()}`,
            clip_type: "text",
            text: clip.text,
          };
      setPasteStackItems((prev) => [...prev, item].slice(-50));
    }).then((fn) => {
      if (alive) unlisten = fn;
      else fn();
    });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [pasteStackRecording]);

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

  const handleUiModeChange = useCallback((next: UiMode) => {
    setUiMode(next);
    if (next === "compact") {
      if (isAdvancedOnlyTab(activeTabRef.current)) {
        setActiveTab("text");
      }
      setPasteStackRecording(false);
    }
    invoke("set_app_settings", { settings: { ui_mode: next } }).catch((err) => {
      console.error("[set_app_settings] ui_mode failed:", err);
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

  const handleCaptureKeepVisibleChange = useCallback((enabled: boolean) => {
    setCaptureKeepVisible(enabled);
    invoke("set_app_settings", { settings: { capture_keep_window_visible: enabled } }).catch((err) => {
      console.error("[set_app_settings] capture_keep_window_visible failed:", err);
    });
  }, []);

  const handleToggleCaptureKeepVisible = useCallback(() => {
    setCaptureKeepVisible((prev) => {
      const next = !prev;
      invoke("set_app_settings", { settings: { capture_keep_window_visible: next } }).catch((err) => {
        console.error("[set_app_settings] capture_keep_window_visible failed:", err);
      });
      return next;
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

  const handleSaveSnippets = useCallback((next: Snippet[]) => {
    setSnippets(next);
    invoke("set_app_settings", { settings: { snippets: next } }).catch((err) => {
      console.error("[set_app_settings] snippets failed:", err);
    });
  }, []);

  const handleShortcutsChange = useCallback(
    (patch: {
      shortcut_toggle?: string;
      shortcut_capture?: string;
      shortcut_ocr?: string;
      shortcut_emoji?: string;
      shortcut_paste_stack?: string;
      instant_paste?: boolean;
    }) => {
      if (patch.shortcut_toggle !== undefined) setShortcutToggle(patch.shortcut_toggle);
      if (patch.shortcut_capture !== undefined) setShortcutCapture(patch.shortcut_capture);
      if (patch.shortcut_ocr !== undefined) setShortcutOcr(patch.shortcut_ocr);
      if (patch.shortcut_emoji !== undefined) setShortcutEmoji(patch.shortcut_emoji);
      if (patch.shortcut_paste_stack !== undefined) {
        setShortcutPasteStack(patch.shortcut_paste_stack);
      }
      if (patch.instant_paste !== undefined) setInstantPaste(patch.instant_paste);
      invoke("set_app_settings", { settings: patch }).catch((error) => {
        console.error("[set_app_settings] shortcuts failed:", error);
      });
    },
    [],
  );

  const [settOpen, setSettOpen] = useState(false);
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [pendingGraphFocusNode, setPendingGraphFocusNode] = useState<string | null>(null);
  const [graphNodeCount, setGraphNodeCount] = useState<number>(0);
  const [linkSourceNoteId, setLinkSourceNoteId] = useState<string | null>(null);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [createCollectionOpen, setCreateCollectionOpen] = useState(false);
  type DragItem = { id: number | string; type: ItemType | "note" };
  const [activeDragItem, setActiveDragItem] = useState<DragItem | null>(null);
  const [editingItem, setEditingItem] = useState<{ item: AnyClip; type: ItemType } | null>(null);
  const [notePickerClip, setNotePickerClip] = useState<{
    items: AnyClip[];
    type: ItemType;
    mode?: "append" | "link";
    skipLink?: boolean;
  } | null>(null);
  const [pendingOpenNoteId, setPendingOpenNoteId] = useState<string | null>(null);
  const [pendingTranslateText, setPendingTranslateText] = useState<string | null>(null);

  const theme = useTheme();
  const { toast, fire } = useToast();
  const { t, lang } = useI18n();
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
    filteredOcr,
    activeCollectionName,
    statusCount,
    parsedSearch,
    sourceApps,
    crossTabCounts,
  } = views;

  const activeNoteIds = useMemo(
    () => new Set(notesStore.notes.filter((n) => !n.deleted_at).map((n) => n.id)),
    [notesStore.notes],
  );

  const notesMatchCount = useMemo(
    () => countMatchingNotes(notesStore.notes, parsedSearch),
    [notesStore.notes, parsedSearch],
  );

  const snippetsMatchCount = useMemo(
    () => snippets.filter((s) => matchesSnippetQuery(s, parsedSearch)).length,
    [snippets, parsedSearch],
  );

  const searchCrossTabCounts = useMemo(
    () => ({
      text: crossTabCounts.text,
      links: crossTabCounts.links,
      images: crossTabCounts.images,
      ocr: crossTabCounts.ocr,
      snippets: snippetsMatchCount,
      notes: notesMatchCount,
    }),
    [crossTabCounts, snippetsMatchCount, notesMatchCount],
  );

  const activeSearchMatchCount = useMemo(() => {
    if (activeTab === "text") return filteredText.length;
    if (activeTab === "links") return filteredLinks.length;
    if (activeTab === "images") return filteredImages.length;
    if (activeTab === "ocr") return filteredOcr.length;
    if (activeTab === "snippets") return snippetsMatchCount;
    if (activeTab === "notes") return notesMatchCount;
    if (activeTab === "graph") return graphNodeCount;
    return undefined;
  }, [
    activeTab,
    filteredText.length,
    filteredLinks.length,
    filteredImages.length,
    filteredOcr.length,
    snippetsMatchCount,
    notesMatchCount,
    graphNodeCount,
  ]);

  useEffect(() => {
    setActiveCollectionId(null);
    clearSelection();
  }, [activeTab, clearSelection]);

  const dismissMenus = useCallback(() => {
    setCtx(null);
    clearSelection();
  }, [clearSelection]);

  const [countdown, setCountdown] = useState<CaptureCountdownState | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  const cancelCountdown = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdown(null);
  }, []);

  useEffect(() => {
    return () => {
      if (countdownTimerRef.current !== null) {
        window.clearInterval(countdownTimerRef.current);
      }
    };
  }, []);

  // Pile Escape hiérarchique : ferme toujours l'overlay/modal le plus au-dessus d'abord.
  const handleEscape = useCallback(() => {
    if (countdown) {
      cancelCountdown();
      return;
    }
    if (ctx) {
      setCtx(null);
      return;
    }
    if (quickJumpOpen) {
      setQuickJumpOpen(false);
      return;
    }
    if (linkSourceNoteId) {
      setLinkSourceNoteId(null);
      return;
    }
    if (qrModalText !== null) {
      setQrModalText(null);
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
  }, [cancelCountdown, clearSelection, countdown, createCollectionOpen, ctx, editingItem, linkSourceNoteId, notePickerClip, qrModalText, quickJumpOpen, settOpen]);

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

  const handleEyedropper = useCallback(() => {
    invoke("prepare_capture", { mode: "eyedropper" }).catch((error) => {
      console.error(error);
      fire(t("capture.prepare.failed"));
    });
  }, [fire, t]);

  const handleCopyPickedColor = useCallback(
    (hex: string) => {
      copyTextSilently(hex)
        .then(() => {
          triggerCopyToFlask(null, "text");
          fire(t("toast.colorPicked", { color: hex }));
        })
        .catch(() => fire(t("toast.copy.failed")));
    },
    [fire, t, triggerCopyToFlask],
  );

  const startDelayedCapture = useCallback(
    (mode: "image" | "ocr") => {
      cancelCountdown();
      const total = 5;
      setCountdown({ mode, remaining: total, total });
      countdownTimerRef.current = window.setInterval(() => {
        setCountdown((prev) => {
          if (!prev) return null;
          if (prev.remaining > 1) {
            return { ...prev, remaining: prev.remaining - 1 };
          }
          if (countdownTimerRef.current !== null) {
            window.clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
          // Déclenche la capture juste après le retrait de l'overlay de décompte
          window.setTimeout(() => {
            if (mode === "ocr") handleOcrCapture();
            else handleCapture();
          }, 40);
          return null;
        });
      }, 1000);
    },
    [cancelCountdown, handleCapture, handleOcrCapture],
  );

  useTauriAppEvents({
    onOpenSettings: useCallback(() => setSettOpen(true), []),
    onCaptureDone: useCallback(() => {
      setActiveTab("images");
      fire(t("capture.save.success"));
    }, [fire, t]),
    onOcrDone: useCallback(
      (count: number, clipId?: number) => {
        setActiveTab("ocr");
        setActiveCollectionId(null);
        if (typeof clipId === "number") {
          window.setTimeout(() => selectOnly(clipId), 40);
        }
        fire(t("capture.ocr.success", { count }));
      },
      [fire, selectOnly, t],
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
    onColorPicked: useCallback(
      (color: string) => {
        fire(t("toast.colorPicked", { color }));
      },
      [fire, t],
    ),
    onTrayCaptureNormal: handleCapture,
    onTrayCaptureDelayed: useCallback(() => {
      startDelayedCapture("image");
    }, [startDelayedCapture]),
    onTrayCaptureOcr: handleOcrCapture,
    onBackupRestored: useCallback(() => {
      reloadClipboardAll();
      notesStore.reloadAll();
      invoke<AppSettings>("get_app_settings")
        .then((s) => {
          const nextCustom = s.custom_themes ?? customThemes;
          if (s.custom_themes !== undefined) onCustomThemesChange(s.custom_themes);
          if (s.theme) onThemeChange(resolveTheme(s.theme, nextCustom).id);
          if (s.sync_folder !== undefined) setSyncFolder(s.sync_folder);
          if (s.ambient_effects !== undefined) setAmbientEffects(s.ambient_effects);
          if (s.always_on_top !== undefined) setAlwaysOnTop(s.always_on_top);
          if (s.shortcut_toggle !== undefined) setShortcutToggle(s.shortcut_toggle);
          if (s.shortcut_capture !== undefined) setShortcutCapture(s.shortcut_capture);
          if (s.shortcut_ocr !== undefined) setShortcutOcr(s.shortcut_ocr);
          if (s.shortcut_emoji !== undefined) setShortcutEmoji(s.shortcut_emoji);
          if (s.shortcut_paste_stack !== undefined) setShortcutPasteStack(s.shortcut_paste_stack);
          if (s.instant_paste !== undefined) setInstantPaste(s.instant_paste);
          if (s.sidebar_order !== undefined) setSidebarOrder(s.sidebar_order ?? null);
          if (s.emoji_favorites !== undefined) setEmojiFavorites(s.emoji_favorites);
          if (s.emoji_recents !== undefined) setEmojiRecents(s.emoji_recents);
          if (s.emoji_skin_tone !== undefined) setEmojiSkinTone(s.emoji_skin_tone);
          if (s.disabled_tabs !== undefined) setDisabledTabs(s.disabled_tabs);
          if (s.privacy_blur !== undefined) setPrivacyBlur(s.privacy_blur);
          if (s.privacy_peek_on_hover !== undefined) setPrivacyPeek(s.privacy_peek_on_hover);
          if (s.encrypt_at_rest !== undefined) setEncryptAtRest(s.encrypt_at_rest);
          if (s.capture_keep_window_visible !== undefined) {
            setCaptureKeepVisible(s.capture_keep_window_visible);
          }
          if (s.snippets !== undefined) setSnippets(s.snippets);
          if (s.ui_mode === "compact" || s.ui_mode === "advanced") {
            setUiMode(s.ui_mode);
          }
        })
        .catch(() => {});
    }, [customThemes, notesStore, onCustomThemesChange, onThemeChange, reloadClipboardAll]),
    onEditorSendToNote: useCallback(
      (clipId: number) => {
        const local = imageClips.find((c) => c.id === clipId);
        if (local) {
          setNotePickerClip({ items: [local], type: "image", mode: "append" });
          return;
        }
        invoke<AnyClip>("get_clip", { id: clipId })
          .then((clip) => {
            if (isImageClip(clip)) {
              setNotePickerClip({ items: [clip], type: "image", mode: "append" });
            }
          })
          .catch((e) => console.error("[editor://send-to-note] get_clip failed:", e));
      },
      [imageClips],
    ),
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

  const pasteStackBusyRef = useRef<boolean>(false);

  const handlePasteStackNext = useCallback(
    (fromUi = false) => {
      if (pasteStackBusyRef.current) return;
      const { items, lifo } = pasteStackRef.current;
      if (items.length === 0) return;
      pasteStackBusyRef.current = true;
      const nextItem = lifo ? items[items.length - 1] : items[0];
      invoke("paste_stack_paste_item", {
        clipType: nextItem.clip_type,
        text: nextItem.clip_type === "text" ? nextItem.text : null,
        hash: nextItem.clip_type === "image" ? nextItem.hash ?? null : null,
        fromUi,
      })
        .then(() => {
          setPasteStackItems((prev) => {
            const idx = prev.findIndex((x) => x.uid === nextItem.uid);
            const remaining =
              idx === -1 ? prev : [...prev.slice(0, idx), ...prev.slice(idx + 1)];
            if (remaining.length === 0) {
              setPasteStackRecording(false);
              fire(t("stack.done"));
            }
            return remaining;
          });
        })
        .catch((err) => {
          console.error("[paste_stack_paste_item] failed:", err);
          fire(t("toast.copy.failed"));
        })
        .finally(() => {
          pasteStackBusyRef.current = false;
        });
    },
    [fire, t],
  );

  const handleTogglePasteStack = useCallback(() => {
    setPasteStackRecording((prev) => !prev);
  }, []);

  const capturePulse = useGlobalShortcuts({
    toggleShortcut: shortcutToggle,
    captureShortcut: shortcutCapture,
    ocrShortcut: shortcutOcr,
    emojiShortcut: shortcutEmoji,
    pasteStackShortcut: shortcutPasteStack,
    onToggleWindow: handleToggleWindow,
    onCapture: handleCapture,
    onOcrCapture: handleOcrCapture,
    onEmojiShortcut: handleEmojiShortcut,
    onPasteStackNext: () => {
      if (isAdvanced) handlePasteStackNext(false);
    },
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
    if (activeTab === "ocr") return filteredOcr;
    return [];
  }, [activeTab, filteredImages, filteredLinks, filteredOcr, filteredText]);

  const selectedTextItems = useCallback(() => {
    const source =
      activeTab === "links"
        ? filteredLinks
        : activeTab === "ocr"
          ? filteredOcr
          : filteredText;
    return source.filter((clip) => selection.has(clip.id));
  }, [activeTab, filteredLinks, filteredOcr, filteredText, selection]);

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
    else if (activeTab === "text" || activeTab === "ocr") handleDoubleClick(selectedId, "text");
  }, [activeTab, handleDoubleClick, selectedId]);

  const anyModalOpen = Boolean(
    settOpen || createCollectionOpen || notePickerClip || editingItem || quickJumpOpen || linkSourceNoteId,
  );

  const handleOpenDailyNote = useCallback(async () => {
    try {
      const dateStr = new Date().toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US");
      const daily = await notesStore.openDailyNote({
        title: t("notes.daily.titleFormat", { date: dateStr }),
      });
      setActiveTab("notes");
      setPendingOpenNoteId(daily.id);
    } catch (e) {
      console.error("[openDailyNote] failed:", e);
      fire(t("notes.create.failed"));
    }
  }, [fire, lang, notesStore, t]);

  const handleOpenNoteInGraph = useCallback((noteId: string) => {
    setPendingGraphFocusNode(graphNoteNodeId(noteId));
    setActiveTab("graph");
  }, []);

  const handleJumpToClip = useCallback(
    (clip: AnyClip) => {
      if (isImageClip(clip)) {
        setActiveTab("images");
      } else if (clip.source_app?.toLowerCase() === "ocr") {
        setActiveTab("ocr");
      } else if (isLinkText(clip.text)) {
        setActiveTab("links");
      } else {
        setActiveTab("text");
      }
      setActiveCollectionId(null);
      window.setTimeout(() => selectOnly(clip.id), 40);
    },
    [selectOnly],
  );

  const handleCopyLinkedClipRef = useCallback(
    (ref: LinkedClipRef) => {
      const found =
        ref.clip_kind === "image"
          ? imageClips.find((c) => c.id === ref.clip_id)
          : textClips.find((c) => c.id === ref.clip_id);
      if (!found) {
        fire(t("notes.links.unavailable"));
        return;
      }
      const itemType: ItemType = isImageClip(found)
        ? "image"
        : isLinkText(found.text)
          ? "link"
          : "text";
      handleDoubleClick(found.id, itemType);
    },
    [fire, handleDoubleClick, imageClips, t, textClips],
  );

  const handleJumpToLinkedClipRef = useCallback(
    (ref: LinkedClipRef) => {
      const found =
        ref.clip_kind === "image"
          ? imageClips.find((c) => c.id === ref.clip_id)
          : textClips.find((c) => c.id === ref.clip_id);
      if (!found) {
        fire(t("notes.links.unavailable"));
        return;
      }
      handleJumpToClip(found);
    },
    [fire, handleJumpToClip, imageClips, t, textClips],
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

  const isClipListTab = activeSilo !== null || activeTab === "ocr";
  useClipboardShortcuts({
    selectedCount: selection.size,
    disabled: anyModalOpen || countdown !== null,
    onDelete: handleBatchDelete,
    onCopy: handleBatchCopy,
    onSelectAll: isClipListTab ? handleSelectAll : undefined,
    onFocusSearch: handleFocusSearch,
    onDailyNote: isAdvanced ? handleOpenDailyNote : undefined,
    onQuickJump: () => setQuickJumpOpen(true),
    onArrowNavigate: isClipListTab ? handleArrowNavigate : undefined,
    onEnterActivate: isClipListTab ? handleEnterActivate : undefined,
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
          const source =
            type === "link"
              ? filteredLinks
              : activeTab === "ocr"
                ? filteredOcr
                : filteredText;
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
      copySmartValue: isTextual
        ? (value: string) => {
            setCtx(null);
            const origin = ctxOrigin ?? getClipOrigin(item.id);
            copyPlainText(value)
              .then(() => {
                triggerCopyToFlask(origin, type);
                fire(t("toast.copied"));
              })
              .catch((error) => {
                console.error("[copy_smart] failed:", error);
                fire(t("toast.copy.failed"));
              });
          }
        : undefined,
      saveAsSnippet:
        isAdvanced && isTextual
          ? () => {
              setCtx(null);
              const txt = (item as TextClip).text;
              if (!txt.trim()) return;
              setPendingSnippetDraft(txt);
              setActiveTab("snippets");
            }
          : undefined,
      addToPasteStack: isAdvanced
        ? () => {
            setCtx(null);
            const source =
              type === "image"
                ? filteredImages
                : type === "link"
                  ? filteredLinks
                  : activeTab === "ocr"
                    ? filteredOcr
                    : filteredText;
            const selectedSameType = source.filter((c) => selection.has(c.id));
            const batch = selectedSameType.length > 0 ? selectedSameType : [item];
            const newItems: PasteStackItem[] = batch.map((c, idx) =>
              isImageClip(c)
                ? {
                    uid: `stk_${c.id}_${Date.now()}_${idx}`,
                    clip_type: "image",
                    text: c.text || "",
                    hash: c.hash,
                    dims: c.dims,
                  }
                : {
                    uid: `stk_${c.id}_${Date.now()}_${idx}`,
                    clip_type: "text",
                    text: c.text,
                  },
            );
            setPasteStackItems((prev) => [...prev, ...newItems].slice(-50));
            fire(t("stack.added", { n: newItems.length }));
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
      pinToScreen:
        type === "image"
          ? () => {
              setCtx(null);
              invoke("open_pinned_image", { clipId: item.id }).catch((err) => {
                console.error("[open_pinned_image] failed:", err);
              });
            }
          : undefined,
      decodeQr:
        isAdvanced && type === "image"
          ? () => {
              setCtx(null);
              invoke<string[]>("decode_qr_from_clip", { clipId: item.id })
                .then(async (codes) => {
                  if (!codes || codes.length === 0) {
                    fire(t("qr.notFound"));
                    return;
                  }
                  const joined = codes.join("\n");
                  await copyPlainText(joined);
                  triggerCopyToFlask(ctxOrigin ?? getClipOrigin(item.id), "text");
                  const short = joined.length > 48 ? `${joined.slice(0, 48)}…` : joined;
                  fire(t("qr.decoded", { text: short }));
                })
                .catch((err) => {
                  console.error("[decode_qr_from_clip] failed:", err);
                  fire(t("qr.notFound"));
                });
            }
          : undefined,
      generateQr:
        isAdvanced && isTextual
          ? () => {
              setCtx(null);
              const txt = (item as TextClip).text?.trim();
              if (!txt) return;
              setQrModalText(txt);
            }
          : undefined,
      ocrImage:
        type === "image"
          ? () => {
              setCtx(null);
              const imgItem = item as ImageClip;
              invoke<string>("ocr_image_clip", {
                hash: imgItem.hash,
                sourceClipId: imgItem.id,
                saveToHistory: true,
              })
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
              : activeTab === "ocr"
                ? filteredOcr
                : filteredText;
        const selectedSameType = source.filter((c) => selection.has(c.id));
        const batch = selectedSameType.length > 0 ? selectedSameType : [item];
        setNotePickerClip({ items: batch, type, mode: "append" });
      },
      addToDailyNote: isAdvanced
        ? () => {
            setCtx(null);
            const source =
              type === "image"
                ? filteredImages
                : type === "link"
                  ? filteredLinks
                  : activeTab === "ocr"
                    ? filteredOcr
                    : filteredText;
            const selectedSameType = source.filter((c) => selection.has(c.id));
            const batch = selectedSameType.length > 0 ? selectedSameType : [item];
            appendClipsToDailyNote(batch, type);
          }
        : undefined,
      linkToNote: isAdvanced
        ? () => {
            setCtx(null);
            const source =
              type === "image"
                ? filteredImages
                : type === "link"
                  ? filteredLinks
                  : activeTab === "ocr"
                    ? filteredOcr
                    : filteredText;
            const selectedSameType = source.filter((c) => selection.has(c.id));
            const batch = selectedSameType.length > 0 ? selectedSameType : [item];
            setNotePickerClip({ items: batch, type, mode: "link" });
          }
        : undefined,
      linkedNotes: isAdvanced
        ? (item.linked_note_ids ?? [])
            .map((nid) => notesStore.notes.find((n) => n.id === nid && !n.deleted_at))
            .filter((n): n is NonNullable<typeof n> => Boolean(n))
            .map((n) => ({ id: n.id, title: n.title || t("notes.untitled") }))
        : undefined,
      onOpenLinkedNote: isAdvanced
        ? (noteId: string) => {
            setCtx(null);
            setActiveTab("notes");
            setPendingOpenNoteId(noteId);
          }
        : undefined,
      viewConnections:
        isAdvanced && !effectiveDisabledTabs.includes("graph")
          ? () => {
              setCtx(null);
              setPendingGraphFocusNode(graphClipNodeId(item.id));
              setActiveTab("graph");
            }
          : undefined,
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
    setNotePickerClip({ items: [syntheticClip], type: "text", mode: "append", skipLink: true });
  }, []);

  const onNavigate = useCallback((noteId: string) => {
    setActiveTab("notes");
    setPendingOpenNoteId(noteId);
  }, []);

  const {
    appendClipsToNote,
    linkClipsOnlyToNote,
    appendClipsToDailyNote,
    createNoteAndAppend,
  } = useNoteAppend({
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
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          disabledTabs={effectiveDisabledTabs}
          privacyBlur={privacyBlur}
          onTogglePrivacyBlur={handleTogglePrivacyBlur}
          paused={!clipboardSettings.capture_enabled}
          onTogglePause={handleTogglePause}
          pinned={alwaysOnTop}
          onPin={handleToggleAlwaysOnTop}
          search={search}
          onSearch={setSearch}
          matchCount={activeSearchMatchCount}
          crossTabCounts={searchCrossTabCounts}
          sourceApps={sourceApps}
          onSettings={() => setSettOpen(true)}
          onQuickJump={() => setQuickJumpOpen(true)}
          updateAvailable={updateAvailable}
          onOpenUpdate={handleOpenUpdate}
          searchInputRef={searchInputRef}
        />
        <div style={{ flex: 1, display: "flex", minHeight: 0, minWidth: 0 }}>
          <Sidebar
            activeTab={activeTab}
            onTab={setActiveTab}
            onCapture={handleCapture}
            onStartDelayedCapture={() => startDelayedCapture("image")}
            onEyedropper={handleEyedropper}
            onCopyPickedColor={handleCopyPickedColor}
            onOcrCapture={handleOcrCapture}
            onStartDelayedOcr={() => startDelayedCapture("ocr")}
            onCancelCountdown={cancelCountdown}
            countdownMode={countdown?.mode ?? null}
            countdownRemaining={countdown?.remaining ?? null}
            capturePulse={capturePulse}
            shortcutCapture={shortcutCapture}
            shortcutOcr={shortcutOcr}
            captureKeepVisible={captureKeepVisible}
            onToggleCaptureKeepVisible={handleToggleCaptureKeepVisible}
            initialOrder={sidebarOrder}
            disabledTabs={effectiveDisabledTabs}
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
                      activeNoteIds={isAdvanced ? activeNoteIds : undefined}
                      privacyBlur={privacyBlur}
                      privacyPeek={privacyPeek}
                      highlightTerms={parsedSearch.terms}
                    />
                  )}
                  {activeTab === "images" && (
                    <ImagesTab
                      images={filteredImages}
                      onCtx={handleCtx}
                      onDoubleClick={handleDoubleClick}
                      selection={selection}
                      onSelect={handleSelect}
                      activeNoteIds={isAdvanced ? activeNoteIds : undefined}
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
                      activeNoteIds={isAdvanced ? activeNoteIds : undefined}
                      privacyBlur={privacyBlur}
                      privacyPeek={privacyPeek}
                      highlightTerms={parsedSearch.terms}
                    />
                  )}
                  {activeTab === "ocr" && (
                    <OcrTab
                      clips={filteredOcr}
                      onCtx={handleCtx}
                      onDoubleClick={handleDoubleClick}
                      selection={selection}
                      onSelect={handleSelect}
                      onCaptureOcr={handleOcrCapture}
                      shortcutOcr={shortcutOcr}
                      onSendToNote={(clip) =>
                        setNotePickerClip({ items: [clip], type: "text", mode: "append" })
                      }
                      activeNoteIds={isAdvanced ? activeNoteIds : undefined}
                      privacyBlur={privacyBlur}
                      privacyPeek={privacyPeek}
                      highlightTerms={parsedSearch.terms}
                    />
                  )}
                  {activeTab === "notes" && (
                    <Suspense fallback={null}>
                      <NotesPanel
                        store={notesStore}
                        snippets={isAdvanced ? snippets : []}
                        search={deferredSearch}
                        fire={fire}
                        pendingOpenNoteId={pendingOpenNoteId}
                        onPendingOpenConsumed={() => setPendingOpenNoteId(null)}
                        onOpenNoteInGraph={
                          isAdvanced && !effectiveDisabledTabs.includes("graph")
                            ? handleOpenNoteInGraph
                            : undefined
                        }
                        onCopyLinkedClip={handleCopyLinkedClipRef}
                        onJumpToLinkedClip={handleJumpToLinkedClipRef}
                        advancedMode={isAdvanced}
                        privacyBlur={privacyBlur}
                        privacyPeek={privacyPeek}
                      />
                    </Suspense>
                  )}
                  {activeTab === "graph" && (
                    <Suspense fallback={null}>
                      <GraphTab
                        notes={notesStore.notes}
                        noteCollections={notesStore.collections}
                        textClips={textClips}
                        imageClips={imageClips}
                        textCollections={textCollections}
                        linkCollections={linkCollections}
                        imageCollections={imageCollections}
                        search={deferredSearch}
                        focusNodeId={pendingGraphFocusNode}
                        onFocusConsumed={() => setPendingGraphFocusNode(null)}
                        onOpenNote={(noteId) => {
                          setActiveTab("notes");
                          setPendingOpenNoteId(noteId);
                        }}
                        onOpenSticky={(noteId) =>
                          notesStore.openStickyNote(noteId).catch(console.error)
                        }
                        onLinkNoteToAnother={(sourceId) => setLinkSourceNoteId(sourceId)}
                        onCopyClip={(clip, itemType) => handleDoubleClick(clip.id, itemType)}
                        onJumpToClip={handleJumpToClip}
                        onOpenImageEditor={openImageEditorWindow}
                        onAddClipToNote={(clip, itemType) =>
                          setNotePickerClip({ items: [clip], type: itemType, mode: "append" })
                        }
                        onCtxClip={(e, clip, itemType) => handleCtx({ e, item: clip, itemType })}
                        onNodeCountChange={setGraphNodeCount}
                        privacyBlur={privacyBlur}
                        privacyPeek={privacyPeek}
                      />
                    </Suspense>
                  )}

                  {/* Montés paresseusement au premier accès, puis gardés montés pour préserver l'état */}
                  {visitedSnippets && (
                    <div
                      style={{
                        flex: 1,
                        minHeight: 0,
                        minWidth: 0,
                        display: activeTab === "snippets" ? "flex" : "none",
                        flexDirection: "column",
                      }}
                    >
                      <Suspense fallback={null}>
                        <SnippetsTab
                          snippets={snippets}
                          search={deferredSearch}
                          onSaveSnippets={handleSaveSnippets}
                          onCopyResolved={(resolvedText, origin) => {
                            const shouldInstantPaste =
                              quickPasteSessionRef.current && instantPaste;
                            copyTextSilently(resolvedText)
                              .then(() => {
                                triggerCopyToFlask(origin ?? null, "text");
                                if (shouldInstantPaste) {
                                  quickPasteSessionRef.current = false;
                                  invoke("paste_to_previous_window").catch(console.error);
                                } else {
                                  fire(t("snippets.copied"));
                                }
                              })
                              .catch(() => fire(t("toast.copy.failed")));
                          }}
                          pendingDraftBody={pendingSnippetDraft}
                          onPendingDraftConsumed={() => setPendingSnippetDraft(null)}
                          privacyBlur={privacyBlur}
                          privacyPeek={privacyPeek}
                          fire={fire}
                        />
                      </Suspense>
                    </div>
                  )}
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
                        <PasswordPanel
                          fire={fire}
                          privacyBlur={privacyBlur}
                          privacyPeek={privacyPeek}
                        />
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
                          privacyBlur={privacyBlur}
                          privacyPeek={privacyPeek}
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
                          search={parsedSearch.freeText}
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
                  {visitedDevUtils && (
                    <div
                      style={{
                        flex: 1,
                        minHeight: 0,
                        minWidth: 0,
                        display: activeTab === "devutils" ? "flex" : "none",
                        flexDirection: "column",
                      }}
                    >
                      <Suspense fallback={null}>
                        <DevUtilsTab
                          privacyBlur={privacyBlur}
                          privacyPeek={privacyPeek}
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
                        <SystemTab
                          active={activeTab === "system"}
                          fire={fire}
                          privacyBlur={privacyBlur}
                          privacyPeek={privacyPeek}
                        />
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
            {isAdvanced && (pasteStackRecording || pasteStackItems.length > 0) && (
              <PasteStackBar
                items={pasteStackItems}
                recording={pasteStackRecording}
                lifo={pasteStackLifo}
                shortcut={shortcutPasteStack}
                privacyBlur={privacyBlur}
                onToggleRecording={handleTogglePasteStack}
                onToggleOrder={() => setPasteStackLifo((v) => !v)}
                onPasteNext={() => handlePasteStackNext(true)}
                onRemoveItem={(uid) =>
                  setPasteStackItems((prev) => prev.filter((item) => item.uid !== uid))
                }
                onClear={() => setPasteStackItems([])}
                onClose={() => {
                  setPasteStackRecording(false);
                  setPasteStackItems([]);
                }}
              />
            )}
          </main>
        </div>
        <StatusBar
          tab={activeTab}
          visibleCount={
            activeTab === "notes"
              ? notesStore.notes.filter((n) => !n.deleted_at).length
              : activeTab === "graph"
                ? graphNodeCount
                : activeTab === "snippets"
                  ? snippetsMatchCount
                  : statusCount
          }
          selectedCount={activeTab === "notes" || !isClipListTab ? 0 : selection.size}
          collectionName={activeTab === "notes" ? null : activeCollectionName}
          pasteStackCount={pasteStackItems.length}
          pasteStackRecording={pasteStackRecording}
          onTogglePasteStack={isAdvanced ? handleTogglePasteStack : undefined}
          uiMode={uiMode}
          onUiModeChange={(next) => {
            handleUiModeChange(next);
            fire(t(next === "advanced" ? "uiMode.toast.advanced" : "uiMode.toast.compact"));
          }}
        />
        {ctx && (
          <CtxMenu
            x={ctx.x}
            y={ctx.y}
            item={ctx.item}
            itemType={ctx.itemType}
            advancedMode={isAdvanced}
            selectedCount={
              selection.has(ctx.item.id)
                ? ctx.itemType === "image"
                  ? filteredImages.filter((c) => selection.has(c.id)).length
                  : ctx.itemType === "link"
                    ? filteredLinks.filter((c) => selection.has(c.id)).length
                    : activeTab === "ocr"
                      ? filteredOcr.filter((c) => selection.has(c.id)).length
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
              customThemes={customThemes}
              onCustomThemesChange={onCustomThemesChange}
              syncFolder={syncFolder}
              onSyncFolderChange={(folder) => {
                setSyncFolder(folder);
                invoke("set_app_settings", { settings: { sync_folder: folder } }).catch(() => {});
              }}
              ambientEffects={ambientEffects}
              onAmbientEffectsChange={handleAmbientEffectsChange}
              clipboardSettings={clipboardSettings}
              onClipboardSettingsChange={handleSettingsChange}
              shortcutToggle={shortcutToggle}
              shortcutCapture={shortcutCapture}
              shortcutOcr={shortcutOcr}
              shortcutEmoji={shortcutEmoji}
              shortcutPasteStack={shortcutPasteStack}
              instantPaste={instantPaste}
              onShortcutsChange={handleShortcutsChange}
              sourceApps={sourceApps}
              uiMode={uiMode}
              onUiModeChange={(next) => {
                handleUiModeChange(next);
                fire(t(next === "advanced" ? "uiMode.toast.advanced" : "uiMode.toast.compact"));
              }}
              disabledTabs={disabledTabs}
              onDisabledTabsChange={handleDisabledTabsChange}
              privacyPeek={privacyPeek}
              onPrivacyPeekChange={handlePrivacyPeekChange}
              encryptAtRest={encryptAtRest}
              onEncryptAtRestChange={handleEncryptAtRestChange}
              captureKeepVisible={captureKeepVisible}
              onCaptureKeepVisibleChange={handleCaptureKeepVisibleChange}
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
            notes={notesStore.notes.filter((n) => !n.deleted_at)}
            titleOverride={
              notePickerClip.mode === "link" ? t("notePicker.linkTitle") : undefined
            }
            onPick={(id) => {
              const target = notePickerClip;
              setNotePickerClip(null);
              if (target.mode === "link") {
                linkClipsOnlyToNote(id, target.items);
              } else {
                appendClipsToNote(id, target.items, target.type, {
                  skipLink: target.skipLink,
                });
              }
            }}
            onPickDaily={
              isAdvanced
                ? () => {
                    const target = notePickerClip;
                    setNotePickerClip(null);
                    if (target.mode === "link") {
                      const dateStr = new Date().toLocaleDateString(
                        lang === "fr" ? "fr-FR" : "en-US",
                      );
                      notesStore
                        .openDailyNote({
                          title: t("notes.daily.titleFormat", { date: dateStr }),
                        })
                        .then((daily) => linkClipsOnlyToNote(daily.id, target.items))
                        .catch(console.error);
                    } else {
                      appendClipsToDailyNote(target.items, target.type, {
                        skipLink: target.skipLink,
                      });
                    }
                  }
                : undefined
            }
            onCreate={
              notePickerClip.mode === "link"
                ? undefined
                : () => {
                    const target = notePickerClip;
                    setNotePickerClip(null);
                    createNoteAndAppend(target.items, target.type, {
                      skipLink: target.skipLink,
                    });
                  }
            }
          />
        )}
        {linkSourceNoteId && (
          <NotePickerModal
            onClose={() => setLinkSourceNoteId(null)}
            titleOverride={t("graph.ctx.linkNote")}
            notes={notesStore.notes.filter((n) => !n.deleted_at && n.id !== linkSourceNoteId)}
            onPick={(targetId) => {
              const srcId = linkSourceNoteId;
              setLinkSourceNoteId(null);
              const srcNote = notesStore.notes.find((n) => n.id === srcId);
              const tgtNote = notesStore.notes.find((n) => n.id === targetId);
              if (!srcNote || !tgtNote) return;
              const tgtTitle = tgtNote.title || t("notes.untitled");
              const nextBody = appendWikiLinkToNoteBody(srcNote.body, tgtNote.id, tgtTitle);
              notesStore
                .updateNote(srcNote.id, { body: nextBody })
                .then(() => fire(t("notes.links.linkedSuccess", { title: tgtTitle })))
                .catch(console.error);
            }}
          />
        )}
        {quickJumpOpen && (
          <Suspense fallback={null}>
            <QuickJumpModal
              notes={notesStore.notes}
              textClips={textClips}
              imageClips={imageClips}
              snippets={isAdvanced ? snippets : []}
              advancedMode={isAdvanced}
              privacyBlur={privacyBlur}
              privacyPeek={privacyPeek}
              onClose={() => setQuickJumpOpen(false)}
              onOpenNote={(noteId, asSticky) => {
                if (asSticky) {
                  notesStore.openStickyNote(noteId).catch(console.error);
                } else {
                  setActiveTab("notes");
                  setPendingOpenNoteId(noteId);
                }
              }}
              onActivateClip={(clip) => {
                const itemType: ItemType = isImageClip(clip)
                  ? "image"
                  : isLinkText(clip.text)
                    ? "link"
                    : "text";
                handleDoubleClick(clip.id, itemType);
              }}
              onActivateSnippet={(sn) => {
                invoke<string>("read_clipboard_text")
                  .catch(() => "")
                  .then((cb) => {
                    const resolved = resolveSnippetTemplate(sn.body, {
                      lang,
                      clipboard: cb || "",
                    });
                    return copyTextSilently(resolved);
                  })
                  .then(() => {
                    triggerCopyToFlask(null, "text");
                    fire(t("snippets.copied"));
                  })
                  .catch(() => fire(t("toast.copy.failed")));
              }}
              onOpenDailyNote={isAdvanced ? handleOpenDailyNote : undefined}
              onNewNote={() => {
                notesStore
                  .createNote({ title: t("notes.untitled"), format: "richtext" })
                  .then((n) => {
                    setActiveTab("notes");
                    setPendingOpenNoteId(n.id);
                  })
                  .catch(() => fire(t("notes.create.failed")));
              }}
              onOpenGraph={
                isAdvanced && !effectiveDisabledTabs.includes("graph")
                  ? () => setActiveTab("graph")
                  : undefined
              }
              onStartOcr={handleOcrCapture}
              onTogglePrivacy={handleTogglePrivacyBlur}
              onOpenSettings={() => setSettOpen(true)}
            />
          </Suspense>
        )}
        {qrModalText !== null && (
          <Suspense fallback={null}>
            <QrCodeModal
              initialText={qrModalText}
              onClose={() => setQrModalText(null)}
              fire={fire}
            />
          </Suspense>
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
        {countdown && (
          <CaptureCountdownOverlay countdown={countdown} onCancel={cancelCountdown} />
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
