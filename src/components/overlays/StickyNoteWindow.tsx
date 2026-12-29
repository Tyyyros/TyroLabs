import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type { AppSettings, Note, Theme } from "../../types";
import { resolveTheme, THEMES } from "../../themes";
import { ThemeProvider, useTheme } from "../../lib/theme";
import { I18nProvider, useI18n } from "../../lib/i18n";
import type { Lang } from "../../lib/strings";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";
import { RichTextEditor } from "../tools/notes/editor/RichTextEditor";

const win = getCurrentWindow();

const STICKY_TINTS = [
  { id: "default", color: null },
  { id: "amber", color: "#f59e0b" },
  { id: "emerald", color: "#10b981" },
  { id: "rose", color: "#f43f5e" },
  { id: "sky", color: "#38bdf8" },
];

export function StickyNoteWindowRoot() {
  const [boot, setBoot] = useState<{ lang: Lang; theme: Theme } | null>(null);

  useEffect(() => {
    invoke<AppSettings>("get_app_settings")
      .then((s) => {
        const lang: Lang = s.language === "en" ? "en" : "fr";
        setBoot({ lang, theme: resolveTheme(s.theme ?? "command", s.custom_themes ?? []) });
      })
      .catch(() => setBoot({ lang: "fr", theme: THEMES.command }));
  }, []);

  if (!boot) return null;

  return (
    <I18nProvider initialLang={boot.lang}>
      <ThemeProvider theme={boot.theme}>
        <StickyNoteWorkspace />
      </ThemeProvider>
    </I18nProvider>
  );
}

function StickyNoteWorkspace() {
  const theme = useTheme();
  const { t } = useI18n();
  const [note, setNote] = useState<Note | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pinnedTop, setPinnedTop] = useState(true);
  const [tint, setTint] = useState<string | null>(null);

  const noteId = new URLSearchParams(window.location.search).get("noteId") ?? "";
  const savedBodyRef = useRef("");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!noteId) return;
    let alive = true;
    invoke<Note[]>("get_notes")
      .then((list) => {
        if (!alive) return;
        const found = list.find((n) => n.id === noteId) ?? null;
        if (found) {
          setNote(found);
          setTitle(found.title);
          setBody(found.body);
          savedBodyRef.current = found.body;
        }
      })
      .catch(() => {});

    let unlisten: (() => void) | undefined;
    listen<Note>("notes://changed", (e) => {
      if (!alive || e.payload.id !== noteId) return;
      setNote(e.payload);
      if (e.payload.body !== savedBodyRef.current && !timerRef.current) {
        savedBodyRef.current = e.payload.body;
        setBody(e.payload.body);
      }
      setTitle(e.payload.title);
    }).then((fn) => {
      if (!alive) fn();
      else unlisten = fn;
    });

    return () => {
      alive = false;
      unlisten?.();
    };
  }, [noteId]);

  useEffect(() => {
    if (!note || body === savedBodyRef.current) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      savedBodyRef.current = body;
      invoke("update_note", { id: note.id, patch: { body } }).catch(() => {});
    }, 450);
    return () => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [body, note]);

  const accent = tint ?? theme.accent;

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        background: tint ? hexToRgba(tint, theme.light ? 0.08 : 0.1) : C.bg,
        border: `1.5px solid ${hexToRgba(accent, 0.55)}`,
        boxSizing: "border-box",
        color: C.t1,
        fontFamily: theme.fontUI,
        overflow: "hidden",
      }}
    >
      {/* Barre supérieure déplaçable */}
      <div
        data-tauri-drag-region
        style={{
          height: 36,
          background: tint ? hexToRgba(tint, theme.light ? 0.16 : 0.22) : C.surface1,
          borderBottom: `1px solid ${hexToRgba(accent, 0.3)}`,
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "0 8px",
          flexShrink: 0,
        }}
      >
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            if (note && title.trim() !== note.title) {
              invoke("update_note", { id: note.id, patch: { title: title.trim() } }).catch(() => {});
            }
          }}
          placeholder={t("notes.editor.title.placeholder")}
          style={{
            flex: 1,
            minWidth: 0,
            background: "transparent",
            border: "none",
            outline: "none",
            color: C.t1,
            fontSize: 12.5,
            fontWeight: 700,
            fontFamily: theme.fontUI,
          }}
        />

        <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
          {STICKY_TINTS.map((sw) => (
            <button
              key={sw.id}
              type="button"
              onClick={() => setTint(sw.color)}
              style={{
                width: 11,
                height: 11,
                borderRadius: "50%",
                padding: 0,
                border: tint === sw.color ? `2px solid ${C.t1}` : `1px solid ${C.border}`,
                background: sw.color ?? theme.accent,
                cursor: "pointer",
              }}
            />
          ))}
        </div>

        <button
          type="button"
          title={t("titlebar.pin")}
          onClick={() => {
            const next = !pinnedTop;
            setPinnedTop(next);
            void win.setAlwaysOnTop(next);
          }}
          style={{
            width: 22,
            height: 22,
            borderRadius: 5,
            border: "none",
            background: pinnedTop ? hexToRgba(accent, 0.2) : "transparent",
            color: pinnedTop ? accent : C.t3,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {pinnedTop ? <Ic.PinFill width={11} height={11} /> : <Ic.Pin width={11} height={11} />}
        </button>

        <button
          type="button"
          title={t("common.close")}
          onClick={() => void win.close()}
          style={{
            width: 22,
            height: 22,
            borderRadius: 5,
            border: "none",
            background: "transparent",
            color: C.t2,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ic.X width={13} height={13} strokeWidth={2.2} />
        </button>
      </div>

      {/* Corps éditeur */}
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: C.bg }}>
        {note ? (
          <RichTextEditor key={note.id} value={body} onChange={setBody} compact />
        ) : (
          <div style={{ padding: 16, fontSize: 12, color: C.t3 }}>{t("common.loading")}</div>
        )}
      </div>
    </div>
  );
}
