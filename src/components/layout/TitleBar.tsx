import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import {
  isQueryEmpty,
  normalizeSearchText,
  parseSearchQuery,
  setAppOperator,
  setDateOperator,
  toggleOperatorToken,
  type DateFilter,
} from "../../lib/search-query";
import type { TabId } from "../../types";
import { Ic } from "../icons";
import { WinBtn } from "./WinBtn";
import { AnimatedLogo } from "./AnimatedLogo";

const win = getCurrentWindow();
const RECENTS_STORAGE_KEY = "tyrolabs.recent_searches.v1";
const MAX_RECENTS = 5;

function loadRecentSearches(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      .slice(0, MAX_RECENTS);
  } catch {
    return [];
  }
}

function saveRecentSearches(items: string[]) {
  try {
    window.localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_RECENTS)));
  } catch {
    /* ignore storage errors */
  }
}

export interface SearchCrossTabCounts {
  text: number;
  links: number;
  images: number;
  ocr: number;
  snippets: number;
  notes: number;
}

interface Props {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  disabledTabs?: string[];
  privacyBlur: boolean;
  onTogglePrivacyBlur: () => void;
  paused: boolean;
  onTogglePause: () => void;
  pinned: boolean;
  onPin: () => void;
  search: string;
  onSearch: (v: string) => void;
  matchCount?: number;
  crossTabCounts?: SearchCrossTabCounts;
  sourceApps?: string[];
  onSettings: () => void;
  onQuickJump?: () => void;
  updateAvailable?: { version: string; url: string } | null;
  onOpenUpdate?: () => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
}

export function TitleBar({
  activeTab,
  onSelectTab,
  disabledTabs = [],
  privacyBlur,
  onTogglePrivacyBlur,
  paused,
  onTogglePause,
  pinned,
  onPin,
  search,
  onSearch,
  matchCount,
  crossTabCounts,
  sourceApps = [],
  onSettings,
  onQuickJump,
  updateAvailable,
  onOpenUpdate,
  searchInputRef,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const [searchFocused, setSearchFocused] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popoverRect, setPopoverRect] = useState<{ left: number; top: number; width: number } | null>(null);
  const [recents, setRecents] = useState<string[]>(() => loadRecentSearches());
  const localRef = useRef<HTMLInputElement | null>(null);
  const inputRef = searchInputRef ?? localRef;
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  const parsed = useMemo(() => parseSearchQuery(search), [search]);
  const queryActive = !isQueryEmpty(parsed);

  const isSearchableTab =
    activeTab === "text" ||
    activeTab === "images" ||
    activeTab === "links" ||
    activeTab === "ocr" ||
    activeTab === "snippets" ||
    activeTab === "notes" ||
    activeTab === "graph" ||
    activeTab === "emoji";

  useEffect(() => {
    win.setAlwaysOnTop(pinned).catch((e) =>
      console.error("[Pin] setAlwaysOnTop FAILED:", e),
    );
  }, [pinned]);

  const recordRecent = useCallback((raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.length < 2) return;
    setRecents((prev) => {
      const next = [trimmed, ...prev.filter((r) => r.toLowerCase() !== trimmed.toLowerCase())].slice(
        0,
        MAX_RECENTS,
      );
      saveRecentSearches(next);
      return next;
    });
  }, []);

  const updatePopoverPosition = useCallback(() => {
    const el = searchBoxRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const desiredW = Math.min(Math.max(r.width, 340), window.innerWidth - 20);
    const centeredLeft = r.left + r.width / 2 - desiredW / 2;
    const clampedLeft = Math.max(10, Math.min(centeredLeft, window.innerWidth - desiredW - 10));
    setPopoverRect({
      left: clampedLeft,
      top: r.bottom + 6,
      width: desiredW,
    });
  }, []);

  useEffect(() => {
    if (!popoverOpen) return;
    updatePopoverPosition();
    window.addEventListener("resize", updatePopoverPosition);
    return () => {
      window.removeEventListener("resize", updatePopoverPosition);
    };
  }, [popoverOpen, updatePopoverPosition]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target) return;
      if (target.closest("[data-search-container]") || target.closest("[data-search-popover]")) {
        return;
      }
      setPopoverOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [popoverOpen]);

  const onTitlebarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!searchFocused && !popoverOpen) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-search-container]")) return;
    if (target.closest("[data-window-controls]")) return;
    setPopoverOpen(false);
    inputRef.current?.blur();
  };

  const handleTogglePinned = () => {
    onSearch(
      toggleOperatorToken(
        search,
        (tok) =>
          tok === "is:pinned" ||
          tok === "pinned:true" ||
          tok === "pin:true" ||
          tok === "is:epingle",
        "is:pinned",
      ),
    );
    inputRef.current?.focus();
  };

  const handleToggleAllCollections = () => {
    onSearch(
      toggleOperatorToken(
        search,
        (tok) => tok === "in:all" || tok === "scope:all" || tok === "in:tout",
        "in:all",
      ),
    );
    inputRef.current?.focus();
  };

  const handleToggleDate = (target: Exclude<DateFilter, null>) => {
    const next = parsed.dateFilter === target ? null : target;
    onSearch(setDateOperator(search, next));
    inputRef.current?.focus();
  };

  const handleToggleApp = (appName: string) => {
    const norm = normalizeSearchText(appName);
    const next = parsed.app === norm ? null : appName;
    onSearch(setAppOperator(search, next));
    inputRef.current?.focus();
  };

  const handleResetFilters = () => {
    onSearch(parsed.freeText);
    inputRef.current?.focus();
  };

  const handleClearAll = () => {
    onSearch("");
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (popoverOpen) {
        setPopoverOpen(false);
      } else if (search) {
        onSearch("");
      } else {
        inputRef.current?.blur();
      }
      return;
    }
    if (e.key === "Enter") {
      recordRecent(search);
      setPopoverOpen(false);
    }
  };

  const restingBorder = hexToRgba(theme.accent, theme.light ? 0.3 : 0.28);

  const crossTabItems: Array<{
    id: TabId;
    label: string;
    count: number;
    Icon: typeof Ic.Text;
  }> = useMemo(() => {
    if (!crossTabCounts) return [];
    const list: Array<{ id: TabId; label: string; count: number; Icon: typeof Ic.Text }> = [
      { id: "text", label: t("nav.text"), count: crossTabCounts.text, Icon: Ic.Text },
      { id: "links", label: t("nav.links"), count: crossTabCounts.links, Icon: Ic.Link },
      { id: "images", label: t("nav.images"), count: crossTabCounts.images, Icon: Ic.Image },
    ];
    if (!disabledTabs.includes("ocr")) {
      list.push({ id: "ocr", label: "OCR", count: crossTabCounts.ocr, Icon: Ic.ScanText });
    }
    if (!disabledTabs.includes("snippets")) {
      list.push({ id: "snippets", label: t("nav.snippets"), count: crossTabCounts.snippets, Icon: Ic.Zap });
    }
    if (!disabledTabs.includes("notes")) {
      list.push({ id: "notes", label: t("nav.notes"), count: crossTabCounts.notes, Icon: Ic.Note });
    }
    return list;
  }, [crossTabCounts, disabledTabs, t]);

  return (
    <div
      data-tauri-drag-region
      onPointerDown={onTitlebarPointerDown}
      style={{
        height: 48,
        background: C.surface1,
        display: "flex",
        alignItems: "center",
        padding: "0 12px",
        justifyContent: "space-between",
        gap: 8,
        flexShrink: 0,
        userSelect: "none",
        position: "relative",
        borderBottom: `1px solid ${C.border}`,
        minWidth: 0,
      }}
    >
      {/* Left section: Logo */}
      <div
        data-tauri-drag-region
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          pointerEvents: "none",
          flexShrink: 0,
        }}
      >
        <AnimatedLogo />

        <div
          className="tyro-titlebar-sep"
          data-tauri-drag-region
          aria-hidden="true"
          style={{
            width: 1,
            height: 20,
            background: C.border,
            flexShrink: 0,
          }}
        />
      </div>

      {/* Smart Search Container — responsive across all widths down to 480px */}
      <div
        data-tauri-drag-region
        style={{
          flex: 1,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          minWidth: 0,
          padding: "0 4px",
        }}
      >
        <div
          ref={searchBoxRef}
          data-search-container
          style={{
            width: "min(360px, 100%)",
            transition: "border-color 0.14s ease, box-shadow 0.14s ease, background 0.14s ease",
            maxWidth: "100%",
            height: 31,
            display: "flex",
            alignItems: "center",
            gap: 6,
            background: searchFocused || popoverOpen ? C.surface3 : C.surface2,
            border: `1px solid ${
              searchFocused || popoverOpen || parsed.activeFilterCount > 0
                ? theme.accent
                : restingBorder
            }`,
            boxShadow:
              searchFocused || popoverOpen
                ? `0 0 0 2px ${hexToRgba(theme.accent, 0.16)}`
                : "none",
            borderRadius: 9,
            padding: "0 6px 0 10px",
            position: "relative",
            pointerEvents: "auto",
          }}
        >
          <Ic.Search
            width={13}
            height={13}
            strokeWidth={2}
            style={{
              color: searchFocused || queryActive ? theme.accent : C.t3,
              flexShrink: 0,
              transition: "color 0.15s",
            }}
          />
          <input
            ref={inputRef}
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            onFocus={() => {
              setSearchFocused(true);
              setPopoverOpen(true);
            }}
            onBlur={() => {
              setSearchFocused(false);
              if (search.trim().length >= 2) recordRecent(search);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t("titlebar.search.placeholder")}
            style={{
              background: "none",
              border: "none",
              outline: "none",
              color: C.t1,
              fontSize: 12.5,
              fontFamily: theme.fontUI,
              width: "100%",
              minWidth: 0,
            }}
          />

          {/* Live match count pill */}
          {queryActive && isSearchableTab && matchCount !== undefined && (
            <span
              style={{
                fontSize: 10,
                fontFamily: theme.fontMono,
                fontWeight: 700,
                padding: "1px 6px",
                borderRadius: 99,
                background:
                  matchCount === 0
                    ? hexToRgba(C.amber, 0.16)
                    : hexToRgba(theme.accent, 0.15),
                color: matchCount === 0 ? C.amber : theme.accent,
                flexShrink: 0,
                lineHeight: "15px",
              }}
            >
              {matchCount}
            </span>
          )}

          {/* Shortcut keycap hint (masqué uniquement dès qu'une saisie est présente) */}
          {!search && (
            <span
              className="tyro-search-kbd"
              style={{
                fontSize: 9.5,
                fontFamily: theme.fontMono,
                color: C.t3,
                background: C.surface1,
                border: `1px solid ${C.borderDim}`,
                borderRadius: 4,
                padding: "1px 5px",
                lineHeight: "14px",
                flexShrink: 0,
                pointerEvents: "none",
              }}
            >
              Ctrl+F
            </span>
          )}

          {/* Filter popover toggle button */}
          <button
            type="button"
            title={t("search.filters.toggle")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPopoverOpen((v) => !v)}
            style={{
              position: "relative",
              height: 22,
              minWidth: 22,
              padding: parsed.activeFilterCount > 0 ? "0 5px" : 0,
              borderRadius: 6,
              border:
                popoverOpen || parsed.activeFilterCount > 0
                  ? `1px solid ${hexToRgba(theme.accent, 0.45)}`
                  : "1px solid transparent",
              background:
                popoverOpen || parsed.activeFilterCount > 0
                  ? hexToRgba(theme.accent, 0.14)
                  : "transparent",
              color:
                popoverOpen || parsed.activeFilterCount > 0 ? theme.accent : C.t3,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 3,
              flexShrink: 0,
              transition: "all 0.12s ease",
            }}
          >
            <Ic.Sliders width={12} height={12} strokeWidth={2} />
            {parsed.activeFilterCount > 0 && (
              <span
                style={{
                  fontSize: 9.5,
                  fontFamily: theme.fontMono,
                  fontWeight: 700,
                  lineHeight: 1,
                }}
              >
                {parsed.activeFilterCount}
              </span>
            )}
          </button>

          {/* Clear button */}
          {search && (
            <button
              type="button"
              title={t("search.clear")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleClearAll}
              style={{
                height: 22,
                width: 22,
                borderRadius: 6,
                background: "transparent",
                border: "none",
                cursor: "pointer",
                color: C.t3,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                transition: "color 0.12s ease, background 0.12s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = C.t1;
                e.currentTarget.style.background = C.rowHov;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = C.t3;
                e.currentTarget.style.background = "transparent";
              }}
            >
              <Ic.X width={13} height={13} strokeWidth={2.2} />
            </button>
          )}
        </div>
      </div>

      {/* Smart Search Popover */}
      {popoverOpen &&
        popoverRect &&
        createPortal(
          <div
            data-search-popover
            onMouseDown={(e) => e.preventDefault()}
            style={{
              position: "fixed",
              left: popoverRect.left,
              top: popoverRect.top,
              width: popoverRect.width,
              maxWidth: "calc(100vw - 20px)",
              background: C.surface3,
              color: C.t1,
              border: `1px solid ${hexToRgba(theme.accent, 0.35)}`,
              borderRadius: 12,
              boxShadow: C.shadowElevated,
              padding: "10px 12px 9px",
              zIndex: 900,
              display: "flex",
              flexDirection: "column",
              gap: 10,
              fontFamily: theme.fontUI,
            }}
          >
            {/* Cross-tab live results */}
            {queryActive && crossTabItems.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={popoverSectionTitleStyle}>{t("search.results.title")}</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {crossTabItems.map(({ id, label, count, Icon }) => {
                    const isCurrent = activeTab === id;
                    const hasHits = count > 0;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          onSelectTab(id);
                          recordRecent(search);
                          setPopoverOpen(false);
                        }}
                        style={{
                          height: 26,
                          padding: "0 9px",
                          borderRadius: 7,
                          border: `1px solid ${
                            isCurrent
                              ? theme.accent
                              : hasHits
                                ? hexToRgba(theme.accent, 0.35)
                                : C.borderDim
                          }`,
                          background: isCurrent
                            ? hexToRgba(theme.accent, 0.16)
                            : hasHits
                              ? C.surface2
                              : "transparent",
                          color: isCurrent ? theme.accent : hasHits ? C.t1 : C.t3,
                          fontSize: 11.5,
                          fontWeight: isCurrent || hasHits ? 600 : 400,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          transition: "all 0.12s ease",
                        }}
                      >
                        <Icon width={12} height={12} strokeWidth={2} />
                        <span>{label}</span>
                        <span
                          style={{
                            fontSize: 10,
                            fontFamily: theme.fontMono,
                            fontWeight: 700,
                            padding: "0 5px",
                            borderRadius: 99,
                            background: isCurrent
                              ? hexToRgba(theme.accent, 0.22)
                              : hasHits
                                ? hexToRgba(theme.accent, 0.12)
                                : C.surface1,
                            color: hasHits ? theme.accent : C.t3,
                          }}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Quick filter chips */}
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span style={popoverSectionTitleStyle}>{t("search.filters.title")}</span>
                {parsed.activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      color: theme.accent,
                      fontSize: 10.5,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    {t("search.filters.clear")}
                  </button>
                )}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                <FilterChip
                  active={parsed.pinnedOnly}
                  accent={theme.accent}
                  onClick={handleTogglePinned}
                  icon={<Ic.Pin width={11} height={11} strokeWidth={2.2} />}
                  label={t("search.filters.pinned")}
                />
                <FilterChip
                  active={parsed.dateFilter === "today"}
                  accent={theme.accent}
                  onClick={() => handleToggleDate("today")}
                  icon={<Ic.Clock width={11} height={11} strokeWidth={2.2} />}
                  label={t("search.filters.today")}
                />
                <FilterChip
                  active={parsed.dateFilter === "7d"}
                  accent={theme.accent}
                  onClick={() => handleToggleDate("7d")}
                  label={t("search.filters.week")}
                />
                <FilterChip
                  active={parsed.dateFilter === "30d"}
                  accent={theme.accent}
                  onClick={() => handleToggleDate("30d")}
                  label={t("search.filters.month")}
                />
                <FilterChip
                  active={parsed.allCollections}
                  accent={theme.accent}
                  onClick={handleToggleAllCollections}
                  icon={<Ic.Layers width={11} height={11} strokeWidth={2.2} />}
                  label={t("search.filters.allCollections")}
                />
              </div>
            </div>

            {/* Source apps quick chips */}
            {sourceApps.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={popoverSectionTitleStyle}>{t("search.apps.title")}</span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {sourceApps.map((appName) => {
                    const active = parsed.app === normalizeSearchText(appName);
                    return (
                      <FilterChip
                        key={appName}
                        active={active}
                        accent={theme.accent}
                        mono
                        onClick={() => handleToggleApp(appName)}
                        label={appName}
                      />
                    );
                  })}
                </div>
              </div>
            )}

            {/* Recent searches */}
            {recents.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <span style={popoverSectionTitleStyle}>{t("search.recents.title")}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setRecents([]);
                      saveRecentSearches([]);
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      color: C.t3,
                      fontSize: 10.5,
                      cursor: "pointer",
                    }}
                  >
                    {t("search.recents.clear")}
                  </button>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {recents.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => {
                        onSearch(item);
                        inputRef.current?.focus();
                      }}
                      style={{
                        height: 23,
                        maxWidth: 180,
                        padding: "0 8px",
                        borderRadius: 6,
                        border: `1px solid ${C.borderDim}`,
                        background: C.surface2,
                        color: C.t2,
                        fontSize: 11,
                        fontFamily: theme.fontUI,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      <Ic.Clock width={10} height={10} strokeWidth={2} style={{ opacity: 0.65, flexShrink: 0 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{item}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Compact syntax cheatsheet */}
            <div
              style={{
                borderTop: `1px solid ${C.borderDim}`,
                paddingTop: 7,
                fontSize: 10,
                fontFamily: theme.fontMono,
                color: C.t3,
                lineHeight: "14px",
              }}
            >
              {t("search.syntax.hint")}
            </div>
          </div>,
          document.body,
        )}

      {/* Controls */}
      <div
        data-tauri-drag-region
        data-window-controls
        style={{
          display: "flex",
          alignItems: "stretch",
          alignSelf: "stretch",
          marginRight: -12,
          gap: 0,
          flexShrink: 0,
          justifyContent: "flex-end",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", padding: "0 4px", gap: 2 }}>
          {updateAvailable && onOpenUpdate && (
            <button
              type="button"
              onClick={onOpenUpdate}
              title={t("update.banner.tip", { version: updateAvailable.version })}
              style={{
                height: 24,
                padding: "0 7px",
                borderRadius: 99,
                border: `1px solid ${hexToRgba(theme.accent, 0.5)}`,
                background: hexToRgba(theme.accent, 0.14),
                color: theme.accent,
                fontSize: 10,
                fontFamily: theme.fontMono,
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                marginRight: 2,
                WebkitAppRegion: "no-drag",
              } as React.CSSProperties}
            >
              <span>v{updateAvailable.version}</span>
              <span>↗</span>
            </button>
          )}
          {onQuickJump && (
            <button
              type="button"
              onClick={onQuickJump}
              title={t("quickjump.buttonTooltip")}
              style={{
                height: 34,
                minWidth: 34,
                padding: "0 6px",
                background: "transparent",
                border: "1px solid transparent",
                borderRadius: 7,
                color: C.t1,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transition: "all 0.14s ease",
                WebkitAppRegion: "no-drag",
              } as React.CSSProperties}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = C.hover;
                e.currentTarget.style.color = theme.accent;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
                e.currentTarget.style.color = C.t1;
              }}
            >
              <Ic.Compass width={17} height={17} strokeWidth={1.9} />
            </button>
          )}
          <button
            type="button"
            onClick={onTogglePrivacyBlur}
            title={privacyBlur ? t("titlebar.privacy.show") : t("titlebar.privacy.hide")}
            style={{
              height: 34,
              minWidth: 34,
              padding: "0 6px",
              background: privacyBlur ? hexToRgba(theme.accent, 0.16) : "transparent",
              border: privacyBlur ? `1px solid ${hexToRgba(theme.accent, 0.55)}` : "1px solid transparent",
              borderRadius: 7,
              color: privacyBlur ? theme.accent : C.t1,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "all 0.14s ease",
              WebkitAppRegion: "no-drag",
            } as React.CSSProperties}
            onMouseEnter={(e) => {
              if (!privacyBlur) {
                e.currentTarget.style.background = C.hover;
                e.currentTarget.style.color = C.t1;
              }
            }}
            onMouseLeave={(e) => {
              if (!privacyBlur) {
                e.currentTarget.style.background = "transparent";
                e.currentTarget.style.color = C.t1;
              }
            }}
          >
            {privacyBlur ? (
              <Ic.EyeOff width={18} height={18} strokeWidth={2.05} />
            ) : (
              <Ic.Eye width={18} height={18} strokeWidth={theme.iconStroke} />
            )}
          </button>
          <button
            type="button"
            onClick={onTogglePause}
            title={paused ? t("titlebar.pause.resume") : t("titlebar.pause.suspend")}
            style={{
              height: 34,
              minWidth: 34,
              padding: paused ? "0 8px" : "0 6px",
              background: paused ? hexToRgba(C.amber, 0.16) : "transparent",
              border: paused ? `1px solid ${hexToRgba(C.amber, 0.55)}` : "1px solid transparent",
              borderRadius: 7,
              color: paused ? C.amber : C.t1,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              transition: "all 0.14s ease",
              WebkitAppRegion: "no-drag",
            } as React.CSSProperties}
            onMouseEnter={(e) => {
              if (!paused) {
                e.currentTarget.style.background = C.hover;
                e.currentTarget.style.color = C.t1;
              }
            }}
            onMouseLeave={(e) => {
              if (!paused) {
                e.currentTarget.style.background = "transparent";
                e.currentTarget.style.color = C.t1;
              }
            }}
          >
            {paused ? (
              <>
                <Ic.Pause width={15} height={15} strokeWidth={2.15} />
                <span style={{ fontSize: 10, fontFamily: theme.fontMono, fontWeight: 700, letterSpacing: "0.04em" }}>
                  {t("titlebar.pause.badge")}
                </span>
              </>
            ) : (
              <Ic.Pause width={18} height={18} strokeWidth={theme.iconStroke} />
            )}
          </button>
          <WinBtn onClick={onPin} active={pinned} title={t("titlebar.pin")}>
            <Ic.Pin width={17} height={17} strokeWidth={theme.iconStroke} />
          </WinBtn>
          <WinBtn onClick={onSettings} title={t("settings.title")}>
            <Ic.Settings width={17} height={17} strokeWidth={theme.iconStroke} />
          </WinBtn>
          <div style={{ width: 1, height: 18, background: C.border, margin: "0 4px" }} />
        </div>
        <WinBtn isWinCtrl onClick={() => win.minimize()} title={t("titlebar.minimize")}>
          <Ic.Min width={15} height={15} strokeWidth={2.2} />
        </WinBtn>
        <WinBtn isWinCtrl onClick={() => win.toggleMaximize()} title={t("titlebar.maximize")}>
          <Ic.Max width={13} height={13} strokeWidth={2.2} />
        </WinBtn>
        <WinBtn isWinCtrl danger onClick={() => win.close()} title={t("titlebar.close")}>
          <Ic.X width={15} height={15} strokeWidth={2.2} />
        </WinBtn>
      </div>
    </div>
  );
}

const popoverSectionTitleStyle: React.CSSProperties = {
  fontSize: 9.5,
  fontWeight: 700,
  letterSpacing: "0.08em",
  color: C.t3,
};

function FilterChip({
  active,
  accent,
  label,
  icon,
  mono,
  onClick,
}: {
  active: boolean;
  accent: string;
  label: string;
  icon?: React.ReactNode;
  mono?: boolean;
  onClick: () => void;
}) {
  const theme = useTheme();
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        height: 24,
        padding: "0 8px",
        borderRadius: 6,
        border: `1px solid ${active ? accent : C.borderDim}`,
        background: active ? hexToRgba(accent, 0.16) : C.surface2,
        color: active ? accent : C.t2,
        fontSize: mono ? 10.5 : 11,
        fontFamily: mono ? theme.fontMono : theme.fontUI,
        fontWeight: active ? 600 : 400,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        transition: "all 0.12s ease",
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
