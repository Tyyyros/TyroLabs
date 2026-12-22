import { useState } from "react";
import { useTheme } from "../../lib/theme";
import { C, hexToRgba } from "../../lib/colors";

/**
 * Logo TyroLabs — emblème géométrique minimaliste + wordmark typographique.
 * Sobre au repos, micro-interaction fluide au survol (rotation précise du prisme,
 * lueur d'accent discrète sur le badge et reflet doux sur le wordmark).
 */
export function AnimatedLogo() {
  const theme = useTheme();
  const [hover, setHover] = useState(false);
  const isLight = Boolean(theme.light);

  return (
    <div
      className="tyro-logo"
      data-hovered={hover ? "1" : "0"}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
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
      {/* Geometric prism badge */}
      <div
        className="tyro-logo-badge"
        style={{
          width: 26,
          height: 26,
          borderRadius: 7,
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: hover
            ? `linear-gradient(135deg, ${hexToRgba(theme.accent, isLight ? 0.2 : 0.24)} 0%, ${hexToRgba(theme.accentSecondary ?? theme.accent, isLight ? 0.08 : 0.1)} 100%)`
            : `linear-gradient(135deg, ${hexToRgba(theme.accent, isLight ? 0.14 : 0.16)} 0%, ${hexToRgba(theme.accent, 0.04)} 100%)`,
          border: `1px solid ${hover ? hexToRgba(theme.accent, 0.65) : hexToRgba(theme.accent, isLight ? 0.3 : 0.28)}`,
          boxShadow: hover
            ? `0 0 14px ${hexToRgba(theme.accent, isLight ? 0.22 : 0.3)}, inset 0 1px 0 rgba(255,255,255,${isLight ? 0.7 : 0.16})`
            : `inset 0 1px 0 rgba(255,255,255,${isLight ? 0.6 : 0.08})`,
          transition: "border-color 0.24s ease, box-shadow 0.28s ease, background 0.24s ease",
          overflow: "hidden",
          flexShrink: 0,
        }}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          style={{
            transform: hover ? "rotate(90deg) scale(1.06)" : "rotate(0deg) scale(1)",
            transition: "transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          {/* Precision 4-point architectural spark */}
          <path
            d="M12 2.5C12.7 8.4 15.6 11.3 21.5 12C15.6 12.7 12.7 15.6 12 21.5C11.3 15.6 8.4 12.7 2.5 12C8.4 11.3 11.3 8.4 12 2.5Z"
            fill={theme.accent}
          />
          <circle
            cx="12"
            cy="12"
            r="2"
            fill={isLight ? "#FFFFFF" : theme.bg}
            opacity="0.92"
          />
        </svg>

        {/* Soft diagonal sheen sweep on hover */}
        <span
          aria-hidden="true"
          className="tyro-logo-sheen"
          style={{
            position: "absolute",
            inset: 0,
            background:
              "linear-gradient(120deg, transparent 25%, rgba(255,255,255,0.35) 50%, transparent 75%)",
            transform: hover ? "translateX(120%)" : "translateX(-120%)",
            transition: hover ? "transform 0.55s cubic-bezier(0.22, 1, 0.36, 1)" : "none",
            pointerEvents: "none",
          }}
        />
      </div>

      {/* Crisp wordmark — hidden automatically on ultra-narrow windows (< 560px) */}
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
