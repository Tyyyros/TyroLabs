import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useI18n } from "../../../../../lib/i18n";
import { useTheme } from "../../../../../lib/theme";
import { C, hexToRgba } from "../../../../../lib/colors";
import { Ic } from "../../../../icons";

function CollapsibleNodeView({ node, updateAttributes }: NodeViewProps) {
  const theme = useTheme();
  const { t } = useI18n();
  const open = node.attrs.open !== false;
  const title = (node.attrs.title as string) ?? "";

  return (
    <NodeViewWrapper
      className="tyrolabs-collapsible"
      style={{
        margin: "10px 0",
        borderRadius: 9,
        border: `1px solid ${C.border}`,
        background: C.surface2,
        overflow: "hidden",
      }}
    >
      <div
        contentEditable={false}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "7px 10px",
          background: hexToRgba(theme.accent, 0.05),
          borderBottom: open ? `1px solid ${C.borderDim}` : "none",
        }}
      >
        <button
          type="button"
          onClick={() => updateAttributes({ open: !open })}
          style={{
            width: 20,
            height: 20,
            borderRadius: 5,
            border: "none",
            background: "transparent",
            color: theme.accent,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            transform: open ? "rotate(90deg)" : "rotate(0deg)",
            transition: "transform 0.14s ease",
            padding: 0,
            flexShrink: 0,
          }}
        >
          <Ic.ChevronRight width={14} height={14} strokeWidth={2.2} />
        </button>
        <input
          type="text"
          value={title}
          onChange={(e) => updateAttributes({ title: e.target.value })}
          placeholder={t("notes.collapsible.placeholder")}
          style={{
            flex: 1,
            minWidth: 0,
            background: "transparent",
            border: "none",
            outline: "none",
            color: C.t1,
            fontSize: 12.5,
            fontWeight: 600,
            fontFamily: theme.fontUI,
          }}
        />
      </div>
      <div style={{ display: open ? "block" : "none", padding: "8px 12px 6px" }}>
        <NodeViewContent />
      </div>
    </NodeViewWrapper>
  );
}

interface MarkdownSerializerState {
  write: (text: string) => void;
  renderContent: (node: unknown) => void;
  ensureNewLine: () => void;
  closeBlock: (node: unknown) => void;
}

export const CollapsibleBlock = Node.create({
  name: "collapsibleBlock",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      title: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-title") || el.querySelector("summary")?.textContent || "",
        renderHTML: (attrs) => ({ "data-title": attrs.title || "" }),
      },
      open: {
        default: true,
        parseHTML: (el) => el.getAttribute("data-open") !== "false",
        renderHTML: (attrs) => ({ "data-open": attrs.open === false ? "false" : "true" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'details[data-type="collapsible"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const title = (node.attrs.title as string) || "Détails";
    return [
      "details",
      mergeAttributes(HTMLAttributes, {
        "data-type": "collapsible",
        class: "tyrolabs-collapsible",
        open: "open",
      }),
      ["summary", {}, title],
      ["div", { class: "tyrolabs-collapsible-body" }, 0],
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CollapsibleNodeView);
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: { attrs: Record<string, unknown> }) {
          const title = String(node.attrs.title || "Détails").trim();
          state.write(`### ▸ ${title}\n\n`);
          state.renderContent(node);
          state.closeBlock(node);
        },
      },
    };
  },
});
