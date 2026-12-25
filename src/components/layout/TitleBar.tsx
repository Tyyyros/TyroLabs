import { useEffect, useRef, useState, type RefObject } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";
import { WinBtn } from "./WinBtn";
import { AnimatedLogo } from "./AnimatedLogo";

const win = getCurrentWindow();

interface Props {
  privacyBlur: boolean;
  onTogglePrivacyBlur: () => void;
  paused: boolean;
  onTogglePause: () => void;
  pinned: boolean;
  onPin: () => void;
  search: string;
  onSearch: (v: string) => void;
  onSettings: () => void;
  updateAvailable?: { version: string; url: string } | null;
  onOpenUpdate?: () => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
}

export function TitleBar({
  privacyBlur,
  onTogglePrivacyBlur,
  paused,
  onTogglePause,
  pinned,
  onPin,
  search,
  onSearch,
  onSettings,
  updateAvailable,
  onOpenUpdate,
  searchInputRef,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const [searchFocused, setSearchFocused] = useState(false);
  const localRef = useRef<HTMLInputElement | null>(null);
  const inputRef = searchInputRef ?? localRef;

  useEffect(() => {
    win.setAlwaysOnTop(pinned).catch((e) =>
      console.error("[Pin] setAlwaysOnTop FAILED:", e),
    );
  }, [pinned]);

  const onTitlebarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!searchFocused) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-search-container]")) return;
    if (target.closest("[data-window-controls]")) return;
    inputRef.current?.blur();
  };

  const restingBorder = hexToRgba(theme.accent, theme.light ? 0.3 : 0.28);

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

      {/* Search Container — responsive across all widths down to 480px */}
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
          data-search-container
          style={{
            width: searchFocused || search ? "min(320px, 100%)" : "min(190px, 100%)",
            transition: "width 0.22s cubic-bezier(.22,1,.36,1), border-color 0.15s, box-shadow 0.15s",
            maxWidth: "100%",
            display: "flex",
            alignItems: "center",
            gap: 8,
            background: C.surface2,
            border: `1px solid ${searchFocused ? theme.accent : restingBorder}`,
            boxShadow: searchFocused ? `0 0 0 2px ${hexToRgba(theme.accent, 0.16)}` : "none",
            borderRadius: 8,
            padding: "5px 10px",
            overflow: "hidden",
            position: "relative",
            pointerEvents: "auto",
          }}
        >
          <Ic.Search
            width={13}
            height={13}
            style={{
              color: searchFocused ? theme.accent : C.t3,
              flexShrink: 0,
              transition: "color 0.15s",
            }}
          />
          <input
            ref={inputRef}
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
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
              paddingRight: search ? 18 : 0,
            }}
          />
          {search && (
            <button
              onClick={() => onSearch("")}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                color: C.t3,
                padding: 2,
                lineHeight: 1,
                display: "flex",
                position: "absolute",
                right: 7,
              }}
            >
              <Ic.X width={14} height={14} />
            </button>
          )}
        </div>
      </div>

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
          <button
            type="button"
            onClick={onTogglePrivacyBlur}
            title={privacyBlur ? t("titlebar.privacy.show") : t("titlebar.privacy.hide")}
            style={{
              height: 30,
              minWidth: 30,
              padding: "0 6px",
              background: privacyBlur ? hexToRgba(theme.accent, 0.16) : "transparent",
              border: privacyBlur ? `1px solid ${hexToRgba(theme.accent, 0.55)}` : "1px solid transparent",
              borderRadius: 7,
              color: privacyBlur ? theme.accent : C.t2,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "all 0.14s ease",
              WebkitAppRegion: "no-drag",
            } as React.CSSProperties}
            onMouseEnter={(e) => {
              if (!privacyBlur) {
                e.currentTarget.style.background = C.rowHov;
                e.currentTarget.style.color = C.t1;
              }
            }}
            onMouseLeave={(e) => {
              if (!privacyBlur) {
                e.currentTarget.style.background = "transparent";
                e.currentTarget.style.color = C.t2;
              }
            }}
          >
            {privacyBlur ? (
              <Ic.EyeOff width={16} height={16} strokeWidth={2.1} />
            ) : (
              <Ic.Eye width={16} height={16} strokeWidth={theme.iconStroke} />
            )}
          </button>
          <button
            type="button"
            onClick={onTogglePause}
            title={paused ? t("titlebar.pause.resume") : t("titlebar.pause.suspend")}
            style={{
              height: 30,
              minWidth: 30,
              padding: paused ? "0 8px" : "0 6px",
              background: paused ? hexToRgba(C.amber, 0.16) : "transparent",
              border: paused ? `1px solid ${hexToRgba(C.amber, 0.55)}` : "1px solid transparent",
              borderRadius: 7,
              color: paused ? C.amber : C.t2,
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
                e.currentTarget.style.background = C.rowHov;
                e.currentTarget.style.color = C.t1;
              }
            }}
            onMouseLeave={(e) => {
              if (!paused) {
                e.currentTarget.style.background = "transparent";
                e.currentTarget.style.color = C.t2;
              }
            }}
          >
            {paused ? (
              <>
                <Ic.Pause width={14} height={14} strokeWidth={2.2} />
                <span style={{ fontSize: 10, fontFamily: theme.fontMono, fontWeight: 700, letterSpacing: "0.04em" }}>
                  {t("titlebar.pause.badge")}
                </span>
              </>
            ) : (
              <Ic.Pause width={16} height={16} strokeWidth={theme.iconStroke} />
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
