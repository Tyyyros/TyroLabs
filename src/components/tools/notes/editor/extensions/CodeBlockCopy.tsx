import { useState } from "react";
import CodeBlock from "@tiptap/extension-code-block";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { copyTextSilently } from "../../../../../lib/clipboard-store";
import { C, hexToRgba } from "../../../../../lib/colors";
import { useTheme } from "../../../../../lib/theme";
import { useI18n } from "../../../../../lib/i18n";
import { Ic } from "../../../../icons";

function CodeBlockNodeView({ node, updateAttributes }: NodeViewProps) {
  const theme = useTheme();
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const language = (node.attrs.language as string) || "";

  const handleCopy = () => {
    const code = node.textContent;
    if (!code) return;
    copyTextSilently(code)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => {});
  };

  return (
    <NodeViewWrapper
      className="tyrolabs-codeblock-wrap"
      style={{
        position: "relative",
        margin: "8px 0 12px",
        borderRadius: 8,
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
          justifyContent: "space-between",
          padding: "4px 8px 4px 11px",
          borderBottom: `1px solid ${C.borderDim}`,
          background: C.surface1,
          userSelect: "none",
        }}
      >
        <input
          value={language}
          onChange={(e) => updateAttributes({ language: e.target.value.slice(0, 24) })}
          placeholder="code"
          style={{
            width: 110,
            background: "transparent",
            border: "none",
            outline: "none",
            color: C.t3,
            fontSize: 10.5,
            fontFamily: theme.fontMono,
            textTransform: "lowercase",
          }}
        />
        <button
          type="button"
          onClick={handleCopy}
          style={{
            height: 21,
            padding: "0 7px",
            borderRadius: 5,
            border: `1px solid ${copied ? hexToRgba("#10b981", 0.5) : C.borderDim}`,
            background: copied ? hexToRgba("#10b981", 0.14) : "transparent",
            color: copied ? "#10b981" : C.t2,
            fontSize: 10.5,
            fontFamily: theme.fontUI,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
          }}
        >
          {copied ? (
            <>
              <Ic.Check width={11} height={11} strokeWidth={2.5} />
              <span>{t("toast.copied")}</span>
            </>
          ) : (
            <>
              <Ic.Copy width={11} height={11} strokeWidth={2} />
              <span>{t("ctx.copy")}</span>
            </>
          )}
        </button>
      </div>
      <pre
        style={{
          margin: 0,
          padding: "10px 12px",
          border: "none",
          background: "transparent",
          overflowX: "auto",
          fontFamily: theme.fontMono,
          fontSize: 12.5,
          lineHeight: 1.55,
        }}
      >
        <NodeViewContent as="code" />
      </pre>
    </NodeViewWrapper>
  );
}

export const CodeBlockCopy = CodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockNodeView);
  },
});
