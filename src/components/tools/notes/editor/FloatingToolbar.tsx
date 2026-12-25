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

function ToolbarBtn({
  icon,
  title,
  active,
  accent,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  active?: boolean;
  accent: string;
  onClick: () => void;
}) {
  return (
    <button
      onMouseDown={(e) => {
        e.preventDefault();
        onClick();
      }}
      title={title}
      style={{
        background: active ? accent : "transparent",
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
        setPos((prev) => (prev === null ? prev : null));
        return;
      }
      try {
        const start = view.coordsAtPos(from);
        const end = view.coordsAtPos(to);
        const rawTop = Math.min(start.top, end.top) - 42;
        const clampedTop = Math.round(rawTop < 56 ? Math.max(start.bottom, end.bottom) + 8 : rawTop);
        const rawLeft = (start.left + end.left) / 2;
        const clampedLeft = Math.round(Math.max(116, Math.min(window.innerWidth - 116, rawLeft)));
        setPos((prev) =>
          prev && prev.top === clampedTop && prev.left === clampedLeft
            ? prev
            : { top: clampedTop, left: clampedLeft },
        );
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
      <ToolbarBtn
        icon={<Ic.Bold width={13} height={13} />}
        title={t("notes.toolbar.bold")}
        active={isActive("bold")}
        accent={theme.accent}
        onClick={() => editor.chain().focus().toggleBold().run()}
      />
      <ToolbarBtn
        icon={<Ic.Italic width={13} height={13} />}
        title={t("notes.toolbar.italic")}
        active={isActive("italic")}
        accent={theme.accent}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      />
      <ToolbarBtn
        icon={<Ic.Code width={13} height={13} />}
        title={t("notes.toolbar.code")}
        active={isActive("code")}
        accent={theme.accent}
        onClick={() => editor.chain().focus().toggleCode().run()}
      />
      <div style={{ width: 1, background: C.borderDim, margin: "2px 2px" }} />
      <ToolbarBtn
        icon={<Ic.H1 width={13} height={13} />}
        title={t("notes.toolbar.h1")}
        active={isActive("heading", { level: 1 })}
        accent={theme.accent}
        onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
      />
      <ToolbarBtn
        icon={<Ic.H2 width={13} height={13} />}
        title={t("notes.toolbar.h2")}
        active={isActive("heading", { level: 2 })}
        accent={theme.accent}
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
      />
      <ToolbarBtn
        icon={<Ic.Quote width={13} height={13} />}
        title={t("notes.toolbar.quote")}
        active={isActive("blockquote")}
        accent={theme.accent}
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
      />
    </div>
  );
}
