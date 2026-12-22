import { useId, useRef, useState } from "react";
import { useTheme } from "../../lib/theme";
import { C, hexToRgba } from "../../lib/colors";

const CYCLE_DURATION = "2.1s";

/**
 * Logo TyroLabs — fiole Erlenmeyer de labo dans un badge verre + wordmark typographique.
 * Au survol : la fiole pivote pour se vider (gouttes), revient droite puis se reremplit
 * progressivement avec micro-bulles. Si la souris quitte en cours de cycle, le cycle
 * s'achève proprement sans coupure sèche.
 */
export function AnimatedLogo() {
  const theme = useTheme();
  const [hover, setHover] = useState(false);
  const [pouring, setPouring] = useState(false);
  const hoverRef = useRef(false);
  const rawId = useId().replace(/:/g, "");
  const clipId = `tyro-flask-clip-${rawId}`;
  const gradId = `tyro-flask-grad-${rawId}`;
  const isLight = Boolean(theme.light);

  const handleEnter = () => {
    hoverRef.current = true;
    setHover(true);
    setPouring(true);
  };

  const handleLeave = () => {
    hoverRef.current = false;
    setHover(false);
  };

  const handleCycleEnd = () => {
    if (!hoverRef.current) {
      setPouring(false);
    }
  };

  const secondary = theme.accentSecondary ?? theme.accent;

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
      {/* Lab glass badge housing the animated Erlenmeyer flask */}
      <div
        className="tyro-logo-badge"
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: hover
            ? `linear-gradient(135deg, ${hexToRgba(theme.accent, isLight ? 0.18 : 0.22)} 0%, ${hexToRgba(secondary, isLight ? 0.08 : 0.1)} 100%)`
            : `linear-gradient(135deg, ${hexToRgba(theme.accent, isLight ? 0.12 : 0.14)} 0%, ${hexToRgba(theme.accent, 0.03)} 100%)`,
          border: `1px solid ${hover ? hexToRgba(theme.accent, 0.65) : hexToRgba(theme.accent, isLight ? 0.28 : 0.26)}`,
          boxShadow: hover
            ? `0 0 14px ${hexToRgba(theme.accent, isLight ? 0.22 : 0.3)}, inset 0 1px 0 rgba(255,255,255,${isLight ? 0.75 : 0.16})`
            : `inset 0 1px 0 rgba(255,255,255,${isLight ? 0.6 : 0.08})`,
          transition: "border-color 0.24s ease, box-shadow 0.28s ease, background 0.24s ease",
          overflow: "hidden",
          flexShrink: 0,
        }}
      >
        <svg width="22" height="22" viewBox="0 0 28 28" fill="none" style={{ overflow: "visible" }}>
          <defs>
            {/* Interior clip of the Erlenmeyer flask */}
            <clipPath id={clipId}>
              <path d="M11.6 10.6 L16.4 10.6 L21.1 20.6 Q21.9 22.4 19.9 22.4 L8.1 22.4 Q6.1 22.4 6.9 20.6 Z" />
            </clipPath>
            <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={theme.accent} />
              <stop offset="100%" stopColor={secondary} />
            </linearGradient>
          </defs>

          {/* Pouring droplets emerging from the spout while tilted */}
          {pouring && (
            <g>
              <circle
                cx="22.8"
                cy="14.5"
                r="1.35"
                fill={theme.accent}
                style={{
                  animation: `tyro-flask-drop-1 ${CYCLE_DURATION} ease-in infinite`,
                }}
              />
              <circle
                cx="21.8"
                cy="15.2"
                r="1.05"
                fill={secondary}
                style={{
                  animation: `tyro-flask-drop-2 ${CYCLE_DURATION} ease-in infinite`,
                }}
              />
            </g>
          )}

          {/* Tilting Erlenmeyer flask assembly */}
          <g
            onAnimationIteration={handleCycleEnd}
            style={{
              transformOrigin: "14px 15px",
              animation: pouring
                ? `tyro-flask-tilt ${CYCLE_DURATION} cubic-bezier(0.32, 0, 0.22, 1) infinite`
                : "none",
            }}
          >
            {/* Clipped liquid & bubbles */}
            <g clipPath={`url(#${clipId})`}>
              <g
                style={{
                  animation: pouring
                    ? `tyro-flask-liquid ${CYCLE_DURATION} ease-in-out infinite`
                    : "none",
                }}
              >
                {/* Main liquid body */}
                <path
                  d="M4 15.1 Q10 14.2 14 15.1 T24 15.1 L24 25 L4 25 Z"
                  fill={`url(#${gradId})`}
                  opacity={isLight ? 0.88 : 0.92}
                />
                {/* Soft meniscus highlight */}
                <path
                  d="M5 15.2 Q10 14.3 14 15.2 T23 15.2"
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth="0.9"
                  fill="none"
                />
              </g>

              {/* Micro-bubbles during progressive refill (or subtle idle bubble) */}
              {pouring ? (
                <>
                  <circle
                    cx="12.2"
                    cy="19.8"
                    r="1.05"
                    fill="#FFFFFF"
                    style={{
                      animation: `tyro-flask-bubble-a ${CYCLE_DURATION} ease-out infinite`,
                    }}
                  />
                  <circle
                    cx="16.1"
                    cy="20.4"
                    r="0.85"
                    fill="#FFFFFF"
                    style={{
                      animation: `tyro-flask-bubble-b ${CYCLE_DURATION} ease-out infinite`,
                    }}
                  />
                </>
              ) : (
                <circle
                  cx="15.3"
                  cy="19.6"
                  r="0.85"
                  fill="#FFFFFF"
                  style={{
                    animation: "tyro-flask-idle-bubble 3.6s ease-in-out infinite",
                  }}
                />
              )}
            </g>

            {/* Crisp glass flask outline */}
            <path
              d="M11.2 5.4 V10.6 L6.3 20.8 Q5.3 22.9 7.8 22.9 H20.2 Q22.7 22.9 21.7 20.8 L16.8 10.6 V5.4"
              stroke={isLight ? "#1E293B" : "#F4F4F5"}
              strokeWidth="1.55"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={isLight ? 0.85 : 0.92}
            />
            {/* Rim of neck */}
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
            {/* Delicate glass specular reflection on left wall */}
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

      {/* Crisp wordmark — untouched, fixed width, hidden on < 580px */}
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
            opacity: hover ? 1 : 0.86,
            textShadow: hover ? `0 0 12px ${hexToRgba(theme.accent, isLight ? 0.25 : 0.4)}` : "none",
            transition: "opacity 0.2s ease, text-shadow 0.24s ease",
          }}
        >
          LABS
        </span>
      </div>
    </div>
  );
}
