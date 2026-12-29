import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";

interface Props {
  initialText: string;
  onClose: () => void;
  fire: (msg: string) => void;
}

export function QrCodeModal({ initialText, onClose, fire }: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const [text, setText] = useState(initialText);
  const [pngBytes, setPngBytes] = useState<number[] | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    const timer = window.setTimeout(() => {
      if (!text.trim()) {
        setPngBytes(null);
        setImgUrl(null);
        setErr(null);
        return;
      }
      setBusy(true);
      invoke<number[]>("generate_qr_png", { text })
        .then((bytes) => {
          if (cancelled) return;
          setPngBytes(bytes);
          setErr(null);
          const arr = new Uint8Array(bytes);
          objectUrl = URL.createObjectURL(new Blob([arr], { type: "image/png" }));
          setImgUrl(objectUrl);
        })
        .catch((e) => {
          if (!cancelled) {
            setErr(String(e));
            setPngBytes(null);
            setImgUrl(null);
          }
        })
        .finally(() => {
          if (!cancelled) setBusy(false);
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [text]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleCopyImage = () => {
    if (!pngBytes) return;
    invoke("copy_png_bytes_to_clipboard", { pngBytes })
      .then(() => fire(t("qr.copied")))
      .catch(() => fire(t("toast.copy.failed")));
  };

  const handleSaveToImages = () => {
    if (!pngBytes) return;
    const shortName = `QR_${text.trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 24) || "code"}`;
    invoke("import_image_from_bytes", {
      bytes: pngBytes,
      name: shortName,
      collectionId: null,
    })
      .then(() => {
        fire(t("qr.savedToImages"));
        onClose();
      })
      .catch(() => fire(t("toast.save.failed")));
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 540,
        background: "rgba(0,0,0,0.58)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(380px, 100%)",
          background: C.surface3,
          border: `1px solid ${C.border}`,
          borderRadius: 14,
          overflow: "hidden",
          boxShadow: C.shadowElevated,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          style={{
            padding: "10px 14px",
            borderBottom: `1px solid ${C.border}`,
            background: C.surface1,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              fontSize: 13,
              fontWeight: 600,
              color: C.t1,
            }}
          >
            <Ic.QrCode width={15} height={15} style={{ color: theme.accent }} />
            {t("qr.title")}
          </span>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "transparent",
              border: "none",
              color: C.t2,
              cursor: "pointer",
              padding: 4,
              display: "flex",
            }}
          >
            <Ic.X width={15} height={15} />
          </button>
        </div>

        <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
          <div
            style={{
              minHeight: 224,
              borderRadius: 12,
              background: "#ffffff",
              border: `1px solid ${C.border}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 12,
            }}
          >
            {imgUrl ? (
              <img
                src={imgUrl}
                alt="QR Code"
                style={{
                  width: 204,
                  height: 204,
                  imageRendering: "pixelated",
                  display: "block",
                }}
              />
            ) : (
              <span style={{ fontSize: 12, color: "#64748b", textAlign: "center" }}>
                {err ?? (busy ? t("common.loading") : t("qr.empty"))}
              </span>
            )}
          </div>

          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            placeholder={t("qr.placeholder")}
            style={{
              width: "100%",
              padding: "8px 10px",
              borderRadius: 8,
              border: `1px solid ${C.border}`,
              background: C.surface2,
              color: C.t1,
              fontSize: 12,
              fontFamily: theme.fontMono,
              resize: "vertical",
              outline: "none",
              boxSizing: "border-box",
            }}
          />

          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              disabled={!pngBytes}
              onClick={handleCopyImage}
              style={{
                flex: 1,
                height: 32,
                borderRadius: 8,
                border: "none",
                background: pngBytes ? theme.accent : C.surface2,
                color: pngBytes ? "#fff" : C.t3,
                fontSize: 12,
                fontWeight: 600,
                cursor: pngBytes ? "pointer" : "not-allowed",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
              }}
            >
              <Ic.Copy width={13} height={13} strokeWidth={2.2} />
              <span>{t("qr.copyImage")}</span>
            </button>
            <button
              type="button"
              disabled={!pngBytes}
              onClick={handleSaveToImages}
              style={{
                flex: 1,
                height: 32,
                borderRadius: 8,
                border: `1px solid ${pngBytes ? hexToRgba(theme.accent, 0.45) : C.border}`,
                background: pngBytes ? hexToRgba(theme.accent, 0.12) : C.surface2,
                color: pngBytes ? theme.accent : C.t3,
                fontSize: 12,
                fontWeight: 600,
                cursor: pngBytes ? "pointer" : "not-allowed",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
              }}
            >
              <Ic.Save width={13} height={13} strokeWidth={2.1} />
              <span>{t("qr.saveImage")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
