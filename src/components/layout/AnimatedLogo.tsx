import { useEffect, useId, useRef, useState } from "react";
import { useTheme } from "../../lib/theme";
import { useFlask } from "../../lib/flask-fx";
import { C, hexToRgba } from "../../lib/colors";

/**
 * Logo TyroLabs — fiole Erlenmeyer interactive dans un badge verre + wordmark typographique.
 * - Se remplit progressivement à chaque copie effectuée dans l'application (avec particule
 *   volante depuis l'élément copié jusqu'au goulot + bulles de mélange à l'impact).
 * - Au survol : la fiole pivote pour vider son contenu et reste renversée tant que la souris
 *   reste dessus ; au retrait, elle se redresse à vide, prête pour les prochaines copies.
 */
export function AnimatedLogo() {
  const theme = useTheme();
  const { fillLevel, mixPulse, pourFlask } = useFlask();
  const [hover, setHover] = useState(false);
  const [pourKey, setPourKey] = useState(0);
  const [hadLiquidOnHover, setHadLiquidOnHover] = useState(false);
  const [justMixed, setJustMixed] = useState(false);
  const drainTimerRef = useRef<number | null>(null);
  const mixTimerRef = useRef<number | null>(null);

  const rawId = useId().replace(/:/g, "");
  const clipId = `tyro-flask-clip-${rawId}`;
  const gradId = `tyro-flask-grad-${rawId}`;
  const isLight = Boolean(theme.light);
  const secondary = theme.accentSecondary ?? theme.accent;

  // Bref éclat visuel + bulles de mélange lorsqu'un élément copié plonge dans la fiole.
  useEffect(() => {
    if (mixPulse === 0) return;
    setJustMixed(true);
    if (mixTimerRef.current) window.clearTimeout(mixTimerRef.current);
    mixTimerRef.current = window.setTimeout(() => {
      setJustMixed(false);
      mixTimerRef.current = null;
    }, 650);
  }, [mixPulse]);

  useEffect(() => {
    return () => {
      if (drainTimerRef.current) window.clearTimeout(drainTimerRef.current);
      if (mixTimerRef.current) window.clearTimeout(mixTimerRef.current);
    };
  }, []);

  const handleEnter = () => {
    const hasLiquid = fillLevel > 0.04;
    setHadLiquidOnHover(hasLiquid);
    setHover(true);
    if (hasLiquid) {
      setPourKey((k) => k + 1);
      if (drainTimerRef.current) window.clearTimeout(drainTimerRef.current);
      drainTimerRef.current = window.setTimeout(() => {
        pourFlask();
        drainTimerRef.current = null;
      }, 120);
    }
  };

  const handleLeave = () => {
    setHover(false);
    if (drainTimerRef.current) {
      window.clearTimeout(drainTimerRef.current);
      drainTimerRef.current = null;
    }
  };

  // Mapping précis du niveau [0..1] vers le translateY du liquide dans le clipPath :
  // 0 → 10.6px (vide sous le fond), 1 → -2.6px (rempli jusqu'au col).
  const liquidY = hover ? 10.6 : 10.6 - fillLevel * 13.2;

  return (
    <div
      className="tyro-logo"
      data-hovered={hover ? "1" : "0"}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 9,
        cursor: "default",
        pointerEvents: "auto",
        userSelect: "none",
        flexShrink: 0,
      }}
    >
      {/* Lab glass badge — cible de l'animation des éléments copiés */}
      <div
        data-tyro-flask-target="1"
        className="tyro-logo-badge"
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background:
            hover || justMixed
              ? `linear-gradient(135deg, ${hexToRgba(theme.accent, isLight ? 0.2 : 0.24)} 0%, ${hexToRgba(secondary, isLight ? 0.09 : 0.12)} 100%)`
              : `linear-gradient(135deg, ${hexToRgba(theme.accent, isLight ? 0.12 : 0.14)} 0%, ${hexToRgba(theme.accent, 0.03)} 100%)`,
          border: `1px solid ${
            hover || justMixed
              ? hexToRgba(theme.accent, 0.72)
              : hexToRgba(theme.accent, isLight ? 0.28 : 0.26)
          }`,
          boxShadow:
            hover || justMixed
              ? `0 0 15px ${hexToRgba(theme.accent, isLight ? 0.25 : 0.36)}, inset 0 1px 0 rgba(255,255,255,${isLight ? 0.75 : 0.18})`
              : `inset 0 1px 0 rgba(255,255,255,${isLight ? 0.6 : 0.08})`,
          transition: "border-color 0.22s ease, box-shadow 0.26s ease, background 0.22s ease",
          animation: justMixed ? "tyro-flask-mix-pop 0.36s cubic-bezier(0.22, 1, 0.36, 1)" : "none",
          overflow: "hidden",
          flexShrink: 0,
        }}
      >
        <svg width="22" height="22" viewBox="0 0 28 28" fill="none" style={{ overflow: "visible" }}>
          <defs>
            <clipPath id={clipId}>
              <path d="M11.6 10.6 L16.4 10.6 L21.1 20.6 Q21.9 22.4 19.9 22.4 L8.1 22.4 Q6.1 22.4 6.9 20.6 Z" />
            </clipPath>
            <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={theme.accent} />
              <stop offset="100%" stopColor={secondary} />
            </linearGradient>
          </defs>

          {/* Gouttes qui tombent quand on renverse une fiole non vide */}
          {hover && hadLiquidOnHover && (
            <g key={`pour-${pourKey}`}>
              <circle
                cx="22.6"
                cy="14.5"
                r="1.35"
                fill={theme.accent}
                style={{
                  opacity: 0,
                  animation: "tyro-flask-drop-1 0.65s ease-in forwards",
                }}
              />
              <circle
                cx="21.7"
                cy="15.2"
                r="1.05"
                fill={secondary}
                style={{
                  opacity: 0,
                  animation: "tyro-flask-drop-2 0.72s ease-in forwards",
                }}
              />
            </g>
          )}

          {/* Fiole Erlenmeyer : reste renversée tant que la souris est dessus */}
          <g
            style={{
              transformOrigin: "14px 15px",
              transform: hover ? "rotate(112deg) translate(0.5px, -1px)" : "rotate(0deg)",
              transition: hover
                ? "transform 0.42s cubic-bezier(0.32, 0, 0.22, 1)"
                : "transform 0.48s cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            {/* Liquide et bulles clippés à l'intérieur du verre */}
            <g clipPath={`url(#${clipId})`}>
              <g
                style={{
                  transform: `translateY(${liquidY.toFixed(2)}px)`,
                  transition: hover
                    ? "transform 0.5s ease-in 0.08s"
                    : "transform 0.55s cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              >
                <path
                  d="M4 13.8 Q10 12.9 14 13.8 T24 13.8 L24 26 L4 26 Z"
                  fill={`url(#${gradId})`}
                  opacity={isLight ? 0.88 : 0.92}
                />
                <path
                  d="M5 13.9 Q10 13 14 13.9 T23 13.9"
                  stroke="rgba(255,255,255,0.48)"
                  strokeWidth="0.9"
                  fill="none"
                />
              </g>

              {/* Bulles de mélange déclenchées à chaque copie reçue */}
              {!hover && mixPulse > 0 && (
                <g key={`mix-${mixPulse}`}>
                  <circle
                    cx="12.2"
                    cy="20.2"
                    r="1.1"
                    fill="#FFFFFF"
                    style={{
                      opacity: 0,
                      animation: "tyro-flask-bubble-a 0.75s ease-out forwards",
                    }}
                  />
                  <circle
                    cx="16.0"
                    cy="20.6"
                    r="0.85"
                    fill="#FFFFFF"
                    style={{
                      opacity: 0,
                      animation: "tyro-flask-bubble-b 0.82s ease-out 0.1s forwards",
                    }}
                  />
                </g>
              )}

              {/* Micro-bulle calme au repos uniquement s'il y a du liquide */}
              {!hover && fillLevel > 0.15 && (
                <circle
                  cx="15.3"
                  cy="20.2"
                  r="0.8"
                  fill="#FFFFFF"
                  style={{
                    animation: "tyro-flask-idle-bubble 4s ease-in-out infinite",
                  }}
                />
              )}
            </g>

            {/* Contour en verre */}
            <path
              d="M11.2 5.4 V10.6 L6.3 20.8 Q5.3 22.9 7.8 22.9 H20.2 Q22.7 22.9 21.7 20.8 L16.8 10.6 V5.4"
              stroke={isLight ? "#1E293B" : "#F4F4F5"}
              strokeWidth="1.55"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={isLight ? 0.85 : 0.92}
            />
            {/* Col */}
            <line
              x1="9.8"
              y1="5.4"
              x2="18.2"
              y2="5.4"
              stroke={isLight ? "#1E293B" : "#F4F4F5"}
              strokeWidth="1.55"
              strokeLinecap="round"
              opacity={isLight ? 0.85 : 0.92}
            />
            {/* Reflet spéculaire du verre */}
            <path
              d="M11.6 13.4 L8.9 19.2"
              stroke="#FFFFFF"
              strokeWidth="1"
              strokeLinecap="round"
              opacity={isLight ? 0.65 : 0.35}
            />
          </g>
        </svg>
      </div>

      {/* Crisp wordmark — untouched, fixed width */}
      <div
        className="tyro-logo-wordmark"
        style={{
          display: "flex",
          alignItems: "baseline",
          fontFamily: theme.fontUI,
          fontSize: 13.5,
          letterSpacing: "0.06em",
          lineHeight: 1,
        }}
      >
        <span style={{ fontWeight: 700, color: C.t1 }}>TYRO</span>
        <span
          style={{
            fontWeight: 500,
            color: theme.accent,
            opacity: hover || justMixed ? 1 : 0.86,
            textShadow:
              hover || justMixed
                ? `0 0 12px ${hexToRgba(theme.accent, isLight ? 0.25 : 0.42)}`
                : "none",
            transition: "opacity 0.2s ease, text-shadow 0.24s ease",
          }}
        >
          LABS
        </span>
      </div>
    </div>
  );
}
