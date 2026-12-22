import { useEffect, useState } from "react";
import { C } from "../../lib/colors";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import type { StringKey } from "../../lib/strings";
import { Ic } from "../icons";
import type { CollectionSilo } from "../../types";

const SILO_LABEL_KEY: Record<CollectionSilo, StringKey> = {
  text: "collections.silo.text",
  image: "collections.silo.image",
  link: "collections.silo.link",
};

const PRESET_COLORS = [
  "#3B82F6", "#22C55E", "#F59E0B", "#EF4444",
  "#A78BFA", "#F472B6", "#06B6D4", "#84CC16",
];

const PRESET_ICONS = [
  "📝", "📁", "🔗", "⭐", "🎯", "💡", "🔧", "📌",
  "🎨", "📊", "🚀", "💬", "📋", "🗂️", "🏷️", "✨",
];

export function CreateCollectionModal({
  open,
  silo,
  onClose,
  onCreate,
}: {
  open: boolean;
  silo: CollectionSilo | null;
  onClose: () => void;
  onCreate: (name: string, icon: string, color: string) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("📁");
  const [color, setColor] = useState("#3B82F6");

  const handleCreate = () => {
    if (!name.trim()) return;
    onCreate(name.trim(), icon, color);
    setName("");
    setIcon("📁");
    setColor("#3B82F6");
    onClose();
  };

  const [anim, setAnim] = useState(false);
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => setAnim(true));
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      };
      document.addEventListener("keydown", onKey, true);
      return () => document.removeEventListener("keydown", onKey, true);
    } else {
      setAnim(false);
    }
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      style={{
        opacity: anim ? 1 : 0,
        transition: "opacity 0.16s ease-out",
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.55)",
        zIndex: 800,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        backdropFilter: "blur(10px)",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          transform: anim ? "scale(1) translateY(0)" : "scale(0.95) translateY(6px)",
          opacity: anim ? 1 : 0,
          transition: "all 0.18s cubic-bezier(.22,1,.36,1)",
          width: "min(360px, 100%)",
          maxHeight: "calc(100vh - 32px)",
          display: "flex",
          flexDirection: "column",
          background: C.surface3,
          border: `1px solid ${C.border}`,
          borderRadius: 12,
          boxShadow: C.shadowElevated,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: "13px 16px",
            borderBottom: `1px solid ${C.border}`,
            background: C.surface1,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexShrink: 0,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: C.t1 }}>
            {t("collections.create.title")}
            {silo && (
              <span
                style={{
                  marginLeft: 8,
                  fontSize: 11.5,
                  fontWeight: 500,
                  color: C.t3,
                  fontFamily: theme.fontMono,
                  letterSpacing: "0.02em",
                }}
              >
                — {t(SILO_LABEL_KEY[silo])}
              </span>
            )}
          </h2>
          <button
            onClick={onClose}
            style={{
              background: "transparent",
              border: "none",
              color: C.t3,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              padding: 4,
            }}
          >
            <Ic.X width={15} height={15} strokeWidth={theme.iconStroke} />
          </button>
        </div>

        <div style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 14, overflowY: "auto" }}>
          <div>
            <label style={{ fontSize: 11, color: C.t2, marginBottom: 5, display: "block" }}>
              {t("collections.create.name")}
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              placeholder={t("collections.create.name.placeholder")}
              onKeyDown={(e) => e.key === "Enter" && handleCreate()}
              style={{
                width: "100%",
                height: 34,
                background: C.surface2,
                border: `1px solid ${C.border}`,
                borderRadius: 7,
                color: C.t1,
                fontSize: 13,
                fontFamily: theme.fontUI,
                padding: "0 10px",
                outline: "none",
              }}
            />
          </div>

          <div>
            <label style={{ fontSize: 11, color: C.t2, marginBottom: 5, display: "block" }}>
              {t("collections.create.icon")}
            </label>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {PRESET_ICONS.map((ic) => (
                <button
                  key={ic}
                  onClick={() => setIcon(ic)}
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 6,
                    border: icon === ic ? `2px solid ${color}` : `1px solid ${C.border}`,
                    background: icon === ic ? `${color}18` : C.surface2,
                    fontSize: 15,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    transition: "all 0.1s",
                  }}
                >
                  {ic}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label style={{ fontSize: 11, color: C.t2, marginBottom: 5, display: "block" }}>
              {t("collections.create.color")}
            </label>
            <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
              {PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: "50%",
                    background: c,
                    border: color === c ? `2px solid ${theme.light ? "#0F172A" : "#FFFFFF"}` : "2px solid transparent",
                    cursor: "pointer",
                    transition: "transform 0.1s",
                    transform: color === c ? "scale(1.1)" : "scale(1)",
                    boxShadow: color === c ? `0 0 10px ${c}88` : "none",
                  }}
                />
              ))}
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "8px 12px",
              borderRadius: 8,
              border: `1px solid ${color}45`,
              background: `${color}12`,
            }}
          >
            <span style={{ fontSize: 16 }}>{icon}</span>
            <span style={{ fontSize: 12.5, color: C.t1, fontFamily: theme.fontUI, fontWeight: 500 }}>
              {name || t("collections.create.preview")}
            </span>
          </div>
        </div>

        <div
          style={{
            padding: "12px 16px 16px",
            borderTop: `1px solid ${C.borderDim}`,
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            flexShrink: 0,
          }}
        >
          <button
            onClick={onClose}
            style={{
              padding: "7px 14px",
              background: "transparent",
              color: C.t2,
              border: `1px solid ${C.border}`,
              borderRadius: 7,
              cursor: "pointer",
              fontSize: 12.5,
            }}
          >
            {t("collections.create.cancel")}
          </button>
          <button
            onClick={handleCreate}
            disabled={!name.trim()}
            style={{
              padding: "7px 14px",
              background: name.trim() ? color : C.rowHov,
              color: name.trim() ? "#fff" : C.t3,
              border: name.trim() ? "none" : `1px solid ${C.border}`,
              borderRadius: 7,
              cursor: name.trim() ? "pointer" : "not-allowed",
              fontSize: 12.5,
              fontWeight: 600,
              transition: "all 0.15s",
            }}
          >
            {t("collections.create.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
