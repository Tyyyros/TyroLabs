import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type { AppSettings, Collection, Note, NotePatch, Snippet, Theme } from "../../types";
import { resolveTheme, THEMES } from "../../themes";
import { ThemeProvider, useTheme } from "../../lib/theme";
import { I18nProvider, useI18n } from "../../lib/i18n";
import type { Lang } from "../../lib/strings";
import { C, hexToRgba } from "../../lib/colors";
import { buildKnowledgeIndex } from "../../lib/knowledge-graph";
import {
  printNoteAsPdf,
  tipTapToMarkdown,
  tipTapToStandaloneHtml,
} from "../../lib/notes-conversion";
import { notePlainText } from "../../hooks/useNotesViews";
import { useToast } from "../../hooks/useToast";
import { Ic } from "../icons";
import { WinBtn } from "../layout/WinBtn";
import { AmbientBackground } from "../layout/AmbientBackground";
import { Toast } from "../ui/Toast";
import { NoteEditor } from "../tools/notes/NoteEditor";

const win = getCurrentWindow();

const STICKY_TINTS = [
  { id: "default", color: null },
  { id: "amber", color: "#f59e0b" },
  { id: "emerald", color: "#10b981" },
  { id: "rose", color: "#f43f5e" },
  { id: "sky", color: "#38bdf8" },
];

export function StickyNoteWindowRoot() {
  const [boot, setBoot] = useState<{
    lang: Lang;
    theme: Theme;
    ambientEffects: boolean;
    snippets: Snippet[];
  } | null>(null);

  useEffect(() => {
    invoke<AppSettings>("get_app_settings")
      .then((s) => {
        const lang: Lang = s.language === "en" ? "en" : "fr";
        setBoot({
          lang,
          theme: resolveTheme(s.theme ?? "command", s.custom_themes ?? []),
          ambientEffects: s.ambient_effects ?? true,
          snippets: s.snippets ?? [],
        });
      })
      .catch(() =>
        setBoot({
          lang: "fr",
          theme: THEMES.command,
          ambientEffects: true,
          snippets: [],
        }),
      );
  }, []);

  if (!boot) return null;

  return (
    <I18nProvider initialLang={boot.lang}>
      <ThemeProvider theme={boot.theme}>
        <StickyNoteWorkspace
          ambientEffects={boot.ambientEffects}
          snippets={boot.snippets}
        />
      </ThemeProvider>
    </I18nProvider>
  );
}

function StickyNoteWorkspace({
  ambientEffects,
  snippets,
}: {
  ambientEffects: boolean;
  snippets: Snippet[];
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const { toast, fire } = useToast();

  const initialNoteId =
    new URLSearchParams(window.location.search).get("noteId") ||
    (win.label.startsWith("sticky-") ? win.label.slice("sticky-".length) : "");
  const [activeNoteId, setActiveNoteId] = useState(initialNoteId);
  const [notes, setNotes] = useState<Note[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [pinnedTop, setPinnedTop] = useState(true);
  const [tint, setTint] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      invoke<Note[]>("get_notes").catch(() => []),
      invoke<Collection[]>("get_note_collections").catch(() => []),
    ]).then(([loadedNotes, loadedCollections]) => {
      if (!alive) return;
      setNotes(loadedNotes);
      setCollections(loadedCollections);
    });

    const unlisteners: Array<() => void> = [];
    listen<Note>("notes://changed", (e) => {
      if (!alive) return;
      setNotes((prev) => {
        const exists = prev.some((n) => n.id === e.payload.id);
        return exists
          ? prev.map((n) => (n.id === e.payload.id ? e.payload : n))
          : [e.payload, ...prev];
      });
    }).then((fn) => {
      if (alive) unlisteners.push(fn);
      else fn();
    });

    listen<string>("notes://deleted", (e) => {
      if (!alive) return;
      setNotes((prev) => prev.filter((n) => n.id !== e.payload));
      if (e.payload === activeNoteId) {
        void win.close();
      }
    }).then((fn) => {
      if (alive) unlisteners.push(fn);
      else fn();
    });

    return () => {
      alive = false;
      unlisteners.forEach((fn) => fn());
    };
  }, [activeNoteId]);

  const note = useMemo(
    () => notes.find((n) => n.id === activeNoteId && !n.deleted_at) ?? null,
    [notes, activeNoteId],
  );

  const activeNoteChoices = useMemo(
    () =>
      notes
        .filter((n) => !n.deleted_at)
        .map((n) => ({ id: n.id, title: n.title || t("notes.untitled") })),
    [notes, t],
  );

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const n of notes) {
      if (n.deleted_at) continue;
      for (const tag of n.tags) set.add(tag);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [notes]);

  const knowledgeIndex = useMemo(() => buildKnowledgeIndex(notes), [notes]);

  const handleUpdateNote = useCallback(
    async (patch: NotePatch) => {
      if (!note) return;
      try {
        const updated = await invoke<Note>("update_note", { id: note.id, patch });
        setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      } catch (e) {
        console.error("[sticky update_note] failed:", e);
      }
    },
    [note],
  );

  const handleDelete = useCallback(async () => {
    if (!note) return;
    try {
      await invoke("delete_note", { id: note.id });
      void win.close();
    } catch (e) {
      console.error("[sticky delete_note] failed:", e);
      fire(t("toast.delete.failed"));
    }
  }, [note, fire, t]);

  const handleExportMd = useCallback(async () => {
    if (!note) return;
    try {
      const defaultName = (note.title || "note").replace(/[\\/:*?"<>|]/g, "_") + ".md";
      const content = note.format === "richtext" ? tipTapToMarkdown(note.body) : note.body;
      const saved = await invoke<boolean>("export_note_to_markdown_file", {
        defaultFilename: defaultName,
        markdownContent: content,
      });
      if (saved) fire(t("notes.exported"));
    } catch (e) {
      console.error("[sticky export_md] failed:", e);
      fire(t("notes.export.failed"));
    }
  }, [note, fire, t]);

  const handleExportHtml = useCallback(async () => {
    if (!note) return;
    try {
      const defaultName = (note.title || "note").replace(/[\\/:*?"<>|]/g, "_") + ".html";
      const html = tipTapToStandaloneHtml(note.title || t("notes.untitled"), note.body);
      const saved = await invoke<boolean>("export_note_to_html_file", {
        defaultFilename: defaultName,
        htmlContent: html,
      });
      if (saved) fire(t("notes.exported"));
    } catch (e) {
      console.error("[sticky export_html] failed:", e);
      fire(t("notes.export.failed"));
    }
  }, [note, fire, t]);

  const handlePrintPdf = useCallback(() => {
    if (!note) return;
    printNoteAsPdf(note.title || t("notes.untitled"), note.body);
  }, [note, t]);

  const handleRestoreRevision = useCallback(
    async (savedAt: number) => {
      if (!note) return;
      try {
        const updated = await invoke<Note>("restore_note_revision", {
          id: note.id,
          savedAt,
        });
        setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        fire(t("notes.history.restored"));
      } catch (e) {
        console.error("[sticky restore_revision] failed:", e);
      }
    },
    [note, fire, t],
  );

  const handleOpenStickyById = useCallback((targetId: string) => {
    invoke("open_sticky_note", { noteId: targetId }).catch(console.error);
  }, []);

  const wordCount = useMemo(() => {
    if (!note) return 0;
    const plain = notePlainText(note.body).trim();
    if (!plain) return 0;
    return plain.split(/\s+/).length;
  }, [note]);

  const accent = tint ?? theme.accent;

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        background: C.bg,
        border: `1.5px solid ${hexToRgba(accent, 0.55)}`,
        boxSizing: "border-box",
        color: C.t1,
        fontFamily: theme.fontUI,
        overflow: "hidden",
        position: "relative",
      }}
    >
      <AmbientBackground enabled={ambientEffects} />

      {/* TitleBar native style TyroLabs (toujours déplaçable) */}
      <div
        data-tauri-drag-region
        style={{
          height: 36,
          background: tint ? hexToRgba(tint, theme.light ? 0.14 : 0.18) : C.surface1,
          borderBottom: `1px solid ${hexToRgba(accent, 0.28)}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "0 0 0 10px",
          flexShrink: 0,
          userSelect: "none",
          position: "relative",
          zIndex: 2,
        }}
      >
        {/* Identité TyroLabs + titre */}
        <div
          data-tauri-drag-region
          style={{
            display: "flex",
            alignItems: "center",
            gap: 7,
            minWidth: 0,
            flex: 1,
            pointerEvents: "none",
          }}
        >
          <span
            style={{
              width: 20,
              height: 20,
              borderRadius: 6,
              background: hexToRgba(accent, 0.18),
              border: `1px solid ${hexToRgba(accent, 0.35)}`,
              color: accent,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Ic.Note width={11} height={11} strokeWidth={2.2} />
          </span>
          <span
            style={{
              fontSize: 10,
              fontFamily: theme.fontMono,
              fontWeight: 700,
              letterSpacing: "0.08em",
              color: accent,
              flexShrink: 0,
            }}
          >
            TYROLABS
          </span>
          <span style={{ color: C.t3, opacity: 0.5, fontSize: 11 }}>·</span>
          <span
            style={{
              fontSize: 11.5,
              fontWeight: 600,
              color: C.t1,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              minWidth: 0,
            }}
          >
            {note?.title?.trim() || t("notes.untitled")}
          </span>
        </div>

        {/* Teintes + Pin premier plan + contrôles fenêtre Windows */}
        <div
          style={{
            display: "flex",
            alignItems: "stretch",
            alignSelf: "stretch",
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "0 6px" }}>
            <div
              title={t("notes.sticky.tint")}
              style={{ display: "flex", alignItems: "center", gap: 3, marginRight: 2 }}
            >
              {STICKY_TINTS.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  onClick={() => setTint(sw.color)}
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: "50%",
                    padding: 0,
                    border: tint === sw.color ? `2px solid ${C.t1}` : `1px solid ${C.border}`,
                    background: sw.color ?? theme.accent,
                    cursor: "pointer",
                  }}
                />
              ))}
            </div>

            <WinBtn
              active={pinnedTop}
              title={pinnedTop ? t("notes.sticky.pinnedTop") : t("titlebar.pin")}
              onClick={() => {
                const next = !pinnedTop;
                setPinnedTop(next);
                void win.setAlwaysOnTop(next);
              }}
            >
              {pinnedTop ? (
                <Ic.PinFill width={14} height={14} />
              ) : (
                <Ic.Pin width={14} height={14} strokeWidth={theme.iconStroke} />
              )}
            </WinBtn>
            <div style={{ width: 1, height: 16, background: C.border, margin: "0 2px" }} />
          </div>

          <WinBtn isWinCtrl onClick={() => void win.minimize()} title={t("titlebar.minimize")}>
            <Ic.Min width={14} height={14} strokeWidth={2.2} />
          </WinBtn>
          <WinBtn
            isWinCtrl
            onClick={() => void win.toggleMaximize()}
            title={t("titlebar.maximize")}
          >
            <Ic.Max width={12} height={12} strokeWidth={2.2} />
          </WinBtn>
          <WinBtn isWinCtrl danger onClick={() => void win.close()} title={t("titlebar.close")}>
            <Ic.X width={14} height={14} strokeWidth={2.2} />
          </WinBtn>
        </div>
      </div>

      {/* Corps éditeur complet TyroLabs (toutes les options disponibles) */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          position: "relative",
          zIndex: 1,
          background: tint ? hexToRgba(tint, theme.light ? 0.035 : 0.04) : "transparent",
        }}
      >
        {note ? (
          <NoteEditor
            note={note}
            allNotes={activeNoteChoices}
            noteLookup={knowledgeIndex.noteById}
            getNoteStats={knowledgeIndex.getNoteStats}
            snippets={snippets}
            collections={collections}
            allTags={allTags}
            onOpenNote={(targetId) => setActiveNoteId(targetId)}
            onOpenStickyById={handleOpenStickyById}
            onChange={(patch) => void handleUpdateNote(patch)}
            onDelete={() => void handleDelete()}
            onExport={() => void handleExportMd()}
            onExportHtml={() => void handleExportHtml()}
            onPrintPdf={handlePrintPdf}
            onRestoreRevision={(savedAt) => void handleRestoreRevision(savedAt)}
            onTogglePin={() => void handleUpdateNote({ pinned: !note.pinned })}
          />
        ) : (
          <div
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 12,
              color: C.t3,
            }}
          >
            {t("common.loading")}
          </div>
        )}
      </div>

      {/* Micro-barre de statut TyroLabs */}
      <div
        style={{
          height: 22,
          padding: "0 10px",
          background: C.surface1,
          borderTop: `1px solid ${C.borderDim}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          fontSize: 10,
          fontFamily: theme.fontMono,
          color: C.t3,
          flexShrink: 0,
          position: "relative",
          zIndex: 2,
        }}
      >
        <span>
          {wordCount} {t(wordCount > 1 ? "notes.sticky.words" : "notes.sticky.word")}
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          {pinnedTop && (
            <span style={{ color: accent, fontWeight: 600 }}>{t("notes.sticky.alwaysOnTop")}</span>
          )}
          {note && (
            <span>
              {note.date} {note.time}
            </span>
          )}
        </span>
      </div>

      {toast && <Toast msg={toast} />}
    </div>
  );
}
