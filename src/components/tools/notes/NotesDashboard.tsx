import { useEffect, useMemo, useRef, useState } from "react";

import type { Collection, Note, Snippet } from "../../../types";
import { BUILTIN_NOTE_TEMPLATES } from "../../../lib/note-templates";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import { C, hexToRgba } from "../../../lib/colors";
import { Ic } from "../../icons";
import { NoteCard } from "./NoteCard";

interface Props {
  notes: Note[];
  collections: Collection[];
  snippets?: Snippet[];
  onOpen: (id: string) => void;
  onCreate: () => void;
  onOpenDailyNote?: () => void;
  onCreateFromTemplate?: (templateId: string) => void;
  onCreateFromSnippet?: (snippet: Snippet) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onTogglePin: (id: string) => void;
  onExport: (id: string) => void;
  emptyHint?: string;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

export function NotesDashboard({
  notes,
  collections,
  snippets = [],
  onOpen,
  onCreate,
  onOpenDailyNote,
  onCreateFromTemplate,
  onCreateFromSnippet,
  onRename,
  onDelete,
  onTogglePin,
  onExport,
  emptyHint,
  privacyBlur = false,
  privacyPeek = true,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [canSpan, setCanSpan] = useState(true);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 600;
      setCanSpan(w >= 460);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const collectionById = useMemo(() => {
    const map = new Map<string, Collection>();
    for (const c of collections) map.set(c.id, c);
    return map;
  }, [collections]);

  return (
    <div ref={containerRef} style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 14 }}>
      {notes.length === 0 ? (
        <EmptyState onCreate={onCreate} onOpenDailyNote={onOpenDailyNote} hint={emptyHint} />
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(min(200px, 100%), 1fr))",
            gridAutoRows: "176px",
            gridAutoFlow: "dense",
            gap: 12,
          }}
        >
          <NewNoteCard
            onClick={onCreate}
            onOpenDailyNote={onOpenDailyNote}
            snippets={snippets}
            onCreateFromTemplate={onCreateFromTemplate}
            onCreateFromSnippet={onCreateFromSnippet}
          />
          {notes.map((note, i) => (
            <NoteCard
              key={note.id}
              note={note}
              big={canSpan && i % 7 === 0 && i > 0}
              collection={note.collection_id ? collectionById.get(note.collection_id) : undefined}
              onOpen={() => onOpen(note.id)}
              onRename={(title) => onRename(note.id, title)}
              onDelete={() => onDelete(note.id)}
              onTogglePin={() => onTogglePin(note.id)}
              onExport={() => onExport(note.id)}
              privacyBlur={privacyBlur}
              privacyPeek={privacyPeek}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function NewNoteCard({
  onClick,
  onOpenDailyNote,
  snippets,
  onCreateFromTemplate,
  onCreateFromSnippet,
}: {
  onClick: () => void;
  onOpenDailyNote?: () => void;
  snippets: Snippet[];
  onCreateFromTemplate?: (templateId: string) => void;
  onCreateFromSnippet?: (snippet: Snippet) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const [tplOpen, setTplOpen] = useState(false);

  return (
    <div
      style={{
        position: "relative",
        background: hexToRgba(theme.accent, 0.05),
        border: `1.5px dashed ${hexToRgba(theme.accent, 0.4)}`,
        borderRadius: 10,
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        justifyContent: "space-between",
        padding: 10,
        gap: 6,
      }}
    >
      <button
        type="button"
        onClick={onClick}
        style={{
          flex: 1,
          background: "transparent",
          border: "none",
          borderRadius: 7,
          cursor: "pointer",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          color: theme.accent,
          fontFamily: theme.fontUI,
          fontSize: 12,
          fontWeight: 600,
        }}
      >
        <Ic.Plus width={20} height={20} strokeWidth={1.9} />
        <span>{t("notes.create")}</span>
      </button>

      {(onOpenDailyNote || onCreateFromTemplate) && (
        <div style={{ display: "flex", gap: 5 }}>
          {onOpenDailyNote && (
            <button
              type="button"
              onClick={onOpenDailyNote}
              style={{
                flex: 1,
                height: 26,
                padding: "0 7px",
                borderRadius: 6,
                border: `1px solid ${hexToRgba(theme.accent, 0.32)}`,
                background: hexToRgba(theme.accent, 0.1),
                color: theme.accent,
                fontSize: 10.5,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
                whiteSpace: "nowrap",
                overflow: "hidden",
              }}
            >
              <Ic.Calendar width={11} height={11} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                {t("notes.daily.button")}
              </span>
            </button>
          )}
          {onCreateFromTemplate && (
            <button
              type="button"
              onClick={() => setTplOpen((v) => !v)}
              style={{
                flex: 1,
                height: 26,
                padding: "0 7px",
                borderRadius: 6,
                border: `1px solid ${C.border}`,
                background: C.surface2,
                color: C.t2,
                fontSize: 10.5,
                fontWeight: 500,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 3,
                whiteSpace: "nowrap",
                overflow: "hidden",
              }}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                {t("notes.templates.fromTemplate")}
              </span>
            </button>
          )}
        </div>
      )}

      {tplOpen && onCreateFromTemplate && (
        <div
          onMouseLeave={() => setTplOpen(false)}
          style={{
            position: "absolute",
            left: 8,
            right: 8,
            top: "100%",
            marginTop: 4,
            zIndex: 60,
            background: C.surface3,
            border: `1px solid ${C.border}`,
            borderRadius: 9,
            boxShadow: C.shadowElevated,
            padding: 4,
            maxHeight: 240,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          {BUILTIN_NOTE_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => {
                setTplOpen(false);
                onCreateFromTemplate(tpl.id);
              }}
              style={{
                width: "100%",
                padding: "6px 8px",
                borderRadius: 6,
                border: "none",
                background: "transparent",
                color: C.t1,
                fontSize: 11.5,
                textAlign: "left",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 7,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = C.rowHov;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
              }}
            >
              <span>{tpl.icon}</span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {t(tpl.titleKey)}
              </span>
            </button>
          ))}
          {snippets.length > 0 && onCreateFromSnippet && (
            <>
              <div
                style={{
                  fontSize: 9,
                  fontFamily: theme.fontMono,
                  color: C.t3,
                  textTransform: "uppercase",
                  padding: "6px 8px 2px",
                  borderTop: `1px solid ${C.borderDim}`,
                  marginTop: 2,
                }}
              >
                {t("notes.template.mySnippets")}
              </div>
              {snippets.slice(0, 6).map((sn) => (
                <button
                  key={sn.id}
                  type="button"
                  onClick={() => {
                    setTplOpen(false);
                    onCreateFromSnippet(sn);
                  }}
                  style={{
                    width: "100%",
                    padding: "5px 8px",
                    borderRadius: 6,
                    border: "none",
                    background: "transparent",
                    color: C.t2,
                    fontSize: 11,
                    textAlign: "left",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = C.rowHov;
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "transparent";
                  }}
                >
                  <Ic.Zap width={11} height={11} style={{ color: theme.accent, flexShrink: 0 }} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {sn.title}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function EmptyState({
  onCreate,
  onOpenDailyNote,
  hint,
}: {
  onCreate: () => void;
  onOpenDailyNote?: () => void;
  hint?: string;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
    <div
      style={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 14,
        color: C.t3,
        fontFamily: theme.fontUI,
        textAlign: "center",
        padding: 16,
      }}
    >
      <Ic.Note width={40} height={40} strokeWidth={1.4} style={{ opacity: 0.35 }} />
      <div style={{ fontSize: 13.5, color: C.t2 }}>{hint ?? t("notes.empty.title")}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
        <button
          onClick={onCreate}
          style={{
            background: theme.accent,
            color: "#fff",
            border: "none",
            padding: "8px 16px",
            borderRadius: 8,
            fontSize: 12,
            fontWeight: 600,
            fontFamily: theme.fontUI,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Ic.Plus width={13} height={13} strokeWidth={2.2} />
          {t("notes.create")}
        </button>
        {onOpenDailyNote && (
          <button
            onClick={onOpenDailyNote}
            style={{
              background: hexToRgba(theme.accent, 0.12),
              color: theme.accent,
              border: `1px solid ${hexToRgba(theme.accent, 0.4)}`,
              padding: "8px 14px",
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 600,
              fontFamily: theme.fontUI,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Ic.Calendar width={13} height={13} strokeWidth={2} />
            {t("notes.daily.button")}
          </button>
        )}
      </div>
    </div>
  );
}
