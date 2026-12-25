import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTheme } from "./theme";
import { hexToRgba } from "./colors";

export type CopyOrigin = { x: number; y: number };
export type CopyKind = "text" | "image" | "link" | "password" | "translation";

export type FlaskCounts = Record<CopyKind, number>;

const EMPTY_COUNTS: FlaskCounts = {
  text: 0,
  image: 0,
  link: 0,
  password: 0,
  translation: 0,
};

/** Couleur d'alchimie associée à chaque type d'élément copié. */
export function getAlchemyColor(kind: CopyKind, accent: string): string {
  switch (kind) {
    case "image":
      return "#A855F7"; // violet
    case "link":
      return "#10B981"; // émeraude
    case "password":
      return "#F59E0B"; // ambre
    case "translation":
      return "#6366F1"; // indigo
    case "text":
    default:
      return accent;
  }
}

interface FlaskStateValue {
  /** Niveau de remplissage actuel [0..1]. */
  fillLevel: number;
  /** Incrémenté à chaque impact d'un élément copié dans la fiole (déclenche bulles + onde). */
  mixPulse: number;
  /** Dernier type d'élément mélangé. */
  lastKind: CopyKind;
  /** Avant-dernier type mélangé (pour un dégradé alchimique progressif). */
  prevKind: CopyKind;
  /** Compteurs de la potion courante depuis la dernière distillation. */
  counts: FlaskCounts;
  totalCopies: number;
}

interface FlaskActionsValue {
  /** Vide / distille la fiole et remet la potion courante à zéro. */
  pourFlask: () => void;
  /** Lance une particule colorée depuis l'élément copié jusqu'à la fiole, puis la remplit à l'impact. */
  triggerCopyToFlask: (origin?: CopyOrigin | null, kind?: CopyKind) => void;
}

const INITIAL_FILL = 0.22;
const FILL_STEP = 0.14;
const FLIGHT_MS = 520;

const FlaskStateCtx = createContext<FlaskStateValue>({
  fillLevel: INITIAL_FILL,
  mixPulse: 0,
  lastKind: "text",
  prevKind: "text",
  counts: EMPTY_COUNTS,
  totalCopies: 0,
});

const FlaskActionsCtx = createContext<FlaskActionsValue>({
  pourFlask: () => {},
  triggerCopyToFlask: () => {},
});

/** Actions stables (ne déclenchent aucun re-render lorsque la fiole change de niveau). */
export const useFlaskActions = () => useContext(FlaskActionsCtx);

/** État visuel + actions (réservé au composant AnimatedLogo). */
export const useFlask = () => ({
  ...useContext(FlaskStateCtx),
  ...useContext(FlaskActionsCtx),
});

interface ActiveParticle {
  id: number;
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  startTime: number;
  kind: CopyKind;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function quadBezier(p0: number, p1: number, p2: number, t: number): number {
  const inv = 1 - t;
  return inv * inv * p0 + 2 * inv * t * p1 + t * t * p2;
}

function getFlaskTarget(): CopyOrigin | null {
  const el = document.querySelector("[data-tyro-flask-target]");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height * 0.42 };
}

export function getElementCenter(el: Element | null | undefined): CopyOrigin | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

export function FlaskProvider({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const [fillLevel, setFillLevel] = useState(INITIAL_FILL);
  const [mixPulse, setMixPulse] = useState(0);
  const [lastKind, setLastKind] = useState<CopyKind>("text");
  const [prevKind, setPrevKind] = useState<CopyKind>("text");
  const [counts, setCounts] = useState<FlaskCounts>(EMPTY_COUNTS);
  const [totalCopies, setTotalCopies] = useState(0);

  const particlesRef = useRef<ActiveParticle[]>([]);
  const nextIdRef = useRef(1);
  const rafRef = useRef<number | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const nodeMapRef = useRef<Map<number, HTMLDivElement>>(new Map());

  const accentRef = useRef(theme.accent);
  useEffect(() => {
    accentRef.current = theme.accent;
  }, [theme.accent]);

  const pourFlask = useCallback(() => {
    setFillLevel(0);
    setCounts(EMPTY_COUNTS);
    setTotalCopies(0);
  }, []);

  const absorbIntoFlask = useCallback((kind: CopyKind) => {
    setLastKind((current) => {
      setPrevKind(current);
      return kind;
    });
    setCounts((prev) => ({ ...prev, [kind]: prev[kind] + 1 }));
    setTotalCopies((n) => n + 1);
    setFillLevel((prev) => Math.min(1, Number((prev + FILL_STEP).toFixed(3))));
    setMixPulse((n) => n + 1);
  }, []);

  const removeParticleNode = useCallback((id: number) => {
    const node = nodeMapRef.current.get(id);
    if (node) {
      node.remove();
      nodeMapRef.current.delete(id);
    }
  }, []);

  const tick = useCallback(
    (now: number) => {
      const remaining: ActiveParticle[] = [];

      for (const p of particlesRef.current) {
        const rawT = (now - p.startTime) / FLIGHT_MS;
        if (rawT >= 1) {
          removeParticleNode(p.id);
          absorbIntoFlask(p.kind);
          continue;
        }

        const t = easeInOutCubic(Math.max(0, rawT));
        const x = quadBezier(p.sx, p.cx, p.tx, t);
        const y = quadBezier(p.sy, p.cy, p.ty, t);
        // Légère montée puis plongée fine dans le goulot de la fiole
        const scale = rawT < 0.15 ? 0.6 + (rawT / 0.15) * 0.5 : 1.1 - rawT * 0.62;
        const opacity = rawT > 0.85 ? Math.max(0, (1 - rawT) / 0.15) : 0.95;

        const container = nodeMapRef.current.get(p.id);
        if (container) {
          const head = container.children[0] as HTMLElement | undefined;
          const trail1 = container.children[1] as HTMLElement | undefined;
          const trail2 = container.children[2] as HTMLElement | undefined;

          if (head) {
            head.style.transform = `translate3d(${x - 5}px, ${y - 5}px, 0) scale(${scale.toFixed(3)})`;
            head.style.opacity = opacity.toFixed(3);
          }

          if (trail1) {
            const t1 = easeInOutCubic(Math.max(0, rawT - 0.065));
            const x1 = quadBezier(p.sx, p.cx, p.tx, t1);
            const y1 = quadBezier(p.sy, p.cy, p.ty, t1);
            trail1.style.transform = `translate3d(${x1 - 3.5}px, ${y1 - 3.5}px, 0) scale(${(scale * 0.72).toFixed(3)})`;
            trail1.style.opacity = (opacity * 0.55).toFixed(3);
          }

          if (trail2) {
            const t2 = easeInOutCubic(Math.max(0, rawT - 0.13));
            const x2 = quadBezier(p.sx, p.cx, p.tx, t2);
            const y2 = quadBezier(p.sy, p.cy, p.ty, t2);
            trail2.style.transform = `translate3d(${x2 - 2.5}px, ${y2 - 2.5}px, 0) scale(${(scale * 0.48).toFixed(3)})`;
            trail2.style.opacity = (opacity * 0.3).toFixed(3);
          }
        }

        remaining.push(p);
      }

      particlesRef.current = remaining;
      if (remaining.length > 0) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    },
    [absorbIntoFlask, removeParticleNode],
  );

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      nodeMapRef.current.forEach((n) => n.remove());
      nodeMapRef.current.clear();
    };
  }, []);

  const triggerCopyToFlask = useCallback(
    (origin?: CopyOrigin | null, kind: CopyKind = "text") => {
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const target = getFlaskTarget();

      if (reducedMotion || !target || !layerRef.current) {
        absorbIntoFlask(kind);
        return;
      }

      const start = origin ?? {
        x: window.innerWidth * 0.5,
        y: window.innerHeight * 0.45,
      };

      // Point de contrôle en arc doux vers le haut-gauche / haut-droite pour un vol organique
      const dx = target.x - start.x;
      const dy = target.y - start.y;
      const arcLift = Math.min(110, Math.max(36, Math.hypot(dx, dy) * 0.22));
      const cx = start.x + dx * 0.35 + (dx < 0 ? -24 : 24);
      const cy = Math.min(start.y, target.y) - arcLift * 0.35 + dy * 0.12;

      const id = nextIdRef.current++;
      const color = getAlchemyColor(kind, accentRef.current);

      const wrapper = document.createElement("div");
      wrapper.style.position = "fixed";
      wrapper.style.inset = "0";
      wrapper.style.pointerEvents = "none";

      const makeDot = (size: number, glow: number) => {
        const d = document.createElement("div");
        d.style.position = "fixed";
        d.style.top = "0";
        d.style.left = "0";
        d.style.width = `${size}px`;
        d.style.height = `${size}px`;
        d.style.borderRadius = "50%";
        d.style.background = color;
        d.style.boxShadow = `0 0 ${glow}px ${hexToRgba(color, 0.75)}`;
        d.style.willChange = "transform, opacity";
        d.style.opacity = "0";
        return d;
      };

      wrapper.appendChild(makeDot(10, 12));
      wrapper.appendChild(makeDot(7, 8));
      wrapper.appendChild(makeDot(5, 5));
      layerRef.current.appendChild(wrapper);
      nodeMapRef.current.set(id, wrapper);

      particlesRef.current.push({
        id,
        sx: start.x,
        sy: start.y,
        cx,
        cy,
        tx: target.x,
        ty: target.y,
        startTime: performance.now(),
        kind,
      });

      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(tick);
      }
    },
    [absorbIntoFlask, tick],
  );

  const stateValue = useMemo(
    () => ({ fillLevel, mixPulse, lastKind, prevKind, counts, totalCopies }),
    [fillLevel, mixPulse, lastKind, prevKind, counts, totalCopies],
  );
  const actionsValue = useMemo(
    () => ({ pourFlask, triggerCopyToFlask }),
    [pourFlask, triggerCopyToFlask],
  );

  return (
    <FlaskActionsCtx.Provider value={actionsValue}>
      <FlaskStateCtx.Provider value={stateValue}>
        {children}
        <div
          ref={layerRef}
          aria-hidden="true"
          style={{
            position: "fixed",
            inset: 0,
            pointerEvents: "none",
            zIndex: 950,
            overflow: "hidden",
          }}
        />
      </FlaskStateCtx.Provider>
    </FlaskActionsCtx.Provider>
  );
}
