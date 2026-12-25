import { useEffect, useMemo, useRef } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Link from "@tiptap/extension-link";
import { invoke } from "@tauri-apps/api/core";

import { useTheme } from "../../../../lib/theme";
import { useI18n } from "../../../../lib/i18n";
import type { StringKey } from "../../../../lib/strings";
import { C, hexToRgba } from "../../../../lib/colors";
import { isSafeExternalUrl } from "../../../../lib/clips";
import { Ic } from "../../../icons";
import { SlashCommand } from "./extensions/SlashCommand";
import { ImagePaste } from "./extensions/ImagePaste";
import { ResizableImage } from "./extensions/ResizableImage";
import { FloatingToolbar } from "./FloatingToolbar";
import type { SlashItem } from "./SlashMenu";

interface Props {
  value: string;
  onChange: (value: string) => void;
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
    titleKey: "notes.slash.code",
    descKey: "notes.slash.code.desc",
    keywords: ["code", "pre", "bloc", "snippet", "```"],
    icon: <Ic.Code width={15} height={15} />,
    shortcut: "```",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
];

export function RichTextEditor({ value, onChange }: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const onChangeRef = useRef(onChange);
  const tRef = useRef(t);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    tRef.current = t;
  }, [t]);

  // Parsé une seule fois au montage (évite JSON.parse à chaque frappe).
  const initialContentRef = useRef<unknown>(undefined);
  if (initialContentRef.current === undefined) {
    initialContentRef.current = safeParse(value) ?? value ?? "";
  }

  // Suit la dernière valeur synchronisée (évite double JSON.parse + JSON.stringify à chaque frappe).
  const lastSyncedValueRef = useRef(value);

  const slashItems = useMemo(
    () =>
      ({ query }: { query: string }): SlashItem[] => {
        const q = query.trim().toLowerCase();
        const tr = tRef.current;
        return SLASH_DEFS.filter((def) => {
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
      },
    [],
  );

  const editor = useEditor({
    extensions: [
      StarterKit.configure({}),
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
    ],
    content: initialContentRef.current as never,
    editorProps: {
      attributes: {
        class: "tyrolabs-rte-content",
      },
      handleClick(_view, _pos, event) {
        const target = (event.target as HTMLElement | null)?.closest("a.tyrolabs-rte-link");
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

  // Sync uniquement en cas de changement externe (changement de note ou ajout de clip).
  useEffect(() => {
    if (!editor) return;
    if (value === lastSyncedValueRef.current) return;
    lastSyncedValueRef.current = value;
    const next = safeParse(value) ?? value ?? "";
    const currentJson = JSON.stringify(editor.getJSON());
    if (currentJson === value) return;
    editor.commands.setContent(next as never, false);
  }, [editor, value]);

  return (
    <div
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
          padding: 16px 22px;
          font-family: ${theme.fontUI};
          font-size: 14px;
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
        .tyrolabs-rte-content pre {
          font-family: ${theme.fontMono};
          font-size: 12.5px;
          background: ${C.surface2};
          border: 1px solid ${C.borderDim};
          padding: 10px 14px;
          border-radius: 7px;
          overflow-x: auto;
          margin: 6px 0 10px;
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
    </div>
  );
}
