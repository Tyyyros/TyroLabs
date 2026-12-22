import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import type { ClipboardSettings, Theme, ThemeId } from "../../types";
import { THEMES } from "../../themes";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import type { Lang, StringKey } from "../../lib/strings";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";
import { WinBtn } from "../layout/WinBtn";
import { Toggle } from "../ui/Toggle";
import { AutostartToggle } from "../settings/AutostartToggle";

interface Props {
  onClose: () => void;
  themeName: ThemeId;
  onThemeChange: (id: ThemeId) => void;
  ambientEffects: boolean;
  onAmbientEffectsChange: (enabled: boolean) => void;
  clipboardSettings: ClipboardSettings;
  onClipboardSettingsChange: (settings: ClipboardSettings) => void;
}

const HISTORY_PRESETS: Array<{ value: number; label?: string }> = [
  { value: 200, label: "200" },
  { value: 500, label: "500" },
  { value: 1000, label: "1 000" },
  { value: 2500, label: "2 500" },
  { value: 5000, label: "5 000" },
  { value: 10000, label: "10 000" },
  { value: 25000, label: "25 000" },
  { value: 0 }, // ∞ Unlimited
];

export function Settings({
  onClose,
  themeName,
  onThemeChange,
  ambientEffects,
  onAmbientEffectsChange,
  clipboardSettings,
  onClipboardSettingsChange,
}: Props) {
  const theme = useTheme();
  const { t, lang, setLang } = useI18n();
  const [anim, setAnim] = useState(false);
  const [appVersion, setAppVersion] = useState("...");
  const [clipboardDraft, setClipboardDraft] = useState(clipboardSettings);
  const clipboardDraftRef = useRef(clipboardSettings);

  useEffect(() => {
    requestAnimationFrame(() => setAnim(true));
    getVersion().then(setAppVersion).catch(() => setAppVersion(t("common.unknown")));
  }, [t]);

  useEffect(() => {
    clipboardDraftRef.current = clipboardSettings;
    setClipboardDraft(clipboardSettings);
  }, [clipboardSettings]);

  const updateClipboardSetting = (patch: Partial<ClipboardSettings>) => {
    const next = { ...clipboardDraftRef.current, ...patch };
    clipboardDraftRef.current = next;
    setClipboardDraft(next);
    onClipboardSettingsChange(next);
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: "absolute",
        inset: 0,
        background: "rgba(0,0,0,0.55)",
        backdropFilter: "blur(10px)",
        zIndex: 300,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(540px, 100%)",
          maxHeight: "calc(100vh - 48px)",
          background: C.surface3,
          color: C.t1,
          border: `1px solid ${C.border}`,
          borderRadius: 14,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          boxShadow: C.shadowElevated,
          opacity: anim ? 1 : 0,
          transform: anim ? "scale(1) translateY(0)" : "scale(0.96) translateY(6px)",
          transition: "all 0.18s cubic-bezier(.22,1,.36,1)",
        }}
      >
        <div
          style={{
            padding: "13px 18px",
            borderBottom: `1px solid ${C.border}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: C.surface1,
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: 14.5, fontWeight: 600 }}>{t("settings.title")}</span>
          <WinBtn onClick={onClose} title={t("common.close")}>
            <Ic.X width={16} height={16} strokeWidth={theme.iconStroke} />
          </WinBtn>
        </div>

        <div
          style={{
            padding: "16px 18px 20px",
            display: "flex",
            flexDirection: "column",
            gap: 0,
            overflowY: "auto",
            minHeight: 0,
          }}
        >
          {/* Theme picker */}
          <div style={{ marginBottom: 18 }}>
            <div style={sectionHeaderStyle}>
              <Ic.Palette width={13} height={13} strokeWidth={theme.iconStroke} />
              <span>{t("settings.themes.dark")}</span>
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(88px, 1fr))",
                gap: 8,
              }}
            >
              {Object.values(THEMES)
                .filter((th) => !th.light)
                .map((th) => (
                  <ThemeCard
                    key={th.id}
                    th={th}
                    desc={t(`theme.desc.${th.id}` as StringKey)}
                    active={themeName === th.id}
                    onClick={() => onThemeChange(th.id)}
                  />
                ))}
            </div>

            <div style={{ ...sectionHeaderStyle, marginTop: 16 }}>
              <Ic.Palette width={13} height={13} strokeWidth={theme.iconStroke} />
              <span>{t("settings.themes.light")}</span>
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(88px, 1fr))",
                gap: 8,
              }}
            >
              {Object.values(THEMES)
                .filter((th) => th.light)
                .map((th) => (
                  <ThemeCard
                    key={th.id}
                    th={th}
                    desc={t(`theme.desc.${th.id}` as StringKey)}
                    active={themeName === th.id}
                    onClick={() => onThemeChange(th.id)}
                  />
                ))}
            </div>
          </div>

          <div style={{ height: 1, background: C.border, marginBottom: 6 }} />

          {/* Ambient effects */}
          <Row label={t("settings.ambient.label")} description={t("settings.ambient.desc")}>
            <Toggle value={ambientEffects} onChange={onAmbientEffectsChange} />
          </Row>

          {/* Language */}
          <Row label={t("settings.language")} description={t("settings.language.desc")}>
            <LanguagePicker lang={lang} onChange={setLang} />
          </Row>

          {/* Auto capture */}
          <Row label={t("settings.capture.label")} description={t("settings.capture.desc")}>
            <Toggle
              value={clipboardDraft.capture_enabled}
              onChange={(value) => updateClipboardSetting({ capture_enabled: value })}
            />
          </Row>

          <AutostartToggle />

          {/* Max history — expanded presets + unlimited */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              padding: "12px 0",
              borderBottom: `1px solid ${C.borderDim}`,
            }}
          >
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span style={{ fontSize: 13 }}>{t("settings.history.label")}</span>
                <span style={{ fontSize: 11, color: C.t3, lineHeight: "15px" }}>
                  {t("settings.history.desc")}
                </span>
              </div>
              <span
                style={{
                  fontSize: 11.5,
                  color: theme.accent,
                  fontFamily: theme.fontMono,
                  fontWeight: 600,
                  flexShrink: 0,
                }}
              >
                {clipboardDraft.max_history === 0
                  ? `∞ ${t("settings.history.unlimited")}`
                  : clipboardDraft.max_history.toLocaleString(lang === "fr" ? "fr-FR" : "en-US")}
              </span>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {HISTORY_PRESETS.map((preset) => {
                const active = clipboardDraft.max_history === preset.value;
                const label =
                  preset.value === 0 ? `∞ ${t("settings.history.unlimited")}` : preset.label;
                return (
                  <button
                    key={preset.value}
                    onClick={() => updateClipboardSetting({ max_history: preset.value })}
                    style={{
                      padding: "5px 10px",
                      fontSize: 11,
                      fontFamily: theme.fontMono,
                      fontWeight: active ? 600 : 400,
                      borderRadius: 6,
                      border: `1px solid ${active ? theme.accent : C.border}`,
                      background: active ? hexToRgba(theme.accent, 0.16) : C.surface2,
                      color: active ? theme.accent : C.t2,
                      cursor: "pointer",
                      transition: "all 0.12s ease",
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ marginTop: 18 }}>
            <div style={{ fontSize: 11, color: C.t2, fontFamily: theme.fontMono }}>
              {t("settings.app.version", { version: appVersion })}
            </div>
            <div style={{ fontSize: 10.5, color: C.t3, fontFamily: theme.fontMono, marginTop: 4 }}>
              {t("settings.copyright")}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const sectionHeaderStyle: React.CSSProperties = {
  fontSize: 10.5,
  color: C.t2,
  letterSpacing: "0.08em",
  marginBottom: 10,
  display: "flex",
  alignItems: "center",
  gap: 7,
  fontWeight: 600,
};

function Row({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: description ? "flex-start" : "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 12,
        padding: "11px 0",
        borderBottom: `1px solid ${C.borderDim}`,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 160, flex: 1 }}>
        <span style={{ fontSize: 13 }}>{label}</span>
        {description && (
          <span style={{ fontSize: 11, color: C.t3, lineHeight: "15px" }}>{description}</span>
        )}
      </div>
      <div style={{ flexShrink: 0, paddingTop: description ? 1 : 0 }}>{children}</div>
    </div>
  );
}

function LanguagePicker({ lang, onChange }: { lang: Lang; onChange: (l: Lang) => void }) {
  const { t } = useI18n();
  const theme = useTheme();
  const Btn = ({ value, label }: { value: Lang; label: string }) => {
    const active = lang === value;
    return (
      <button
        onClick={() => onChange(value)}
        style={{
          padding: "5px 12px",
          fontSize: 12,
          fontFamily: theme.fontUI,
          fontWeight: active ? 600 : 400,
          background: active ? hexToRgba(theme.accent, 0.16) : C.surface2,
          border: `1px solid ${active ? theme.accent : C.border}`,
          borderRadius: 7,
          color: active ? theme.accent : C.t1,
          cursor: "pointer",
          transition: "all 0.12s",
        }}
      >
        {label}
      </button>
    );
  };
  return (
    <div style={{ display: "flex", gap: 6 }}>
      <Btn value="fr" label={t("settings.language.fr")} />
      <Btn value="en" label={t("settings.language.en")} />
    </div>
  );
}

interface ThemeCardProps {
  th: Theme;
  desc: string;
  active: boolean;
  onClick: () => void;
}

function ThemeCard({ th, desc, active, onClick }: ThemeCardProps) {
  const [hov, setHov] = useState(false);
  const cardText = th.t1 || "#F4F4F5";
  const cardTextDim = th.t2 || "#A1A1AA";
  const cardBorder = th.border || "rgba(255,255,255,0.12)";
  const miniCard = th.surface2 || (th.light ? "#FFFFFF" : "#151519");

  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        position: "relative",
        background: th.bg,
        border: `1.5px solid ${active ? th.accent : hov ? hexToRgba(th.accent, 0.55) : cardBorder}`,
        borderRadius: 10,
        padding: "8px 7px 9px",
        cursor: "pointer",
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        gap: 7,
        transition: "border-color 0.15s, transform 0.15s, box-shadow 0.15s",
        transform: hov ? "translateY(-1px)" : "none",
        boxShadow: active
          ? `0 0 0 2px ${hexToRgba(th.accent, 0.22)}`
          : "none",
      }}
    >
      {/* Miniature UI preview */}
      <div
        style={{
          height: 36,
          borderRadius: 6,
          overflow: "hidden",
          display: "flex",
          border: `1px solid ${cardBorder}`,
          background: th.bg,
          position: "relative",
        }}
      >
        <div
          style={{
            width: 14,
            background: th.sidebar,
            borderRight: `1px solid ${cardBorder}`,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 3,
          }}
        >
          <div style={{ width: 6, height: 2, borderRadius: 1, background: th.accent }} />
          <div style={{ width: 6, height: 2, borderRadius: 1, background: cardTextDim, opacity: 0.45 }} />
          <div style={{ width: 6, height: 2, borderRadius: 1, background: cardTextDim, opacity: 0.3 }} />
        </div>
        <div
          style={{
            flex: 1,
            padding: 4,
            display: "flex",
            flexDirection: "column",
            gap: 3,
            background: `radial-gradient(circle at 90% 10%, ${hexToRgba(th.accent, 0.22)}, transparent 65%)`,
          }}
        >
          <div
            style={{
              height: 11,
              borderRadius: 3,
              background: miniCard,
              border: `1px solid ${cardBorder}`,
              display: "flex",
              alignItems: "center",
              padding: "0 3px",
              gap: 3,
            }}
          >
            <div style={{ width: 4, height: 4, borderRadius: "50%", background: th.accent }} />
            <div style={{ flex: 1, height: 2, borderRadius: 1, background: cardText, opacity: 0.55 }} />
          </div>
          <div style={{ display: "flex", gap: 3, flex: 1 }}>
            <div style={{ flex: 1, borderRadius: 3, background: miniCard, opacity: 0.7 }} />
            <div style={{ width: 16, borderRadius: 3, background: hexToRgba(th.accent, 0.28) }} />
          </div>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 2, alignItems: "center" }}>
        <div
          style={{
            fontFamily: th.fontUI,
            fontSize: 10.5,
            fontWeight: 600,
            color: active ? th.accent : cardText,
            textAlign: "center",
            lineHeight: 1.2,
          }}
        >
          {th.name}
        </div>
        <div
          style={{
            fontFamily: th.fontMono,
            fontSize: 8,
            color: cardTextDim,
            textAlign: "center",
            lineHeight: 1.25,
            opacity: 0.9,
          }}
        >
          {desc}
        </div>
      </div>

      {active && (
        <div
          style={{
            position: "absolute",
            top: 4,
            right: 4,
            width: 15,
            height: 15,
            borderRadius: "50%",
            background: th.accent,
            color: "#fff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: "0 1px 4px rgba(0,0,0,0.35)",
          }}
        >
          <Ic.Check width={9} height={9} strokeWidth={3} />
        </div>
      )}
    </button>
  );
}
