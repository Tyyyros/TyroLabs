import type { AnyClip, Note } from "../types";

export type DateFilter = "today" | "7d" | "30d" | null;

export interface ParsedSearchQuery {
  raw: string;
  /** Mots-clés positifs normalisés (sans accents, minuscules). */
  terms: string[];
  /** Mots-clés exclus (`-mot` ou `-"phrase"`). */
  excludes: string[];
  /** Filtre sur l'application source (`app:chrome`, `app:"vs code"`). */
  app: string | null;
  /** Uniquement les éléments épinglés (`is:pinned` / `pinned:true`). */
  pinnedOnly: boolean;
  /** Filtre temporel (`date:today`, `date:7d`, `date:30d`). */
  dateFilter: DateFilter;
  /** Étend la recherche à toutes les collections (`in:all` / `scope:all`). */
  allCollections: boolean;
  /** Indique si au moins un filtre structuré (opérateur) est actif. */
  hasOperators: boolean;
  /** Nombre de filtres structurés actifs (pour le badge sur l'icône filtre). */
  activeFilterCount: number;
  /** Requête texte libre restante (utile pour le surlignage et l'onglet Emoji). */
  freeText: string;
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Découpe une requête en respectant les guillemets (`"phrase exacte"`, `app:"VS Code"`).
 */
function tokenizeQuery(input: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      cur += ch;
    } else if (/\s/.test(ch) && !inQuotes) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

function stripQuotes(s: string): string {
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1);
  }
  return s.replace(/^"|"$/g, "");
}

export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const tokens = tokenizeQuery(raw.trim());
  const terms: string[] = [];
  const excludes: string[] = [];
  const rawFreeParts: string[] = [];
  let app: string | null = null;
  let pinnedOnly = false;
  let dateFilter: DateFilter = null;
  let allCollections = false;

  for (const tok of tokens) {
    const lower = normalizeSearchText(tok);

    if (lower === "is:pinned" || lower === "pinned:true" || lower === "pin:true" || lower === "is:epingle") {
      pinnedOnly = true;
      continue;
    }

    if (lower === "in:all" || lower === "scope:all" || lower === "in:tout") {
      allCollections = true;
      continue;
    }

    if (lower.startsWith("date:")) {
      const val = stripQuotes(lower.slice(5));
      if (val === "today" || val === "aujourdhui" || val === "1d" || val === "1j") {
        dateFilter = "today";
        continue;
      }
      if (val === "7d" || val === "7j" || val === "week" || val === "semaine") {
        dateFilter = "7d";
        continue;
      }
      if (val === "30d" || val === "30j" || val === "month" || val === "mois") {
        dateFilter = "30d";
        continue;
      }
    }

    if (lower.startsWith("app:")) {
      const val = stripQuotes(tok.slice(4)).trim();
      if (val) {
        app = normalizeSearchText(val);
        continue;
      }
    }

    if (tok.startsWith("-") && tok.length > 1) {
      const ex = normalizeSearchText(stripQuotes(tok.slice(1))).trim();
      if (ex) {
        excludes.push(ex);
        continue;
      }
    }

    const cleaned = stripQuotes(tok).trim();
    const norm = normalizeSearchText(cleaned);
    if (norm) {
      terms.push(norm);
      rawFreeParts.push(cleaned);
    }
  }

  let activeFilterCount = 0;
  if (pinnedOnly) activeFilterCount += 1;
  if (dateFilter) activeFilterCount += 1;
  if (allCollections) activeFilterCount += 1;
  if (app) activeFilterCount += 1;

  return {
    raw,
    terms,
    excludes,
    app,
    pinnedOnly,
    dateFilter,
    allCollections,
    hasOperators: activeFilterCount > 0 || excludes.length > 0,
    activeFilterCount,
    freeText: rawFreeParts.join(" "),
  };
}

export function isQueryEmpty(parsed: ParsedSearchQuery): boolean {
  return (
    parsed.terms.length === 0 &&
    parsed.excludes.length === 0 &&
    !parsed.app &&
    !parsed.pinnedOnly &&
    !parsed.dateFilter &&
    !parsed.allCollections
  );
}

function matchesDate(timestampMs: number | undefined, dateStr: string, filter: DateFilter): boolean {
  if (!filter) return true;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const DAY_MS = 86_400_000;

  if (timestampMs && timestampMs >= 1_500_000_000_000) {
    if (filter === "today") return timestampMs >= startOfToday;
    if (filter === "7d") return timestampMs >= startOfToday - 6 * DAY_MS;
    return timestampMs >= startOfToday - 29 * DAY_MS;
  }

  // Fallback sur la chaîne "dd/mm"
  const m = /^(\d{2})\/(\d{2})$/.exec(dateStr.trim());
  if (!m) return false;
  const day = Number(m[1]);
  const month = Number(m[2]) - 1;
  let candidate = new Date(now.getFullYear(), month, day).getTime();
  if (candidate > now.getTime() + DAY_MS) {
    candidate = new Date(now.getFullYear() - 1, month, day).getTime();
  }
  if (filter === "today") return candidate >= startOfToday;
  if (filter === "7d") return candidate >= startOfToday - 6 * DAY_MS;
  return candidate >= startOfToday - 29 * DAY_MS;
}

/** Distance de Levenshtein bornée pour recherche tolérante aux fautes de frappe. */
function boundedLevenshtein(a: string, b: string, maxDist: number): boolean {
  const al = a.length;
  const bl = b.length;
  if (Math.abs(al - bl) > maxDist) return false;
  let prev = new Uint16Array(bl + 1);
  let curr = new Uint16Array(bl + 1);
  for (let j = 0; j <= bl; j++) prev[j] = j;
  for (let i = 1; i <= al; i++) {
    curr[0] = i;
    let rowMin = i;
    const ac = a.charCodeAt(i - 1);
    for (let j = 1; j <= bl; j++) {
      const cost = ac === b.charCodeAt(j - 1) ? 0 : 1;
      const v = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxDist) return false;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[bl] <= maxDist;
}

/** Correspondance exacte rapide d'abord, puis recherche floue tolérante aux fautes (termes ≥ 4 car.). */
export function fuzzyContains(haystack: string, term: string): boolean {
  if (haystack.includes(term)) return true;
  if (term.length < 4 || term.includes(" ")) return false;
  const maxDist = term.length >= 7 ? 2 : 1;
  const words = haystack.split(/[^a-z0-9]+/);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.length < term.length - maxDist) continue;
    if (w.length <= term.length + maxDist && boundedLevenshtein(term, w, maxDist)) {
      return true;
    }
    if (w.length > term.length + maxDist) {
      const prefix = w.slice(0, term.length + 1);
      if (boundedLevenshtein(term, prefix, maxDist)) return true;
    }
  }
  return false;
}

export function matchesClipQuery(clip: AnyClip, parsed: ParsedSearchQuery): boolean {
  if (parsed.pinnedOnly && !clip.pinned) return false;
  if (parsed.dateFilter && !matchesDate(clip.id, clip.date, parsed.dateFilter)) return false;

  const srcNorm = normalizeSearchText(clip.source_app || "");
  if (parsed.app && !srcNorm.includes(parsed.app)) return false;

  if (parsed.terms.length === 0 && parsed.excludes.length === 0) return true;

  const haystack =
    clip.type === "image"
      ? normalizeSearchText(`${clip.text || ""} ${clip.hash} ${clip.dims || ""} ${clip.source_app || ""}`)
      : normalizeSearchText(`${clip.text} ${clip.source_app || ""}`);

  for (const term of parsed.terms) {
    if (!fuzzyContains(haystack, term)) return false;
  }
  for (const ex of parsed.excludes) {
    if (haystack.includes(ex)) return false;
  }
  return true;
}

export function matchesNoteQuery(
  note: Note,
  plainBody: string,
  parsed: ParsedSearchQuery,
): boolean {
  if (parsed.pinnedOnly && !note.pinned) return false;
  if (parsed.dateFilter && !matchesDate(note.updated_at, note.date, parsed.dateFilter)) {
    return false;
  }
  // Si un filtre `app:` est actif, les notes n'ont pas de source_app
  if (parsed.app) return false;

  if (parsed.terms.length === 0 && parsed.excludes.length === 0) return true;

  const haystack = normalizeSearchText(
    `${note.title} ${note.tags.join(" ")} ${plainBody}`,
  );
  for (const term of parsed.terms) {
    if (!fuzzyContains(haystack, term)) return false;
  }
  for (const ex of parsed.excludes) {
    if (haystack.includes(ex)) return false;
  }
  return true;
}

/** Formate un token `app:...` en ajoutant des guillemets si le nom contient un espace. */
export function formatAppToken(appName: string): string {
  return /\s/.test(appName) ? `app:"${appName}"` : `app:${appName}`;
}

/** Active ou désactive un opérateur booléen (`is:pinned`, `in:all`) dans la requête. */
export function toggleOperatorToken(
  raw: string,
  matcher: (lowerToken: string) => boolean,
  canonicalToken: string,
): string {
  const tokens = tokenizeQuery(raw.trim());
  const exists = tokens.some((t) => matcher(normalizeSearchText(t)));
  const filtered = tokens.filter((t) => !matcher(normalizeSearchText(t)));
  if (!exists) filtered.push(canonicalToken);
  return filtered.join(" ");
}

/** Définit ou retire le filtre `date:...` dans la requête. */
export function setDateOperator(raw: string, next: DateFilter): string {
  const tokens = tokenizeQuery(raw.trim()).filter(
    (t) => !normalizeSearchText(t).startsWith("date:"),
  );
  if (next) tokens.push(`date:${next}`);
  return tokens.join(" ");
}

/** Définit ou retire le filtre `app:...` dans la requête. */
export function setAppOperator(raw: string, appName: string | null): string {
  const tokens = tokenizeQuery(raw.trim()).filter(
    (t) => !normalizeSearchText(t).startsWith("app:"),
  );
  if (appName) tokens.push(formatAppToken(appName));
  return tokens.join(" ");
}

/**
 * Découpe un texte en segments `[texte, surligné]` pour mettre en valeur les termes
 * recherchés dans `TextTab` et `LinksTab` (insensible à la casse et aux accents).
 */
export function splitHighlightSegments(
  text: string,
  terms: string[],
): Array<{ text: string; match: boolean }> {
  if (!text || terms.length === 0) return [{ text, match: false }];

  const validTerms = terms.filter((t) => t.length >= 1);
  if (validTerms.length === 0) return [{ text, match: false }];

  // Construit une correspondance index normalisé -> index source (gère les diacritiques)
  const normChars: string[] = [];
  const origIdx: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const stripped = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    for (let k = 0; k < stripped.length; k++) {
      normChars.push(stripped[k]);
      origIdx.push(i);
    }
  }
  const normStr = normChars.join("");

  const ranges: Array<[number, number]> = [];
  for (const term of validTerms) {
    let pos = 0;
    while (pos < normStr.length) {
      const idx = normStr.indexOf(term, pos);
      if (idx === -1) break;
      const startOrig = origIdx[idx];
      const endNormIdx = idx + term.length - 1;
      const endOrig = (origIdx[endNormIdx] ?? startOrig) + 1;
      ranges.push([startOrig, endOrig]);
      pos = idx + term.length;
    }
  }

  if (ranges.length === 0) return [{ text, match: false }];

  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [s, e] of ranges) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) {
      last[1] = Math.max(last[1], e);
    } else {
      merged.push([s, e]);
    }
  }

  const result: Array<{ text: string; match: boolean }> = [];
  let cursor = 0;
  for (const [s, e] of merged) {
    if (s > cursor) result.push({ text: text.slice(cursor, s), match: false });
    result.push({ text: text.slice(s, e), match: true });
    cursor = e;
  }
  if (cursor < text.length) result.push({ text: text.slice(cursor), match: false });
  return result;
}
