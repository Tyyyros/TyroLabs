export type SmartClipKind = "color" | "timestamp" | "jwt" | "json" | "uuid" | "base64";

export interface SmartClipAction {
  id: string;
  labelKey:
    | "smart.action.copyHex"
    | "smart.action.copyRgb"
    | "smart.action.copyHsl"
    | "smart.action.copyDateLocal"
    | "smart.action.copyDateIso"
    | "smart.action.copyJwtPayload"
    | "smart.action.copyJsonPretty"
    | "smart.action.copyJsonMinify"
    | "smart.action.copyUuidUpper"
    | "smart.action.copyUuidLower"
    | "smart.action.copyBase64Decoded";
  value: string;
}

export interface SmartClipInfo {
  kind: SmartClipKind;
  /** Étiquette courte affichée en badge inline (ex. `#3B82F6`, `29/12/2026 00:54`, `JWT`, `JSON`). */
  badge: string;
  /** Couleur CSS pour la pastille inline (uniquement si `kind === "color"`). */
  swatchCss?: string;
  /** Indique un JWT expiré (accent visuel ambre/rouge). */
  expired?: boolean;
  /** Actions rapides contextuelles proposées au clic droit. */
  actions: SmartClipAction[];
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_RE =
  /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*([0-9]*\.?[0-9]+%?))?\s*\)$/i;
const HSL_RE =
  /^hsla?\(\s*(-?\d+(?:\.\d+)?)(?:deg)?\s*[,\s]\s*(\d+(?:\.\d+)?)%\s*[,\s]\s*(\d+(?:\.\d+)?)%(?:\s*[,/]\s*([0-9]*\.?[0-9]+%?))?\s*\)$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNIX_RE = /^\d{10}$|^\d{13}$/;
const JWT_RE = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*$/;
const BASE64_RE = /^[A-Za-z0-9+/]{16,}={0,2}$/;

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function parseAlpha(raw?: string): number {
  if (!raw) return 1;
  if (raw.endsWith("%")) {
    const pct = parseFloat(raw.slice(0, -1));
    return Number.isFinite(pct) ? Math.max(0, Math.min(1, pct / 100)) : 1;
  }
  const n = parseFloat(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s / 100));
  const lig = Math.max(0, Math.min(1, l / 100));
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let r = 0,
    g = 0,
    b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [clampByte((r + m) * 255), clampByte((g + m) * 255), clampByte((b + m) * 255)];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
    if (h < 0) h += 360;
  }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}

function parseColor(trimmed: string): Rgba | null {
  if (trimmed.length > 64) return null;

  const hm = HEX_RE.exec(trimmed);
  if (hm) {
    const hex = hm[1];
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }

  const rm = RGB_RE.exec(trimmed);
  if (rm) {
    const r = Number(rm[1]);
    const g = Number(rm[2]);
    const b = Number(rm[3]);
    if (r > 255 || g > 255 || b > 255) return null;
    return { r, g, b, a: parseAlpha(rm[4]) };
  }

  const sm = HSL_RE.exec(trimmed);
  if (sm) {
    const h = parseFloat(sm[1]);
    const s = parseFloat(sm[2]);
    const l = parseFloat(sm[3]);
    if (s > 100 || l > 100) return null;
    const [r, g, b] = hslToRgb(h, s, l);
    return { r, g, b, a: parseAlpha(sm[4]) };
  }

  return null;
}

function formatHex(c: Rgba): string {
  const h = (n: number) => clampByte(n).toString(16).padStart(2, "0").toUpperCase();
  if (c.a < 0.999) {
    return `#${h(c.r)}${h(c.g)}${h(c.b)}${h(c.a * 255)}`;
  }
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

function formatRgb(c: Rgba): string {
  if (c.a < 0.999) {
    return `rgba(${c.r}, ${c.g}, ${c.b}, ${Number(c.a.toFixed(2))})`;
  }
  return `rgb(${c.r}, ${c.g}, ${c.b})`;
}

function formatHsl(c: Rgba): string {
  const [h, s, l] = rgbToHsl(c.r, c.g, c.b);
  if (c.a < 0.999) {
    return `hsla(${h}, ${s}%, ${l}%, ${Number(c.a.toFixed(2))})`;
  }
  return `hsl(${h}, ${s}%, ${l}%)`;
}

function decodeBase64UrlToUtf8(segment: string): string | null {
  try {
    let b64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function decodeBase64Printable(raw: string): string | null {
  if (raw.length % 4 !== 0 || raw.length > 8192) return null;
  try {
    const bin = atob(raw);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (decoded.trim().length < 3) return null;
    // Vérifie qu'il s'agit bien de texte lisible (pas de données binaires arbitraires)
    let printable = 0;
    for (let i = 0; i < decoded.length; i++) {
      const code = decoded.charCodeAt(i);
      if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) {
        printable += 1;
      }
    }
    if (printable / decoded.length < 0.95) return null;
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Analyse un clip texte et retourne ses métadonnées intelligentes (couleur,
 * timestamp Unix, JWT, JSON, UUID, Base64) + actions rapides de conversion.
 */
export function detectSmartClip(text: string): SmartClipInfo | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 1. Couleur (#HEX, rgb/rgba, hsl/hsla)
  if (trimmed.length <= 64) {
    const c = parseColor(trimmed);
    if (c) {
      const hex = formatHex(c);
      const rgb = formatRgb(c);
      const hsl = formatHsl(c);
      return {
        kind: "color",
        badge: hex,
        swatchCss: `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a})`,
        actions: [
          { id: "hex", labelKey: "smart.action.copyHex", value: hex },
          { id: "rgb", labelKey: "smart.action.copyRgb", value: rgb },
          { id: "hsl", labelKey: "smart.action.copyHsl", value: hsl },
        ],
      };
    }
  }

  // 2. Timestamp Unix (10 chiffres en secondes ou 13 en ms, entre 2001 et 2100)
  if (UNIX_RE.test(trimmed)) {
    const rawNum = Number(trimmed);
    const ms = trimmed.length === 10 ? rawNum * 1000 : rawNum;
    if (ms >= 978_307_200_000 && ms <= 4_102_444_800_000) {
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) {
        const localStr = d.toLocaleString(undefined, {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
        const shortBadge = d.toLocaleString(undefined, {
          day: "2-digit",
          month: "2-digit",
          year: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        });
        return {
          kind: "timestamp",
          badge: shortBadge,
          actions: [
            { id: "local", labelKey: "smart.action.copyDateLocal", value: localStr },
            { id: "iso", labelKey: "smart.action.copyDateIso", value: d.toISOString() },
          ],
        };
      }
    }
  }

  // 3. UUID
  if (trimmed.length === 36 && UUID_RE.test(trimmed)) {
    const upper = trimmed.toUpperCase();
    const lower = trimmed.toLowerCase();
    return {
      kind: "uuid",
      badge: "UUID",
      actions:
        trimmed === upper
          ? [{ id: "lower", labelKey: "smart.action.copyUuidLower", value: lower }]
          : [{ id: "upper", labelKey: "smart.action.copyUuidUpper", value: upper }],
    };
  }

  // 4. JWT (header.payload.signature)
  if (trimmed.length >= 24 && trimmed.length <= 16_384 && trimmed.startsWith("eyJ") && JWT_RE.test(trimmed)) {
    const parts = trimmed.split(".");
    const headerTxt = decodeBase64UrlToUtf8(parts[0]);
    const payloadTxt = decodeBase64UrlToUtf8(parts[1]);
    if (headerTxt && payloadTxt) {
      try {
        const header = JSON.parse(headerTxt);
        const payload = JSON.parse(payloadTxt);
        if (header && typeof header === "object" && payload && typeof payload === "object") {
          const exp = typeof (payload as Record<string, unknown>).exp === "number"
            ? ((payload as Record<string, unknown>).exp as number)
            : null;
          const expired = exp !== null && exp * 1000 < Date.now();
          const pretty = JSON.stringify({ header, payload }, null, 2);
          return {
            kind: "jwt",
            badge: expired ? "JWT · EXP" : "JWT",
            expired,
            actions: [{ id: "jwt", labelKey: "smart.action.copyJwtPayload", value: pretty }],
          };
        }
      } catch {
        /* not a valid JWT */
      }
    }
  }

  // 5. JSON ({...} ou [...])
  if (
    trimmed.length >= 2 &&
    trimmed.length <= 100_000 &&
    ((trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]")))
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === "object") {
        return {
          kind: "json",
          badge: "JSON",
          actions: [
            { id: "pretty", labelKey: "smart.action.copyJsonPretty", value: JSON.stringify(parsed, null, 2) },
            { id: "minify", labelKey: "smart.action.copyJsonMinify", value: JSON.stringify(parsed) },
          ],
        };
      }
    } catch {
      /* not valid JSON */
    }
  }

  // 6. Base64 lisible (chaîne >= 16 car., multiple de 4, pas une simple suite de lettres/chiffres courts)
  if (
    trimmed.length >= 16 &&
    trimmed.length <= 4096 &&
    !trimmed.includes(" ") &&
    BASE64_RE.test(trimmed) &&
    (/[+/=]/.test(trimmed) || (/[A-Z]/.test(trimmed) && /[a-z]/.test(trimmed) && /\d/.test(trimmed)))
  ) {
    const decoded = decodeBase64Printable(trimmed);
    if (decoded && decoded !== trimmed) {
      return {
        kind: "base64",
        badge: "B64",
        actions: [{ id: "b64", labelKey: "smart.action.copyBase64Decoded", value: decoded }],
      };
    }
  }

  return null;
}
