import { useEffect, useState } from "react";

import type { GraphNode } from "../../../lib/knowledge-graph";
import { noteExcerpt } from "../../../hooks/useNotesViews";
import { resolveImageThumb } from "../../../lib/image-assets";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import { C } from "../../../lib/colors";
import { Ic } from "../../icons";
import { isImageClip } from "../../../types";

interface Props {
  node: GraphNode;
  neighbors: GraphNode[];
  narrow: boolean;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onCenterHere: (nodeId: string) => void;
  onOpenNote: (noteId: string) => void;
  onOpenSticky: (noteId: string) => void;
  onLinkNoteToAnother?: (noteId: string) => void;
  onCopyClip: (node: GraphNode) => void;
  onJumpToClip: (node: GraphNode) => void;
  onOpenImageEditor?: (clipId: number) => void;
  onAddClipToNote?: (node: GraphNode) => void;
  onFilterByTag?: (tag: string) => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

export function GraphPreviewDrawer({
  node,
  neighbors,
  narrow,
  onClose,
  onSelectNode,
  onCenterHere,
  onOpenNote,
  onOpenSticky,
  onLinkNoteToAnother,
  onCopyClip,
  onJumpToClip,
  onOpenImageEditor,
  onAddClipToNote,
  onFilterByTag,
  privacyBlur = false,
  privacyPeek = true,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const [hov, setHov] = useState(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const isBlurred = privacyBlur && !(privacyPeek && hov);

  useEffect(() => {
    setThumbUrl(null);
    if (!node.imageHash || privacyBlur) return;
    let cancelled = false;
    resolveImageThumb(node.imageHash)
      .then((url) => {
        if (!cancelled) setThumbUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [node.imageHash, privacyBlur]);

  const kindLabel = (() => {
    switch (node.kind) {
      case "note":
        return t("graph.node.note");
      case "tag":
        return t("graph.node.tag");
      case "collection":
        return t("graph.node.collection");
      case "clip_link":
        return t("graph.node.clipLink");
      case "clip_ocr":
        return t("graph.node.clipOcr");
      case "clip_image":
        return t("graph.node.clipImage");
      default:
        return t("graph.node.clipText");
    }
  })();

  return (
    <aside
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        width: narrow ? "100%" : 268,
        height: narrow ? "42%" : "100%",
        flexShrink: 0,
        borderLeft: narrow ? "none" : `1px solid ${C.border}`,
        borderTop: narrow ? `1px solid ${C.border}` : "none",
        background: C.surface1,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        fontFamily: theme.fontUI,
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: "8px 10px",
          borderBottom: `1px solid ${C.borderDim}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          flexShrink: 0,
        }}
      >
        <span
          style={{
            fontSize: 10,
            fontFamily: theme.fontMono,
            fontWeight: 700,
            textTransform: "uppercase",
            letterSpacing: "0.06em",
            color: node.color ?? theme.accent,
          }}
        >
          {kindLabel}
          {node.collectionScope ? ` · ${node.collectionScope}` : ""}
        </span>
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
          <Ic.X width={13} height={13} />
        </button>
      </div>

      {/* Content */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "10px 11px 14px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        {isBlurred ? (
          <div
            style={{
              padding: "18px 10px",
              borderRadius: 9,
              background: C.surface2,
              border: `1px solid ${C.borderDim}`,
              textAlign: "center",
              fontSize: 11.5,
              color: C.t3,
            }}
          >
            {t("graph.preview.privacyHidden")}
          </div>
        ) : (
          <>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: C.t1, wordBreak: "break-word" }}>
              {node.icon ? `${node.icon} ` : ""}
              {node.label}
            </div>

            {node.note && (
              <>
                {node.note.tags.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                    {node.note.tags.map((tg) => (
                      <span
                        key={tg}
                        style={{
                          fontSize: 9.5,
                          fontFamily: theme.fontMono,
                          padding: "1px 6px",
                          borderRadius: 99,
                          background: C.surface2,
                          border: `1px solid ${C.borderDim}`,
                          color: C.t2,
                        }}
                      >
                        #{tg}
                      </span>
                    ))}
                  </div>
                )}
                <div
                  style={{
                    fontSize: 11.5,
                    color: C.t2,
                    lineHeight: 1.48,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {noteExcerpt(node.note, 260) || "—"}
                </div>
              </>
            )}

            {node.clip && (
              <>
                {isImageClip(node.clip) && thumbUrl && (
                  <img
                    src={thumbUrl}
                    alt=""
                    style={{
                      width: "100%",
                      maxHeight: 130,
                      objectFit: "cover",
                      borderRadius: 7,
                      border: `1px solid ${C.border}`,
                    }}
                  />
                )}
                {!isImageClip(node.clip) && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: C.t2,
                      lineHeight: 1.45,
                      background: C.surface2,
                      border: `1px solid ${C.borderDim}`,
                      borderRadius: 7,
                      padding: "7px 8px",
                      maxHeight: 120,
                      overflowY: "auto",
                      wordBreak: "break-word",
                    }}
                  >
                    {node.clip.text.slice(0, 320)}
                    {node.clip.text.length > 320 ? "…" : ""}
                  </div>
                )}
                <div style={{ fontSize: 10, fontFamily: theme.fontMono, color: C.t3 }}>
                  {node.clip.source_app ? `${node.clip.source_app} · ` : ""}
                  {node.clip.date} {node.clip.time}
                </div>
              </>
            )}
          </>
        )}

        {/* Actions */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
          <button
            type="button"
            onClick={() => onCenterHere(node.id)}
            style={btnStyle(theme.accent, false)}
          >
            <Ic.Compass width={11} height={11} />
            <span>{t("graph.preview.centerHere")}</span>
          </button>

          {node.note && (
            <>
              <button
                type="button"
                onClick={() => onOpenNote(node.note!.id)}
                style={btnStyle(theme.accent, true)}
              >
                <Ic.Note width={11} height={11} />
                <span>{t("graph.preview.openNote")}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenSticky(node.note!.id)}
                style={btnStyle(C.t2, false)}
              >
                <Ic.ExternalLink width={11} height={11} />
                <span>{t("notes.hover.openSticky")}</span>
              </button>
              {onLinkNoteToAnother && (
                <button
                  type="button"
                  onClick={() => onLinkNoteToAnother(node.note!.id)}
                  style={btnStyle(C.t2, false)}
                >
                  <Ic.Link width={11} height={11} />
                  <span>{t("graph.ctx.linkNote")}</span>
                </button>
              )}
            </>
          )}

          {node.clip && (
            <>
              <button
                type="button"
                onClick={() => onCopyClip(node)}
                style={btnStyle(theme.accent, true)}
              >
                <Ic.Copy width={11} height={11} />
                <span>{t("graph.preview.copy")}</span>
              </button>
              <button
                type="button"
                onClick={() => onJumpToClip(node)}
                style={btnStyle(C.t2, false)}
              >
                <span>{t("graph.preview.goToClip")}</span>
              </button>
              {isImageClip(node.clip) && onOpenImageEditor && (
                <button
                  type="button"
                  onClick={() => onOpenImageEditor(node.clip!.id)}
                  style={btnStyle(C.t2, false)}
                >
                  <Ic.Edit width={11} height={11} />
                  <span>{t("ctx.openViewer")}</span>
                </button>
              )}
              {onAddClipToNote && (
                <button
                  type="button"
                  onClick={() => onAddClipToNote(node)}
                  style={btnStyle(C.t2, false)}
                >
                  <Ic.Note width={11} height={11} />
                  <span>{t("ctx.addToNote")}</span>
                </button>
              )}
            </>
          )}

          {node.tag && onFilterByTag && (
            <button
              type="button"
              onClick={() => onFilterByTag(node.tag!)}
              style={btnStyle(theme.accent, true)}
            >
              <span>{t("graph.preview.filterNotes")}</span>
            </button>
          )}
        </div>

        {/* Liste des connexions directes */}
        {neighbors.length > 0 && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 5,
              paddingTop: 6,
              borderTop: `1px solid ${C.borderDim}`,
            }}
          >
            <div
              style={{
                fontSize: 9.5,
                fontFamily: theme.fontMono,
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                color: C.t3,
              }}
            >
              {t("graph.preview.connected", { n: neighbors.length })}
            </div>
            {neighbors.slice(0, 20).map((nb) => (
              <button
                key={nb.id}
                type="button"
                onClick={() => onSelectNode(nb.id)}
                style={{
                  width: "100%",
                  textAlign: "left",
                  padding: "5px 8px",
                  borderRadius: 6,
                  border: `1px solid ${C.borderDim}`,
                  background: C.surface2,
                  color: C.t1,
                  fontSize: 11.5,
                  cursor: "pointer",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {isBlurred ? "•••••" : nb.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

function btnStyle(color: string, primary: boolean): React.CSSProperties {
  return {
    height: 25,
    padding: "0 8px",
    borderRadius: 6,
    border: primary ? "none" : `1px solid ${C.border}`,
    background: primary ? color : C.surface2,
    color: primary ? "#fff" : color,
    fontSize: 11,
    fontWeight: 600,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
  };
}
