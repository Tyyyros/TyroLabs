import { useState, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C } from "../../lib/colors";
import { Ic } from "../icons";

const LANGUAGES = [
  { code: "EN", name: "English" },
  { code: "FR", name: "Français" },
  { code: "DE", name: "Deutsch" },
  { code: "ES", name: "Español" },
  { code: "IT", name: "Italiano" },
  { code: "JA", name: "日本語" },
  { code: "ZH", name: "中文" },
] as const;

export function TranslationTab() {
  const theme = useTheme();
  const { t, lang } = useI18n();

  // Inputs/Outputs
  const [sourceText, setSourceText] = useState("");
  const [targetText, setTargetText] = useState("");
  const [sourceLang, setSourceLang] = useState<string>("auto");
  // Par défaut, cible = l'autre langue si fr/en
  const [targetLang, setTargetLang] = useState<string>(lang === "fr" ? "EN" : "FR");

  // UX States
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState(false);

  // Traduire le texte
  const handleTranslate = useCallback(async () => {
    if (!sourceText.trim()) {
      setTargetText("");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      // Si sourceLang === "auto", on laisse détecter (donc on envoie blank en Rust)
      const src = sourceLang === "auto" ? "" : sourceLang;
      const result = await invoke<string>("translate_text", {
        text: sourceText,
        sourceLang: src,
        targetLang,
      });
      setTargetText(result);
    } catch (err) {
      console.error("Translation failed:", err);
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [sourceText, sourceLang, targetLang]);

  // Copier le résultat
  const handleCopy = useCallback(async () => {
    if (!targetText) return;
    try {
      await navigator.clipboard.writeText(targetText);
      setCopyFeedback(true);
      setTimeout(() => setCopyFeedback(false), 2000);
    } catch (err) {
      console.error("Failed to copy:", err);
    }
  }, [targetText]);

  // Permuter les langues
  const handleSwap = useCallback(() => {
    if (sourceLang === "auto") return;
    const prevSource = sourceLang;
    setSourceLang(targetLang);
    setTargetLang(prevSource);
    if (targetText) {
      setSourceText(targetText);
      setTargetText("");
    }
  }, [sourceLang, targetLang, targetText]);

  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        padding: "16px 20px 20px 20px",
        minHeight: 0,
        gap: 14,
        background: "var(--bg)",
      }}
    >

      {/* Main Panels (Source vs Target Split) */}
      <div style={{ flex: 1, display: "flex", gap: 16, minHeight: 0 }}>
        {/* Source Text Area (Input) */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: C.t2, letterSpacing: "0.03em" }}>
              {t("translation.source_lang")}
            </span>
            <select
              value={sourceLang}
              onChange={(e) => setSourceLang(e.target.value)}
              style={{
                height: 24,
                borderRadius: 4,
                border: `1px solid ${C.borderDim}`,
                background: "var(--bg)",
                color: C.t1,
                fontSize: 11,
                padding: "0 6px",
                outline: "none",
                cursor: "pointer",
              }}
            >
              <option value="auto" style={{ background: "var(--bg)", color: C.t1 }}>
                {t("translation.detect")}
              </option>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} style={{ background: "var(--bg)", color: C.t1 }}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          <textarea
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            placeholder={t("translation.source.placeholder")}
            style={{
              flex: 1,
              borderRadius: 6,
              border: `1px solid ${C.borderDim}`,
              background: "rgba(0, 0, 0, 0.12)",
              color: C.t1,
              padding: 12,
              fontSize: 12.5,
              lineHeight: "1.5",
              resize: "none",
              outline: "none",
              fontFamily: "inherit",
            }}
          />
        </div>

        {/* Swap Buttons / Action Area */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: 12,
            width: 32,
            alignItems: "center",
          }}
        >
          <button
            onClick={handleSwap}
            disabled={sourceLang === "auto"}
            title="Permuter les langues"
            style={{
              width: 32,
              height: 32,
              borderRadius: "50%",
              background: "rgba(128, 128, 128, 0.08)",
              border: `1px solid ${C.borderDim}`,
              color: sourceLang === "auto" ? C.t3 : C.t2,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: sourceLang === "auto" ? "not-allowed" : "pointer",
              outline: "none",
              transition: "all 0.15s ease",
            }}
            onMouseEnter={(e) => {
              if (sourceLang !== "auto") {
                e.currentTarget.style.background = "rgba(128, 128, 128, 0.15)";
                e.currentTarget.style.color = C.t1;
              }
            }}
            onMouseLeave={(e) => {
              if (sourceLang !== "auto") {
                e.currentTarget.style.background = "rgba(128, 128, 128, 0.08)";
                e.currentTarget.style.color = C.t2;
              }
            }}
          >
            ⇄
          </button>
        </div>

        {/* Target Text Area (Output) */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: C.t2, letterSpacing: "0.03em" }}>
              {t("translation.target_lang")}
            </span>
            <select
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              style={{
                height: 24,
                borderRadius: 4,
                border: `1px solid ${C.borderDim}`,
                background: "var(--bg)",
                color: C.t1,
                fontSize: 11,
                padding: "0 6px",
                outline: "none",
                cursor: "pointer",
              }}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} style={{ background: "var(--bg)", color: C.t1 }}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          <div style={{ flex: 1, position: "relative", minHeight: 0, display: "flex" }}>
            <textarea
              readOnly
              value={targetText}
              placeholder={t("translation.target.placeholder")}
              style={{
                flex: 1,
                borderRadius: 6,
                border: `1px solid ${C.borderDim}`,
                background: "rgba(0, 0, 0, 0.16)",
                color: C.t1,
                padding: 12,
                fontSize: 12.5,
                lineHeight: "1.5",
                resize: "none",
                outline: "none",
                fontFamily: "inherit",
              }}
            />

            {/* Quick copy overlay button */}
            {targetText && (
              <button
                onClick={handleCopy}
                style={{
                  position: "absolute",
                  bottom: 12,
                  right: 12,
                  height: 26,
                  padding: "0 10px",
                  borderRadius: 4,
                  background: "rgba(128, 128, 128, 0.12)",
                  border: `1px solid ${C.borderDim}`,
                  color: copyFeedback ? theme.accent : C.t2,
                  fontSize: 10,
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  outline: "none",
                  transition: "all 0.15s ease",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(128, 128, 128, 0.22)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "rgba(128, 128, 128, 0.12)")}
              >
                {copyFeedback ? (
                  <>✓ {t("sys.copy.success")}</>
                ) : (
                  <>
                    <span style={{ fontSize: 11 }}>📋</span>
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
          gap: 20,
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          {error && (
            <span
              style={{
                color: C.danger,
                fontSize: 11,
                fontWeight: 500,
                display: "inline-block",
                wordBreak: "break-word",
              }}
            >
              ⚠️ {error}
            </span>
          )}
        </div>

        <button
          onClick={handleTranslate}
          disabled={loading || !sourceText.trim()}
          style={{
            height: 36,
            padding: "0 22px",
            borderRadius: 6,
            background: loading || !sourceText.trim() ? "rgba(128,128,128,0.15)" : theme.accent,
            color: loading || !sourceText.trim() ? C.t3 : "#FFFFFF",
            border: "none",
            fontWeight: 600,
            fontSize: 12.5,
            cursor: loading || !sourceText.trim() ? "not-allowed" : "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            transition: "opacity 0.15s ease",
            outline: "none",
          }}
          onMouseEnter={(e) => {
            if (!loading && sourceText.trim()) e.currentTarget.style.opacity = "0.85";
          }}
          onMouseLeave={(e) => {
            if (!loading && sourceText.trim()) e.currentTarget.style.opacity = "1";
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
                  animation: "spin 1s linear infinite",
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

      <style>{`
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
