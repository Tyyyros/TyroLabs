import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";

import { useTheme } from "../../../../lib/theme";
import { useI18n } from "../../../../lib/i18n";
import { C } from "../../../../lib/colors";
import { Ic } from "../../../icons";

interface Props {
  editor: Editor | null;
}

interface ToolbarPosition {
  top: number;
  left: number;
}

/** Bubble-style floating toolbar that appears above the current selection. */
export function FloatingToolbar({ editor }: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const [pos, setPos] = useState<ToolbarPosition | null>(null);

  useEffect(() => {
    if (!editor) {
      setPos(null);
      return;
    }
    const update = () => {
      const { state, view } = editor;
      const { from, to, empty } = state.selection;
      if (empty || !view.hasFocus()) {
        setPos(null);
        return;
      }
      try {
        const start = view.coordsAtPos(from);
        const end = view.coordsAtPos(to);
        const rawTop = Math.min(start.top, end.top) - 42;
        const clampedTop = rawTop < 56 ? Math.max(start.bottom, end.bottom) + 8 : rawTop;
        const rawLeft = (start.left + end.left) / 2;
        const clampedLeft = Math.max(116, Math.min(window.innerWidth - 116, rawLeft));
        setPos({ top: clampedTop, left: clampedLeft });
      } catch {
        setPos(null);
      }
    };
    const handleBlur = () => setPos(null);
    editor.on("selectionUpdate", update);
    editor.on("transaction", update);
    editor.on("blur", handleBlur);
    return () => {
      editor.off("selectionUpdate", update);
      editor.off("transaction", update);
      editor.off("blur", handleBlur);
    };
  }, [editor]);

  if (!editor || !pos) return null;

  const isActive = (name: string, attrs?: Record<string, unknown>) =>
    attrs ? editor.isActive(name, attrs) : editor.isActive(name);

  const Btn = ({
    icon,
    title,
    active,
    onClick,
  }: {
    icon: React.ReactNode;
    title: string;
    active?: boolean;
    onClick: () => void;
  }) => (
    <button
      onMouseDown={(e) => {
        e.preventDefault();
        onClick();
      }}
      title={title}
      style={{
        background: active ? theme.accent : "transparent",
        color: active ? "#fff" : C.t1,
        border: "none",
        padding: "4px 6px",
        borderRadius: 5,
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
      }}
    >
      {icon}
    </button>
  );

  return (
    <div
      style={{
        position: "fixed",
        top: pos.top,
        left: pos.left,
        transform: "translateX(-50%)",
        background: C.surface3,
        border: `1px solid ${C.border}`,
        borderRadius: 8,
        padding: 3,
        display: "flex",
        gap: 1,
        boxShadow: C.shadowElevated,
        backdropFilter: "blur(12px)",
        zIndex: 200,
      }}
    >
      <Btn
        icon={<Ic.Bold width={13} height={13} />}
        title={t("notes.toolbar.bold")}
        active={isActive("bold")}
        onClick={() => editor.chain().focus().toggleBold().run()}
      />
      <Btn
        icon={<Ic.Italic width={13} height={13} />}
        title={t("notes.toolbar.italic")}
        active={isActive("italic")}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      />
      <Btn
        icon={<Ic.Code width={13} height={13} />}
        title={t("notes.toolbar.code")}
        active={isActive("code")}
        onClick={() => editor.chain().focus().toggleCode().run()}
      />
      <div style={{ width: 1, background: C.borderDim, margin: "2px 2px" }} />
      <Btn
        icon={<Ic.H1 width={13} height={13} />}
        title={t("notes.toolbar.h1")}
        active={isActive("heading", { level: 1 })}
        onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
      />
      <Btn
        icon={<Ic.H2 width={13} height={13} />}
        title={t("notes.toolbar.h2")}
        active={isActive("heading", { level: 2 })}
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
      />
      <Btn
        icon={<Ic.Quote width={13} height={13} />}
        title={t("notes.toolbar.quote")}
        active={isActive("blockquote")}
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
      />
    </div>
  );
}
