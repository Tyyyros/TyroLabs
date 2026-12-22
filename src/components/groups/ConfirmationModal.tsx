import { useEffect, useState } from "react";
import { C } from "../../lib/colors";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { Ic } from "../icons";

export function ConfirmationModal({
  open,
  title,
  message,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();

  const [anim, setAnim] = useState(false);
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => setAnim(true));
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      };
      document.addEventListener("keydown", onKey, true);
      return () => document.removeEventListener("keydown", onKey, true);
    } else {
      setAnim(false);
    }
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      onClick={onCancel}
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
          transition: "all 0.16s cubic-bezier(.22,1,.36,1)",
          width: "min(340px, 100%)",
          background: C.surface3,
          border: `1px solid ${C.border}`,
          borderRadius: 12,
          boxShadow: C.shadowElevated,
          overflow: "hidden",
          color: C.t1,
        }}
      >
        <div
          style={{
            padding: "13px 16px",
            borderBottom: `1px solid ${C.borderDim}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: C.t1 }}>{title}</h2>
          <button
            onClick={onCancel}
            title={t("common.close")}
            style={{
              background: "transparent",
              border: "none",
              color: C.t3,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              padding: 4,
              borderRadius: 6,
            }}
          >
            <Ic.X width={15} height={15} strokeWidth={theme.iconStroke} />
          </button>
        </div>

        <div style={{ padding: "14px 16px", fontSize: 12.5, color: C.t2, lineHeight: 1.55 }}>
          {message}
        </div>

        <div style={{ padding: "0 16px 16px", display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            onClick={onCancel}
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
            {t("common.cancel")}
          </button>
          <button
            onClick={onConfirm}
            style={{
              padding: "7px 14px",
              background: C.danger,
              color: "#fff",
              border: "none",
              borderRadius: 7,
              cursor: "pointer",
              fontSize: 12.5,
              fontWeight: 600,
              transition: "opacity 0.15s",
            }}
          >
            {t("common.delete")}
          </button>
        </div>
      </div>
    </div>
  );
}
