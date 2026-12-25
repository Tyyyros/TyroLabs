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

function getParticleColor(kind: CopyKind, accent: string): string {
  switch (kind) {
    case "image":
      return "#A855F7";
    case "link":
      return "#10B981";
    case "password":
      return "#F59E0B";
    case "translation":
      return "#6366F1";
    case "text":
    default:
      return accent;
  }
}

interface FlaskStateValue {
  /** Incrémenté à chaque impact d'une particule sur le logo 3D (déclenche le pulse). */
  mixPulse: number;
}

interface FlaskActionsValue {
  /** Lance une particule colorée depuis l'élément copié jusqu'au logo 3D. */
  triggerCopyToFlask: (origin?: CopyOrigin | null, kind?: CopyKind) => void;
}

const FLIGHT_MS = 520;

const FlaskStateCtx = createContext<FlaskStateValue>({ mixPulse: 0 });
const FlaskActionsCtx = createContext<FlaskActionsValue>({ triggerCopyToFlask: () => {} });

/** Actions stables (ne déclenchent aucun re-render lorsque `mixPulse` change). */
export const useFlaskActions = () => useContext(FlaskActionsCtx);

/** État visuel minimal consommé par `AnimatedLogo`. */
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
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function quadBezier(p0: number, p1: number, p2: number, t: number): number {
  const inv = 1 - t;
  return inv * inv * p0 + 2 * inv * t * p1 + t * t * p2;
}

function getLogoTarget(): CopyOrigin | null {
  const el = document.querySelector("[data-tyro-flask-target]");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height * 0.48 };
}

export function getElementCenter(el: Element | null | undefined): CopyOrigin | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

export function FlaskProvider({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const [mixPulse, setMixPulse] = useState(0);

  const particlesRef = useRef<ActiveParticle[]>([]);
  const nextIdRef = useRef(1);
  const rafRef = useRef<number | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const nodeMapRef = useRef<Map<number, HTMLDivElement>>(new Map());

  const accentRef = useRef(theme.accent);
  useEffect(() => {
    accentRef.current = theme.accent;
  }, [theme.accent]);

  const pulseLogo = useCallback(() => {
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
          pulseLogo();
          continue;
        }

        const t = easeInOutCubic(Math.max(0, rawT));
        const x = quadBezier(p.sx, p.cx, p.tx, t);
        const y = quadBezier(p.sy, p.cy, p.ty, t);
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
    [pulseLogo, removeParticleNode],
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
      const target = getLogoTarget();

      if (reducedMotion || !target || !layerRef.current) {
        pulseLogo();
        return;
      }

      const start = origin ?? {
        x: window.innerWidth * 0.5,
        y: window.innerHeight * 0.45,
      };

      const dx = target.x - start.x;
      const dy = target.y - start.y;
      const arcLift = Math.min(110, Math.max(36, Math.hypot(dx, dy) * 0.22));
      const cx = start.x + dx * 0.35 + (dx < 0 ? -24 : 24);
      const cy = Math.min(start.y, target.y) - arcLift * 0.35 + dy * 0.12;

      const id = nextIdRef.current++;
      const color = getParticleColor(kind, accentRef.current);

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
      });

      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(tick);
      }
    },
    [pulseLogo, tick],
  );

  const stateValue = useMemo(() => ({ mixPulse }), [mixPulse]);
  const actionsValue = useMemo(() => ({ triggerCopyToFlask }), [triggerCopyToFlask]);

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
