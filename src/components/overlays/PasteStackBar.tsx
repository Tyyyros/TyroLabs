import type { PasteStackItem } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";

interface Props {
  items: PasteStackItem[];
  recording: boolean;
  lifo: boolean;
  shortcut: string;
  privacyBlur: boolean;
  onToggleRecording: () => void;
  onToggleOrder: () => void;
  onPasteNext: () => void;
  onRemoveItem: (uid: string) => void;
  onClear: () => void;
  onClose: () => void;
}

const ACTIVE_GREEN = "#10B981";

export function PasteStackBar({
  items,
  recording,
  lifo,
  shortcut,
  privacyBlur,
  onToggleRecording,
  onToggleOrder,
  onPasteNext,
  onRemoveItem,
  onClear,
  onClose,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const ordered = lifo ? [...items].reverse() : items;

  return (
    <div
      style={{
        position: "relative",
        zIndex: 2,
        background: C.surface1,
        borderTop: `1px solid ${hexToRgba(recording ? ACTIVE_GREEN : theme.accent, 0.38)}`,
        padding: "8px 12px 9px",
        display: "flex",
        flexDirection: "column",
        gap: 7,
        flexShrink: 0,
        boxShadow: `0 -6px 18px rgba(0,0,0,${theme.light ? 0.05 : 0.22})`,
      }}
    >
      {/* Ligne supérieure : titre, état d'écoute (vert = actif / neutre = pause), ordre clair, actions */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0, flexWrap: "wrap" }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Ic.ListOrdered
              width={13}
              height={13}
              strokeWidth={2.2}
              style={{ color: theme.accent, flexShrink: 0 }}
            />
            <span style={{ fontSize: 11.5, fontWeight: 700, color: C.t1, whiteSpace: "nowrap" }}>
              {t("stack.title")}
            </span>
            <span
              style={{
                fontSize: 10,
                fontFamily: theme.fontMono,
                fontWeight: 700,
                color: theme.accent,
                background: hexToRgba(theme.accent, 0.14),
                borderRadius: 99,
                padding: "1px 6px",
              }}
            >
              {items.length}
            </span>
          </div>

          {/* Bouton statut d'écoute : VERT clair quand actif, neutre avec icône pause quand en pause */}
          <button
            type="button"
            onClick={onToggleRecording}
            title={recording ? t("stack.rec.onTip") : t("stack.rec.offTip")}
            style={{
              height: 23,
              padding: "0 8px",
              borderRadius: 99,
              border: `1px solid ${recording ? hexToRgba(ACTIVE_GREEN, 0.5) : C.border}`,
              background: recording ? hexToRgba(ACTIVE_GREEN, 0.14) : C.surface2,
              color: recording ? ACTIVE_GREEN : C.t2,
              fontSize: 10.5,
              fontWeight: 600,
              fontFamily: theme.fontUI,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              transition: "all 0.12s ease",
            }}
          >
            {recording ? (
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: "50%",
                  background: ACTIVE_GREEN,
                  boxShadow: "0 0 7px rgba(16,185,129,0.75)",
                  flexShrink: 0,
                }}
              />
            ) : (
              <Ic.Pause width={10} height={10} strokeWidth={2.4} style={{ flexShrink: 0 }} />
            )}
            <span>{recording ? t("stack.rec.on") : t("stack.rec.off")}</span>
          </button>

          {/* Bouton ordre de collage en langage clair (sans jargon FIFO/LIFO) */}
          <button
            type="button"
            onClick={onToggleOrder}
            title={lifo ? t("stack.order.lifoTip") : t("stack.order.fifoTip")}
            style={{
              height: 23,
              padding: "0 8px",
              borderRadius: 6,
              border: `1px solid ${C.border}`,
              background: C.surface2,
              color: C.t2,
              fontSize: 10.5,
              fontFamily: theme.fontUI,
              fontWeight: 500,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <Ic.ArrowLeftRight width={11} height={11} strokeWidth={2.1} style={{ color: C.t3, flexShrink: 0 }} />
            <span>{lifo ? t("stack.order.lifo") : t("stack.order.fifo")}</span>
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={onPasteNext}
            style={{
              height: 24,
              padding: "0 9px",
              borderRadius: 6,
              border: `1px solid ${items.length > 0 ? hexToRgba(theme.accent, 0.55) : C.border}`,
              background: items.length > 0 ? hexToRgba(theme.accent, 0.16) : C.surface2,
              color: items.length > 0 ? theme.accent : C.t3,
              fontSize: 11,
              fontWeight: 600,
              fontFamily: theme.fontUI,
              cursor: items.length > 0 ? "pointer" : "not-allowed",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <span>{t("stack.pasteNext")}</span>
            {shortcut && (
              <span
                style={{
                  fontSize: 9.5,
                  fontFamily: theme.fontMono,
                  padding: "0 4px",
                  borderRadius: 4,
                  background: items.length > 0 ? hexToRgba(theme.accent, 0.14) : C.surface1,
                  opacity: 0.9,
                }}
              >
                {shortcut}
              </span>
            )}
          </button>
          {items.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              title={t("stack.clear")}
              style={{
                height: 24,
                padding: "0 8px",
                borderRadius: 6,
                border: `1px solid ${C.border}`,
                background: C.surface2,
                color: C.t2,
                fontSize: 10.5,
                fontFamily: theme.fontUI,
                cursor: "pointer",
              }}
            >
              {t("stack.clear")}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title={t("common.close")}
            style={{
              width: 24,
              height: 24,
              borderRadius: 6,
              border: "none",
              background: "transparent",
              color: C.t3,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ic.X width={13} height={13} strokeWidth={2.2} />
          </button>
        </div>
      </div>

      {/* File d'éléments en attente */}
      {ordered.length === 0 ? (
        <div
          style={{
            fontSize: 11,
            color: C.t3,
            lineHeight: 1.4,
            padding: "4px 8px",
            borderRadius: 7,
            background: C.surface2,
            border: `1px dashed ${C.border}`,
          }}
        >
          {t("stack.empty.hint", { shortcut })}
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            overflowX: "auto",
            paddingBottom: 2,
          }}
        >
          {ordered.map((item, idx) => {
            const isNext = idx === 0;
            const fullText =
              item.clip_type === "image"
                ? `Image ${item.dims || ""}`.trim()
                : item.text.replace(/\s+/g, " ").trim();
            const preview =
              item.clip_type === "image"
                ? `🖼 ${item.dims || "Image"}`
                : fullText.slice(0, 38);
            return (
              <div
                key={item.uid}
                title={privacyBlur ? undefined : fullText}
                style={{
                  height: 26,
                  padding: "0 4px 0 7px",
                  borderRadius: 7,
                  border: `1px solid ${isNext ? hexToRgba(theme.accent, 0.6) : C.border}`,
                  background: isNext ? hexToRgba(theme.accent, 0.14) : C.surface2,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  maxWidth: 215,
                  flexShrink: 0,
                }}
              >
                <span
                  style={{
                    fontSize: 9.5,
                    fontFamily: theme.fontMono,
                    fontWeight: 700,
                    color: isNext ? "#fff" : C.t3,
                    background: isNext ? theme.accent : "transparent",
                    borderRadius: 4,
                    padding: isNext ? "1px 4px" : 0,
                    flexShrink: 0,
                  }}
                >
                  {isNext ? t("stack.nextBadge") : `#${idx + 1}`}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    color: C.t1,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    filter: privacyBlur ? "blur(5px)" : "none",
                    opacity: privacyBlur ? 0.6 : 1,
                  }}
                >
                  {preview || "…"}
                </span>
                <button
                  type="button"
                  onClick={() => onRemoveItem(item.uid)}
                  style={{
                    width: 17,
                    height: 17,
                    borderRadius: 4,
                    border: "none",
                    background: "transparent",
                    color: C.t3,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Ic.X width={10} height={10} strokeWidth={2.4} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
