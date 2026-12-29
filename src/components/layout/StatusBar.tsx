import { useEffect, useMemo, useState } from "react";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import type { StringKey } from "../../lib/strings";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";
import type { TabId, UiMode } from "../../types";

interface Props {
  tab: TabId;
  visibleCount: number;
  selectedCount: number;
  collectionName?: string | null;
  pasteStackCount?: number;
  pasteStackRecording?: boolean;
  onTogglePasteStack?: () => void;
  uiMode?: UiMode;
  onUiModeChange?: (next: UiMode) => void;
}

const LABEL_KEYS: Record<TabId, StringKey> = {
  text: "status.label.text",
  images: "status.label.images",
  links: "status.label.links",
  ocr: "status.label.ocr",
  snippets: "status.label.snippets",
  notes: "status.label.notes",
  graph: "status.label.graph",
  password: "status.label.fallback",
  translation: "status.label.fallback",
  emoji: "status.label.fallback",
  devutils: "status.label.fallback",
  system: "status.label.fallback",
};

export function StatusBar({
  tab,
  visibleCount,
  selectedCount,
  collectionName,
  pasteStackCount = 0,
  pasteStackRecording = false,
  onTogglePasteStack,
  uiMode = "compact",
  onUiModeChange,
}: Props) {
  const theme = useTheme();
  const { t, lang } = useI18n();
  const [time, setTime] = useState(() =>
    new Date().toLocaleTimeString(lang === "fr" ? "fr-FR" : "en-US", {
      hour: "2-digit",
      minute: "2-digit",
    }),
  );

  useEffect(() => {
    const formatTime = () =>
      new Date().toLocaleTimeString(lang === "fr" ? "fr-FR" : "en-US", {
        hour: "2-digit",
        minute: "2-digit",
      });
    setTime(formatTime());
    const timer = setInterval(() => setTime(formatTime()), 15000);
    return () => clearInterval(timer);
  }, [lang]);

  const statusText = useMemo(() => {
    if (tab === "graph") return t("status.graph");
    if (tab === "password") return t("status.password");
    if (tab === "translation") return t("status.translation");
    if (tab === "emoji") return t("status.emoji");
    if (tab === "devutils") return t("status.devutils");
    if (tab === "system") return t("status.system");
    const labelKey = LABEL_KEYS[tab] ?? ("status.label.fallback" as StringKey);
    const label = t(labelKey);
    const suffix = visibleCount > 1 ? "s" : "";
    return `${visibleCount} ${label}${suffix}`;
  }, [tab, visibleCount, t]);

  return (
    <div
      style={{
        height: 24,
        background: C.surface1,
        borderTop: `1px solid ${C.border}`,
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "0 10px",
        flexShrink: 0,
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      <span
        style={{
          fontFamily: theme.fontMono,
          fontSize: 10,
          color: C.t2,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {statusText}
      </span>

      {collectionName && (
        <>
          <span style={{ width: 1, height: 10, background: C.border, opacity: 0.7, flexShrink: 0 }} />
          <span
            style={{
              fontFamily: theme.fontMono,
              fontSize: 10,
              color: C.t3,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {collectionName}
          </span>
        </>
      )}

      {selectedCount > 0 && (
        <>
          <span style={{ width: 1, height: 10, background: C.border, opacity: 0.7, flexShrink: 0 }} />
          <span style={{ fontFamily: theme.fontMono, fontSize: 10, color: theme.accent, flexShrink: 0 }}>
            {t("status.selected", { n: selectedCount, s: selectedCount > 1 ? "s" : "" })}
          </span>
        </>
      )}

      <div style={{ flex: 1, minWidth: 8 }} />

      {onTogglePasteStack && (
        <button
          type="button"
          onClick={onTogglePasteStack}
          title={t("stack.btn.tip")}
          style={{
            height: 18,
            padding: "0 7px",
            borderRadius: 99,
            border: `1px solid ${
              pasteStackRecording || pasteStackCount > 0
                ? hexToRgba(theme.accent, 0.55)
                : C.borderDim
            }`,
            background:
              pasteStackRecording || pasteStackCount > 0
                ? hexToRgba(theme.accent, 0.14)
                : "transparent",
            color:
              pasteStackRecording || pasteStackCount > 0 ? theme.accent : C.t3,
            fontSize: 9.5,
            fontFamily: theme.fontMono,
            fontWeight: pasteStackRecording || pasteStackCount > 0 ? 700 : 500,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            flexShrink: 0,
            transition: "all 0.12s ease",
          }}
        >
          {pasteStackRecording && (
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: "#10B981",
                boxShadow: "0 0 6px rgba(16,185,129,0.7)",
              }}
            />
          )}
          <Ic.ListOrdered width={10} height={10} strokeWidth={2.2} />
          <span>
            {t("stack.btn")}
            {pasteStackCount > 0 ? ` (${pasteStackCount})` : ""}
          </span>
        </button>
      )}

      {onUiModeChange && (
        <button
          type="button"
          onClick={() => onUiModeChange(uiMode === "advanced" ? "compact" : "advanced")}
          title={
            uiMode === "advanced"
              ? t("uiMode.switch.tip.toCompact")
              : t("uiMode.switch.tip.toAdvanced")
          }
          style={{
            height: 18,
            padding: "0 7px",
            borderRadius: 99,
            border: `1px solid ${
              uiMode === "advanced"
                ? hexToRgba(theme.accent, 0.55)
                : C.borderDim
            }`,
            background:
              uiMode === "advanced"
                ? hexToRgba(theme.accent, 0.14)
                : "transparent",
            color: uiMode === "advanced" ? theme.accent : C.t3,
            fontSize: 9.5,
            fontFamily: theme.fontMono,
            fontWeight: uiMode === "advanced" ? 700 : 500,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            flexShrink: 0,
            transition: "all 0.12s ease",
          }}
        >
          {uiMode === "advanced" ? (
            <Ic.Sparkles width={10} height={10} strokeWidth={2.2} />
          ) : (
            <Ic.Sliders width={10} height={10} strokeWidth={2.2} />
          )}
          <span>{uiMode === "advanced" ? t("uiMode.advanced") : t("uiMode.compact")}</span>
        </button>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 4, opacity: 0.65, flexShrink: 0 }}>
        <Ic.Clock width={11} height={11} style={{ color: C.t2 }} strokeWidth={theme.iconStroke} />
        <span style={{ fontFamily: theme.fontMono, fontSize: 10, color: C.t2 }}>{time}</span>
      </div>
    </div>
  );
}
