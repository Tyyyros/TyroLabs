import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useI18n } from "../../../../../lib/i18n";
import { useTheme } from "../../../../../lib/theme";
import { C, hexToRgba } from "../../../../../lib/colors";
import { Ic } from "../../../../icons";

export type CalloutVariant = "info" | "tip" | "warning" | "important";

const VARIANT_META: Record<
  CalloutVariant,
  { color: (accent: string) => string; labelKey: "notes.callout.info" | "notes.callout.tip" | "notes.callout.warning" | "notes.callout.important" }
> = {
  info: { color: (accent) => accent, labelKey: "notes.callout.info" },
  tip: { color: () => "#10B981", labelKey: "notes.callout.tip" },
  warning: { color: () => "#F59E0B", labelKey: "notes.callout.warning" },
  important: { color: () => "#EF4444", labelKey: "notes.callout.important" },
};

const VARIANTS: CalloutVariant[] = ["info", "tip", "warning", "important"];

function VariantIcon({ variant, color }: { variant: CalloutVariant; color: string }) {
  if (variant === "tip") return <Ic.Lightbulb width={14} height={14} style={{ color, flexShrink: 0 }} />;
  if (variant === "warning") return <Ic.AlertTriangle width={14} height={14} style={{ color, flexShrink: 0 }} />;
  if (variant === "important") return <Ic.Zap width={14} height={14} style={{ color, flexShrink: 0 }} />;
  return <Ic.Info width={14} height={14} style={{ color, flexShrink: 0 }} />;
}

function CalloutNodeView({ node, updateAttributes }: NodeViewProps) {
  const theme = useTheme();
  const { t } = useI18n();
  const rawVariant = node.attrs.variant as CalloutVariant;
  const variant: CalloutVariant = VARIANT_META[rawVariant] ? rawVariant : "info";
  const title = (node.attrs.title as string) ?? "";
  const color = VARIANT_META[variant].color(theme.accent);

  return (
    <NodeViewWrapper
      className="tyrolabs-callout"
      data-variant={variant}
      style={{
        margin: "10px 0",
        padding: "10px 12px",
        borderRadius: 9,
        borderLeft: `3.5px solid ${color}`,
        borderTop: `1px solid ${hexToRgba(color, 0.25)}`,
        borderRight: `1px solid ${hexToRgba(color, 0.25)}`,
        borderBottom: `1px solid ${hexToRgba(color, 0.25)}`,
        background: hexToRgba(color, 0.08),
      }}
    >
      <div
        contentEditable={false}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          marginBottom: 6,
          flexWrap: "wrap",
        }}
      >
        <VariantIcon variant={variant} color={color} />
        <input
          type="text"
          value={title}
          onChange={(e) => updateAttributes({ title: e.target.value })}
          placeholder={t("notes.callout.placeholder")}
          style={{
            flex: "1 1 120px",
            minWidth: 0,
            background: "transparent",
            border: "none",
            outline: "none",
            color,
            fontSize: 12.5,
            fontWeight: 700,
            fontFamily: theme.fontUI,
          }}
        />
        <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
          {VARIANTS.map((v) => {
            const c = VARIANT_META[v].color(theme.accent);
            const active = v === variant;
            return (
              <button
                key={v}
                type="button"
                onClick={() => updateAttributes({ variant: v })}
                style={{
                  height: 18,
                  padding: "0 5px",
                  borderRadius: 4,
                  border: `1px solid ${active ? c : "transparent"}`,
                  background: active ? hexToRgba(c, 0.2) : "transparent",
                  color: active ? c : C.t3,
                  fontSize: 9.5,
                  fontWeight: active ? 700 : 500,
                  cursor: "pointer",
                }}
              >
                {t(VARIANT_META[v].labelKey)}
              </button>
            );
          })}
        </div>
      </div>
      <NodeViewContent className="tyrolabs-callout-body" />
    </NodeViewWrapper>
  );
}

interface MarkdownSerializerState {
  wrapBlock: (delim: string, firstDelim: string | null, node: unknown, fn: () => void) => void;
  write: (text: string) => void;
  renderContent: (node: unknown) => void;
  ensureNewLine: () => void;
}

export const CalloutBlock = Node.create({
  name: "calloutBlock",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      variant: {
        default: "info",
        parseHTML: (el) => el.getAttribute("data-variant") || "info",
        renderHTML: (attrs) => ({ "data-variant": attrs.variant || "info" }),
      },
      title: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-title") || "",
        renderHTML: (attrs) => ({ "data-title": attrs.title || "" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const title = (node.attrs.title as string) || "";
    const variant = (node.attrs.variant as string) || "info";
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "callout",
        class: `tyrolabs-callout tyrolabs-callout-${variant}`,
      }),
      ...(title ? [["div", { class: "tyrolabs-callout-title" }, title]] : []),
      ["div", { class: "tyrolabs-callout-body" }, 0],
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutNodeView);
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: { attrs: Record<string, unknown> }) {
          const variant = String(node.attrs.variant || "info").toUpperCase();
          const title = String(node.attrs.title || "").trim();
          state.wrapBlock("> ", null, node, () => {
            state.write(`**${variant}${title ? ` — ${title}` : ""}**\n`);
            state.renderContent(node);
          });
          state.ensureNewLine();
        },
      },
    };
  },
});
