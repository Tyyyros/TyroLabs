import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Link from "@tiptap/extension-link";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";
import { invoke } from "@tauri-apps/api/core";

import type { Collection, Note, Snippet } from "../../../../types";
import { useTheme } from "../../../../lib/theme";
import { useI18n } from "../../../../lib/i18n";
import type { StringKey } from "../../../../lib/strings";
import { C, hexToRgba } from "../../../../lib/colors";
import { isSafeExternalUrl } from "../../../../lib/clips";
import { BUILTIN_NOTE_TEMPLATES, plainTextToTipTapDoc } from "../../../../lib/note-templates";
import { resolveSnippetTemplate } from "../../../../lib/snippets";
import { Ic } from "../../../icons";
import { SlashCommand } from "./extensions/SlashCommand";
import { ImagePaste } from "./extensions/ImagePaste";
import { ResizableImage } from "./extensions/ResizableImage";
import { CodeBlockCopy } from "./extensions/CodeBlockCopy";
import { CalloutBlock } from "./extensions/CalloutBlock";
import { CollapsibleBlock } from "./extensions/CollapsibleBlock";
import { WikiLink, type WikiNoteChoice } from "./extensions/WikiLink";
import { NoteHoverPreview } from "../NoteHoverPreview";
import { FloatingToolbar } from "./FloatingToolbar";
import type { SlashItem } from "./SlashMenu";

interface Props {
  value: string;
  onChange: (value: string) => void;
  allNotes?: WikiNoteChoice[];
  noteLookup?: Map<string, Note>;
  collections?: Collection[];
  getNoteStats?: (noteId: string) => { notesCount: number; clipsCount: number };
  snippets?: Snippet[];
  onOpenNote?: (noteId: string) => void;
  onOpenSticky?: (noteId: string) => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
  compact?: boolean;
}

function safeParse(value: string): unknown {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object") return parsed;
    return null;
  } catch {
    return null;
  }
}

interface SlashDef {
  titleKey: StringKey;
  descKey: StringKey;
  keywords: string[];
  icon: React.ReactNode;
  shortcut: string;
  command: SlashItem["command"];
}

const SLASH_DEFS: SlashDef[] = [
  {
    titleKey: "notes.slash.h1",
    descKey: "notes.slash.h1.desc",
    keywords: ["h1", "titre", "heading", "title", "#"],
    icon: <Ic.H1 width={16} height={16} />,
    shortcut: "#",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setNode("heading", { level: 1 }).run(),
  },
  {
    titleKey: "notes.slash.h2",
    descKey: "notes.slash.h2.desc",
    keywords: ["h2", "titre", "heading", "subtitle", "##"],
    icon: <Ic.H2 width={16} height={16} />,
    shortcut: "##",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setNode("heading", { level: 2 }).run(),
  },
  {
    titleKey: "notes.slash.h3",
    descKey: "notes.slash.h3.desc",
    keywords: ["h3", "titre", "heading", "subheading", "###"],
    icon: <Ic.H2 width={14} height={14} />,
    shortcut: "###",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setNode("heading", { level: 3 }).run(),
  },
  {
    titleKey: "notes.slash.task",
    descKey: "notes.slash.task.desc",
    keywords: ["todo", "task", "check", "checklist", "case", "cocher", "tache", "[]"],
    icon: <Ic.CheckSquare width={15} height={15} />,
    shortcut: "[ ]",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleTaskList().run(),
  },
  {
    titleKey: "notes.slash.table",
    descKey: "notes.slash.table.desc",
    keywords: ["table", "tableau", "grid", "grille", "colonne"],
    icon: <Ic.Table width={15} height={15} />,
    shortcut: "3×3",
    command: ({ editor, range }) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run(),
  },
  {
    titleKey: "notes.slash.bullet",
    descKey: "notes.slash.bullet.desc",
    keywords: ["ul", "bullet", "list", "liste", "puce", "*"],
    icon: <Ic.ListBullet width={15} height={15} />,
    shortcut: "*",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    titleKey: "notes.slash.ordered",
    descKey: "notes.slash.ordered.desc",
    keywords: ["ol", "number", "ordered", "list", "liste", "num", "1."],
    icon: <Ic.ListNumber width={15} height={15} />,
    shortcut: "1.",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleOrderedList().run(),
  },
  {
    titleKey: "notes.slash.quote",
    descKey: "notes.slash.quote.desc",
    keywords: ["quote", "blockquote", "citation", ">"],
    icon: <Ic.Quote width={15} height={15} />,
    shortcut: ">",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleBlockquote().run(),
  },
  {
    titleKey: "notes.slash.callout",
    descKey: "notes.slash.callout.desc",
    keywords: ["encadre", "callout", "box", "info", "note", "attention", "astuce", "!"],
    icon: <Ic.Info width={15} height={15} />,
    shortcut: "/encadre",
    command: ({ editor, range }) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: "calloutBlock",
          attrs: { variant: "info", title: "" },
          content: [{ type: "paragraph" }],
        })
        .run(),
  },
  {
    titleKey: "notes.slash.collapsible",
    descKey: "notes.slash.collapsible.desc",
    keywords: ["repliable", "toggle", "collapse", "details", "details", "plier", ">"],
    icon: <Ic.ChevronRight width={15} height={15} />,
    shortcut: "/repliable",
    command: ({ editor, range }) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: "collapsibleBlock",
          attrs: { title: "", open: true },
          content: [{ type: "paragraph" }],
        })
        .run(),
  },
  {
    titleKey: "notes.slash.code",
    descKey: "notes.slash.code.desc",
    keywords: ["code", "pre", "bloc", "snippet", "```"],
    icon: <Ic.Code width={15} height={15} />,
    shortcut: "```",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
];

export function RichTextEditor({
  value,
  onChange,
  allNotes = [],
  noteLookup,
  collections = [],
  getNoteStats,
  snippets = [],
  onOpenNote,
  onOpenSticky,
  privacyBlur = false,
  privacyPeek = true,
  compact = false,
}: Props) {
  const theme = useTheme();
  const { t, lang } = useI18n();
  const onChangeRef = useRef(onChange);
  const tRef = useRef(t);
  const langRef = useRef(lang);
  const notesRef = useRef<WikiNoteChoice[]>(allNotes);
  const snippetsRef = useRef<Snippet[]>(snippets);
  const onOpenNoteRef = useRef(onOpenNote);

  const [hoverPreview, setHoverPreview] = useState<{
    noteId: string;
    rect: DOMRect;
  } | null>(null);
  const hoverShowTimer = useRef<number | null>(null);
  const hoverHideTimer = useRef<number | null>(null);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    tRef.current = t;
    langRef.current = lang;
  }, [t, lang]);

  useEffect(() => {
    notesRef.current = allNotes;
  }, [allNotes]);

  useEffect(() => {
    snippetsRef.current = snippets;
  }, [snippets]);

  useEffect(() => {
    onOpenNoteRef.current = onOpenNote;
  }, [onOpenNote]);

  useEffect(() => {
    return () => {
      if (hoverShowTimer.current) window.clearTimeout(hoverShowTimer.current);
      if (hoverHideTimer.current) window.clearTimeout(hoverHideTimer.current);
    };
  }, []);

  const scheduleHidePreview = useCallback(() => {
    if (hoverShowTimer.current) {
      window.clearTimeout(hoverShowTimer.current);
      hoverShowTimer.current = null;
    }
    if (hoverHideTimer.current) window.clearTimeout(hoverHideTimer.current);
    hoverHideTimer.current = window.setTimeout(() => {
      setHoverPreview(null);
    }, 180);
  }, []);

  const cancelHidePreview = useCallback(() => {
    if (hoverHideTimer.current) {
      window.clearTimeout(hoverHideTimer.current);
      hoverHideTimer.current = null;
    }
  }, []);

  const initialContentRef = useRef<unknown>(undefined);
  if (initialContentRef.current === undefined) {
    initialContentRef.current = safeParse(value) ?? value ?? "";
  }

  const lastSyncedValueRef = useRef(value);

  const slashItems = useMemo(
    () =>
      ({ query }: { query: string }): SlashItem[] => {
        const q = query.trim().toLowerCase();
        const tr = tRef.current;
        const baseItems: SlashItem[] = SLASH_DEFS.filter((def) => {
          if (!q) return true;
          const title = tr(def.titleKey).toLowerCase();
          const desc = tr(def.descKey).toLowerCase();
          return (
            title.includes(q) ||
            desc.includes(q) ||
            def.shortcut.includes(q) ||
            def.keywords.some((kw) => kw.includes(q))
          );
        }).map((def) => ({
          title: tr(def.titleKey),
          description: tr(def.descKey),
          icon: def.icon,
          shortcut: def.shortcut,
          command: def.command,
        }));

        // Modèles de note / texte accessibles via `/modele` ou leur titre
        const wantsTemplates =
          !q ||
          "modele".includes(q) ||
          "template".includes(q) ||
          q.length >= 2;
        if (wantsTemplates) {
          for (const tpl of BUILTIN_NOTE_TEMPLATES) {
            const label = tr(tpl.titleKey);
            if (
              q &&
              !"modele".includes(q) &&
              !"template".includes(q) &&
              !label.toLowerCase().includes(q)
            ) {
              continue;
            }
            baseItems.push({
              title: `${tpl.icon} ${label}`,
              description: tr("notes.slash.template.desc"),
              icon: <Ic.Sparkles width={14} height={14} />,
              shortcut: "/modele",
              command: ({ editor, range }) => {
                invoke<string>("read_clipboard_text")
                  .catch(() => "")
                  .then((cb) => {
                    const built = tpl.build(langRef.current, cb || "");
                    const nodes = (built.doc.content as unknown[]) ?? [];
                    editor.chain().focus().deleteRange(range).insertContent(nodes as never).run();
                  });
              },
            });
          }
          for (const sn of snippetsRef.current.slice(0, 6)) {
            if (
              q &&
              !"modele".includes(q) &&
              !"template".includes(q) &&
              !sn.title.toLowerCase().includes(q) &&
              !sn.keyword.toLowerCase().includes(q)
            ) {
              continue;
            }
            baseItems.push({
              title: sn.title,
              description: sn.keyword || tr("notes.template.mySnippets"),
              icon: <Ic.Zap width={14} height={14} />,
              shortcut: sn.keyword || "/modele",
              command: ({ editor, range }) => {
                invoke<string>("read_clipboard_text")
                  .catch(() => "")
                  .then((cb) => {
                    const resolved = resolveSnippetTemplate(sn.body, {
                      lang: langRef.current,
                      clipboard: cb || "",
                    });
                    const doc = plainTextToTipTapDoc(resolved);
                    const nodes = (doc.content as unknown[]) ?? [];
                    editor.chain().focus().deleteRange(range).insertContent(nodes as never).run();
                  });
              },
            });
          }
        }

        // Insertion rapide du dernier texte du presse-papiers via `/clip`
        if (!q || "clip".includes(q) || "presse".includes(q) || "paste".includes(q)) {
          baseItems.push({
            title: tr("notes.slash.clip"),
            description: tr("notes.slash.clip.desc"),
            icon: <Ic.Clip width={14} height={14} />,
            shortcut: "/clip",
            command: ({ editor, range }) => {
              invoke<string>("read_clipboard_text")
                .catch(() => "")
                .then((cb) => {
                  const clean = (cb || "").trim();
                  if (!clean) {
                    editor.chain().focus().deleteRange(range).run();
                    return;
                  }
                  editor.chain().focus().deleteRange(range).insertContent(clean).run();
                });
            },
          });
        }

        return baseItems.slice(0, 12);
      },
    [],
  );

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      CodeBlockCopy,
      CalloutBlock,
      CollapsibleBlock,
      TaskList,
      TaskItem.configure({ nested: true }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      Link.configure({
        openOnClick: false,
        autolink: true,
        protocols: ["http", "https", "mailto"],
        validate: (href) => isSafeExternalUrl(href),
        HTMLAttributes: {
          rel: "noopener noreferrer",
          class: "tyrolabs-rte-link",
        },
      }),
      Placeholder.configure({
        placeholder: () => tRef.current("notes.editor.body.placeholder"),
      }),
      ResizableImage.configure({ inline: false, allowBase64: false }),
      ImagePaste,
      SlashCommand.configure({ items: slashItems }),
      WikiLink.configure({ getNotes: () => notesRef.current }),
    ],
    content: initialContentRef.current as never,
    editorProps: {
      attributes: {
        class: "tyrolabs-rte-content",
      },
      handleClick(_view, _pos, event) {
        const el = event.target as HTMLElement | null;
        const wiki = el?.closest(".tyrolabs-wikilink");
        if (wiki) {
          const targetId = wiki.getAttribute("data-note-id");
          if (targetId && onOpenNoteRef.current) {
            event.preventDefault();
            onOpenNoteRef.current(targetId);
            return true;
          }
        }
        const target = el?.closest("a.tyrolabs-rte-link");
        if (target && (event.ctrlKey || event.metaKey)) {
          const href = target.getAttribute("href");
          if (href && isSafeExternalUrl(href)) {
            event.preventDefault();
            invoke("open_file_or_url", { path: href }).catch(console.error);
            return true;
          }
        }
        return false;
      },
    },
    onUpdate({ editor }) {
      const serialized = JSON.stringify(editor.getJSON());
      lastSyncedValueRef.current = serialized;
      onChangeRef.current(serialized);
    },
  });

  useEffect(() => {
    if (!editor) return;
    if (value === lastSyncedValueRef.current) return;
    lastSyncedValueRef.current = value;
    const next = safeParse(value) ?? value ?? "";
    const currentJson = JSON.stringify(editor.getJSON());
    if (currentJson === value) return;
    editor.commands.setContent(next as never, false);
  }, [editor, value]);

  const hoveredNote = hoverPreview && noteLookup ? noteLookup.get(hoverPreview.noteId) ?? null : null;
  const hoveredCol =
    hoveredNote?.collection_id
      ? collections.find((c) => c.id === hoveredNote.collection_id)
      : undefined;
  const hoveredStats =
    hoverPreview && getNoteStats ? getNoteStats(hoverPreview.noteId) : undefined;

  return (
    <div
      onMouseOver={(e) => {
        if (!noteLookup) return;
        const wiki = (e.target as HTMLElement | null)?.closest(".tyrolabs-wikilink") as HTMLElement | null;
        if (!wiki) return;
        const targetId = wiki.getAttribute("data-note-id");
        if (!targetId) return;
        cancelHidePreview();
        if (hoverPreview?.noteId === targetId) return;
        if (hoverShowTimer.current) window.clearTimeout(hoverShowTimer.current);
        const rect = wiki.getBoundingClientRect();
        hoverShowTimer.current = window.setTimeout(() => {
          setHoverPreview({ noteId: targetId, rect });
        }, 280);
      }}
      onMouseOut={(e) => {
        const fromWiki = (e.target as HTMLElement | null)?.closest(".tyrolabs-wikilink");
        const toWiki = (e.relatedTarget as HTMLElement | null)?.closest(".tyrolabs-wikilink");
        if (fromWiki && fromWiki !== toWiki) {
          scheduleHidePreview();
        }
      }}
      style={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        position: "relative",
        background: "transparent",
      }}
    >
      <style>{`
        .tyrolabs-rte-content {
          padding: ${compact ? "10px 14px" : "16px 22px"};
          font-family: ${theme.fontUI};
          font-size: ${compact ? "13px" : "14px"};
          color: ${C.t1};
          line-height: 1.65;
          outline: none;
          min-height: 100%;
          overflow-y: auto;
        }
        .tyrolabs-rte-content p { margin: 0 0 8px; }
        .tyrolabs-rte-content h1 { font-size: 22px; font-weight: 700; margin: 18px 0 8px; }
        .tyrolabs-rte-content h2 { font-size: 18px; font-weight: 700; margin: 14px 0 6px; }
        .tyrolabs-rte-content h3 { font-size: 15px; font-weight: 700; margin: 12px 0 4px; }
        .tyrolabs-rte-content ul, .tyrolabs-rte-content ol { padding-left: 22px; margin: 4px 0 8px; }
        .tyrolabs-rte-content li { margin: 2px 0; }
        .tyrolabs-rte-content ul[data-type="taskList"] {
          list-style: none;
          padding-left: 2px;
        }
        .tyrolabs-rte-content ul[data-type="taskList"] li {
          display: flex;
          align-items: flex-start;
          gap: 8px;
          margin: 4px 0;
        }
        .tyrolabs-rte-content ul[data-type="taskList"] li > label {
          flex: 0 0 auto;
          margin-top: 3px;
          user-select: none;
          cursor: pointer;
        }
        .tyrolabs-rte-content ul[data-type="taskList"] li > label input[type="checkbox"] {
          accent-color: ${theme.accent};
          width: 14px;
          height: 14px;
          cursor: pointer;
        }
        .tyrolabs-rte-content ul[data-type="taskList"] li[data-checked="true"] > div {
          text-decoration: line-through;
          opacity: 0.58;
        }
        .tyrolabs-rte-content ul[data-type="taskList"] li > div {
          flex: 1 1 auto;
          min-width: 0;
        }
        .tyrolabs-rte-content ul[data-type="taskList"] li > div p {
          margin: 0;
        }
        .tyrolabs-rte-content table {
          border-collapse: collapse;
          width: 100%;
          margin: 10px 0 12px;
          table-layout: fixed;
          border-radius: 6px;
          overflow: hidden;
        }
        .tyrolabs-rte-content td,
        .tyrolabs-rte-content th {
          border: 1px solid ${C.border};
          padding: 6px 9px;
          vertical-align: top;
          min-width: 64px;
          position: relative;
        }
        .tyrolabs-rte-content th {
          background: ${C.surface2};
          font-weight: 600;
          text-align: left;
          color: ${C.t1};
        }
        .tyrolabs-rte-content td p,
        .tyrolabs-rte-content th p {
          margin: 0;
        }
        .tyrolabs-rte-content .selectedCell::after {
          content: "";
          position: absolute;
          inset: 0;
          background: ${hexToRgba(theme.accent, 0.14)};
          pointer-events: none;
        }
        .tyrolabs-wikilink {
          display: inline-flex;
          align-items: center;
          padding: 0 6px;
          border-radius: 5px;
          background: ${hexToRgba(theme.accent, 0.14)};
          border: 1px solid ${hexToRgba(theme.accent, 0.35)};
          color: ${theme.accent};
          font-weight: 600;
          font-size: 0.92em;
          cursor: pointer;
          transition: background 0.12s ease;
        }
        .tyrolabs-wikilink:hover {
          background: ${hexToRgba(theme.accent, 0.24)};
        }
        .tyrolabs-rte-link {
          color: ${theme.accent};
          text-decoration: underline;
          text-underline-offset: 2px;
          cursor: pointer;
        }
        .tyrolabs-rte-content blockquote {
          border-left: 3px solid ${theme.accent};
          padding: 4px 12px;
          margin: 8px 0;
          color: ${C.t2};
          background: ${hexToRgba(theme.accent, 0.06)};
          border-radius: 0 4px 4px 0;
        }
        .tyrolabs-rte-content code {
          font-family: ${theme.fontMono};
          font-size: 12.5px;
          background: ${C.rowHov};
          padding: 1px 5px;
          border-radius: 4px;
        }
        .tyrolabs-rte-content pre code { background: transparent; padding: 0; }
        .tyrolabs-rte-content img {
          display: block;
          max-width: 100%;
          border-radius: 6px;
        }
        .tyrolabs-resizable-image {
          position: relative;
          display: inline-block;
          margin: 6px 0;
          max-width: 100%;
          line-height: 0;
        }
        .tyrolabs-resizable-image img {
          max-width: 100%;
          width: auto;
          height: auto;
        }
        .tyrolabs-resizable-image img:not([style*="width"]) {
          max-height: 360px;
        }
        .tyrolabs-resize-handle {
          position: absolute;
          right: -4px;
          bottom: -4px;
          width: 14px;
          height: 14px;
          border-radius: 4px;
          background: ${theme.accent};
          border: 2px solid ${theme.bg};
          cursor: nwse-resize;
          opacity: 0;
          transition: opacity 0.12s ease;
          touch-action: none;
          z-index: 1;
        }
        .tyrolabs-resizable-image:hover .tyrolabs-resize-handle,
        .tyrolabs-resizable-image.is-resizing .tyrolabs-resize-handle {
          opacity: 1;
        }
        .tyrolabs-resizable-image.is-resizing img {
          max-height: none;
        }
        .tyrolabs-resizable-image.ProseMirror-selectednode {
          outline: 2px solid ${hexToRgba(theme.accent, 0.6)};
          outline-offset: 2px;
          border-radius: 6px;
        }
        .tyrolabs-rte-content p.is-editor-empty:first-child::before {
          content: attr(data-placeholder);
          color: ${C.t3};
          float: left;
          height: 0;
          pointer-events: none;
        }
      `}</style>
      <EditorContent
        editor={editor}
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          overflowY: "auto",
        }}
      />
      <FloatingToolbar editor={editor} />
      {hoverPreview && (
        <NoteHoverPreview
          anchorRect={hoverPreview.rect}
          note={hoveredNote}
          collection={hoveredCol}
          stats={hoveredStats}
          onOpen={(id) => {
            setHoverPreview(null);
            onOpenNote?.(id);
          }}
          onOpenSticky={
            onOpenSticky
              ? (id) => {
                  setHoverPreview(null);
                  onOpenSticky(id);
                }
              : undefined
          }
          onMouseEnter={cancelHidePreview}
          onMouseLeave={scheduleHidePreview}
          privacyBlur={privacyBlur}
          privacyPeek={privacyPeek}
        />
      )}
    </div>
  );
}
