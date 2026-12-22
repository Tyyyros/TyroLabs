/** Palette base — accent / surfaces / text / borders sont remappées dynamiquement via CSS vars. */
export const C = {
  bg: "var(--bg)",
  surface1: "var(--surface-1)",
  surface2: "var(--surface-2)",
  surface3: "var(--surface-3)",
  accent: "var(--accent)",
  accentDim: "var(--accent-dim)",
  border: "var(--border)",
  borderDim: "var(--border-dim)",
  t1: "var(--t1)",
  t2: "var(--t2)",
  t3: "var(--t3)",
  rowHov: "var(--row-hov)",
  hover: "var(--hover)",
  shadowElevated: "var(--shadow-elevated)",
  danger: "#EF4444",
  dangerDim: "rgba(239,68,68,0.12)",
  green: "#22C55E",
  amber: "#F59E0B",
  purple: "#A78BFA",
  pink: "#F472B6",
} as const;

/** Dark defaults — WCAG AA compliant text hierarchy & multi-tier surfaces. */
export const DARK_TOKENS = {
  t1: "#F4F4F5",
  t2: "#A1A1AA",
  t3: "#71717A",
  border: "rgba(255,255,255,0.09)",
  borderDim: "rgba(255,255,255,0.055)",
  rowHov: "rgba(255,255,255,0.045)",
  hover: "rgba(255,255,255,0.06)",
  surface2: "#141418",
  surface3: "#1B1B21",
  shadowElevated: "0 18px 48px rgba(0,0,0,0.62), 0 0 0 1px rgba(255,255,255,0.05)",
} as const;

export const LIGHT_DEFAULTS = {
  hover: "rgba(15,23,42,0.05)",
  surface2: "#FFFFFF",
  surface3: "#FFFFFF",
  shadowElevated: "0 16px 40px rgba(15,23,42,0.14), 0 0 0 1px rgba(15,23,42,0.06)",
} as const;

export function hexToRgba(hex: string, a: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${a})`;
}
