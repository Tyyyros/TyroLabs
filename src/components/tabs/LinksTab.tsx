import { useState } from "react";
import type { TextClip, ItemType, Theme } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { getLinkInfo, type LinkInfo } from "../../lib/clips";
import { Ic } from "../icons";
import { useDraggable } from "@dnd-kit/core";

interface CtxArgs {
  e: React.MouseEvent;
  item: TextClip;
  itemType: ItemType;
}

interface Props {
  links: TextClip[];
  onCtx: (a: CtxArgs) => void;
  onDoubleClick: (id: number, type: ItemType, origin?: { x: number; y: number }) => void;
  selection: Set<number>;
  onSelect: (id: number, e: React.MouseEvent, list: TextClip[]) => void;
}

export function LinksTab({ links, onCtx, onDoubleClick, selection, onSelect }: Props) {
  const theme = useTheme();
  const { t } = useI18n();

  if (!links.length) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          color: C.t3,
        }}
      >
        <Ic.Link width={32} height={32} style={{ opacity: 0.25 }} />
        <span style={{ fontSize: 14 }}>{t("empty.no_links")}</span>
        <span style={{ fontSize: 11, fontFamily: theme.fontMono }}>
          {t("empty.copy_link_or_path")}
        </span>
      </div>
    );
  }

  return (
    <div style={{ flex: 1, overflowY: "auto" }}>
      {links.map((clip, i) => {
        const info = getLinkInfo(clip.text);
        return (
          <LinkRow
            key={clip.id}
            clip={clip}
            info={info}
            onCtx={onCtx}
            onDoubleClick={onDoubleClick}
            selected={selection.has(clip.id)}
            onSelect={(id, e) => onSelect(id, e, links)}
            theme={theme}
            index={i}
          />
        );
      })}
    </div>
  );
}



function LinkRow({
  clip,
  info,
  onCtx,
  onDoubleClick,
  selected,
  onSelect,
  theme,
  index,
}: {
  clip: TextClip;
  info: LinkInfo;
  onCtx: (a: CtxArgs) => void;
  onDoubleClick: (id: number, type: ItemType, origin?: { x: number; y: number }) => void;
  selected: boolean;
  onSelect: (id: number, e: React.MouseEvent) => void;
  theme: Theme;
  index: number;
}) {
  const [hov, setHov] = useState(false);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: clip.id.toString(),
    data: { clipId: clip.id, type: "link" },
  });

  const background = (() => {
    if (selected && clip.pinned) return hexToRgba(theme.accent, 0.22);
    if (selected) return hexToRgba(theme.accent, 0.18);
    if (clip.pinned) return hexToRgba(theme.accent, 0.04);
    if (hov) return C.rowHov;
    return index % 2 === 0 ? "rgba(128,128,128,0.025)" : "transparent";
  })();

  const style = {
    // Grille stable : icône type | contenu principal | date+heure
    height: 38,
    display: "grid",
    gridTemplateColumns: "52px 1fr auto 72px",
    alignItems: "center",
    padding: "0 10px 0 8px",
    columnGap: 6,
    background,
    borderBottom: `1px solid ${C.borderDim}`,
    borderLeft: clip.pinned ? `3px solid ${theme.accent}` : "3px solid transparent",
    cursor: isDragging ? "grabbing" : "pointer",
    transition: "background 0.1s ease, opacity 0.12s ease",
    userSelect: "none" as const,
    opacity: isDragging ? 0.32 : 1,
    position: "relative" as const,
  };

  return (
    <div
      ref={setNodeRef}
      data-keep-selection
      data-clip-id={clip.id}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        onCtx({ e, item: clip, itemType: "link" });
      }}
      onClick={(e) => onSelect(clip.id, e)}
      onDoubleClick={(e) => onDoubleClick(clip.id, "link", { x: e.clientX, y: e.clientY })}
      // L'URL complète est accessible en tooltip sur toute la ligne
      title={clip.text}
      style={style}
      {...attributes}
      {...listeners}
    >
      {/* Col 0 — Badge de type de lien */}
      <div style={{ display: "flex", alignItems: "center" }}>
        <KindBadge info={info} accent={theme.accent} />
      </div>

      {/* Col 1 — contenu principal : label (hostname/nom, incluant le pin) + sub-line (path/domaine) */}
      <div style={{ minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center" }}>
        <div
          style={{
            fontSize: 12.5,
            color: C.t1,
            display: "flex",
            alignItems: "center",
            gap: 4,
            lineHeight: "17px",
            minWidth: 0,
          }}
        >
          {clip.pinned && (
            <Ic.PinFill
              width={10}
              height={10}
              style={{ color: theme.accent, opacity: 0.85, flexShrink: 0 }}
            />
          )}
          <span
            style={{
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {info.label}
          </span>
        </div>
        {info.sub && (
          <div
            style={{
              fontSize: 10,
              color: C.t2,
              fontFamily: theme.fontMono,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              height: 14,
              lineHeight: "14px",
            }}
          >
            {info.sub}
          </div>
        )}
      </div>

      {/* Col 3 — source app */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end" }}>
        {clip.source_app && (
          <span
            title={clip.source_app}
            style={{
              fontSize: 9,
              fontFamily: theme.fontMono,
              color: C.t3,
              background: C.surface2,
              border: `1px solid ${C.borderDim}`,
              borderRadius: 4,
              padding: "1px 5px",
              maxWidth: 76,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {clip.source_app}
          </span>
        )}
      </div>

      {/* Col 4 — date + heure (tabular nums, aligné à droite) */}
      <span
        style={{
          fontFamily: theme.fontMono,
          fontSize: 9.5,
          color: C.t3,
          flexShrink: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-end",
          lineHeight: 1.35,
          gap: 1,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <span>{clip.date}</span>
        <span>{clip.time}</span>
      </span>
    </div>
  );
}

// ── Couleur sémantique par kind ───────────────────────────────────────────────

function toneFor(info: LinkInfo, accent: string) {
  if (info.kind === "filePath") return C.amber;
  if (info.kind === "email" || info.kind === "mailto") return C.green;
  if (info.kind === "ip") return C.purple;
  if (info.kind === "other") return C.t3;
  return accent; // url / domain
}

// ── Badge type (colonne fixe) ─────────────────────────────────────────────────

function KindBadge({ info, accent }: { info: LinkInfo; accent: string }) {
  const tone = toneFor(info, accent);
  return (
    <span
      style={{
        height: 15,
        display: "inline-flex",
        alignItems: "center",
        padding: "0 5px",
        borderRadius: 4,
        border: `1px solid ${hexToRgba(tone === C.t3 ? "#71717A" : tone, 0.34)}`,
        background: hexToRgba(tone === C.t3 ? "#71717A" : tone, 0.1),
        color: tone,
        fontSize: 8.5,
        lineHeight: "15px",
        fontWeight: 700,
        fontFamily: "var(--font-mono)",
        whiteSpace: "nowrap",
        letterSpacing: "0.03em",
      }}
      title={info.badge}
    >
      {info.badge}
    </span>
  );
}

