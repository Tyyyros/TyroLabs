import type { Snippet } from "../types";
import {
  isQueryEmpty,
  normalizeSearchText,
  type ParsedSearchQuery,
} from "./search-query";

export const SNIPPET_VARIABLES = [
  "{date}",
  "{date:iso}",
  "{time}",
  "{datetime}",
  "{clipboard}",
  "{uuid}",
] as const;

export type SnippetVariable = (typeof SNIPPET_VARIABLES)[number];

export interface StarterSnippetTemplate {
  id: string;
  category: { fr: string; en: string };
  where: { fr: string; en: string };
  title: { fr: string; en: string };
  keyword: string;
  body: { fr: string; en: string };
}

export const STARTER_SNIPPET_TEMPLATES: StarterSnippetTemplate[] = [
  {
    id: "tpl_signature",
    category: { fr: "Mail", en: "Email" },
    where: { fr: "Gmail · Outlook · Mail", en: "Gmail · Outlook · Mail" },
    title: { fr: "Signature e-mail", en: "Email signature" },
    keyword: "/sig",
    body: {
      fr: "Cordialement,\nPrénom Nom\nEnvoyé le {date}",
      en: "Best regards,\nFirst Last\nSent on {date}",
    },
  },
  {
    id: "tpl_followup",
    category: { fr: "Mail", en: "Email" },
    where: { fr: "Mail · Teams · Slack", en: "Email · Teams · Slack" },
    title: { fr: "Relance / Suivi rapide", en: "Quick follow-up" },
    keyword: "/suivi",
    body: {
      fr: "Bonjour,\n\nJe reviens vers vous concernant « {clipboard} ».\nN'hésitez pas si vous avez besoin d'infos complémentaires.\n\nBelle journée !",
      en: "Hi,\n\nFollowing up regarding \"{clipboard}\".\nLet me know if you need any extra details.\n\nBest regards,",
    },
  },
  {
    id: "tpl_meeting",
    category: { fr: "Travail", en: "Work" },
    where: { fr: "Notes · Notion · Word", en: "Notes · Notion · Word" },
    title: { fr: "Compte-rendu de réunion", en: "Meeting notes" },
    keyword: "/cr",
    body: {
      fr: "## Réunion du {date} à {time}\n- Sujet : {clipboard}\n- Décisions :\n- Prochaines étapes :",
      en: "## Meeting — {date} {time}\n- Topic: {clipboard}\n- Decisions:\n- Next steps:",
    },
  },
  {
    id: "tpl_share",
    category: { fr: "Quotidien", en: "Daily" },
    where: { fr: "Discord · WhatsApp · Chat", en: "Discord · Slack · Chat" },
    title: { fr: "Partager un lien / extrait", en: "Share a link / quote" },
    keyword: "/partage",
    body: {
      fr: "Tiens, regarde ça ({date}) :\n> {clipboard}",
      en: "Hey, check this out ({date}):\n> {clipboard}",
    },
  },
  {
    id: "tpl_filename",
    category: { fr: "Quotidien", en: "Daily" },
    where: { fr: "Fichiers · Rapports · Exports", en: "Files · Reports · Exports" },
    title: { fr: "Nom de fichier daté", en: "Dated filename" },
    keyword: "/fichier",
    body: {
      fr: "{date:iso}_{clipboard}",
      en: "{date:iso}_{clipboard}",
    },
  },
  {
    id: "tpl_bug",
    category: { fr: "Dev", en: "Dev" },
    where: { fr: "GitHub · Jira · Linear", en: "GitHub · Jira · Linear" },
    title: { fr: "Rapport de bug", en: "Bug report" },
    keyword: "/bug",
    body: {
      fr: "**Bug #{uuid}** ({datetime})\n- Contexte : {clipboard}\n- Attendu :\n- Constaté :",
      en: "**Bug #{uuid}** ({datetime})\n- Context: {clipboard}\n- Expected:\n- Actual:",
    },
  },
];

export function describeSnippetVariable(
  token: SnippetVariable,
  lang: "fr" | "en",
  now: Date = new Date(),
): { label: string; sample: string } {
  const sample =
    token === "{clipboard}"
      ? lang === "fr"
        ? "dernier texte copié"
        : "last copied text"
      : token === "{uuid}"
        ? "f47ac10b-…"
        : resolveSnippetTemplate(token, { lang, now });

  const labels: Record<SnippetVariable, { fr: string; en: string }> = {
    "{date}": { fr: "Date du jour", en: "Today's date" },
    "{date:iso}": { fr: "Date AAAA-MM-JJ (tri fichiers)", en: "YYYY-MM-DD date (file sorting)" },
    "{time}": { fr: "Heure actuelle", en: "Current time" },
    "{datetime}": { fr: "Date et heure", en: "Date & time" },
    "{clipboard}": { fr: "Texte actuellement copié", en: "Currently copied text" },
    "{uuid}": { fr: "Identifiant unique aléatoire", en: "Random unique ID" },
  };
  return { label: labels[token][lang], sample };
}

const VAR_RE = /\{(date|date:iso|time|datetime|clipboard|upper:clipboard|lower:clipboard|uuid)\}/gi;

function generateUuidV4(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function snippetUsesClipboard(body: string): boolean {
  return /\{(clipboard|upper:clipboard|lower:clipboard)\}/i.test(body);
}

export function extractSnippetVariables(body: string): string[] {
  const found = new Set<string>();
  const matches = body.matchAll(VAR_RE);
  for (const m of matches) {
    found.add(`{${m[1].toLowerCase()}}`);
  }
  return Array.from(found);
}

export function resolveSnippetTemplate(
  body: string,
  opts: { clipboard?: string; lang: "fr" | "en"; now?: Date },
): string {
  const now = opts.now ?? new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const yyyy = now.getFullYear();
  const mm = pad(now.getMonth() + 1);
  const dd = pad(now.getDate());
  const hh = pad(now.getHours());
  const mi = pad(now.getMinutes());

  const dateIso = `${yyyy}-${mm}-${dd}`;
  const dateLocal = opts.lang === "fr" ? `${dd}/${mm}/${yyyy}` : dateIso;
  const timeStr = `${hh}:${mi}`;
  const dateTimeStr = `${dateLocal} ${timeStr}`;
  const cb = opts.clipboard ?? "";

  return body.replace(VAR_RE, (_, rawKey: string) => {
    switch (rawKey.toLowerCase()) {
      case "date":
        return dateLocal;
      case "date:iso":
        return dateIso;
      case "time":
        return timeStr;
      case "datetime":
        return dateTimeStr;
      case "clipboard":
        return cb;
      case "upper:clipboard":
        return cb.toUpperCase();
      case "lower:clipboard":
        return cb.toLowerCase();
      case "uuid":
        return generateUuidV4();
      default:
        return `{${rawKey}}`;
    }
  });
}

export function matchesSnippetQuery(
  snippet: Snippet,
  parsed: ParsedSearchQuery,
): boolean {
  if (isQueryEmpty(parsed)) return true;
  if (parsed.pinnedOnly && !snippet.pinned) return false;
  if (parsed.app) return false;

  if (parsed.terms.length === 0 && parsed.excludes.length === 0) return true;
  const haystack = normalizeSearchText(
    `${snippet.title} ${snippet.keyword} ${snippet.body}`,
  );
  for (const term of parsed.terms) {
    if (!haystack.includes(term)) return false;
  }
  for (const ex of parsed.excludes) {
    if (haystack.includes(ex)) return false;
  }
  return true;
}
