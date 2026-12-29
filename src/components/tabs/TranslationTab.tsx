import { useState, useCallback, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { copyTextSilently } from "../../lib/clipboard-store";
import { getElementCenter, useFlaskActions } from "../../lib/flask-fx";
import type { TranslationResult } from "../../types";
import { Ic } from "../icons";

const LANGUAGES = [
  { code: "EN", name: "English" },
  { code: "FR", name: "Français" },
  { code: "DE", name: "Deutsch" },
  { code: "ES", name: "Español" },
  { code: "IT", name: "Italiano" },
  { code: "PT", name: "Português" },
  { code: "NL", name: "Nederlands" },
  { code: "JA", name: "日本語" },
  { code: "ZH", name: "中文" },
] as const;

interface Props {
  pendingText?: string | null;
  onPendingConsumed?: () => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

export function TranslationTab({
  pendingText,
  onPendingConsumed,
  privacyBlur = false,
  privacyPeek = true,
}: Props) {
  const theme = useTheme();
  const { t, lang } = useI18n();
  const { triggerCopyToFlask } = useFlaskActions();

  const [sourceText, setSourceText] = useState("");
  const [targetText, setTargetText] = useState("");
  const [sourceLang, setSourceLang] = useState<string>("auto");
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [targetLang, setTargetLang] = useState<string>(lang === "fr" ? "EN" : "FR");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [srcHov, setSrcHov] = useState(false);
  const [dstHov, setDstHov] = useState(false);
  const srcBlurred = privacyBlur && !(privacyPeek && srcHov);
  const dstBlurred = privacyBlur && !(privacyPeek && dstHov);
  const [copyFeedback, setCopyFeedback] = useState(false);

  const runTranslate = useCallback(
    async (textToTranslate: string, srcLang: string, tgtLang: string) => {
      if (!textToTranslate.trim()) {
        setTargetText("");
        setDetectedLang(null);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const src = srcLang === "auto" ? "" : srcLang;
        const result = await invoke<TranslationResult>("translate_text", {
          text: textToTranslate,
          sourceLang: src,
          targetLang: tgtLang,
        });
        setTargetText(result.translated_text);
        setDetectedLang(result.detected_lang);
      } catch (err) {
        console.error("Translation failed:", err);
        setError(t("translation.error.generic", { error: String(err) }));
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  const handleTranslate = useCallback(() => {
    void runTranslate(sourceText, sourceLang, targetLang);
  }, [runTranslate, sourceText, sourceLang, targetLang]);

  // Pré-remplit et traduit automatiquement lorsqu'un clip est envoyé via le clic droit "Traduire".
  useEffect(() => {
    if (!pendingText) return;
    setSourceText(pendingText);
    setSourceLang("auto");
    setTargetText("");
    setError(null);
    onPendingConsumed?.();
    void runTranslate(pendingText, "auto", targetLang);
  }, [pendingText, onPendingConsumed, runTranslate, targetLang]);

  const copyTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = useCallback(
    async (e: React.MouseEvent<HTMLButtonElement>) => {
      if (!targetText) return;
      const origin = getElementCenter(e.currentTarget);
      try {
        await copyTextSilently(targetText);
        triggerCopyToFlask(origin, "translation");
        setCopyFeedback(true);
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopyFeedback(false), 1800);
      } catch (err) {
        console.error("Failed to copy:", err);
      }
    },
    [targetText, triggerCopyToFlask],
  );

  const effectiveSource = sourceLang === "auto" ? detectedLang : sourceLang;
  const canSwap = Boolean(effectiveSource && effectiveSource !== targetLang);

  const handleSwap = useCallback(() => {
    if (!effectiveSource) return;
    const matchedCode =
      LANGUAGES.find((l) => l.code === effectiveSource.slice(0, 2).toUpperCase())?.code ?? null;
    if (!matchedCode) return;
    setSourceLang(targetLang);
    setTargetLang(matchedCode);
    setDetectedLang(null);
    if (targetText) {
      setSourceText(targetText);
      setTargetText(sourceText);
    }
  }, [effectiveSource, sourceText, targetLang, targetText]);

  const handleClear = () => {
    setSourceText("");
    setTargetText("");
    setDetectedLang(null);
    setError(null);
  };

  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        padding: "14px 16px 16px",
        minHeight: 0,
        minWidth: 0,
        gap: 12,
        background: "transparent",
        overflowY: "auto",
      }}
    >
      {/* Main Panels — responsive flex-wrap so narrow windows stack cleanly */}
      <div
        style={{
          flex: 1,
          display: "flex",
          flexWrap: "wrap",
          gap: 12,
          minHeight: 200,
          alignItems: "stretch",
        }}
      >
        {/* Source Panel */}
        <div
          style={{
            flex: "1 1 240px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            minWidth: 0,
            minHeight: 160,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: C.t2, letterSpacing: "0.03em" }}>
                {t("translation.source_lang")}
              </span>
              {sourceLang === "auto" && detectedLang && (
                <span
                  style={{
                    fontSize: 9.5,
                    fontFamily: theme.fontMono,
                    color: theme.accent,
                    background: hexToRgba(theme.accent, 0.12),
                    padding: "1px 6px",
                    borderRadius: 99,
                    whiteSpace: "nowrap",
                  }}
                >
                  {t("translation.detected", { lang: detectedLang })}
                </span>
              )}
            </div>
            <select
              value={sourceLang}
              onChange={(e) => {
                setSourceLang(e.target.value);
                setDetectedLang(null);
              }}
              style={selectStyle(theme.fontUI)}
            >
              <option value="auto" style={optionStyle}>
                {t("translation.detect")}
              </option>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} style={optionStyle}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          <div
            onMouseEnter={() => setSrcHov(true)}
            onMouseLeave={() => setSrcHov(false)}
            style={{ flex: 1, position: "relative", display: "flex", minHeight: 120 }}
          >
            <textarea
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  handleTranslate();
                }
              }}
              placeholder={t("translation.source.placeholder")}
              style={{
                flex: 1,
                borderRadius: 9,
                border: `1px solid ${C.border}`,
                background: C.surface2,
                color: C.t1,
                padding: "12px 12px 32px 12px",
                fontSize: 13,
                lineHeight: 1.55,
                resize: "none",
                outline: "none",
                fontFamily: "inherit",
                filter: srcBlurred ? "blur(7px)" : "none",
                opacity: srcBlurred ? 0.65 : 1,
                transition: "filter 0.14s ease, opacity 0.14s ease",
              }}
            />
            <div
              style={{
                position: "absolute",
                bottom: 8,
                left: 12,
                right: 10,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                pointerEvents: "none",
              }}
            >
              <span style={{ fontSize: 10, fontFamily: theme.fontMono, color: C.t3 }}>
                {t("translation.chars", { count: sourceText.length })}
              </span>
              {sourceText && (
                <button
                  onClick={handleClear}
                  title={t("translation.clear")}
                  style={{
                    pointerEvents: "auto",
                    background: "transparent",
                    border: "none",
                    color: C.t3,
                    cursor: "pointer",
                    padding: "2px 6px",
                    borderRadius: 4,
                    fontSize: 10.5,
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <Ic.X width={11} height={11} />
                  <span>{t("translation.clear")}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Swap Button */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            alignSelf: "center",
          }}
        >
          <button
            onClick={handleSwap}
            disabled={!canSwap}
            title={t("translation.swap")}
            style={{
              width: 32,
              height: 32,
              borderRadius: "50%",
              background: C.surface2,
              border: `1px solid ${C.border}`,
              color: canSwap ? C.t2 : C.t3,
              opacity: canSwap ? 1 : 0.45,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: canSwap ? "pointer" : "not-allowed",
              outline: "none",
              transition: "all 0.15s ease",
            }}
            onMouseEnter={(e) => {
              if (canSwap) {
                e.currentTarget.style.borderColor = theme.accent;
                e.currentTarget.style.color = theme.accent;
              }
            }}
            onMouseLeave={(e) => {
              if (canSwap) {
                e.currentTarget.style.borderColor = C.border;
                e.currentTarget.style.color = C.t2;
              }
            }}
          >
            <Ic.ArrowLeftRight width={14} height={14} strokeWidth={2} />
          </button>
        </div>

        {/* Target Panel */}
        <div
          style={{
            flex: "1 1 240px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            minWidth: 0,
            minHeight: 160,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: C.t2, letterSpacing: "0.03em" }}>
              {t("translation.target_lang")}
            </span>
            <select
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              style={selectStyle(theme.fontUI)}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} style={optionStyle}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          <div
            onMouseEnter={() => setDstHov(true)}
            onMouseLeave={() => setDstHov(false)}
            style={{ flex: 1, position: "relative", minHeight: 120, display: "flex" }}
          >
            <textarea
              readOnly
              value={targetText}
              placeholder={t("translation.target.placeholder")}
              style={{
                flex: 1,
                borderRadius: 9,
                border: `1px solid ${C.border}`,
                filter: dstBlurred ? "blur(7px)" : "none",
                opacity: dstBlurred ? 0.65 : 1,
                transition: "filter 0.14s ease, opacity 0.14s ease",
                background: C.surface1,
                color: C.t1,
                padding: "12px 12px 38px 12px",
                fontSize: 13,
                lineHeight: 1.55,
                resize: "none",
                outline: "none",
                fontFamily: "inherit",
              }}
            />

            {targetText && (
              <button
                onClick={handleCopy}
                style={{
                  position: "absolute",
                  bottom: 10,
                  right: 10,
                  height: 28,
                  padding: "0 10px",
                  borderRadius: 6,
                  background: copyFeedback ? hexToRgba(theme.accent, 0.18) : C.surface2,
                  border: `1px solid ${copyFeedback ? theme.accent : C.border}`,
                  color: copyFeedback ? theme.accent : C.t2,
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  outline: "none",
                  transition: "all 0.15s ease",
                }}
              >
                {copyFeedback ? (
                  <>
                    <Ic.Check width={12} height={12} strokeWidth={2.5} />
                    <span>{t("sys.copy.success")}</span>
                  </>
                ) : (
                  <>
                    <Ic.Copy width={12} height={12} strokeWidth={2} />
                    <span>{t("common.copy")}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Error & Translate Action Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 14,
          flexWrap: "wrap",
          flexShrink: 0,
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          {error && (
            <span
              style={{
                color: C.danger,
                fontSize: 11.5,
                fontWeight: 500,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                wordBreak: "break-word",
              }}
            >
              <Ic.AlertTriangle width={13} height={13} strokeWidth={2} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </span>
          )}
        </div>

        <button
          onClick={handleTranslate}
          disabled={loading || !sourceText.trim()}
          style={{
            height: 36,
            padding: "0 20px",
            borderRadius: 8,
            background: loading || !sourceText.trim() ? C.rowHov : theme.accent,
            color: loading || !sourceText.trim() ? C.t3 : "#FFFFFF",
            border: `1px solid ${loading || !sourceText.trim() ? C.border : theme.accent}`,
            fontWeight: 600,
            fontSize: 12.5,
            cursor: loading || !sourceText.trim() ? "not-allowed" : "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            transition: "opacity 0.15s ease, transform 0.12s ease",
            outline: "none",
          }}
        >
          {loading ? (
            <>
              <span
                style={{
                  display: "inline-block",
                  width: 12,
                  height: 12,
                  border: "2px solid currentColor",
                  borderTopColor: "transparent",
                  borderRadius: "50%",
                  animation: "spin 0.8s linear infinite",
                }}
              />
              <span>{t("translation.btn.translating")}</span>
            </>
          ) : (
            <>
              <Ic.Translate width={14} height={14} />
              <span>{t("translation.btn.translate")}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function selectStyle(fontUI: string): React.CSSProperties {
  return {
    height: 26,
    borderRadius: 6,
    border: `1px solid ${C.border}`,
    background: C.surface2,
    color: C.t1,
    fontSize: 11.5,
    fontFamily: fontUI,
    padding: "0 8px",
    outline: "none",
    cursor: "pointer",
  };
}

const optionStyle: React.CSSProperties = {
  background: "var(--surface-3)",
  color: "var(--t1)",
};
