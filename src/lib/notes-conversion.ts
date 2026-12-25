/**
 * TipTap JSON → Markdown pour l'export `.md`.
 *
 * Utilise un éditeur TipTap **headless** (non monté dans le DOM) incluant
 * `Link` afin de préserver tous les hyperliens lors de l'export `.md`.
 */

import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import { Markdown } from "tiptap-markdown";

let cached: Editor | null = null;
function headless(): Editor {
  if (cached) return cached;
  cached = new Editor({
    extensions: [
      StarterKit.configure({}),
      Link.configure({ openOnClick: false }),
      Image,
      Markdown.configure({ html: false, linkify: true, breaks: true }),
    ],
    content: "",
  });
  return cached;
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
