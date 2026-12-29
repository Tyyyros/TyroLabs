import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";

export interface CaptureCountdownState {
  mode: "image" | "ocr";
  remaining: number;
  total: number;
}

interface Props {
  countdown: CaptureCountdownState;
  onCancel: () => void;
}

const RING_SIZE = 128;
const STROKE_W = 6;
const RADIUS = (RING_SIZE - STROKE_W) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function CaptureCountdownOverlay({ countdown, onCancel }: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const isOcr = countdown.mode === "ocr";
  const accent = isOcr ? "#F59E0B" : theme.accent;
  const progress = Math.max(0, Math.min(1, countdown.remaining / countdown.total));
  const dashOffset = CIRCUMFERENCE * (1 - progress);

  return (
    <div
      role="dialog"
      aria-live="assertive"
      onClick={onCancel}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 820,
        background: theme.light ? "rgba(15, 23, 42, 0.42)" : "rgba(4, 6, 12, 0.62)",
        backdropFilter: "blur(10px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        animation: "dragOverlayFadeIn 150ms cubic-bezier(.22,1,.36,1)",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          minWidth: 248,
          maxWidth: "min(310px, 100%)",
          padding: "22px 26px 20px",
          borderRadius: 18,
          background: C.surface3,
          border: `1px solid ${hexToRgba(accent, 0.45)}`,
          boxShadow: `0 22px 60px rgba(0,0,0,0.48), 0 0 0 1px ${hexToRgba(accent, 0.16)}`,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 14,
          fontFamily: theme.fontUI,
          userSelect: "none",
        }}
      >
        {/* Mode badge */}
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            padding: "4px 11px",
            borderRadius: 99,
            background: hexToRgba(accent, 0.14),
            border: `1px solid ${hexToRgba(accent, 0.38)}`,
            color: accent,
            fontSize: 11.5,
            fontWeight: 700,
            letterSpacing: "0.02em",
          }}
        >
          {isOcr ? (
            <Ic.ScanText width={13} height={13} strokeWidth={2.3} />
          ) : (
            <Ic.Camera width={13} height={13} strokeWidth={2.3} />
          )}
          <span>
            {isOcr ? t("capture.countdown.ocrTitle") : t("capture.countdown.imageTitle")}
          </span>
        </div>

        {/* Circular progress ring + giant digit */}
        <div
          style={{
            position: "relative",
            width: RING_SIZE,
            height: RING_SIZE,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <svg
            width={RING_SIZE}
            height={RING_SIZE}
            style={{
              position: "absolute",
              inset: 0,
              transform: "rotate(-90deg)",
              filter: `drop-shadow(0 0 12px ${hexToRgba(accent, 0.35)})`,
            }}
          >
            <circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke={hexToRgba(accent, 0.15)}
              strokeWidth={STROKE_W}
            />
            <circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke={accent}
              strokeWidth={STROKE_W}
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
              style={{
                transition: "stroke-dashoffset 0.85s cubic-bezier(.22,1,.36,1)",
              }}
            />
          </svg>

          <span
            key={countdown.remaining}
            style={{
              fontFamily: theme.fontMono,
              fontSize: 54,
              fontWeight: 700,
              lineHeight: 1,
              color: C.t1,
              fontVariantNumeric: "tabular-nums",
              textShadow: `0 4px 20px ${hexToRgba(accent, 0.3)}`,
              animation: "tyro-countdown-pop 280ms cubic-bezier(.22,1,.36,1)",
            }}
          >
            {countdown.remaining}
          </span>
        </div>

        <div style={{ fontSize: 11.5, color: C.t2, textAlign: "center" }}>
          {t("capture.countdown.hint")}
        </div>

        <button
          type="button"
          onClick={onCancel}
          style={{
            height: 30,
            padding: "0 14px",
            borderRadius: 8,
            border: `1px solid ${C.border}`,
            background: C.surface2,
            color: C.t1,
            fontSize: 11.5,
            fontWeight: 600,
            fontFamily: theme.fontUI,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            transition: "all 0.12s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = accent;
            e.currentTarget.style.color = accent;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = C.border;
            e.currentTarget.style.color = C.t1;
          }}
        >
          <Ic.X width={13} height={13} strokeWidth={2.2} />
          <span>{t("capture.countdown.cancel")}</span>
        </button>
      </div>
    </div>
  );
}
