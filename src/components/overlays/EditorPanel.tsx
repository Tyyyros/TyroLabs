import { useEffect, useRef, useState } from "react";
import type { AnyClip, ItemType } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";
import { WinBtn } from "../layout/WinBtn";

type EditableItem = AnyClip;

interface Props {
  item: EditableItem;
  itemType: ItemType;
  onSave: (id: number, text: string, itemType: ItemType, copyAfter?: boolean) => void;
  onCopyOnly?: (text: string) => void;
  onClose: () => void;
}

function toTitleCase(input: string): string {
  return input.replace(
    /\p{L}[\p{L}\p{M}'’-]*/gu,
    (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
  );
}

function splitWords(input: string): string[] {
  return input
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-./]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function toCamelCase(input: string): string {
  return input
    .split("\n")
    .map((line) => {
      const words = splitWords(line);
      if (words.length === 0) return "";
      return words
        .map((w, idx) =>
          idx === 0
            ? w.toLowerCase()
            : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
        )
        .join("");
    })
    .join("\n");
}

function toSnakeCase(input: string): string {
  return input
    .split("\n")
    .map((line) => splitWords(line).map((w) => w.toLowerCase()).join("_"))
    .join("\n");
}

function dedupeLines(input: string): string {
  const seen = new Set<string>();
  return input
    .split("\n")
    .filter((line) => {
      if (seen.has(line)) return false;
      seen.add(line);
      return true;
    })
    .join("\n");
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function decodeBase64Utf8(str: string): string {
  const bin = atob(str.trim());
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function EditorPanel({ item, itemType, onSave, onCopyOnly, onClose }: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const initial = item.text || "";
  const [text, setText] = useState(initial);
  const [history, setHistory] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [anim, setAnim] = useState(false);
  const hintTimerRef = useRef<number | null>(null);

  useEffect(() => {
    requestAnimationFrame(() => setAnim(true));
    return () => {
      if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
    };
  }, []);

  const showHint = (msg: string) => {
    setFeedback(msg);
    if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => setFeedback(null), 2000);
  };

  const applyTransform = (fn: (v: string) => string) => {
    try {
      const next = fn(text);
      if (next === text) return;
      setHistory((prev) => [...prev.slice(-24), text]);
      setText(next);
    } catch {
      showHint(t("editor.transform.error"));
    }
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setText(prev);
  };

  const handleClean = () =>
    applyTransform((v) => v.split("\n").map((l) => l.trim()).filter(Boolean).join("\n"));
  const handleUpper = () => applyTransform((v) => v.toUpperCase());
  const handleLower = () => applyTransform((v) => v.toLowerCase());
  const handleTitle = () => applyTransform(toTitleCase);
  const handleCamel = () => applyTransform(toCamelCase);
  const handleSnake = () => applyTransform(toSnakeCase);
  const handleTrim = () => applyTransform((v) => v.replace(/[ \t]+/g, " ").trim());
  const handleDedupe = () => applyTransform(dedupeLines);
  const handleJsonPretty = () =>
    applyTransform((v) => JSON.stringify(JSON.parse(v), null, 2));
  const handleJsonMinify = () =>
    applyTransform((v) => JSON.stringify(JSON.parse(v)));
  const handleB64Enc = () => applyTransform(encodeBase64Utf8);
  const handleB64Dec = () => applyTransform(decodeBase64Utf8);
  const handleUrlEnc = () => applyTransform((v) => encodeURIComponent(v));
  const handleUrlDec = () => applyTransform((v) => decodeURIComponent(v));

  return (
    <div
      style={{
        flexShrink: 0,
        maxHeight: "62vh",
        background: C.surface3,
        borderTop: `1px solid ${C.border}`,
        boxShadow: C.shadowElevated,
        transform: anim ? "translateY(0)" : "translateY(16px)",
        opacity: anim ? 1 : 0,
        transition: "all 0.18s cubic-bezier(.22,1,.36,1)",
        display: "flex",
        flexDirection: "column",
        zIndex: 15,
      }}
    >
      <div
        style={{
          padding: "8px 14px",
          borderBottom: `1px solid ${C.borderDim}`,
          background: C.surface1,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            {itemType === "image"
              ? t("editor.title.image")
              : itemType === "link"
                ? t("editor.title.link")
                : t("editor.title.text")}
          </span>
          {feedback && (
            <span
              style={{
                fontSize: 11,
                fontFamily: theme.fontMono,
                color: C.amber,
              }}
            >
              {feedback}
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {itemType !== "image" && history.length > 0 && (
            <button
              onClick={handleUndo}
              title={t("editor.tool.undo")}
              style={{
                padding: "4px 8px",
                background: C.surface2,
                border: `1px solid ${C.border}`,
                borderRadius: 6,
                color: C.t2,
                cursor: "pointer",
                fontSize: 11,
                display: "flex",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Ic.Undo width={12} height={12} strokeWidth={2} />
              <span>{t("editor.tool.undo")}</span>
            </button>
          )}
          <WinBtn onClick={onClose} title={t("common.close")}>
            <Ic.X width={15} height={15} strokeWidth={theme.iconStroke} />
          </WinBtn>
        </div>
      </div>

      <div style={{ padding: "10px 14px 14px", display: "flex", flexDirection: "column", gap: 9, overflowY: "auto" }}>
        {itemType !== "image" && (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 4,
              padding: "6px 7px",
              background: C.surface2,
              border: `1px solid ${C.borderDim}`,
              borderRadius: 7,
            }}
          >
            <ChipBtn onClick={handleClean} title={t("editor.tool.clean")}>
              {t("editor.chip.clean")}
            </ChipBtn>
            <ChipBtn onClick={handleTrim} title={t("editor.tool.trim")}>
              {t("editor.chip.trim")}
            </ChipBtn>
            <ChipBtn onClick={handleDedupe} title={t("editor.tool.dedupe")}>
              {t("editor.chip.dedupe")}
            </ChipBtn>
            <Sep />
            <ChipBtn onClick={handleUpper} title={t("editor.tool.upper")}>
              ABC
            </ChipBtn>
            <ChipBtn onClick={handleLower} title={t("editor.tool.lower")}>
              abc
            </ChipBtn>
            <ChipBtn onClick={handleTitle} title={t("editor.tool.title")}>
              Abc
            </ChipBtn>
            <ChipBtn onClick={handleCamel} title="camelCase">
              camel
            </ChipBtn>
            <ChipBtn onClick={handleSnake} title="snake_case">
              snake_
            </ChipBtn>
            <Sep />
            <ChipBtn onClick={handleJsonPretty} title={t("editor.tool.jsonPretty")}>
              JSON {"{}"}
            </ChipBtn>
            <ChipBtn onClick={handleJsonMinify} title={t("editor.tool.jsonMinify")}>
              JSON min
            </ChipBtn>
            <ChipBtn onClick={handleB64Enc} title={t("editor.tool.b64Enc")}>
              B64+
            </ChipBtn>
            <ChipBtn onClick={handleB64Dec} title={t("editor.tool.b64Dec")}>
              B64−
            </ChipBtn>
            <ChipBtn onClick={handleUrlEnc} title={t("editor.tool.urlEnc")}>
              URL+
            </ChipBtn>
            <ChipBtn onClick={handleUrlDec} title={t("editor.tool.urlDec")}>
              URL−
            </ChipBtn>
          </div>
        )}

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoFocus
          style={{
            width: "100%",
            minHeight: itemType === "image" ? 42 : 116,
            maxHeight: "30vh",
            background: C.surface2,
            border: `1px solid ${C.border}`,
            borderRadius: 7,
            color: C.t1,
            fontSize: 12.5,
            fontFamily: theme.fontMono,
            padding: "9px 11px",
            outline: "none",
            resize: itemType === "image" ? "none" : "vertical",
            lineHeight: 1.55,
          }}
        />

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          {itemType !== "image" && (
            <span style={{ fontSize: 10.5, fontFamily: theme.fontMono, color: C.t3 }}>
              {text.length} {t("editor.chars")} · {text ? text.split("\n").length : 0} {t("editor.lines")}
            </span>
          )}

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginLeft: "auto" }}>
            <button
              onClick={onClose}
              style={{
                padding: "6px 12px",
                background: "transparent",
                border: `1px solid ${C.border}`,
                borderRadius: 6,
                color: C.t2,
                cursor: "pointer",
                fontSize: 12,
              }}
            >
              {t("editor.cancel")}
            </button>
            {itemType !== "image" && onCopyOnly && (
              <button
                onClick={() => {
                  onCopyOnly(text);
                  onClose();
                }}
                style={{
                  padding: "6px 12px",
                  background: C.surface2,
                  border: `1px solid ${C.border}`,
                  borderRadius: 6,
                  color: C.t1,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 500,
                }}
              >
                {t("editor.copy_only")}
              </button>
            )}
            {itemType !== "image" && (
              <button
                onClick={() => {
                  onSave(item.id, text, itemType, true);
                  onClose();
                }}
                style={{
                  padding: "6px 12px",
                  background: hexToRgba(theme.accent, 0.14),
                  border: `1px solid ${theme.accent}`,
                  borderRadius: 6,
                  color: theme.accent,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 500,
                }}
              >
                {t("editor.save.copy")}
              </button>
            )}
            <button
              onClick={() => {
                onSave(item.id, text, itemType);
                onClose();
              }}
              style={{
                padding: "6px 13px",
                background: theme.accent,
                border: `1px solid ${theme.accent}`,
                borderRadius: 6,
                color: "#fff",
                cursor: "pointer",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {t("editor.save")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Sep() {
  return <div style={{ width: 1, height: 15, background: C.border, margin: "0 2px" }} />;
}

function ChipBtn({
  onClick,
  title,
  children,
}: {
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  const [hov, setHov] = useState(false);
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        padding: "3px 7px",
        background: hov ? hexToRgba(theme.accent, 0.16) : "transparent",
        border: `1px solid ${hov ? hexToRgba(theme.accent, 0.45) : "transparent"}`,
        borderRadius: 5,
        color: hov ? theme.accent : C.t2,
        cursor: "pointer",
        fontSize: 11,
        fontFamily: theme.fontMono,
        fontWeight: 500,
        transition: "all 0.1s ease",
        lineHeight: 1.3,
      }}
    >
      {children}
    </button>
  );
}
