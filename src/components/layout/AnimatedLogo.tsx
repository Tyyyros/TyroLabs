import { useEffect, useRef, useState } from "react";
import { useTheme } from "../../lib/theme";
import { useFlask } from "../../lib/flask-fx";
import { C, hexToRgba } from "../../lib/colors";

interface Pt2 {
  x: number;
  y: number;
}

interface Pt3 {
  x: number;
  y: number;
  z: number;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

function parseHex(hex: string): RGB {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  return {
    r: parseInt(full.slice(0, 2), 16) || 59,
    g: parseInt(full.slice(2, 4), 16) || 130,
    b: parseInt(full.slice(4, 6), 16) || 246,
  };
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  };
}

function toCss(c: RGB, alpha = 1): string {
  const r = Math.max(0, Math.min(255, Math.round(c.r)));
  const g = Math.max(0, Math.min(255, Math.round(c.g)));
  const b = Math.max(0, Math.min(255, Math.round(c.b)));
  return alpha >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

function cubicPoint(p0: Pt2, p1: Pt2, p2: Pt2, p3: Pt2, t: number): Pt2 {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  return {
    x: u2 * u * p0.x + 3 * u2 * t * p1.x + 3 * u * t2 * p2.x + t2 * t * p3.x,
    y: u2 * u * p0.y + 3 * u2 * t * p1.y + 3 * u * t2 * p2.y + t2 * t * p3.y,
  };
}

/**
 * Contour 2D haute précision de l'étoile organique 8 branches TyroLabs
 * dans [-1, 1] (sens horaire en coordonnées écran Y vers le bas).
 */
function buildStarContour(): Pt2[] {
  const P = (x: number, y: number): Pt2 => ({
    x: (x - 500) / 485,
    y: (y - 500) / 485,
  });

  const pts: Pt2[] = [];
  const pushCubic = (a: Pt2, b: Pt2, c: Pt2, d: Pt2, steps: number) => {
    for (let i = 0; i < steps; i++) {
      pts.push(cubicPoint(a, b, c, d, i / steps));
    }
  };
  const pushLine = (a: Pt2, b: Pt2, steps: number) => {
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  };

  pushCubic(P(475, 56), P(475, 20), P(525, 20), P(525, 56), 6);
  pushLine(P(525, 56), P(525, 312), 2);
  pushCubic(P(525, 312), P(528, 396), P(572, 405), P(654, 365), 6);
  pushLine(P(654, 365), P(870, 260), 2);
  pushCubic(P(870, 260), P(904, 243), P(926, 287), P(892, 304), 6);
  pushLine(P(892, 304), P(716, 392), 2);
  pushCubic(P(716, 392), P(656, 424), P(660, 474), P(732, 476), 6);
  pushLine(P(732, 476), P(944, 476), 2);
  pushCubic(P(944, 476), P(982, 476), P(982, 524), P(944, 524), 6);
  pushLine(P(944, 524), P(732, 524), 2);
  pushCubic(P(732, 524), P(660, 526), P(656, 576), P(716, 608), 6);
  pushLine(P(716, 608), P(892, 696), 2);
  pushCubic(P(892, 696), P(926, 713), P(904, 757), P(870, 740), 6);
  pushLine(P(870, 740), P(654, 635), 2);
  pushCubic(P(654, 635), P(572, 595), P(528, 604), P(525, 688), 6);
  pushLine(P(525, 688), P(525, 944), 2);
  pushCubic(P(525, 944), P(525, 980), P(475, 980), P(475, 944), 6);
  pushLine(P(475, 944), P(475, 688), 2);
  pushCubic(P(475, 688), P(472, 604), P(428, 595), P(346, 635), 6);
  pushLine(P(346, 635), P(130, 740), 2);
  pushCubic(P(130, 740), P(96, 757), P(74, 713), P(108, 696), 6);
  pushLine(P(108, 696), P(284, 608), 2);
  pushCubic(P(284, 608), P(344, 576), P(340, 526), P(268, 524), 6);
  pushLine(P(268, 524), P(56, 524), 2);
  pushCubic(P(56, 524), P(18, 524), P(18, 476), P(56, 476), 6);
  pushLine(P(56, 476), P(268, 476), 2);
  pushCubic(P(268, 476), P(340, 474), P(344, 424), P(284, 392), 6);
  pushLine(P(284, 392), P(108, 304), 2);
  pushCubic(P(108, 304), P(74, 287), P(96, 243), P(130, 260), 6);
  pushLine(P(130, 260), P(346, 365), 2);
  pushCubic(P(346, 365), P(428, 405), P(472, 396), P(475, 312), 6);
  pushLine(P(475, 312), P(475, 56), 2);

  return pts;
}

const STAR_CONTOUR: Pt2[] = buildStarContour();
const EDGE_NORMALS: Pt2[] = STAR_CONTOUR.map((a, i) => {
  const b = STAR_CONTOUR[(i + 1) % STAR_CONTOUR.length];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dy / len, y: -dx / len };
});

// Normales lissées par sommet (moyenne des 2 arêtes adjacentes) pour un biseau arrondi sans cassure.
const VERTEX_NORMALS: Pt2[] = STAR_CONTOUR.map((_, i) => {
  const nPrev = EDGE_NORMALS[(i - 1 + STAR_CONTOUR.length) % STAR_CONTOUR.length];
  const nNext = EDGE_NORMALS[i];
  const nx = nPrev.x + nNext.x;
  const ny = nPrev.y + nNext.y;
  const len = Math.hypot(nx, ny) || 1;
  return { x: nx / len, y: ny / len };
});

// Profil 3D affiné à bords arrondis (4 anneaux : cap avant → épaule arrondie avant →
// épaule arrondie arrière → cap arrière).
const RING_SPECS: ReadonlyArray<{ inset: number; z: number }> = [
  { inset: 0.019, z: 0.105 }, // 0 : face avant (légèrement rentrée pour le biseau)
  { inset: 0.004, z: 0.064 }, // 1 : épaule arrondie avant
  { inset: 0.004, z: -0.064 }, // 2 : épaule arrondie arrière
  { inset: 0.019, z: -0.105 }, // 3 : face arrière
];

// Les 3 bandes latérales formant le profil arrondi (biseau avant, flanc fin, biseau arrière)
const BAND_SPECS: ReadonlyArray<{ r0: number; r1: number; nxy: number; nz: number }> = [
  { r0: 0, r1: 1, nxy: 0.66, nz: 0.75 }, // biseau arrondi avant
  { r0: 1, r1: 2, nxy: 1.0, nz: 0.0 }, // tranche centrale fine
  { r0: 2, r1: 3, nxy: 0.66, nz: -0.75 }, // biseau arrondi arrière
];

const RING_LOCAL: Pt3[][] = RING_SPECS.map((spec) =>
  STAR_CONTOUR.map((pt, i) => ({
    x: pt.x - VERTEX_NORMALS[i].x * spec.inset,
    y: pt.y - VERTEX_NORMALS[i].y * spec.inset,
    z: spec.z,
  })),
);

const LIGHT_KEY: Pt3 = (() => {
  const x = -0.4, y = -0.5, z = 0.77;
  const l = Math.hypot(x, y, z);
  return { x: x / l, y: y / l, z: z / l };
})();

const LIGHT_RIM: Pt3 = (() => {
  const x = 0.64, y = 0.36, z = 0.68;
  const l = Math.hypot(x, y, z);
  return { x: x / l, y: y / l, z: z / l };
})();

function rotatePoint(p: Pt3, cosY: number, sinY: number, cosX: number, sinX: number): Pt3 {
  const x1 = p.x * cosY + p.z * sinY;
  const z1 = -p.x * sinY + p.z * cosY;
  const y2 = p.y * cosX - z1 * sinX;
  const z2 = p.y * sinX + z1 * cosX;
  return { x: x1, y: y2, z: z2 };
}

/**
 * Logo TyroLabs — modèle 3D extrudé fin à bords arrondis et rendu mat velouté
 * (Lambert diffus sans reflets spéculaires) avec boost de spin à l'impact des copies.
 */
export function AnimatedLogo() {
  const theme = useTheme();
  const { mixPulse } = useFlask();
  const [hover, setHover] = useState(false);
  const [pulsing, setPulsing] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const hoverRef = useRef(false);
  const boostVelRef = useRef(0);
  const boostHoldRef = useRef(0);
  const comboRef = useRef(0);
  const themeRef = useRef({
    accent: parseHex(theme.accent),
    secondary: parseHex(theme.accentSecondary ?? theme.accent),
    isLight: Boolean(theme.light),
  });

  useEffect(() => {
    themeRef.current = {
      accent: parseHex(theme.accent),
      secondary: parseHex(theme.accentSecondary ?? theme.accent),
      isLight: Boolean(theme.light),
    };
  }, [theme.accent, theme.accentSecondary, theme.light]);

  useEffect(() => {
    hoverRef.current = hover;
  }, [hover]);

  useEffect(() => {
    if (mixPulse === 0) return;
    // Combo cumulatif : plus l'utilisateur spam les copies, plus l'étoile accélère
    // vite et maintient sa vitesse longtemps avant de décélérer en douceur.
    comboRef.current = Math.min(20, comboRef.current + 1);
    const combo = comboRef.current;
    const impulse = 1.15 + Math.min(combo, 10) * 0.14;
    boostVelRef.current = Math.min(10, boostVelRef.current + impulse);
    boostHoldRef.current = Math.min(12, boostHoldRef.current + 0.45 + combo * 0.1);
    setPulsing(true);
    if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => {
      setPulsing(false);
      pulseTimerRef.current = null;
    }, 440);
  }, [mixPulse]);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const LOGICAL = 28;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(LOGICAL * dpr);
    canvas.height = Math.round(LOGICAL * dpr);

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const CAM_DIST = 4.6;
    const TILT_X = 0.14;
    const cosX = Math.cos(TILT_X);
    const sinX = Math.sin(TILT_X);

    const N = STAR_CONTOUR.length;
    const projRings: Pt3[][] = RING_SPECS.map(() => new Array<Pt3>(N));
    const quads: Array<{
      r0: number;
      r1: number;
      idx: number;
      avgZ: number;
      nx: number;
      ny: number;
      nz: number;
    }> = [];

    let angleY = 0.45;
    let lastTs = performance.now();
    let rafId = 0;

    const drawFrame = (aY: number) => {
      const { accent, secondary, isLight } = themeRef.current;
      const deepShade: RGB = isLight
        ? mixRgb(accent, { r: 16, g: 24, b: 42 }, 0.44)
        : mixRgb(accent, { r: 10, g: 16, b: 30 }, 0.56);
      const softTint: RGB = mixRgb(accent, secondary, 0.35);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, LOGICAL, LOGICAL);

      const cx = LOGICAL * 0.5;
      const cy = LOGICAL * 0.5;
      const scalePx = LOGICAL * 0.43;

      const cosY = Math.cos(aY);
      const sinY = Math.sin(aY);

      // Projection des 4 anneaux du profil 3D arrondi
      for (let r = 0; r < RING_LOCAL.length; r++) {
        const ring = RING_LOCAL[r];
        const out = projRings[r];
        for (let i = 0; i < N; i++) {
          const rot = rotatePoint(ring[i], cosY, sinY, cosX, sinX);
          const p = CAM_DIST / (CAM_DIST - rot.z);
          out[i] = { x: cx + rot.x * p * scalePx, y: cy + rot.y * p * scalePx, z: rot.z };
        }
      }

      // 1) Collecte et tri en profondeur des 3 bandes (rendu mat diffus pur, zéro spéculaire)
      quads.length = 0;
      for (let b = 0; b < BAND_SPECS.length; b++) {
        const band = BAND_SPECS[b];
        const p0 = projRings[band.r0];
        const p1 = projRings[band.r1];
        for (let i = 0; i < N; i++) {
          const next = (i + 1) % N;
          const n2 = EDGE_NORMALS[i];
          const rn = rotatePoint(
            { x: n2.x * band.nxy, y: n2.y * band.nxy, z: band.nz },
            cosY,
            sinY,
            cosX,
            sinX,
          );
          if (rn.z < -0.14) continue;
          const avgZ = (p0[i].z + p0[next].z + p1[i].z + p1[next].z) * 0.25;
          quads.push({
            r0: band.r0,
            r1: band.r1,
            idx: i,
            avgZ,
            nx: rn.x,
            ny: rn.y,
            nz: rn.z,
          });
        }
      }
      quads.sort((a, b) => a.avgZ - b.avgZ);

      for (let q = 0; q < quads.length; q++) {
        const sq = quads[q];
        const p0 = projRings[sq.r0];
        const p1 = projRings[sq.r1];
        const i = sq.idx;
        const next = (i + 1) % N;

        const diff = Math.max(0, sq.nx * LIGHT_KEY.x + sq.ny * LIGHT_KEY.y + sq.nz * LIGHT_KEY.z);
        const rim = Math.max(0, sq.nx * LIGHT_RIM.x + sq.ny * LIGHT_RIM.y + sq.nz * LIGHT_RIM.z);

        // Ombrage Lambert doux sans aucun point brillant spéculaire
        let col = mixRgb(deepShade, accent, 0.42 + diff * 0.54);
        col = mixRgb(col, secondary, rim * 0.26);
        const css = toCss(col);

        ctx.beginPath();
        ctx.moveTo(p0[i].x, p0[i].y);
        ctx.lineTo(p0[next].x, p0[next].y);
        ctx.lineTo(p1[next].x, p1[next].y);
        ctx.lineTo(p1[i].x, p1[i].y);
        ctx.closePath();
        ctx.fillStyle = css;
        ctx.fill();
        ctx.strokeStyle = css;
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }

      // 2) Face visible vers la caméra (finition mate uniforme, sans reflet brillant)
      const frontNormal = rotatePoint({ x: 0, y: 0, z: 1 }, cosY, sinY, cosX, sinX);
      const useFront = frontNormal.z >= 0;
      const capPts = useFront ? projRings[0] : projRings[3];
      const capN = useFront
        ? frontNormal
        : { x: -frontNormal.x, y: -frontNormal.y, z: -frontNormal.z };

      if (capN.z > 0.01) {
        const capDiff = Math.max(
          0,
          capN.x * LIGHT_KEY.x + capN.y * LIGHT_KEY.y + capN.z * LIGHT_KEY.z,
        );
        const shade = 0.5 + capDiff * 0.46;
        const grad = ctx.createLinearGradient(2, 2, LOGICAL - 2, LOGICAL - 2);
        const topCol = mixRgb(deepShade, accent, Math.min(1, shade + 0.06));
        const midCol = mixRgb(deepShade, accent, shade);
        const botCol = mixRgb(deepShade, softTint, Math.max(0.32, shade - 0.1));
        grad.addColorStop(0, toCss(topCol));
        grad.addColorStop(0.55, toCss(midCol));
        grad.addColorStop(1, toCss(botCol));

        ctx.beginPath();
        ctx.moveTo(capPts[0].x, capPts[0].y);
        for (let i = 1; i < N; i++) {
          ctx.lineTo(capPts[i].x, capPts[i].y);
        }
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      }

      ctx.restore();
    };

    if (reducedMotion) {
      drawFrame(0.45);
      return;
    }

    const FRAME_IDLE_MS = 1000 / 32; // ~30 FPS au repos
    const FRAME_BOOST_MS = 1000 / 60; // 60 FPS fluide pendant l'accélération post-copie
    let lastDrawTs = 0;
    let running = false;

    const shouldRun = () => !document.hidden && document.hasFocus();

    const loop = (now: number) => {
      rafId = 0;
      if (!shouldRun()) {
        running = false;
        return;
      }
      const boosting = boostVelRef.current > 0.05;
      const minMs = boosting ? FRAME_BOOST_MS : FRAME_IDLE_MS;
      if (now - lastDrawTs >= minMs) {
        const dt = Math.min(0.08, (now - lastTs) / 1000);
        lastTs = now;
        lastDrawTs = now;
        const baseSpeed = hoverRef.current ? 1.35 : 0.78;
        const speed = baseSpeed + boostVelRef.current;
        angleY = (angleY + dt * speed) % (Math.PI * 2);
        if (boostHoldRef.current > 0) {
          boostHoldRef.current = Math.max(0, boostHoldRef.current - dt);
        } else if (boostVelRef.current > 0.02) {
          const decayRate = Math.max(0.32, 0.95 - comboRef.current * 0.04);
          boostVelRef.current *= Math.exp(-dt * decayRate);
        } else {
          boostVelRef.current = 0;
          comboRef.current = 0;
        }
        drawFrame(angleY);
      }
      rafId = requestAnimationFrame(loop);
    };

    const startLoop = () => {
      if (running || !shouldRun()) return;
      running = true;
      lastTs = performance.now();
      lastDrawTs = 0;
      rafId = requestAnimationFrame(loop);
    };

    const stopLoop = () => {
      running = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onVisibilityOrFocus = () => {
      if (shouldRun()) startLoop();
      else stopLoop();
    };

    drawFrame(angleY);
    if (shouldRun()) startLoop();

    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener("focus", onVisibilityOrFocus);
    window.addEventListener("blur", onVisibilityOrFocus);

    return () => {
      stopLoop();
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("focus", onVisibilityOrFocus);
      window.removeEventListener("blur", onVisibilityOrFocus);
    };
  }, []);

  const isLight = Boolean(theme.light);
  const accent = theme.accent;

  return (
    <div
      className="tyro-logo"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        cursor: "default",
        pointerEvents: "auto",
        userSelect: "none",
        flexShrink: 0,
      }}
    >
      {/* Modèle 3D extrudé fin à bords arrondis de l'étoile TyroLabs */}
      <div
        data-tyro-flask-target="1"
        style={{
          width: 28,
          height: 28,
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          animation: pulsing ? "tyro-star-pulse 0.42s cubic-bezier(0.22, 1, 0.36, 1)" : "none",
        }}
      >
        <canvas
          ref={canvasRef}
          style={{
            width: 28,
            height: 28,
            display: "block",
            filter: `drop-shadow(0 0 ${hover || pulsing ? 7 : 4}px ${hexToRgba(
              accent,
              isLight ? (hover || pulsing ? 0.38 : 0.2) : hover || pulsing ? 0.62 : 0.36,
            )})`,
            transition: "filter 0.25s ease",
          }}
        />
      </div>

      {/* Crisp wordmark — fixed width */}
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
            color: accent,
            opacity: hover || pulsing ? 1 : 0.88,
            textShadow:
              hover || pulsing
                ? `0 0 12px ${hexToRgba(accent, isLight ? 0.24 : 0.44)}`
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
