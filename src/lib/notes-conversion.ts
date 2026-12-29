/**
 * Conversions TipTap JSON → Markdown / HTML autonome / Impression PDF.
 *
 * Utilise un éditeur TipTap headless incluant Link, TaskList, Table et WikiLink
 * pour préserver toute la mise en forme à l'export.
 */

import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";
import { Markdown } from "tiptap-markdown";
import { WikiLink } from "../components/tools/notes/editor/extensions/WikiLink";
import { CalloutBlock } from "../components/tools/notes/editor/extensions/CalloutBlock";
import { CollapsibleBlock } from "../components/tools/notes/editor/extensions/CollapsibleBlock";

let cached: Editor | null = null;
function headless(): Editor {
  if (cached) return cached;
  cached = new Editor({
    extensions: [
      StarterKit.configure({}),
      Link.configure({ openOnClick: false }),
      Image,
      TaskList,
      TaskItem.configure({ nested: true }),
      Table,
      TableRow,
      TableHeader,
      TableCell,
      WikiLink,
      CalloutBlock,
      CollapsibleBlock,
      Markdown.configure({ html: false, linkify: true, breaks: true }),
    ],
    content: "",
  });
  return cached;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Convertit un body TipTap (JSON stringifié) en markdown. */
export function tipTapToMarkdown(body: string): string {
  if (!body) return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  if (!parsed || typeof parsed !== "object") return body;
  const editor = headless();
  editor.commands.setContent(parsed as never, false);
  const storage = (editor.storage as Record<string, unknown>).markdown as
    | { getMarkdown: () => string }
    | undefined;
  return storage?.getMarkdown() ?? body;
}

/** Convertit un body TipTap en document HTML autonome prêt à lire ou imprimer en PDF. */
export function tipTapToStandaloneHtml(title: string, body: string): string {
  let innerHtml = "";
  if (body) {
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === "object") {
        const editor = headless();
        editor.commands.setContent(parsed as never, false);
        innerHtml = editor.getHTML();
      } else {
        innerHtml = `<p>${escapeHtml(body).replace(/\n/g, "<br/>")}</p>`;
      }
    } catch {
      innerHtml = `<p>${escapeHtml(body).replace(/\n/g, "<br/>")}</p>`;
    }
  }
  const safeTitle = escapeHtml(title || "Note");
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  body { font-family: "Segoe UI", system-ui, -apple-system, sans-serif; color: #111827; background: #ffffff; max-width: 780px; margin: 36px auto; padding: 0 24px; line-height: 1.65; }
  h1.doc-title { font-size: 28px; margin: 0 0 18px; padding-bottom: 10px; border-bottom: 1px solid #e5e7eb; }
  h1, h2, h3 { color: #0f172a; margin-top: 22px; }
  blockquote { border-left: 3px solid #3b82f6; margin: 12px 0; padding: 4px 14px; color: #475569; background: #f8fafc; }
  code { font-family: Consolas, monospace; font-size: 0.9em; background: #f1f5f9; padding: 2px 5px; border-radius: 4px; }
  pre { background: #0f172a; color: #e2e8f0; padding: 12px 16px; border-radius: 8px; overflow-x: auto; }
  pre code { background: transparent; color: inherit; padding: 0; }
  table { border-collapse: collapse; width: 100%; margin: 14px 0; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: left; }
  th { background: #f1f5f9; font-weight: 600; }
  ul[data-type="taskList"] { list-style: none; padding-left: 0; }
  ul[data-type="taskList"] li { display: flex; align-items: flex-start; gap: 8px; margin: 4px 0; }
  .tyrolabs-wikilink { color: #2563eb; background: #eff6ff; padding: 1px 6px; border-radius: 4px; font-weight: 600; }
  .tyrolabs-callout { border-left: 4px solid #2563eb; background: #eff6ff; border-radius: 8px; padding: 10px 14px; margin: 12px 0; }
  .tyrolabs-callout-tip { border-left-color: #10b981; background: #ecfdf5; }
  .tyrolabs-callout-warning { border-left-color: #f59e0b; background: #fffbeb; }
  .tyrolabs-callout-important { border-left-color: #ef4444; background: #fef2f2; }
  .tyrolabs-callout-title { font-weight: 700; margin-bottom: 4px; }
  details.tyrolabs-collapsible { border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 12px; margin: 12px 0; background: #f8fafc; }
  details.tyrolabs-collapsible summary { font-weight: 600; cursor: pointer; }
  img { max-width: 100%; border-radius: 6px; }
  @media print { body { margin: 14mm; max-width: none; } }
</style>
</head>
<body>
  <h1 class="doc-title">${safeTitle}</h1>
  <article>${innerHtml}</article>
</body>
</html>`;
}

/** Ouvre la boîte d'impression système (Enregistrer en PDF) sur un document propre isolé. */
export function printNoteAsPdf(title: string, body: string): void {
  const html = tipTapToStandaloneHtml(title, body);
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "none";
  iframe.style.opacity = "0";
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  window.setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  }, 150);
}
