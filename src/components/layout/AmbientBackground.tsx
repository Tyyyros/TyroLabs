import { memo } from "react";
import { useTheme } from "../../lib/theme";
import { hexToRgba } from "../../lib/colors";

interface Props {
  enabled: boolean;
}

/**
 * Couche de fond ambiante légère (`pointer-events: none`), assortie à chaque
 * thème : deux halos radiaux doux (sans `filter: blur` coûteux) + micro-texture
 * optionnelle (points ou grille technique) masquée vers le centre.
 */
export const AmbientBackground = memo(function AmbientBackground({ enabled }: Props) {
  const theme = useTheme();
  if (!enabled) return null;

  const isLight = Boolean(theme.light);
  const primary = theme.accent;
  const secondary = theme.accentSecondary ?? theme.accent;

  const primaryAlpha = isLight ? 0.11 : 0.085;
  const secondaryAlpha = isLight ? 0.08 : 0.055;

  const patternBg = (() => {
    const ink = isLight ? "rgba(15, 23, 42, 0.055)" : "rgba(255, 255, 255, 0.04)";
    if (theme.pattern === "dots") {
      return {
        backgroundImage: `radial-gradient(${ink} 1px, transparent 1px)`,
        backgroundSize: "20px 20px",
      };
    }
    if (theme.pattern === "grid") {
      return {
        backgroundImage: `linear-gradient(${ink} 1px, transparent 1px), linear-gradient(90deg, ${ink} 1px, transparent 1px)`,
        backgroundSize: "28px 28px",
      };
    }
    if (theme.pattern === "grain") {
      return {
        backgroundImage: `radial-gradient(${hexToRgba(primary, isLight ? 0.07 : 0.045)} 0.8px, transparent 0.8px)`,
        backgroundSize: "14px 14px",
      };
    }
    return null;
  })();

  return (
    <div
      aria-hidden="true"
      className="tyro-ambient-layer"
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        overflow: "hidden",
        zIndex: 0,
      }}
    >
      {/* Top-right primary halo — pur radial-gradient (zéro blur GPU) */}
      <div
        style={{
          position: "absolute",
          top: "-28%",
          right: "-18%",
          width: "76%",
          height: "82%",
          background: `radial-gradient(ellipse at center, ${hexToRgba(primary, primaryAlpha)} 0%, ${hexToRgba(primary, primaryAlpha * 0.42)} 38%, transparent 72%)`,
          transition: "background 0.4s ease",
        }}
      />

      {/* Bottom-left secondary halo */}
      <div
        style={{
          position: "absolute",
          bottom: "-32%",
          left: "-16%",
          width: "72%",
          height: "76%",
          background: `radial-gradient(ellipse at center, ${hexToRgba(secondary, secondaryAlpha)} 0%, ${hexToRgba(secondary, secondaryAlpha * 0.4)} 40%, transparent 74%)`,
          transition: "background 0.4s ease",
        }}
      />

      {/* Subtle architectural micro-pattern */}
      {patternBg && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            ...patternBg,
            maskImage: "radial-gradient(ellipse 85% 85% at 50% 45%, black 30%, transparent 100%)",
            WebkitMaskImage:
              "radial-gradient(ellipse 85% 85% at 50% 45%, black 30%, transparent 100%)",
          }}
        />
      )}
    </div>
  );
});
