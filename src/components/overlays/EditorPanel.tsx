import { useEffect, useState } from "react";
import type { AnyClip, ItemType } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C } from "../../lib/colors";
import { Ic } from "../icons";
import { WinBtn } from "../layout/WinBtn";

type EditableItem = AnyClip;

interface Props {
  item: EditableItem;
  itemType: ItemType;
  onSave: (id: number, text: string, itemType: ItemType, copyAfter?: boolean) => void;
  onClose: () => void;
}

export function EditorPanel({ item, itemType, onSave, onClose }: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const initial = item.text || "";
  const [text, setText] = useState(initial);
  const [anim, setAnim] = useState(false);

  useEffect(() => {
    requestAnimationFrame(() => setAnim(true));
  }, []);

  const handleClean = () => setText((v) => v.split("\n").map((l) => l.trim()).filter(Boolean).join("\n"));
  const handleUpper = () => setText((v) => v.toUpperCase());
  const handleLower = () => setText((v) => v.toLowerCase());
  const handleTrim = () => setText((v) => v.replace(/[ \t]+/g, " ").trim());

  return (
    <div
      style={{
        flexShrink: 0,
        maxHeight: "55vh",
        background: C.surface3,
        borderTop: `1px solid ${C.border}`,
        boxShadow: C.shadowElevated,
        transform: anim ? "translateY(0)" : "translateY(16px)",
        opacity: anim ? 1 : 0,
        transition: "all 0.18s cubic-bezier(.22,1,.36,1)",
        display: "flex",
        flexDirection: "column",
        zIndex: 15,
      }}
    >
      <div
        style={{
          padding: "8px 14px",
          borderBottom: `1px solid ${C.borderDim}`,
          background: C.surface1,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 600 }}>
          {itemType === "image"
            ? t("editor.title.image")
            : itemType === "link"
              ? t("editor.title.link")
              : t("editor.title.text")}
        </span>
        <WinBtn onClick={onClose} title={t("common.close")}>
          <Ic.X width={15} height={15} strokeWidth={theme.iconStroke} />
        </WinBtn>
      </div>
      <div style={{ padding: "12px 14px 14px", display: "flex", flexDirection: "column", gap: 10, overflowY: "auto" }}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoFocus
          style={{
            width: "100%",
            minHeight: itemType === "image" ? 42 : 110,
            maxHeight: "32vh",
            background: C.surface2,
            border: `1px solid ${C.border}`,
            borderRadius: 7,
            color: C.t1,
            fontSize: 13,
            fontFamily: theme.fontUI,
            padding: "9px 11px",
            outline: "none",
            resize: itemType === "image" ? "none" : "vertical",
            lineHeight: 1.55,
          }}
        />
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", gap: 3 }}>
            {itemType !== "image" && (
              <>
                <ToolBtn onClick={handleClean} title={t("editor.tool.clean")}>
                  <Ic.Wand width={16} height={16} strokeWidth={theme.iconStroke} />
                </ToolBtn>
                <ToolBtn onClick={handleUpper} title={t("editor.tool.upper")}>
                  <Ic.CaseUpper width={16} height={16} strokeWidth={theme.iconStroke} />
                </ToolBtn>
                <ToolBtn onClick={handleLower} title={t("editor.tool.lower")}>
                  <Ic.CaseLower width={16} height={16} strokeWidth={theme.iconStroke} />
                </ToolBtn>
                <ToolBtn onClick={handleTrim} title={t("editor.tool.trim")}>
                  <Ic.AlignLeft width={16} height={16} strokeWidth={theme.iconStroke} />
                </ToolBtn>
              </>
            )}
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginLeft: "auto" }}>
            <button
              onClick={onClose}
              style={{
                padding: "6px 13px",
                background: "transparent",
                border: `1px solid ${C.border}`,
                borderRadius: 6,
                color: C.t2,
                cursor: "pointer",
                fontSize: 12,
              }}
            >
              {t("editor.cancel")}
            </button>
            {itemType !== "image" && (
              <button
                onClick={() => {
                  onSave(item.id, text, itemType, true);
                  onClose();
                }}
                style={{
                  padding: "6px 13px",
                  background: C.accentDim,
                  border: `1px solid ${C.accent}`,
                  borderRadius: 6,
                  color: C.accent,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 500,
                }}
              >
                {t("editor.save.copy")}
              </button>
            )}
            <button
              onClick={() => {
                onSave(item.id, text, itemType);
                onClose();
              }}
              style={{
                padding: "6px 13px",
                background: C.accent,
                border: `1px solid ${C.accent}`,
                borderRadius: 6,
                color: "#fff",
                cursor: "pointer",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {t("editor.save")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ToolBtn({
  onClick,
  title,
  children,
}: {
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      style={{
        padding: "5px 7px",
        background: "transparent",
        border: "none",
        borderRadius: 5,
        color: C.t2,
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.color = C.t1;
        e.currentTarget.style.background = C.rowHov;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.color = C.t2;
        e.currentTarget.style.background = "transparent";
      }}
    >
      {children}
    </button>
  );
}
