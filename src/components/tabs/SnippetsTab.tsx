import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Snippet } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import type { CopyOrigin } from "../../lib/flask-fx";
import { parseSearchQuery } from "../../lib/search-query";
import {
  describeSnippetVariable,
  extractSnippetVariables,
  matchesSnippetQuery,
  resolveSnippetTemplate,
  SNIPPET_VARIABLES,
  snippetUsesClipboard,
  STARTER_SNIPPET_TEMPLATES,
  type StarterSnippetTemplate,
} from "../../lib/snippets";
import { Ic } from "../icons";
import { HighlightedText } from "../ui/HighlightedText";

interface Props {
  snippets: Snippet[];
  search: string;
  onSaveSnippets: (next: Snippet[]) => void;
  onCopyResolved: (resolvedText: string, origin?: CopyOrigin | null) => void;
  pendingDraftBody?: string | null;
  onPendingDraftConsumed?: () => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
  fire: (msg: string) => void;
}

export function SnippetsTab({
  snippets,
  search,
  onSaveSnippets,
  onCopyResolved,
  pendingDraftBody,
  onPendingDraftConsumed,
  privacyBlur = false,
  privacyPeek = true,
  fire,
}: Props) {
  const theme = useTheme();
  const { t, lang } = useI18n();
  const [showGuide, setShowGuide] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [keywordDraft, setKeywordDraft] = useState("");
  const [bodyDraft, setBodyDraft] = useState("");
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  const parsed = useMemo(() => parseSearchQuery(search), [search]);
  const hasSearch = search.trim().length > 0;

  useEffect(() => {
    if (!pendingDraftBody) return;
    setEditingId(null);
    const firstLine = pendingDraftBody.split(/\r?\n/)[0]?.trim() ?? "";
    setTitleDraft(firstLine.slice(0, 44));
    setKeywordDraft("");
    setBodyDraft(pendingDraftBody);
    setEditorOpen(true);
    onPendingDraftConsumed?.();
  }, [pendingDraftBody, onPendingDraftConsumed]);

  const filtered = useMemo(() => {
    const list = snippets.filter((s) => matchesSnippetQuery(s, parsed));
    return [...list].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updated_at - a.updated_at;
    });
  }, [snippets, parsed]);

  const openNew = () => {
    setEditingId(null);
    setTitleDraft("");
    setKeywordDraft("");
    setBodyDraft("");
    setEditorOpen(true);
  };

  const openCustomizeTemplate = (tpl: StarterSnippetTemplate) => {
    setEditingId(null);
    setTitleDraft(tpl.title[lang]);
    setKeywordDraft(tpl.keyword);
    setBodyDraft(tpl.body[lang]);
    setEditorOpen(true);
  };

  const openEdit = (snippet: Snippet) => {
    setEditingId(snippet.id);
    setTitleDraft(snippet.title);
    setKeywordDraft(snippet.keyword);
    setBodyDraft(snippet.body);
    setEditorOpen(true);
  };

  const isTemplateAdded = (tpl: StarterSnippetTemplate) =>
    snippets.some(
      (s) =>
        (tpl.keyword && s.keyword.toLowerCase() === tpl.keyword.toLowerCase()) ||
        s.title.toLowerCase() === tpl.title[lang].toLowerCase(),
    );

  const handleAddTemplate = (tpl: StarterSnippetTemplate) => {
    if (isTemplateAdded(tpl)) return;
    const now = Date.now();
    const created: Snippet = {
      id: `snip_${now}_${tpl.id}`,
      title: tpl.title[lang],
      keyword: tpl.keyword,
      body: tpl.body[lang],
      pinned: false,
      updated_at: now,
    };
    onSaveSnippets([created, ...snippets]);
    fire(t("snippets.guide.addedToast"));
  };

  const missingTemplates = useMemo(
    () => STARTER_SNIPPET_TEMPLATES.filter((tpl) => !isTemplateAdded(tpl)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snippets, lang],
  );

  const handleAddAllTemplates = () => {
    if (missingTemplates.length === 0) return;
    const base = Date.now();
    const created: Snippet[] = missingTemplates.map((tpl, idx) => ({
      id: `snip_${base + idx}_${tpl.id}`,
      title: tpl.title[lang],
      keyword: tpl.keyword,
      body: tpl.body[lang],
      pinned: false,
      updated_at: base - idx,
    }));
    onSaveSnippets([...created, ...snippets]);
    setShowGuide(false);
    fire(t("snippets.guide.addedAllToast", { n: created.length }));
  };

  const handleInsertVar = (token: string) => {
    const el = bodyRef.current;
    if (!el) {
      setBodyDraft((prev) => prev + token);
      return;
    }
    const start = el.selectionStart ?? bodyDraft.length;
    const end = el.selectionEnd ?? bodyDraft.length;
    const next = bodyDraft.slice(0, start) + token + bodyDraft.slice(end);
    setBodyDraft(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleSave = () => {
    const body = bodyDraft;
    if (!body.trim()) return;
    const title =
      titleDraft.trim() || body.split(/\r?\n/)[0]?.trim().slice(0, 44) || t("snippets.untitled");
    const keyword = keywordDraft.trim().slice(0, 32);
    const now = Date.now();

    if (editingId) {
      const next = snippets.map((s) =>
        s.id === editingId ? { ...s, title, keyword, body, updated_at: now } : s,
      );
      onSaveSnippets(next);
    } else {
      const created: Snippet = {
        id: `snip_${now}`,
        title,
        keyword,
        body,
        pinned: false,
        updated_at: now,
      };
      onSaveSnippets([created, ...snippets]);
      setShowGuide(false);
    }
    setEditorOpen(false);
    fire(t("snippets.saved"));
  };

  const handleDelete = (id: string) => {
    onSaveSnippets(snippets.filter((s) => s.id !== id));
    fire(t("snippets.deleted"));
  };

  const handleTogglePin = (id: string) => {
    onSaveSnippets(
      snippets.map((s) => (s.id === id ? { ...s, pinned: !s.pinned } : s)),
    );
  };

  const handleUseBody = async (body: string, origin?: CopyOrigin | null) => {
    let clipboardText = "";
    if (snippetUsesClipboard(body)) {
      try {
        clipboardText = await invoke<string>("read_clipboard_text");
      } catch {
        clipboardText = "";
      }
    }
    const resolved = resolveSnippetTemplate(body, {
      clipboard: clipboardText,
      lang,
    });
    onCopyResolved(resolved, origin);
  };

  const livePreview = useMemo(() => {
    if (!editorOpen || !bodyDraft.trim()) return "";
    return resolveSnippetTemplate(bodyDraft, {
      clipboard: t("snippets.preview.clipboardSample"),
      lang,
    });
  }, [bodyDraft, editorOpen, lang, t]);

  const displayingGuide = (snippets.length === 0 && !hasSearch) || showGuide;

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0 }}>
      {/* En-tête */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "7px 12px",
          borderBottom: `1px solid ${C.border}`,
          background: C.surface1,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
          <Ic.Zap width={15} height={15} strokeWidth={2} style={{ color: theme.accent, flexShrink: 0 }} />
          <span style={{ fontSize: 12.5, fontWeight: 600, color: C.t1, whiteSpace: "nowrap" }}>
            {t("snippets.title")}
          </span>
          <span
            style={{
              fontSize: 10,
              fontFamily: theme.fontMono,
              color: C.t3,
              background: C.surface2,
              border: `1px solid ${C.borderDim}`,
              borderRadius: 99,
              padding: "1px 6px",
            }}
          >
            {filtered.length}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {snippets.length > 0 && (
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              style={{
                height: 26,
                padding: "0 9px",
                borderRadius: 7,
                border: `1px solid ${showGuide ? hexToRgba(theme.accent, 0.5) : C.border}`,
                background: showGuide ? hexToRgba(theme.accent, 0.14) : C.surface2,
                color: showGuide ? theme.accent : C.t2,
                fontSize: 11.5,
                fontWeight: 500,
                fontFamily: theme.fontUI,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                flexShrink: 0,
              }}
            >
              {showGuide ? (
                <>
                  <Ic.ArrowL width={12} height={12} strokeWidth={2.2} />
                  <span>{t("snippets.templates.back")}</span>
                </>
              ) : (
                <>
                  <Ic.Layers width={12} height={12} strokeWidth={2} />
                  <span>{t("snippets.templates.btn")}</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={openNew}
            style={{
              height: 26,
              padding: "0 10px",
              borderRadius: 7,
              border: `1px solid ${hexToRgba(theme.accent, 0.5)}`,
              background: hexToRgba(theme.accent, 0.14),
              color: theme.accent,
              fontSize: 11.5,
              fontWeight: 600,
              fontFamily: theme.fontUI,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              flexShrink: 0,
            }}
          >
            <Ic.Plus width={13} height={13} strokeWidth={2.3} />
            <span>{t("snippets.new")}</span>
          </button>
        </div>
      </div>

      {/* Corps : Guide & Modèles OU Liste de snippets */}
      {displayingGuide ? (
        <SnippetsGuideAndTemplates
          lang={lang}
          missingCount={missingTemplates.length}
          isTemplateAdded={isTemplateAdded}
          onAddTemplate={handleAddTemplate}
          onAddAll={handleAddAllTemplates}
          onCustomizeTemplate={openCustomizeTemplate}
          onTestTemplate={(tpl, e) =>
            handleUseBody(tpl.body[lang], { x: e.clientX, y: e.clientY })
          }
        />
      ) : filtered.length === 0 ? (
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            padding: 24,
            color: C.t3,
            textAlign: "center",
          }}
        >
          <Ic.Search width={30} height={30} strokeWidth={1.4} style={{ opacity: 0.35 }} />
          <div style={{ fontSize: 13, color: C.t2 }}>{t("snippets.empty.search")}</div>
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "10px 12px 14px",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(min(260px, 100%), 1fr))",
            alignContent: "start",
            gap: 9,
          }}
        >
          {filtered.map((snip) => (
            <SnippetCard
              key={snip.id}
              snippet={snip}
              highlightTerms={parsed.terms}
              privacyBlur={privacyBlur}
              privacyPeek={privacyPeek}
              onUse={(e) => handleUseBody(snip.body, { x: e.clientX, y: e.clientY })}
              onEdit={() => openEdit(snip)}
              onPin={() => handleTogglePin(snip.id)}
              onDelete={() => handleDelete(snip.id)}
            />
          ))}
        </div>
      )}

      {/* Modal création / édition snippet */}
      {editorOpen && (
        <div
          onClick={() => setEditorOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 420,
            background: "rgba(0,0,0,0.55)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(500px, 100%)",
              maxHeight: "calc(100vh - 48px)",
              background: C.surface3,
              border: `1px solid ${C.border}`,
              borderRadius: 13,
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
              boxShadow: C.shadowElevated,
            }}
          >
            <div
              style={{
                padding: "11px 14px",
                borderBottom: `1px solid ${C.border}`,
                background: C.surface1,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span style={{ fontSize: 13.5, fontWeight: 600, color: C.t1 }}>
                {editingId ? t("snippets.edit") : t("snippets.new")}
              </span>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: C.t2,
                  cursor: "pointer",
                  padding: 4,
                  display: "flex",
                }}
              >
                <Ic.X width={15} height={15} />
              </button>
            </div>

            <div
              style={{
                padding: 14,
                display: "flex",
                flexDirection: "column",
                gap: 10,
                overflowY: "auto",
              }}
            >
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  placeholder={t("snippets.field.title")}
                  style={inputStyle(theme.fontUI)}
                />
                <input
                  value={keywordDraft}
                  onChange={(e) => setKeywordDraft(e.target.value)}
                  placeholder={t("snippets.field.keyword")}
                  style={{ ...inputStyle(theme.fontMono), width: 130, flex: "0 0 130px" }}
                />
              </div>

              {/* Barre d'insertion rapide de variables dynamiques avec tooltips explicatifs */}
              <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
                  <span style={{ fontSize: 10, fontFamily: theme.fontMono, color: C.t3, marginRight: 2 }}>
                    {t("snippets.vars.label")}
                  </span>
                  {SNIPPET_VARIABLES.map((v) => {
                    const info = describeSnippetVariable(v, lang);
                    return (
                      <button
                        key={v}
                        type="button"
                        title={`${info.label} → ${info.sample}`}
                        onClick={() => handleInsertVar(v)}
                        style={{
                          height: 22,
                          padding: "0 7px",
                          borderRadius: 5,
                          border: `1px solid ${hexToRgba(theme.accent, 0.35)}`,
                          background: hexToRgba(theme.accent, 0.1),
                          color: theme.accent,
                          fontSize: 10.5,
                          fontFamily: theme.fontMono,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        + {v}
                      </button>
                    );
                  })}
                </div>
                <span style={{ fontSize: 10.5, color: C.t3, lineHeight: 1.35 }}>
                  {t("snippets.vars.hint")}
                </span>
              </div>

              <textarea
                ref={bodyRef}
                value={bodyDraft}
                onChange={(e) => setBodyDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    handleSave();
                  }
                }}
                placeholder={t("snippets.field.body")}
                rows={5}
                style={{
                  ...inputStyle(theme.fontMono),
                  height: "auto",
                  padding: "9px 10px",
                  lineHeight: 1.5,
                  resize: "vertical",
                  minHeight: 104,
                }}
              />

              {livePreview && (
                <div
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: C.surface1,
                    border: `1px solid ${C.borderDim}`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <span style={{ fontSize: 9.5, fontFamily: theme.fontMono, color: C.t3, fontWeight: 700 }}>
                    {t("snippets.preview.label")}
                  </span>
                  <div
                    style={{
                      fontSize: 11.5,
                      fontFamily: theme.fontUI,
                      color: C.t2,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      maxHeight: 84,
                      overflowY: "auto",
                    }}
                  >
                    {livePreview}
                  </div>
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  style={{
                    height: 30,
                    padding: "0 12px",
                    borderRadius: 7,
                    border: `1px solid ${C.border}`,
                    background: C.surface2,
                    color: C.t2,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  disabled={!bodyDraft.trim()}
                  onClick={handleSave}
                  style={{
                    height: 30,
                    padding: "0 14px",
                    borderRadius: 7,
                    border: "none",
                    background: bodyDraft.trim() ? theme.accent : C.surface2,
                    color: bodyDraft.trim() ? "#fff" : C.t3,
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: bodyDraft.trim() ? "pointer" : "not-allowed",
                  }}
                >
                  {t("common.save")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SnippetsGuideAndTemplates({
  lang,
  missingCount,
  isTemplateAdded,
  onAddTemplate,
  onAddAll,
  onCustomizeTemplate,
  onTestTemplate,
}: {
  lang: "fr" | "en";
  missingCount: number;
  isTemplateAdded: (tpl: StarterSnippetTemplate) => boolean;
  onAddTemplate: (tpl: StarterSnippetTemplate) => void;
  onAddAll: () => void;
  onCustomizeTemplate: (tpl: StarterSnippetTemplate) => void;
  onTestTemplate: (tpl: StarterSnippetTemplate, e: React.MouseEvent) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const now = useMemo(() => new Date(), []);
  const varInfos = useMemo(
    () =>
      SNIPPET_VARIABLES.map((token) => ({
        token,
        ...describeSnippetVariable(token, lang, now),
      })),
    [lang, now],
  );

  const steps = [
    { num: "1", text: t("snippets.guide.step1") },
    { num: "2", text: t("snippets.guide.step2") },
    { num: "3", text: t("snippets.guide.step3") },
  ];

  return (
    <div
      style={{
        flex: 1,
        overflowY: "auto",
        padding: "12px 14px 18px",
        display: "flex",
        flexDirection: "column",
        gap: 13,
      }}
    >
      {/* Carte pédagogique : à quoi ça sert + 3 étapes */}
      <div
        style={{
          background: `linear-gradient(135deg, ${hexToRgba(theme.accent, theme.light ? 0.08 : 0.12)}, ${C.surface2})`,
          border: `1px solid ${hexToRgba(theme.accent, 0.28)}`,
          borderRadius: 11,
          padding: "12px 14px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: hexToRgba(theme.accent, 0.16),
              border: `1px solid ${hexToRgba(theme.accent, 0.35)}`,
              color: theme.accent,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              marginTop: 1,
            }}
          >
            <Ic.Zap width={15} height={15} strokeWidth={2.1} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: C.t1 }}>
              {t("snippets.guide.title")}
            </div>
            <div style={{ fontSize: 11.5, color: C.t2, lineHeight: 1.48 }}>
              {t("snippets.guide.desc")}
            </div>
          </div>
        </div>

        {/* 3 étapes concrètes */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(170px, 100%), 1fr))",
            gap: 7,
          }}
        >
          {steps.map((s) => (
            <div
              key={s.num}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 7,
                padding: "7px 9px",
                borderRadius: 8,
                background: C.surface1,
                border: `1px solid ${C.borderDim}`,
              }}
            >
              <span
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 99,
                  background: hexToRgba(theme.accent, 0.18),
                  color: theme.accent,
                  fontSize: 10.5,
                  fontFamily: theme.fontMono,
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {s.num}
              </span>
              <span style={{ fontSize: 11, color: C.t2, lineHeight: 1.4 }}>{s.text}</span>
            </div>
          ))}
        </div>

        {/* Aide-mémoire des variables dynamiques en direct */}
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          <span
            style={{
              fontSize: 9.5,
              fontFamily: theme.fontMono,
              fontWeight: 700,
              letterSpacing: 0.4,
              color: C.t3,
            }}
          >
            {t("snippets.guide.varsTitle")}
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
            {varInfos.map((v) => (
              <div
                key={v.token}
                title={v.label}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "3px 7px",
                  borderRadius: 6,
                  background: C.surface1,
                  border: `1px solid ${C.borderDim}`,
                  fontSize: 10.5,
                }}
              >
                <span style={{ fontFamily: theme.fontMono, fontWeight: 600, color: theme.accent }}>
                  {v.token}
                </span>
                <span style={{ color: C.t3 }}>→</span>
                <span style={{ color: C.t2, fontFamily: theme.fontMono, fontSize: 10 }}>
                  {v.sample}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* En-tête de la galerie de modèles prêts à l'emploi */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginTop: 2,
        }}
      >
        <span
          style={{
            fontSize: 10,
            fontFamily: theme.fontMono,
            fontWeight: 700,
            letterSpacing: 0.5,
            color: C.t3,
          }}
        >
          {t("snippets.guide.templatesTitle")}
        </span>
        {missingCount > 0 && (
          <button
            type="button"
            onClick={onAddAll}
            style={{
              height: 24,
              padding: "0 9px",
              borderRadius: 6,
              border: `1px solid ${hexToRgba(theme.accent, 0.42)}`,
              background: hexToRgba(theme.accent, 0.12),
              color: theme.accent,
              fontSize: 11,
              fontWeight: 600,
              fontFamily: theme.fontUI,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <Ic.Plus width={11} height={11} strokeWidth={2.4} />
            <span>{t("snippets.guide.addAll", { n: missingCount })}</span>
          </button>
        )}
      </div>

      {/* Grille des modèles concrets */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(min(275px, 100%), 1fr))",
          gap: 9,
        }}
      >
        {STARTER_SNIPPET_TEMPLATES.map((tpl) => (
          <StarterTemplateCard
            key={tpl.id}
            template={tpl}
            lang={lang}
            now={now}
            added={isTemplateAdded(tpl)}
            onAdd={() => onAddTemplate(tpl)}
            onCustomize={() => onCustomizeTemplate(tpl)}
            onTest={(e) => onTestTemplate(tpl, e)}
          />
        ))}
      </div>
    </div>
  );
}

function StarterTemplateCard({
  template,
  lang,
  now,
  added,
  onAdd,
  onCustomize,
  onTest,
}: {
  template: StarterSnippetTemplate;
  lang: "fr" | "en";
  now: Date;
  added: boolean;
  onAdd: () => void;
  onCustomize: () => void;
  onTest: (e: React.MouseEvent) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const [hov, setHov] = useState(false);
  const rawBody = template.body[lang];
  const resolvedPreview = useMemo(
    () =>
      resolveSnippetTemplate(rawBody, {
        clipboard: t("snippets.preview.clipboardSample"),
        lang,
        now,
      }).replace(/\r?\n/g, " · "),
    [rawBody, lang, now, t],
  );

  return (
    <div
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        background: hov ? hexToRgba(theme.accent, theme.light ? 0.04 : 0.06) : C.surface2,
        border: `1px solid ${hov ? hexToRgba(theme.accent, 0.4) : C.border}`,
        borderRadius: 10,
        padding: "10px 11px",
        display: "flex",
        flexDirection: "column",
        gap: 7,
        transition: "all 0.13s ease",
        minWidth: 0,
      }}
    >
      {/* Catégorie + où l'utiliser + mot-clé */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
        <span
          style={{
            fontSize: 9.5,
            fontWeight: 700,
            color: theme.accent,
            background: hexToRgba(theme.accent, 0.12),
            borderRadius: 4,
            padding: "1px 6px",
            flexShrink: 0,
          }}
        >
          {template.category[lang]}
        </span>
        <span
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 10,
            color: C.t3,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {template.where[lang]}
        </span>
        <span
          style={{
            fontSize: 9.5,
            fontFamily: theme.fontMono,
            color: C.t3,
            background: C.surface1,
            border: `1px solid ${C.borderDim}`,
            borderRadius: 4,
            padding: "1px 5px",
            flexShrink: 0,
          }}
        >
          {template.keyword}
        </span>
      </div>

      {/* Titre */}
      <div style={{ fontSize: 12.5, fontWeight: 600, color: C.t1 }}>
        {template.title[lang]}
      </div>

      {/* Corps du modèle */}
      <div
        style={{
          fontSize: 11,
          lineHeight: 1.45,
          color: C.t2,
          fontFamily: theme.fontMono,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          background: C.surface1,
          border: `1px solid ${C.borderDim}`,
          borderRadius: 7,
          padding: "6px 8px",
        }}
      >
        {rawBody}
      </div>

      {/* Aperçu résolu sur 1 ligne */}
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: 5,
          fontSize: 10.5,
          color: C.t3,
          minWidth: 0,
        }}
      >
        <span style={{ fontWeight: 600, color: theme.accent, flexShrink: 0 }}>
          {t("snippets.guide.result")}
        </span>
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            minWidth: 0,
          }}
        >
          {resolvedPreview}
        </span>
      </div>

      {/* Boutons d'action */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: "auto", paddingTop: 2 }}>
        <button
          type="button"
          disabled={added}
          onClick={onAdd}
          style={{
            flex: 1,
            height: 26,
            padding: "0 9px",
            borderRadius: 6,
            border: added
              ? `1px solid ${C.borderDim}`
              : `1px solid ${hexToRgba(theme.accent, 0.5)}`,
            background: added ? C.surface1 : hexToRgba(theme.accent, 0.14),
            color: added ? C.t3 : theme.accent,
            fontSize: 11,
            fontWeight: 600,
            fontFamily: theme.fontUI,
            cursor: added ? "default" : "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
          }}
        >
          {added ? (
            <>
              <Ic.Check width={12} height={12} strokeWidth={2.4} />
              <span>{t("snippets.guide.added")}</span>
            </>
          ) : (
            <>
              <Ic.Plus width={12} height={12} strokeWidth={2.4} />
              <span>{t("snippets.guide.add")}</span>
            </>
          )}
        </button>

        <CardActionBtn title={t("snippets.guide.customize")} onClick={onCustomize}>
          <Ic.Edit width={12} height={12} strokeWidth={2} />
        </CardActionBtn>
        <CardActionBtn title={t("snippets.guide.test")} onClick={onTest}>
          <Ic.Copy width={12} height={12} strokeWidth={2} />
        </CardActionBtn>
      </div>
    </div>
  );
}

function inputStyle(font: string): React.CSSProperties {
  return {
    flex: 1,
    minWidth: 0,
    height: 32,
    padding: "0 10px",
    borderRadius: 7,
    border: `1px solid ${C.border}`,
    background: C.surface2,
    color: C.t1,
    fontSize: 12,
    fontFamily: font,
    outline: "none",
    boxSizing: "border-box",
  };
}

function SnippetCard({
  snippet,
  highlightTerms,
  privacyBlur,
  privacyPeek,
  onUse,
  onEdit,
  onPin,
  onDelete,
}: {
  snippet: Snippet;
  highlightTerms?: string[];
  privacyBlur: boolean;
  privacyPeek: boolean;
  onUse: (e: React.MouseEvent) => void;
  onEdit: () => void;
  onPin: () => void;
  onDelete: () => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const [hov, setHov] = useState(false);
  const isBlurred = privacyBlur && !(privacyPeek && hov);
  const vars = useMemo(() => extractSnippetVariables(snippet.body), [snippet.body]);

  return (
    <div
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onClick={onUse}
      title={t("snippets.card.clickHint")}
      style={{
        background: hov ? hexToRgba(theme.accent, theme.light ? 0.06 : 0.08) : C.surface2,
        border: `1px solid ${
          hov ? hexToRgba(theme.accent, 0.45) : snippet.pinned ? hexToRgba(theme.accent, 0.35) : C.border
        }`,
        borderRadius: 10,
        padding: "10px 11px",
        display: "flex",
        flexDirection: "column",
        gap: 7,
        cursor: "pointer",
        transition: "all 0.13s ease",
        userSelect: "none",
        minWidth: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
        {snippet.pinned && (
          <Ic.PinFill width={11} height={11} style={{ color: theme.accent, flexShrink: 0 }} />
        )}
        <span
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12.5,
            fontWeight: 600,
            color: C.t1,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            filter: isBlurred ? "blur(5px)" : "none",
            opacity: isBlurred ? 0.65 : 1,
            transition: "filter 0.14s ease, opacity 0.14s ease",
          }}
        >
          {isBlurred ? snippet.title : <HighlightedText text={snippet.title} terms={highlightTerms} accent={theme.accent} />}
        </span>
        {snippet.keyword && (
          <span
            style={{
              fontSize: 9.5,
              fontFamily: theme.fontMono,
              fontWeight: 600,
              color: theme.accent,
              background: hexToRgba(theme.accent, 0.12),
              borderRadius: 4,
              padding: "1px 5px",
              flexShrink: 0,
              filter: isBlurred ? "blur(4px)" : "none",
            }}
          >
            {snippet.keyword}
          </span>
        )}
      </div>

      <div
        style={{
          fontSize: 11.5,
          lineHeight: 1.45,
          color: C.t2,
          fontFamily: theme.fontMono,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          overflow: "hidden",
          display: "-webkit-box",
          WebkitLineClamp: 3,
          WebkitBoxOrient: "vertical",
          minHeight: 34,
          filter: isBlurred ? "blur(6px)" : "none",
          opacity: isBlurred ? 0.6 : 1,
          transition: "filter 0.14s ease, opacity 0.14s ease",
        }}
      >
        {isBlurred ? snippet.body : <HighlightedText text={snippet.body} terms={highlightTerms} accent={theme.accent} />}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          marginTop: 2,
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, minWidth: 0, flex: 1 }}>
          {vars.length > 0 ? (
            vars.map((v) => (
              <span
                key={v}
                style={{
                  fontSize: 9,
                  fontFamily: theme.fontMono,
                  color: theme.accent,
                  background: hexToRgba(theme.accent, 0.1),
                  border: `1px solid ${hexToRgba(theme.accent, 0.25)}`,
                  borderRadius: 4,
                  padding: "1px 4px",
                }}
              >
                {v}
              </span>
            ))
          ) : (
            <span style={{ fontSize: 10, color: C.t3, opacity: hov ? 0.9 : 0.45 }}>
              {t("snippets.card.clickHint")}
            </span>
          )}
        </div>

        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 2,
            opacity: hov ? 1 : 0.55,
            transition: "opacity 0.12s ease",
            flexShrink: 0,
          }}
        >
          <CardActionBtn title={t("ctx.copy")} onClick={onUse}>
            <Ic.Copy width={12} height={12} strokeWidth={2} />
          </CardActionBtn>
          <CardActionBtn title={snippet.pinned ? t("ctx.unpin") : t("ctx.pin")} onClick={onPin} active={snippet.pinned}>
            {snippet.pinned ? <Ic.PinFill width={12} height={12} /> : <Ic.Pin width={12} height={12} strokeWidth={2} />}
          </CardActionBtn>
          <CardActionBtn title={t("ctx.edit")} onClick={onEdit}>
            <Ic.Edit width={12} height={12} strokeWidth={2} />
          </CardActionBtn>
          <CardActionBtn title={t("ctx.delete")} onClick={onDelete} danger>
            <Ic.Trash width={12} height={12} strokeWidth={2} />
          </CardActionBtn>
        </div>
      </div>
    </div>
  );
}

function CardActionBtn({
  title,
  onClick,
  active,
  danger,
  children,
}: {
  title: string;
  onClick: (e: React.MouseEvent) => void;
  active?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  const [hov, setHov] = useState(false);
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        width: 22,
        height: 22,
        borderRadius: 5,
        border: "none",
        background: hov ? (danger ? hexToRgba(C.danger, 0.16) : C.rowHov) : "transparent",
        color: danger && hov ? C.danger : active ? theme.accent : hov ? C.t1 : C.t3,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {children}
    </button>
  );
}
