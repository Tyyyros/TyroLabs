import { useEffect, useMemo, useRef, useState } from "react";

import type { Collection, Note } from "../../../types";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import { C, hexToRgba } from "../../../lib/colors";
import { Ic } from "../../icons";
import { NoteCard } from "./NoteCard";

interface Props {
  notes: Note[];
  collections: Collection[];
  onOpen: (id: string) => void;
  onCreate: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onTogglePin: (id: string) => void;
  onExport: (id: string) => void;
  emptyHint?: string;
}

export function NotesDashboard({
  notes,
  collections,
  onOpen,
  onCreate,
  onRename,
  onDelete,
  onTogglePin,
  onExport,
  emptyHint,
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
        <EmptyState onCreate={onCreate} hint={emptyHint} />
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
          <NewNoteCard onClick={onCreate} />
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
            />
          ))}
        </div>
      )}
    </div>
  );
}

function NewNoteCard({ onClick }: { onClick: () => void }) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
    <button
      onClick={onClick}
      style={{
        background: hexToRgba(theme.accent, 0.05),
        border: `1.5px dashed ${hexToRgba(theme.accent, 0.4)}`,
        borderRadius: 10,
        cursor: "pointer",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        color: theme.accent,
        fontFamily: theme.fontUI,
        fontSize: 12,
        fontWeight: 500,
        transition: "background 0.15s, border-color 0.15s",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = hexToRgba(theme.accent, 0.11);
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = hexToRgba(theme.accent, 0.05);
      }}
    >
      <Ic.Plus width={20} height={20} strokeWidth={1.8} />
      <span>{t("notes.create")}</span>
    </button>
  );
}

function EmptyState({ onCreate, hint }: { onCreate: () => void; hint?: string }) {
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
    </div>
  );
}
