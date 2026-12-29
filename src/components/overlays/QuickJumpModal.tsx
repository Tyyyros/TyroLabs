import { useEffect, useMemo, useRef, useState } from "react";

import type { AnyClip, ImageClip, Note, Snippet, TextClip } from "../../types";
import { isImageClip } from "../../types";
import { noteExcerpt } from "../../hooks/useNotesViews";
import { fuzzyContains, normalizeSearchText } from "../../lib/search-query";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";

interface Props {
  notes: Note[];
  textClips: TextClip[];
  imageClips: ImageClip[];
  snippets: Snippet[];
  advancedMode?: boolean;
  privacyBlur: boolean;
  privacyPeek: boolean;
  onClose: () => void;
  onOpenNote: (noteId: string, asSticky?: boolean) => void;
  onActivateClip: (clip: AnyClip) => void;
  onActivateSnippet: (snippet: Snippet) => void;
  onOpenDailyNote?: () => void;
  onNewNote: () => void;
  onOpenGraph?: () => void;
  onStartOcr: () => void;
  onTogglePrivacy: () => void;
  onOpenSettings: () => void;
}

type JumpItem =
  | { kind: "note"; id: string; note: Note; title: string; subtitle: string; group: "notes" }
  | { kind: "clip"; id: string; clip: AnyClip; title: string; subtitle: string; group: "clips" }
  | { kind: "snippet"; id: string; snippet: Snippet; title: string; subtitle: string; group: "snippets" }
  | { kind: "action"; id: string; title: string; subtitle: string; icon: React.ReactNode; run: () => void; group: "actions" };

export function QuickJumpModal({
  notes,
  textClips,
  imageClips,
  snippets,
  advancedMode = true,
  privacyBlur,
  privacyPeek,
  onClose,
  onOpenNote,
  onActivateClip,
  onActivateSnippet,
  onOpenDailyNote,
  onNewNote,
  onOpenGraph,
  onStartOcr,
  onTogglePrivacy,
  onOpenSettings,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo<JumpItem[]>(() => {
    const q = normalizeSearchText(query.trim());
    const matches = (haystack: string) =>
      !q || fuzzyContains(normalizeSearchText(haystack), q);

    const out: JumpItem[] = [];

    // 1. Notes actives
    const activeNotes = notes
      .filter((n) => !n.deleted_at)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at - a.updated_at);
    let addedNotes = 0;
    for (const note of activeNotes) {
      const title = note.title?.trim() || t("notes.untitled");
      const excerpt = noteExcerpt(note, 90);
      if (!matches(`${title} ${note.tags.join(" ")} ${excerpt}`)) continue;
      out.push({
        kind: "note",
        id: `note:${note.id}`,
        note,
        title,
        subtitle: note.tags.length ? note.tags.map((x) => `#${x}`).join(" ") : excerpt,
        group: "notes",
      });
      if (++addedNotes >= (q ? 8 : 5)) break;
    }

    // 2. Éléments récents & épinglés (Texte, Liens, OCR, Images)
    const allClips: AnyClip[] = [...textClips, ...imageClips].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.id - a.id,
    );
    let addedClips = 0;
    for (const clip of allClips) {
      const title = isImageClip(clip)
        ? clip.text.trim() || clip.dims || "Image"
        : clip.text.replace(/\s+/g, " ").trim().slice(0, 72) || "—";
      if (!matches(`${title} ${clip.source_app ?? ""}`)) continue;
      out.push({
        kind: "clip",
        id: `clip:${clip.id}`,
        clip,
        title,
        subtitle: `${clip.source_app ? clip.source_app + " · " : ""}${clip.date} ${clip.time}`,
        group: "clips",
      });
      if (++addedClips >= (q ? 7 : 4)) break;
    }

    // 3. Modèles de texte (Mode Avancé uniquement)
    if (advancedMode) {
      let addedSnips = 0;
      for (const sn of snippets) {
        if (!matches(`${sn.title} ${sn.keyword} ${sn.body}`)) continue;
        out.push({
          kind: "snippet",
          id: `snip:${sn.id}`,
          snippet: sn,
          title: sn.title,
          subtitle: sn.keyword || sn.body.replace(/\s+/g, " ").slice(0, 56),
          group: "snippets",
        });
        if (++addedSnips >= (q ? 5 : 3)) break;
      }
    }

    // 4. Actions rapides
    const actions: Array<{ id: string; title: string; subtitle: string; icon: React.ReactNode; run: () => void }> = [
      ...(onOpenDailyNote
        ? [
            {
              id: "act:daily",
              title: t("quickjump.action.dailyNote"),
              subtitle: "Ctrl+J",
              icon: <Ic.Calendar width={14} height={14} />,
              run: onOpenDailyNote,
            },
          ]
        : []),
      {
        id: "act:newNote",
        title: t("quickjump.action.newNote"),
        subtitle: t("nav.notes"),
        icon: <Ic.Plus width={14} height={14} />,
        run: onNewNote,
      },
      ...(onOpenGraph
        ? [
            {
              id: "act:graph",
              title: t("quickjump.action.openGraph"),
              subtitle: t("nav.graph"),
              icon: <Ic.Graph width={14} height={14} />,
              run: onOpenGraph,
            },
          ]
        : []),
      {
        id: "act:ocr",
        title: t("quickjump.action.captureOcr"),
        subtitle: t("nav.capture.ocr"),
        icon: <Ic.ScanText width={14} height={14} />,
        run: onStartOcr,
      },
      {
        id: "act:privacy",
        title: t("quickjump.action.togglePrivacy"),
        subtitle: t("titlebar.privacy.hide"),
        icon: <Ic.EyeOff width={14} height={14} />,
        run: onTogglePrivacy,
      },
      {
        id: "act:settings",
        title: t("quickjump.action.openSettings"),
        subtitle: t("settings.title"),
        icon: <Ic.Settings width={14} height={14} />,
        run: onOpenSettings,
      },
    ];
    for (const act of actions) {
      if (!matches(`${act.title} ${act.subtitle}`)) continue;
      out.push({ kind: "action", ...act, group: "actions" });
    }

    return out;
  }, [
    advancedMode,
    imageClips,
    notes,
    onNewNote,
    onOpenDailyNote,
    onOpenGraph,
    onOpenSettings,
    onStartOcr,
    onTogglePrivacy,
    query,
    snippets,
    t,
    textClips,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const execute = (item: JumpItem, shiftKey = false) => {
    onClose();
    if (item.kind === "note") {
      onOpenNote(item.note.id, shiftKey);
    } else if (item.kind === "clip") {
      onActivateClip(item.clip);
    } else if (item.kind === "snippet") {
      onActivateSnippet(item.snippet);
    } else {
      item.run();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === "Enter" && items[activeIndex]) {
      e.preventDefault();
      execute(items[activeIndex], e.shiftKey);
    }
  };

  const groupLabels: Record<JumpItem["group"], string> = {
    notes: t("quickjump.group.notes"),
    clips: t("quickjump.group.clips"),
    snippets: t("quickjump.group.snippets"),
    actions: t("quickjump.group.actions"),
  };

  let lastGroup: JumpItem["group"] | null = null;

  return (
    <div
      onClick={onClose}
      onKeyDown={handleKeyDown}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 580,
        background: "rgba(0,0,0,0.52)",
        backdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "10vh 14px 14px",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(520px, 100%)",
          maxHeight: "74vh",
          background: C.surface3,
          border: `1px solid ${C.border}`,
          borderRadius: 13,
          boxShadow: C.shadowElevated,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          fontFamily: theme.fontUI,
          color: C.t1,
        }}
      >
        {/* Search bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 9,
            padding: "11px 13px",
            borderBottom: `1px solid ${C.border}`,
            background: C.surface1,
          }}
        >
          <Ic.Compass width={16} height={16} style={{ color: theme.accent, flexShrink: 0 }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("quickjump.placeholder")}
            style={{
              flex: 1,
              minWidth: 0,
              background: "transparent",
              border: "none",
              outline: "none",
              color: C.t1,
              fontSize: 13.5,
              fontFamily: theme.fontUI,
            }}
          />
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "transparent",
              border: "none",
              color: C.t3,
              cursor: "pointer",
              padding: 3,
              display: "flex",
            }}
          >
            <Ic.X width={14} height={14} />
          </button>
        </div>

        {/* Results */}
        <div style={{ flex: 1, overflowY: "auto", padding: "6px 8px 8px" }}>
          {items.length === 0 ? (
            <div style={{ padding: "28px 12px", textAlign: "center", fontSize: 12, color: C.t3 }}>
              {t("quickjump.empty")}
            </div>
          ) : (
            items.map((item, idx) => {
              const showHeader = item.group !== lastGroup;
              lastGroup = item.group;
              const active = idx === activeIndex;
              const sensitive = item.kind !== "action";
              const isBlurred = sensitive && privacyBlur && !(privacyPeek && active);

              return (
                <div key={item.id}>
                  {showHeader && (
                    <div
                      style={{
                        fontSize: 9.5,
                        fontFamily: theme.fontMono,
                        letterSpacing: "0.07em",
                        textTransform: "uppercase",
                        color: C.t3,
                        padding: "7px 8px 3px",
                      }}
                    >
                      {groupLabels[item.group]}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={(e) => execute(item, e.shiftKey)}
                    style={{
                      width: "100%",
                      padding: "7px 9px",
                      borderRadius: 7,
                      border: "none",
                      background: active ? hexToRgba(theme.accent, 0.16) : "transparent",
                      color: active ? theme.accent : C.t1,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: 9,
                      textAlign: "left",
                    }}
                  >
                    <span style={{ display: "flex", opacity: active ? 1 : 0.72, flexShrink: 0 }}>
                      {item.kind === "note" ? (
                        <Ic.Note width={14} height={14} />
                      ) : item.kind === "clip" ? (
                        isImageClip(item.clip) ? (
                          <Ic.Image width={14} height={14} />
                        ) : item.clip.source_app?.toLowerCase() === "ocr" ? (
                          <Ic.ScanText width={14} height={14} />
                        ) : (
                          <Ic.Text width={14} height={14} />
                        )
                      ) : item.kind === "snippet" ? (
                        <Ic.Zap width={14} height={14} />
                      ) : (
                        item.icon
                      )}
                    </span>
                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                        filter: isBlurred ? "blur(6px)" : "none",
                      }}
                    >
                      <div
                        style={{
                          fontSize: 12.5,
                          fontWeight: active ? 600 : 500,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {item.title}
                      </div>
                      {item.subtitle && (
                        <div
                          style={{
                            fontSize: 10.5,
                            color: C.t3,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer hint */}
        <div
          style={{
            padding: "6px 12px",
            borderTop: `1px solid ${C.borderDim}`,
            background: C.surface1,
            fontSize: 10,
            fontFamily: theme.fontMono,
            color: C.t3,
          }}
        >
          {t("quickjump.hint")}
        </div>
      </div>
    </div>
  );
}
