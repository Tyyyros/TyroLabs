import type { Snippet } from "../types";
import { resolveSnippetTemplate } from "./snippets";
import type { Lang, StringKey } from "./strings";

export interface BuiltinNoteTemplate {
  id: string;
  titleKey: StringKey;
  icon: string;
  defaultTags: string[];
  build: (lang: Lang, clipboard: string) => { title: string; doc: Record<string, unknown> };
}

function paragraph(text = "") {
  return text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" };
}

function heading(level: 1 | 2 | 3, text: string) {
  return { type: "heading", attrs: { level }, content: [{ type: "text", text }] };
}

function taskList(items: string[]) {
  return {
    type: "taskList",
    content: items.map((text) => ({
      type: "taskItem",
      attrs: { checked: false },
      content: [paragraph(text)],
    })),
  };
}

/** Convertit un texte brut (ex. un Modèle de texte résolu) en nœuds TipTap simples. */
export function plainTextToTipTapDoc(rawText: string): Record<string, unknown> {
  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  const content: Record<string, unknown>[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("## ")) {
      content.push(heading(2, trimmed.slice(3)));
    } else if (trimmed.startsWith("# ")) {
      content.push(heading(1, trimmed.slice(2)));
    } else if (trimmed.startsWith("> ")) {
      content.push({ type: "blockquote", content: [paragraph(trimmed.slice(2))] });
    } else {
      content.push(paragraph(line));
    }
  }
  return { type: "doc", content: content.length ? content : [paragraph()] };
}

export function resolveSnippetToNote(
  snippet: Snippet,
  lang: Lang,
  clipboard: string,
): { title: string; body: string } {
  const resolved = resolveSnippetTemplate(snippet.body, { lang, clipboard });
  return {
    title: snippet.title,
    body: JSON.stringify(plainTextToTipTapDoc(resolved)),
  };
}

export const BUILTIN_NOTE_TEMPLATES: BuiltinNoteTemplate[] = [
  {
    id: "daily",
    titleKey: "notes.template.daily",
    icon: "☀️",
    defaultTags: ["journal"],
    build: (lang, clipboard) => {
      const dateStr = resolveSnippetTemplate("{date}", { lang });
      const fr = lang === "fr";
      return {
        title: fr ? `Journal du ${dateStr}` : `Daily note — ${dateStr}`,
        doc: {
          type: "doc",
          content: [
            heading(2, fr ? "Priorités du jour" : "Today's priorities"),
            taskList(fr ? ["", ""] : ["", ""]),
            heading(2, fr ? "Notes & éléments capturés" : "Notes & captured items"),
            paragraph(clipboard ? clipboard.slice(0, 300) : ""),
          ],
        },
      };
    },
  },
  {
    id: "meeting",
    titleKey: "notes.template.meeting",
    icon: "🗓️",
    defaultTags: ["reunion"],
    build: (lang, clipboard) => {
      const dateStr = resolveSnippetTemplate("{date}", { lang });
      const fr = lang === "fr";
      return {
        title: fr ? `Réunion — ${dateStr}` : `Meeting — ${dateStr}`,
        doc: {
          type: "doc",
          content: [
            {
              type: "calloutBlock",
              attrs: { variant: "info", title: fr ? "Contexte & participants" : "Context & attendees" },
              content: [paragraph(clipboard ? clipboard.slice(0, 240) : "")],
            },
            heading(2, fr ? "Points clés" : "Key points"),
            { type: "bulletList", content: [{ type: "listItem", content: [paragraph("")] }] },
            heading(2, fr ? "Actions à suivre" : "Action items"),
            taskList([""]),
          ],
        },
      };
    },
  },
  {
    id: "capture-ocr",
    titleKey: "notes.template.captureOcr",
    icon: "📷",
    defaultTags: ["capture"],
    build: (lang, clipboard) => {
      const dateStr = resolveSnippetTemplate("{datetime}", { lang });
      const fr = lang === "fr";
      return {
        title: fr ? `Fiche capture — ${dateStr}` : `Capture sheet — ${dateStr}`,
        doc: {
          type: "doc",
          content: [
            {
              type: "calloutBlock",
              attrs: { variant: "tip", title: fr ? "À retenir" : "Key takeaway" },
              content: [paragraph("")],
            },
            {
              type: "collapsibleBlock",
              attrs: { title: fr ? "Texte brut / extrait OCR" : "Raw text / OCR extract", open: true },
              content: [paragraph(clipboard || "")],
            },
          ],
        },
      };
    },
  },
  {
    id: "task",
    titleKey: "notes.template.task",
    icon: "✅",
    defaultTags: ["taches"],
    build: (lang) => {
      const fr = lang === "fr";
      return {
        title: fr ? "Suivi de tâche" : "Task checklist",
        doc: {
          type: "doc",
          content: [
            heading(2, fr ? "Objectif" : "Goal"),
            paragraph(""),
            heading(2, fr ? "Étapes" : "Steps"),
            taskList(fr ? ["Étape 1", "Étape 2", "Vérification"] : ["Step 1", "Step 2", "Review"]),
          ],
        },
      };
    },
  },
];
