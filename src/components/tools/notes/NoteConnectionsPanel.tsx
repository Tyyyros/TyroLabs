import { useState } from "react";

import type { LinkedClipRef, Note } from "../../../types";
import type { NoteConnections } from "../../../lib/knowledge-graph";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import { C, hexToRgba } from "../../../lib/colors";
import { Ic } from "../../icons";

interface Props {
  connections: NoteConnections;
  narrow: boolean;
  onClose: () => void;
  onOpenNote: (noteId: string) => void;
  onLinkMention: (sourceNote: Note) => void;
  onCopyClip?: (ref: LinkedClipRef) => void;
  onJumpToClip?: (ref: LinkedClipRef) => void;
  onUnlinkClip?: (clipId: number) => void;
  onViewInMap?: () => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

export function NoteConnectionsPanel({
  connections,
  narrow,
  onClose,
  onOpenNote,
  onLinkMention,
  onCopyClip,
  onJumpToClip,
  onUnlinkClip,
  onViewInMap,
  privacyBlur = false,
  privacyPeek = true,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const [hov, setHov] = useState(false);
  const isBlurred = privacyBlur && !(privacyPeek && hov);

  const isEmpty =
    connections.incoming.length === 0 &&
    connections.outgoing.length === 0 &&
    connections.unlinkedMentions.length === 0 &&
    connections.linkedClips.length === 0;

  return (
    <aside
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        width: narrow ? "100%" : 262,
        height: narrow ? "44%" : "100%",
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
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 10px",
          borderBottom: `1px solid ${C.borderDim}`,
          gap: 6,
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            fontSize: 11.5,
            fontWeight: 600,
            color: C.t1,
          }}
        >
          <Ic.Link width={13} height={13} style={{ color: theme.accent }} />
          <span>{t("notes.links.panelTitle")}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {onViewInMap && (
            <button
              type="button"
              onClick={onViewInMap}
              title={t("notes.links.viewInMap")}
              style={{
                height: 22,
                padding: "0 7px",
                borderRadius: 6,
                border: `1px solid ${hexToRgba(theme.accent, 0.35)}`,
                background: hexToRgba(theme.accent, 0.12),
                color: theme.accent,
                fontSize: 10.5,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Ic.Graph width={11} height={11} />
              <span>{t("notes.links.viewInMap")}</span>
            </button>
          )}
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
              borderRadius: 5,
            }}
          >
            <Ic.X width={13} height={13} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "10px 10px 14px",
          display: "flex",
          flexDirection: "column",
          gap: 14,
          filter: isBlurred ? "blur(6px)" : "none",
          opacity: isBlurred ? 0.65 : 1,
          transition: "filter 0.14s ease, opacity 0.14s ease",
        }}
      >
        {isEmpty ? (
          <div
            style={{
              padding: "20px 8px",
              textAlign: "center",
              fontSize: 11.5,
              color: C.t3,
              lineHeight: 1.5,
            }}
          >
            {t("notes.links.empty")}
          </div>
        ) : (
          <>
            {/* 1. Cité dans (notes entrantes) */}
            {connections.incoming.length > 0 && (
              <ConnSection
                title={`${t("notes.links.incoming")} (${connections.incoming.length})`}
              >
                {connections.incoming.map(({ note, contextSnippet }) => (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => onOpenNote(note.id)}
                    style={cardBtnStyle}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 600,
                        color: C.t1,
                      }}
                    >
                      <Ic.Note width={12} height={12} style={{ color: theme.accent, flexShrink: 0 }} />
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {note.title || t("notes.untitled")}
                      </span>
                    </div>
                    {contextSnippet && (
                      <div
                        style={{
                          fontSize: 10.5,
                          color: C.t3,
                          lineHeight: 1.35,
                          marginTop: 3,
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                        }}
                      >
                        {contextSnippet}
                      </div>
                    )}
                  </button>
                ))}
              </ConnSection>
            )}

            {/* 2. Liens sortants */}
            {connections.outgoing.length > 0 && (
              <ConnSection
                title={`${t("notes.links.outgoing")} (${connections.outgoing.length})`}
              >
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {connections.outgoing.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => onOpenNote(n.id)}
                      style={{
                        padding: "4px 8px",
                        borderRadius: 7,
                        border: `1px solid ${hexToRgba(theme.accent, 0.32)}`,
                        background: hexToRgba(theme.accent, 0.1),
                        color: theme.accent,
                        fontSize: 11,
                        fontWeight: 500,
                        cursor: "pointer",
                        maxWidth: "100%",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {n.title || t("notes.untitled")}
                    </button>
                  ))}
                </div>
              </ConnSection>
            )}

            {/* 3. Mentions possibles */}
            {connections.unlinkedMentions.length > 0 && (
              <ConnSection
                title={`${t("notes.links.suggestions")} (${connections.unlinkedMentions.length})`}
              >
                {connections.unlinkedMentions.map(({ note, snippet }) => (
                  <div
                    key={note.id}
                    style={{
                      padding: "7px 8px",
                      borderRadius: 8,
                      background: C.surface2,
                      border: `1px solid ${C.borderDim}`,
                      display: "flex",
                      flexDirection: "column",
                      gap: 5,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenNote(note.id)}
                        style={{
                          background: "transparent",
                          border: "none",
                          padding: 0,
                          color: C.t1,
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: "pointer",
                          textAlign: "left",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {note.title || t("notes.untitled")}
                      </button>
                      <button
                        type="button"
                        onClick={() => onLinkMention(note)}
                        style={{
                          height: 20,
                          padding: "0 7px",
                          borderRadius: 5,
                          border: `1px solid ${hexToRgba(theme.accent, 0.45)}`,
                          background: hexToRgba(theme.accent, 0.14),
                          color: theme.accent,
                          fontSize: 10,
                          fontWeight: 600,
                          cursor: "pointer",
                          flexShrink: 0,
                        }}
                      >
                        {t("notes.links.linkAction")}
                      </button>
                    </div>
                    <div style={{ fontSize: 10.5, color: C.t3, lineHeight: 1.35 }}>
                      {snippet}
                    </div>
                  </div>
                ))}
              </ConnSection>
            )}

            {/* 4. Éléments liés (presse-papiers & captures) */}
            {connections.linkedClips.length > 0 && (
              <ConnSection
                title={`${t("notes.links.linkedClips")} (${connections.linkedClips.length})`}
              >
                {connections.linkedClips.map((ref) => {
                  const unavailable = ref.available === false;
                  return (
                    <div
                      key={ref.clip_id}
                      style={{
                        padding: "7px 8px",
                        borderRadius: 8,
                        background: C.surface2,
                        border: `1px solid ${C.borderDim}`,
                        opacity: unavailable ? 0.65 : 1,
                        display: "flex",
                        flexDirection: "column",
                        gap: 5,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <ClipKindIcon kind={ref.clip_kind} color={theme.accent} />
                        <span
                          style={{
                            flex: 1,
                            fontSize: 11.5,
                            color: C.t1,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {ref.preview || "—"}
                        </span>
                        {ref.source_app && (
                          <span
                            style={{
                              fontSize: 9.5,
                              fontFamily: theme.fontMono,
                              color: C.t3,
                              padding: "1px 5px",
                              borderRadius: 4,
                              background: C.surface1,
                              border: `1px solid ${C.borderDim}`,
                              flexShrink: 0,
                            }}
                          >
                            {ref.source_app}
                          </span>
                        )}
                      </div>

                      {unavailable ? (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 6,
                          }}
                        >
                          <span style={{ fontSize: 10, color: C.t3, fontStyle: "italic" }}>
                            {t("notes.links.unavailable")}
                          </span>
                          {onUnlinkClip && (
                            <button
                              type="button"
                              onClick={() => onUnlinkClip(ref.clip_id)}
                              style={miniActionBtn(C.t3)}
                            >
                              {t("notes.links.unlink")}
                            </button>
                          )}
                        </div>
                      ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                          {onCopyClip && (
                            <button
                              type="button"
                              onClick={() => onCopyClip(ref)}
                              style={miniActionBtn(theme.accent)}
                            >
                              {t("graph.preview.copy")}
                            </button>
                          )}
                          {onJumpToClip && (
                            <button
                              type="button"
                              onClick={() => onJumpToClip(ref)}
                              style={miniActionBtn(C.t2)}
                            >
                              {t("graph.preview.goToClip")}
                            </button>
                          )}
                          {onUnlinkClip && (
                            <button
                              type="button"
                              onClick={() => onUnlinkClip(ref.clip_id)}
                              style={{ ...miniActionBtn(C.t3), marginLeft: "auto" }}
                              title={t("notes.links.unlink")}
                            >
                              <Ic.X width={10} height={10} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </ConnSection>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

function ConnSection({ title, children }: { title: string; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div
        style={{
          fontSize: 9.5,
          fontFamily: theme.fontMono,
          letterSpacing: "0.06em",
          textTransform: "uppercase",
          color: C.t3,
        }}
      >
        {title}
      </div>
      {children}
    </div>
  );
}

function ClipKindIcon({ kind, color }: { kind: string; color: string }) {
  if (kind === "image") return <Ic.Image width={12} height={12} style={{ color, flexShrink: 0 }} />;
  if (kind === "ocr") return <Ic.ScanText width={12} height={12} style={{ color: "#10B981", flexShrink: 0 }} />;
  if (kind === "link") return <Ic.Link width={12} height={12} style={{ color: "#06B6D4", flexShrink: 0 }} />;
  return <Ic.Text width={12} height={12} style={{ color: C.t2, flexShrink: 0 }} />;
}

const cardBtnStyle: React.CSSProperties = {
  width: "100%",
  textAlign: "left",
  padding: "7px 8px",
  borderRadius: 8,
  background: C.surface2,
  border: `1px solid ${C.borderDim}`,
  cursor: "pointer",
  display: "flex",
  flexDirection: "column",
};

function miniActionBtn(color: string): React.CSSProperties {
  return {
    height: 20,
    padding: "0 6px",
    borderRadius: 5,
    border: `1px solid ${C.borderDim}`,
    background: C.surface1,
    color,
    fontSize: 10,
    fontWeight: 500,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: 3,
  };
}
