import { useCallback, useEffect, useRef, useState } from "react";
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
import { EditorPanel } from "./components/overlays/EditorPanel";
import { NotePickerModal } from "./components/overlays/NotePickerModal";
import { Settings } from "./components/overlays/Settings";
import { SysDrawer } from "./components/overlays/SysDrawer";
import { ImagesTab } from "./components/tabs/ImagesTab";
import { LinksTab } from "./components/tabs/LinksTab";
import { TextTab } from "./components/tabs/TextTab";
import { TranslationTab } from "./components/tabs/TranslationTab";
import { NotesPanel } from "./components/tools/notes/NotesPanel";
import { PasswordPanel } from "./components/tools/password/PasswordPanel";
import { Toast } from "./components/ui/Toast";
import { useAppShellEvents, useCaptureShortcut, useTauriAppEvents } from "./hooks/useAppEvents";
import { useClipboardSelection } from "./hooks/useClipboardSelection";
import { useClipboardShortcuts } from "./hooks/useClipboardShortcuts";
import { useClipboardViews } from "./hooks/useClipboardViews";
import { useExternalImageDrop } from "./hooks/useExternalImageDrop";
import { useNoteAppend } from "./hooks/useNoteAppend";
import { useNotesStore } from "./hooks/useNotesStore";
import { useToast } from "./hooks/useToast";
import { hexToRgba, C } from "./lib/colors";
import { useClipboardStore } from "./lib/clipboard-store";
import { FlaskProvider, getElementCenter, useFlaskActions, type CopyOrigin } from "./lib/flask-fx";
import { ThemeProvider } from "./lib/theme";
import { useI18n } from "./lib/i18n";
import { THEMES } from "./themes";
import type { AnyClip, ClipboardSettings, ItemType, TabId, TextClip, ThemeId } from "./types";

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
  themeName,
  onThemeChange,
}: AppProps & {
  themeName: ThemeId;
  onThemeChange: (next: ThemeId) => void;
}) {
  const [activeTab, setActiveTab] = useState<TabId>("text");
  const [search, setSearch] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; item: AnyClip; itemType: ItemType } | null>(null);
  const [ambientEffects, setAmbientEffects] = useState<boolean>(initialAmbientEffects);
  const [alwaysOnTop, setAlwaysOnTop] = useState<boolean>(initialAlwaysOnTop);
  const { triggerCopyToFlask } = useFlaskActions();

  useEffect(() => setAmbientEffects(initialAmbientEffects), [initialAmbientEffects]);
  useEffect(() => setAlwaysOnTop(initialAlwaysOnTop), [initialAlwaysOnTop]);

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

  const [sysOpen, setSysOpen] = useState(false);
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
  } = store;

  const views = useClipboardViews({
    activeTab,
    activeCollectionId,
    search,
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
    if (sysOpen) {
      setSysOpen(false);
      return;
    }
    clearSelection();
  }, [clearSelection, createCollectionOpen, ctx, editingItem, notePickerClip, settOpen, sysOpen]);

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
  });

  const capturePulse = useCaptureShortcut(handleCapture);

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
      copyAndPromoteClip(id, type)
        .then((copied) => {
          if (copied) {
            triggerCopyToFlask(startPoint, type);
            fire(type === "image" ? t("toast.image_copied") : t("toast.copied"));
          }
        })
        .catch((error) => {
          console.error("[copy_clip] failed:", error);
          fire(t("toast.copy.failed"));
        });
    },
    [copyAndPromoteClip, fire, getClipOrigin, t, triggerCopyToFlask],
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

  const anyModalOpen = Boolean(settOpen || sysOpen || createCollectionOpen || notePickerClip || editingItem);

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

  const handleCtx = useCallback(
    ({ e, item, itemType }: { e: MouseEvent; item: AnyClip; itemType: ItemType }) => {
      e.preventDefault();
      if (!selection.has(item.id)) {
        selectOnly(item.id);
      }
      setCtx({ x: e.clientX, y: e.clientY, item, itemType });
    },
    [selectOnly, selection],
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
          pinned={alwaysOnTop}
          onPin={handleToggleAlwaysOnTop}
          search={search}
          onSearch={setSearch}
          onSettings={() => setSettOpen(true)}
          searchInputRef={searchInputRef}
        />
        <div style={{ flex: 1, display: "flex", minHeight: 0, minWidth: 0 }}>
          <Sidebar
            activeTab={activeTab}
            onTab={setActiveTab}
            onSystem={() => setSysOpen(true)}
            onCapture={handleCapture}
            onOcrCapture={handleOcrCapture}
            capturePulse={capturePulse}
            delayedCaptureTrigger={delayedCaptureTrigger}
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
                    />
                  )}
                  {activeTab === "images" && (
                    <ImagesTab
                      images={filteredImages}
                      onCtx={handleCtx}
                      onDoubleClick={handleDoubleClick}
                      selection={selection}
                      onSelect={handleSelect}
                    />
                  )}
                  {activeTab === "links" && (
                    <LinksTab
                      links={filteredLinks}
                      onCtx={handleCtx}
                      onDoubleClick={handleDoubleClick}
                      selection={selection}
                      onSelect={handleSelect}
                    />
                  )}
                  {activeTab === "notes" && (
                    <NotesPanel
                      store={notesStore}
                      search={search}
                      fire={fire}
                      pendingOpenNoteId={pendingOpenNoteId}
                      onPendingOpenConsumed={() => setPendingOpenNoteId(null)}
                    />
                  )}

                  {/* Gardés montés pour ne jamais perdre l'état lors des changements d'onglets */}
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      minWidth: 0,
                      display: activeTab === "password" ? "flex" : "none",
                      flexDirection: "column",
                    }}
                  >
                    <PasswordPanel fire={fire} />
                  </div>
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      minWidth: 0,
                      display: activeTab === "translation" ? "flex" : "none",
                      flexDirection: "column",
                    }}
                  >
                    <TranslationTab
                      pendingText={pendingTranslateText}
                      onPendingConsumed={() => setPendingTranslateText(null)}
                    />
                  </div>

                  <DragOverlay adjustScale={false} modifiers={[snapOverlayToCursor]}>
                    {activeDragItem && (
                      <div
                        style={{
                          height: 22,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          padding: "0 7px",
                          background: hexToRgba(theme.accent, 0.95),
                          color: "#fff",
                          border: `1px solid ${theme.accent}`,
                          borderRadius: 11,
                          fontSize: 10.5,
                          fontFamily: theme.fontMono,
                          fontWeight: 600,
                          boxShadow: "0 3px 10px rgba(0,0,0,0.32)",
                          gap: 4,
                          pointerEvents: "none",
                          animation: "dragOverlayFadeIn 100ms ease-out",
                        }}
                      >
                        {activeDragItem.type === "image" ? (
                          <Ic.Image width={10} height={10} />
                        ) : activeDragItem.type === "note" ? (
                          <Ic.Note width={10} height={10} />
                        ) : (
                          <Ic.Text width={10} height={10} />
                        )}
                        <span>
                          {activeDragItem.type === "note"
                            ? 1
                            : selection.size > 1
                              ? selection.size
                              : 1}
                        </span>
                      </div>
                    )}
                  </DragOverlay>
                </div>
                {editingItem && (
                  <EditorPanel
                    item={editingItem.item}
                    itemType={editingItem.type}
                    onClose={() => setEditingItem(null)}
                    onSave={(id, text, type, copyAfter) => {
                      updateTextClip(id, text, type, copyAfter)
                        .then(() => fire(t("toast.save.success")))
                        .catch((error) => {
                          console.error("[update_clip] failed:", error);
                          fire(t("toast.save.failed"));
                        });
                    }}
                  />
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
              ctx.itemType === "image" && selection.has(ctx.item.id)
                ? filteredImages.filter((c) => selection.has(c.id)).length
                : 1
            }
            handlers={getHandlers(ctx.item, ctx.itemType, { x: ctx.x, y: ctx.y })}
          />
        )}
        {sysOpen && <SysDrawer onClose={() => setSysOpen(false)} />}
        {settOpen && (
          <Settings
            onClose={() => setSettOpen(false)}
            themeName={themeName}
            onThemeChange={handleThemeChange}
            ambientEffects={ambientEffects}
            onAmbientEffectsChange={handleAmbientEffectsChange}
            clipboardSettings={clipboardSettings}
            onClipboardSettingsChange={handleSettingsChange}
          />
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
        <style>{`
          @keyframes dragOverlayFadeIn {
            from { opacity: 0; }
            to { opacity: 1; }
          }
        `}</style>
        {(isDraggingExternal || importingImage) && (
          <div
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 750,
              background: "rgba(0,0,0,0.48)",
              backdropFilter: "blur(8px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 24,
              pointerEvents: "none",
            }}
          >
            <div
              style={{
                width: "min(380px, 100%)",
                padding: "28px 24px",
                borderRadius: 16,
                background: C.surface3,
                border: `2px dashed ${theme.accent}`,
                boxShadow: `${C.shadowElevated}, 0 0 32px ${hexToRgba(theme.accent, 0.22)}`,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 10,
                textAlign: "center",
              }}
            >
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  background: hexToRgba(theme.accent, 0.14),
                  color: theme.accent,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ic.Image width={22} height={22} strokeWidth={1.8} />
              </div>
              <div style={{ fontSize: 14.5, fontWeight: 600, color: C.t1 }}>
                {importingImage ? t("drop.images.importing") : t("drop.images.title")}
              </div>
              <div style={{ fontSize: 11.5, color: C.t2, lineHeight: 1.45 }}>
                {t("drop.images.sub")}
              </div>
            </div>
          </div>
        )}
        {toast && <Toast msg={toast} />}
      </div>
  );
}
