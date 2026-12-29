/**
 * Moteurs purs TypeScript 100 % hors-ligne pour l'onglet Outils techniques :
 * JWT, Regex, Comparateur de texte (Diff), UUID/ULID/MD5/SHA/HMAC,
 * Convertisseur JSON ↔ YAML ↔ TOML ↔ CSV et Horodatage Unix ↔ Date.
 */

// ── 1. JWT ───────────────────────────────────────────────────────────

export interface DecodedJwt {
  header: string;
  payload: string;
  expired: boolean | null;
  expiresAt: string | null;
}

function b64UrlDecode(seg: string): string {
  const padded = seg.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((seg.length + 3) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function decodeJwtFull(raw: string): { ok: true; data: DecodedJwt } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const parts = trimmed.split(".");
  if (parts.length < 2 || parts.length > 3) {
    return { ok: false, error: "Format JWT invalide (attendu : en-tête.contenu.signature)" };
  }
  try {
    const headerObj = JSON.parse(b64UrlDecode(parts[0]));
    const payloadObj = JSON.parse(b64UrlDecode(parts[1]));
    let expired: boolean | null = null;
    let expiresAt: string | null = null;
    if (typeof payloadObj?.exp === "number") {
      const ms = payloadObj.exp * 1000;
      expired = ms < Date.now();
      expiresAt = new Date(ms).toLocaleString();
    }
    return {
      ok: true,
      data: {
        header: JSON.stringify(headerObj, null, 2),
        payload: JSON.stringify(payloadObj, null, 2),
        expired,
        expiresAt,
      },
    };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// ── 2. Regex ─────────────────────────────────────────────────────────

export interface RegexMatchItem {
  index: number;
  text: string;
  groups: string[];
}

export function runRegexTest(
  pattern: string,
  flags: string,
  sample: string,
): { matches: RegexMatchItem[]; error: string | null } {
  if (!pattern) return { matches: [], error: null };
  try {
    const safeFlags = Array.from(new Set(flags.replace(/[^gimsu]/g, "").split(""))).join("");
    const re = new RegExp(pattern, safeFlags);
    const matches: RegexMatchItem[] = [];
    if (safeFlags.includes("g")) {
      let m: RegExpExecArray | null;
      let guard = 0;
      while ((m = re.exec(sample)) !== null && guard < 500) {
        guard += 1;
        matches.push({ index: m.index, text: m[0], groups: m.slice(1).map((g) => g ?? "") });
        if (m[0].length === 0) re.lastIndex += 1;
      }
    } else {
      const m = re.exec(sample);
      if (m) {
        matches.push({ index: m.index, text: m[0], groups: m.slice(1).map((g) => g ?? "") });
      }
    }
    return { matches, error: null };
  } catch (e) {
    return { matches: [], error: (e as Error).message };
  }
}

// ── 3. Line Diff (LCS) ───────────────────────────────────────────────

export interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
  leftNum?: number;
  rightNum?: number;
}

export function computeLineDiff(leftText: string, rightText: string): DiffLine[] {
  const a = leftText.split(/\r?\n/);
  const b = rightText.split(/\r?\n/);
  const n = Math.min(a.length, 400);
  const m = Math.min(b.length, 400);

  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i], leftNum: i + 1, rightNum: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i], leftNum: i + 1 });
      i++;
    } else {
      out.push({ kind: "add", text: b[j], rightNum: j + 1 });
      j++;
    }
  }
  while (i < n) {
    out.push({ kind: "del", text: a[i], leftNum: i + 1 });
    i++;
  }
  while (j < m) {
    out.push({ kind: "add", text: b[j], rightNum: j + 1 });
    j++;
  }
  return out;
}

// ── 4. UUID / ULID / Hash / HMAC ─────────────────────────────────────

export function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function generateUlid(now = Date.now()): string {
  let time = now;
  let tPart = "";
  for (let i = 0; i < 10; i++) {
    tPart = CROCKFORD[time % 32] + tPart;
    time = Math.floor(time / 32);
  }
  const rnd = new Uint8Array(16);
  crypto.getRandomValues(rnd);
  let rPart = "";
  for (let i = 0; i < 16; i++) {
    rPart += CROCKFORD[rnd[i] & 31];
  }
  return tPart + rPart;
}

function bytesToHex(buf: ArrayBuffer | Uint8Array): string {
  const view = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(view, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function webCryptoHash(
  algo: "SHA-1" | "SHA-256" | "SHA-512",
  text: string,
): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest(algo, data);
  return bytesToHex(digest);
}

export async function webCryptoHmacSha256(secret: string, text: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return bytesToHex(sig);
}

/** Implémentation MD5 RFC 1321 pure TypeScript (uniquement pour vérification d'empreintes). */
export function md5Hex(input: string): string {
  const msg = new TextEncoder().encode(input);
  const len = msg.length;
  const totalLen = (((len + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(totalLen);
  buf.set(msg);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  const bitLen = len * 8;
  view.setUint32(totalLen - 8, bitLen >>> 0, true);
  view.setUint32(totalLen - 4, Math.floor(bitLen / 0x100000000), true);

  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let off = 0; off < totalLen; off += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j++) M[j] = view.getUint32(off + j * 4, true);
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const sum = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + ((sum << s[i]) | (sum >>> (32 - s[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true);
  ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true);
  ov.setUint32(12, d0, true);
  return bytesToHex(out);
}

// ── 5. Convertisseur JSON ↔ YAML ↔ TOML ↔ CSV ────────────────────────

export type DataFormat = "json" | "yaml" | "toml" | "csv";

function parseScalar(raw: string): unknown {
  const v = raw.trim();
  if (v === "" || v === "null" || v === "~") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  if ((v.startsWith("[") && v.endsWith("]")) || (v.startsWith("{") && v.endsWith("}"))) {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }
  return v;
}

function parseSimpleYaml(text: string): unknown {
  const lines = text
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.trim().startsWith("#"));
  if (lines.length === 0) return {};
  const root: Record<string, unknown> = {};
  const stack: Array<{ indent: number; obj: Record<string, unknown> }> = [
    { indent: -1, obj: root },
  ];

  for (const line of lines) {
    const indent = line.search(/\S/);
    const trimmed = line.trim();
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1].obj;

    if (trimmed.startsWith("- ")) {
      const keys = Object.keys(parent);
      const lastKey = keys[keys.length - 1];
      if (lastKey) {
        if (!Array.isArray(parent[lastKey])) parent[lastKey] = [];
        (parent[lastKey] as unknown[]).push(parseScalar(trimmed.slice(2)));
      }
      continue;
    }

    const colon = trimmed.indexOf(":");
    if (colon === -1) continue;
    const key = trimmed.slice(0, colon).trim().replace(/^["']|["']$/g, "");
    const rest = trimmed.slice(colon + 1).trim();
    if (!rest) {
      const child: Record<string, unknown> = {};
      parent[key] = child;
      stack.push({ indent, obj: child });
    } else {
      parent[key] = parseScalar(rest);
    }
  }
  return root;
}

function toYaml(value: unknown, indent = 0): string {
  const pad = "  ".repeat(indent);
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (typeof value === "string") {
    return /[:#\n"']|^\s|\s$/.test(value) ? JSON.stringify(value) : value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return value
      .map((item) => {
        if (item && typeof item === "object") {
          const inner = toYaml(item, indent + 1).trimStart();
          return `${pad}- ${inner}`;
        }
        return `${pad}- ${toYaml(item, indent + 1)}`;
      })
      .join("\n");
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return "{}";
  return entries
    .map(([k, v]) => {
      if (v && typeof v === "object" && (!Array.isArray(v) || v.length > 0)) {
        return `${pad}${k}:\n${toYaml(v, indent + 1)}`;
      }
      return `${pad}${k}: ${toYaml(v, indent)}`;
    })
    .join("\n");
}

function parseSimpleToml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  let current: Record<string, unknown> = root;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      const sectionPath = line.slice(1, -1).trim().split(".");
      let cursor = root;
      for (const seg of sectionPath) {
        if (!cursor[seg] || typeof cursor[seg] !== "object") cursor[seg] = {};
        cursor = cursor[seg] as Record<string, unknown>;
      }
      current = cursor;
      continue;
    }
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim().replace(/^["']|["']$/g, "");
    const val = line.slice(eq + 1).trim();
    current[key] = parseScalar(val);
  }
  return root;
}

function toTomlValue(v: unknown): string {
  if (v === null || v === undefined) return '""';
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => toTomlValue(x)).join(", ")}]`;
  return JSON.stringify(v);
}

function toToml(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return `value = ${toTomlValue(value)}`;
  }
  const obj = value as Record<string, unknown>;
  const primitives: string[] = [];
  const sections: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const lines = [`[${k}]`];
      for (const [sk, sv] of Object.entries(v as Record<string, unknown>)) {
        lines.push(`${sk} = ${toTomlValue(sv)}`);
      }
      sections.push(lines.join("\n"));
    } else {
      primitives.push(`${k} = ${toTomlValue(v)}`);
    }
  }
  return [...primitives, ...sections].join("\n\n");
}

function parseCsvLine(line: string, sep: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseCsv(text: string): Record<string, unknown>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const sep = lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const headers = parseCsvLine(lines[0], sep);
  return lines.slice(1).map((line) => {
    const vals = parseCsvLine(line, sep);
    const row: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      row[h || `col_${idx + 1}`] = parseScalar(vals[idx] ?? "");
    });
    return row;
  });
}

function toCsv(value: unknown): string {
  const rows: Record<string, unknown>[] = Array.isArray(value)
    ? value.map((item) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? (item as Record<string, unknown>)
          : { value: item },
      )
    : value && typeof value === "object"
      ? [value as Record<string, unknown>]
      : [{ value }];
  if (rows.length === 0) return "";
  const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))].join("\n");
}

export function convertDataFormat(
  input: string,
  from: DataFormat,
  to: DataFormat,
): { ok: true; output: string } | { ok: false; error: string } {
  if (!input.trim()) return { ok: true, output: "" };
  try {
    let data: unknown;
    if (from === "json") data = JSON.parse(input);
    else if (from === "yaml") data = parseSimpleYaml(input);
    else if (from === "toml") data = parseSimpleToml(input);
    else data = parseCsv(input);

    if (to === "json") return { ok: true, output: JSON.stringify(data, null, 2) };
    if (to === "yaml") return { ok: true, output: toYaml(data) };
    if (to === "toml") return { ok: true, output: toToml(data) };
    return { ok: true, output: toCsv(data) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
