import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import {
  applySkinTone,
  CATALOG,
  CATALOG_BY_CHAR,
  CATEGORIES,
  formatCodepoints,
  formatHtmlEntity,
  normalizeSearch,
  SKIN_TONES,
  type CatalogEntry,
  type CatalogGroup,
  type CategoryId,
} from "../../data/unicode-catalog";
import { copyTextSilently } from "../../lib/clipboard-store";
import { C, hexToRgba } from "../../lib/colors";
import type { CopyOrigin } from "../../lib/flask-fx";
import { useI18n } from "../../lib/i18n";
import { useTheme } from "../../lib/theme";
import { Ic } from "../icons";

interface EmojiTabProps {
  search: string;
  favorites: string[];
  recents: string[];
  skinTone: string;
  onSelectChar: (char: string, origin?: CopyOrigin | null) => void;
  onToggleFavorite: (char: string) => void;
  onSkinToneChange: (tone: string) => void;
  onAddToNote: (char: string) => void;
  fire: (msg: string) => void;
}

interface CtxState {
  x: number;
  y: number;
  char: string;
  entry?: CatalogEntry;
}

interface HoveredInfo {
  char: string;
  entry?: CatalogEntry;
}

type GroupFilter = "all" | CatalogGroup;

const SKIN_TONE_RE = /[\u{1F3FB}-\u{1F3FF}]/gu;

function lookupEntry(char: string): CatalogEntry | undefined {
  const exact = CATALOG_BY_CHAR.get(char);
  if (exact) return exact;
  const stripped = char.replace(SKIN_TONE_RE, "");
  return CATALOG_BY_CHAR.get(stripped) ?? CATALOG_BY_CHAR.get(`${stripped}\uFE0F`);
}

interface CharTileProps {
  char: string;
  isUnicode: boolean;
  isFavorite: boolean;
  title: string;
  onClick: (char: string, e: MouseEvent<HTMLButtonElement>) => void;
  onContextMenu: (char: string, e: MouseEvent<HTMLButtonElement>) => void;
  onHover: (char: string) => void;
  accent: string;
  fontMono: string;
}

const CharTile = memo(function CharTile({
  char,
  isUnicode,
  isFavorite,
  title,
  onClick,
  onContextMenu,
  onHover,
  accent,
  fontMono,
}: CharTileProps) {
  const [hov, setHov] = useState(false);

  return (
    <button
      type="button"
      title={title}
      onClick={(e) => onClick(char, e)}
      onContextMenu={(e) => onContextMenu(char, e)}
      onMouseEnter={() => {
        setHov(true);
        onHover(char);
      }}
      onMouseLeave={() => setHov(false)}
      style={{
        position: "relative",
        height: 36,
        minWidth: 36,
        padding: 0,
        borderRadius: 8,
        border: `1px solid ${hov ? hexToRgba(accent, 0.55) : "transparent"}`,
        background: hov ? hexToRgba(accent, 0.14) : "transparent",
        color: C.t1,
        fontSize: isUnicode ? 16 : 20,
        fontFamily: isUnicode
          ? `${fontMono}, "Segoe UI Symbol", "Cambria Math", sans-serif`
          : `"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`,
        lineHeight: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        userSelect: "none",
        transition: "background 0.1s ease, border-color 0.1s ease, transform 0.1s ease",
        transform: hov ? "scale(1.1)" : "scale(1)",
      }}
    >
      <span>{char}</span>
      {isFavorite && (
        <span
          aria-hidden
          style={{
            position: "absolute",
            top: 2,
            right: 2,
            width: 5,
            height: 5,
            borderRadius: "50%",
            background: "#F59E0B",
            pointerEvents: "none",
          }}
        />
      )}
    </button>
  );
});

export function EmojiTab({
  search,
  favorites,
  recents,
  skinTone,
  onSelectChar,
  onToggleFavorite,
  onSkinToneChange,
  onAddToNote,
  fire,
}: EmojiTabProps) {
  const theme = useTheme();
  const { t, lang } = useI18n();
  const [groupFilter, setGroupFilter] = useState<GroupFilter>("all");
  const [activeCategory, setActiveCategory] = useState<CategoryId | null>(null);
  const [hovered, setHovered] = useState<HoveredInfo | null>(null);
  const [ctx, setCtx] = useState<CtxState | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const normalizedQuery = useMemo(() => normalizeSearch(search), [search]);
  const queryTokens = useMemo(
    () => (normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : []),
    [normalizedQuery],
  );

  const favoritesSet = useMemo(() => new Set(favorites), [favorites]);

  const visibleCategories = useMemo(
    () =>
      groupFilter === "all"
        ? CATEGORIES
        : CATEGORIES.filter((cat) => cat.group === groupFilter),
    [groupFilter],
  );

  // Sections filtrées (recherche globale prioritaire, sinon filtre groupe + catégorie)
  const sections = useMemo(() => {
    if (queryTokens.length > 0) {
      const matched = CATALOG.filter((entry) => {
        if (entry.char === search.trim()) return true;
        return queryTokens.every((tok) => entry.searchIndex.includes(tok));
      });
      if (matched.length === 0) return [];
      const byCat = new Map<CategoryId, CatalogEntry[]>();
      for (const item of matched) {
        const list = byCat.get(item.category);
        if (list) list.push(item);
        else byCat.set(item.category, [item]);
      }
      return CATEGORIES.filter((cat) => byCat.has(cat.id)).map((cat) => ({
        meta: cat,
        items: byCat.get(cat.id)!,
      }));
    }

    const targetCats = activeCategory
      ? visibleCategories.filter((cat) => cat.id === activeCategory)
      : visibleCategories;

    const byCat = new Map<CategoryId, CatalogEntry[]>();
    for (const item of CATALOG) {
      if (groupFilter !== "all" && item.group !== groupFilter) continue;
      if (activeCategory && item.category !== activeCategory) continue;
      const list = byCat.get(item.category);
      if (list) list.push(item);
      else byCat.set(item.category, [item]);
    }

    return targetCats
      .filter((cat) => byCat.has(cat.id))
      .map((cat) => ({
        meta: cat,
        items: byCat.get(cat.id)!,
      }));
  }, [activeCategory, groupFilter, queryTokens, search, visibleCategories]);

  // Fermer le menu contextuel sur clic extérieur ou Échap
  useEffect(() => {
    if (!ctx) return;
    const onDown = (e: globalThis.MouseEvent) => {
      const target = e.target as Element | null;
      if (target && target.closest("[data-emoji-ctx]")) return;
      setCtx(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setCtx(null);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [ctx]);

  const handleTileClick = useCallback(
    (char: string, e: MouseEvent<HTMLButtonElement>) => {
      setCtx(null);
      onSelectChar(char, { x: e.clientX, y: e.clientY });
    },
    [onSelectChar],
  );

  const handleTileContextMenu = useCallback(
    (char: string, e: MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setCtx({
        x: e.clientX,
        y: e.clientY,
        char,
        entry: lookupEntry(char),
      });
    },
    [],
  );

  const handleTileHover = useCallback((char: string) => {
    setHovered({ char, entry: lookupEntry(char) });
  }, []);

  const handleGroupChange = (next: GroupFilter) => {
    setGroupFilter(next);
    setActiveCategory(null);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const handleCategoryClick = (catId: CategoryId) => {
    setActiveCategory((prev) => (prev === catId ? null : catId));
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const showRecentsOrFavs =
    queryTokens.length === 0 && (favorites.length > 0 || recents.length > 0);

  const hoveredName = hovered?.entry
    ? lang === "fr"
      ? hovered.entry.nameFr
      : hovered.entry.nameEn
    : hovered?.char ?? "";
  const hoveredCode = hovered ? formatCodepoints(hovered.char) : "";
  const hoveredHtml = hovered ? formatHtmlEntity(hovered.char) : "";

  const isCtxFav = ctx ? favoritesSet.has(ctx.char) : false;

  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      {/* Barre supérieure : filtre Tout / Emoji / Unicode + sélecteur teinte de peau */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          padding: "7px 10px 6px",
          borderBottom: `1px solid ${C.borderDim}`,
          background: C.surface1,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {(
            [
              { id: "all", label: t("emoji.filter.all") },
              { id: "emoji", label: t("emoji.filter.emoji") },
              { id: "unicode", label: t("emoji.filter.unicode") },
            ] as Array<{ id: GroupFilter; label: string }>
          ).map((item) => {
            const active = groupFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleGroupChange(item.id)}
                style={{
                  height: 24,
                  padding: "0 9px",
                  borderRadius: 6,
                  border: `1px solid ${active ? hexToRgba(theme.accent, 0.55) : C.borderDim}`,
                  background: active ? hexToRgba(theme.accent, 0.16) : "transparent",
                  color: active ? theme.accent : C.t2,
                  fontSize: 11,
                  fontWeight: active ? 600 : 500,
                  cursor: "pointer",
                  transition: "all 0.12s ease",
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Sélecteur global de teinte de peau */}
        <div
          style={{ display: "flex", alignItems: "center", gap: 5 }}
          title={t("emoji.skinTone")}
        >
          {SKIN_TONES.map((tone) => {
            const selected = skinTone === tone.id;
            const toneLabel = lang === "fr" ? tone.labelFr : tone.labelEn;
            return (
              <button
                key={tone.id || "default"}
                type="button"
                title={`${t("emoji.skinTone")} : ${toneLabel}`}
                aria-label={`${t("emoji.skinTone")} : ${toneLabel}`}
                onClick={() => onSkinToneChange(tone.id)}
                style={{
                  width: 15,
                  height: 15,
                  padding: 0,
                  borderRadius: "50%",
                  background: tone.swatch,
                  border: selected
                    ? `2px solid ${theme.accent}`
                    : `1px solid rgba(128,128,128,0.45)`,
                  boxShadow: selected
                    ? `0 0 0 2px ${hexToRgba(theme.accent, 0.25)}`
                    : "none",
                  cursor: "pointer",
                  transition: "transform 0.12s ease, box-shadow 0.12s ease",
                  transform: selected ? "scale(1.15)" : "scale(1)",
                }}
              />
            );
          })}
        </div>
      </div>

      {/* Pilules de catégories (masquées pendant une recherche texte) */}
      {queryTokens.length === 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            padding: "5px 10px",
            borderBottom: `1px solid ${C.border}`,
            overflowX: "auto",
            flexShrink: 0,
            scrollbarWidth: "none",
          }}
        >
          {visibleCategories.map((cat) => {
            const active = activeCategory === cat.id;
            const catLabel = lang === "fr" ? cat.labelFr : cat.labelEn;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => handleCategoryClick(cat.id)}
                title={catLabel}
                style={{
                  height: 24,
                  padding: "0 8px",
                  borderRadius: 6,
                  border: `1px solid ${active ? hexToRgba(theme.accent, 0.6) : "transparent"}`,
                  background: active ? hexToRgba(theme.accent, 0.15) : C.surface2,
                  color: active ? theme.accent : C.t2,
                  fontSize: 11,
                  fontWeight: active ? 600 : 500,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  whiteSpace: "nowrap",
                  cursor: "pointer",
                  flexShrink: 0,
                  transition: "all 0.12s ease",
                }}
              >
                <span style={{ fontSize: cat.group === "unicode" ? 12 : 13, lineHeight: 1 }}>
                  {cat.icon}
                </span>
                <span>{catLabel}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Zone scrollable principale */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          overflowX: "hidden",
          padding: "8px 10px 12px",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        {/* Favoris & Récents persistés */}
        {showRecentsOrFavs && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              padding: "8px 10px",
              borderRadius: 10,
              background: C.surface1,
              border: `1px solid ${C.borderDim}`,
            }}
          >
            {favorites.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "#F59E0B",
                  }}
                >
                  <Ic.Star width={11} height={11} strokeWidth={2.2} />
                  <span>{t("emoji.section.favorites")}</span>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(36px, 1fr))",
                    gap: 3,
                  }}
                >
                  {favorites.map((char) => {
                    const entry = lookupEntry(char);
                    const label = entry
                      ? lang === "fr"
                        ? entry.nameFr
                        : entry.nameEn
                      : formatCodepoints(char);
                    return (
                      <CharTile
                        key={`fav-${char}`}
                        char={char}
                        isUnicode={entry?.group === "unicode"}
                        isFavorite={true}
                        title={`${label} (${formatCodepoints(char)})`}
                        onClick={handleTileClick}
                        onContextMenu={handleTileContextMenu}
                        onHover={handleTileHover}
                        accent={theme.accent}
                        fontMono={theme.fontMono}
                      />
                    );
                  })}
                </div>
              </div>
            )}

            {recents.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: C.t3,
                  }}
                >
                  <Ic.Clock width={11} height={11} strokeWidth={2.2} />
                  <span>{t("emoji.section.recents")}</span>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(36px, 1fr))",
                    gap: 3,
                  }}
                >
                  {recents.map((char) => {
                    const entry = lookupEntry(char);
                    const label = entry
                      ? lang === "fr"
                        ? entry.nameFr
                        : entry.nameEn
                      : formatCodepoints(char);
                    return (
                      <CharTile
                        key={`rec-${char}`}
                        char={char}
                        isUnicode={entry?.group === "unicode"}
                        isFavorite={favoritesSet.has(char)}
                        title={`${label} (${formatCodepoints(char)})`}
                        onClick={handleTileClick}
                        onContextMenu={handleTileContextMenu}
                        onHover={handleTileHover}
                        accent={theme.accent}
                        fontMono={theme.fontMono}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Sections du catalogue */}
        {sections.length === 0 ? (
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              padding: "36px 16px",
              color: C.t3,
              fontSize: 12.5,
            }}
          >
            <span style={{ fontSize: 24, opacity: 0.7 }}>🔎</span>
            <span>{t("emoji.empty")}</span>
          </div>
        ) : (
          sections.map(({ meta, items }) => {
            const heading = lang === "fr" ? meta.labelFr : meta.labelEn;
            const isUnicode = meta.group === "unicode";
            return (
              <section
                key={meta.id}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 5,
                  contentVisibility: "auto",
                  containIntrinsicSize: "0 160px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 10.5,
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: C.t3,
                    paddingLeft: 2,
                  }}
                >
                  <span style={{ fontSize: isUnicode ? 12 : 13, lineHeight: 1 }}>
                    {meta.icon}
                  </span>
                  <span>{heading}</span>
                  <span
                    style={{
                      fontFamily: theme.fontMono,
                      fontSize: 9.5,
                      opacity: 0.65,
                      fontWeight: 500,
                    }}
                  >
                    {items.length}
                  </span>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(36px, 1fr))",
                    gap: 3,
                  }}
                >
                  {items.map((entry) => {
                    const resolved = applySkinTone(entry.char, skinTone, entry.skinTone);
                    const name = lang === "fr" ? entry.nameFr : entry.nameEn;
                    return (
                      <CharTile
                        key={`${meta.id}-${entry.char}`}
                        char={resolved}
                        isUnicode={isUnicode}
                        isFavorite={favoritesSet.has(resolved) || favoritesSet.has(entry.char)}
                        title={`${name} (${formatCodepoints(resolved)})`}
                        onClick={handleTileClick}
                        onContextMenu={handleTileContextMenu}
                        onHover={handleTileHover}
                        accent={theme.accent}
                        fontMono={theme.fontMono}
                      />
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </div>

      {/* Bandeau inspecteur en bas (nom FR/EN + U+XXXX + entité HTML au survol) */}
      <div
        style={{
          height: 32,
          padding: "0 10px",
          borderTop: `1px solid ${C.borderDim}`,
          background: C.surface1,
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexShrink: 0,
          minWidth: 0,
          overflow: "hidden",
        }}
      >
        {hovered ? (
          <>
            <span
              style={{
                fontSize: hovered.entry?.group === "unicode" ? 16 : 18,
                lineHeight: 1,
                flexShrink: 0,
              }}
            >
              {hovered.char}
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 500,
                color: C.t1,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                minWidth: 0,
              }}
            >
              {hoveredName}
            </span>
            <div style={{ flex: 1, minWidth: 4 }} />
            <span
              style={{
                fontFamily: theme.fontMono,
                fontSize: 10,
                color: C.t2,
                padding: "2px 6px",
                borderRadius: 4,
                background: C.surface2,
                border: `1px solid ${C.borderDim}`,
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              {hoveredCode}
            </span>
            <span
              style={{
                fontFamily: theme.fontMono,
                fontSize: 10,
                color: C.t3,
                padding: "2px 6px",
                borderRadius: 4,
                background: C.surface2,
                border: `1px solid ${C.borderDim}`,
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              {hoveredHtml}
            </span>
          </>
        ) : (
          <span
            style={{
              fontSize: 11,
              color: C.t3,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {t("emoji.hint")}
          </span>
        )}
      </div>

      {/* Menu contextuel clic droit */}
      {ctx &&
        createPortal(
          <EmojiCtxMenu
            x={ctx.x}
            y={ctx.y}
            char={ctx.char}
            name={
              ctx.entry
                ? lang === "fr"
                  ? ctx.entry.nameFr
                  : ctx.entry.nameEn
                : formatCodepoints(ctx.char)
            }
            isFavorite={isCtxFav}
            onCopy={() => {
              const target = ctx;
              setCtx(null);
              onSelectChar(target.char, { x: target.x, y: target.y });
            }}
            onToggleFavorite={() => {
              const target = ctx;
              setCtx(null);
              onToggleFavorite(target.char);
            }}
            onCopyCodepoint={() => {
              const code = formatCodepoints(ctx.char);
              setCtx(null);
              copyTextSilently(code)
                .then(() => fire(t("emoji.codepointCopied", { code })))
                .catch(() => fire(t("toast.copy.failed")));
            }}
            onCopyHtml={() => {
              const entity = formatHtmlEntity(ctx.char);
              setCtx(null);
              copyTextSilently(entity)
                .then(() => fire(t("emoji.htmlCopied", { entity })))
                .catch(() => fire(t("toast.copy.failed")));
            }}
            onAddToNote={() => {
              const char = ctx.char;
              setCtx(null);
              onAddToNote(char);
            }}
          />,
          document.body,
        )}
    </div>
  );
}

function EmojiCtxMenu({
  x,
  y,
  char,
  name,
  isFavorite,
  onCopy,
  onToggleFavorite,
  onCopyCodepoint,
  onCopyHtml,
  onAddToNote,
}: {
  x: number;
  y: number;
  char: string;
  name: string;
  isFavorite: boolean;
  onCopy: () => void;
  onToggleFavorite: () => void;
  onCopyCodepoint: () => void;
  onCopyHtml: () => void;
  onAddToNote: () => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const code = formatCodepoints(char);
  const html = formatHtmlEntity(char);

  const menuW = 220;
  const menuH = 216;
  const clampedX = Math.max(8, Math.min(x, window.innerWidth - menuW - 8));
  const clampedY = Math.max(8, Math.min(y, window.innerHeight - menuH - 8));

  return (
    <div
      data-emoji-ctx=""
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: "fixed",
        left: clampedX,
        top: clampedY,
        width: menuW,
        background: C.surface3,
        color: C.t1,
        border: `1px solid ${C.border}`,
        borderRadius: 10,
        padding: 4,
        zIndex: 1200,
        fontFamily: theme.fontUI,
        boxShadow: C.shadowElevated,
        backdropFilter: "blur(12px)",
        display: "flex",
        flexDirection: "column",
        gap: 1,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "5px 8px 6px",
          borderBottom: `1px solid ${C.borderDim}`,
          marginBottom: 2,
        }}
      >
        <span style={{ fontSize: 17, lineHeight: 1 }}>{char}</span>
        <span
          style={{
            fontSize: 11.5,
            fontWeight: 600,
            color: C.t1,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {name}
        </span>
      </div>

      <CtxRow label={t("emoji.ctx.copy")} onClick={onCopy} />
      <CtxRow
        label={isFavorite ? t("emoji.ctx.favorite.remove") : t("emoji.ctx.favorite.add")}
        onClick={onToggleFavorite}
      />

      <div style={{ height: 1, background: C.borderDim, margin: "3px 6px" }} />

      <CtxRow label={t("emoji.ctx.copyCodepoint")} detail={code} onClick={onCopyCodepoint} />
      <CtxRow label={t("emoji.ctx.copyHtml")} detail={html} onClick={onCopyHtml} />

      <div style={{ height: 1, background: C.borderDim, margin: "3px 6px" }} />

      <CtxRow label={t("emoji.ctx.addToNote")} onClick={onAddToNote} />
    </div>
  );
}

function CtxRow({
  label,
  detail,
  onClick,
}: {
  label: string;
  detail?: string;
  onClick: () => void;
}) {
  const [hov, setHov] = useState(false);
  const theme = useTheme();
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        width: "100%",
        padding: "6px 8px",
        border: "none",
        borderRadius: 6,
        background: hov ? C.rowHov : "transparent",
        color: hov ? theme.accent : C.t1,
        fontSize: 12,
        fontFamily: theme.fontUI,
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        textAlign: "left",
        transition: "background 0.1s ease, color 0.1s ease",
      }}
    >
      <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {label}
      </span>
      {detail && (
        <span
          style={{
            fontFamily: theme.fontMono,
            fontSize: 10,
            color: hov ? theme.accent : C.t3,
            flexShrink: 0,
          }}
        >
          {detail}
        </span>
      )}
    </button>
  );
}
