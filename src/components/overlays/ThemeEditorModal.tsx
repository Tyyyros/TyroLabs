import { useState } from "react";
import type { CustomTheme } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { copyTextSilently } from "../../lib/clipboard-store";
import { Ic } from "../icons";

interface Props {
  initial?: CustomTheme | null;
  onSave: (theme: CustomTheme) => void;
  onClose: () => void;
  fire: (msg: string) => void;
}

const VALID_HEX = /^#[0-9a-fA-F]{6}$/;

export function ThemeEditorModal({ initial, onSave, onClose, fire }: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? "Mon thème");
  const [light, setLight] = useState(initial?.light ?? false);
  const [accent, setAccent] = useState(initial?.accent ?? "#3B82F6");
  const [bg, setBg] = useState(initial?.bg ?? "#0A0B0F");
  const [sidebar, setSidebar] = useState(initial?.sidebar ?? "#0F1117");
  const [surface2, setSurface2] = useState(initial?.surface2 ?? "#151822");
  const [surface3, setSurface3] = useState(initial?.surface3 ?? "#1B1F2B");
  const [importJson, setImportJson] = useState("");
  const [showImport, setShowImport] = useState(false);

  const buildDraft = (): CustomTheme => ({
    id: initial?.id ?? `custom_${Date.now().toString(36)}`,
    name: name.trim().slice(0, 40) || "Mon thème",
    light,
    accent: VALID_HEX.test(accent) ? accent : "#3B82F6",
    bg: VALID_HEX.test(bg) ? bg : "#0A0B0F",
    sidebar: VALID_HEX.test(sidebar) ? sidebar : "#0F1117",
    surface2: VALID_HEX.test(surface2) ? surface2 : "#151822",
    surface3: VALID_HEX.test(surface3) ? surface3 : "#1B1F2B",
  });

  const handleApplyLightBase = (isLight: boolean) => {
    setLight(isLight);
    if (isLight) {
      setBg("#F5F7FB");
      setSidebar("#EAEFF7");
      setSurface2("#FFFFFF");
      setSurface3("#FFFFFF");
    } else {
      setBg("#0A0B0F");
      setSidebar("#0F1117");
      setSurface2("#151822");
      setSurface3("#1B1F2B");
    }
  };

  const handleExport = () => {
    const json = JSON.stringify(buildDraft(), null, 2);
    copyTextSilently(json)
      .then(() => fire(t("themes.custom.exported")))
      .catch(() => fire(t("toast.copy.failed")));
  };

  const handleImport = () => {
    try {
      const parsed = JSON.parse(importJson) as Partial<CustomTheme>;
      if (parsed.name) setName(String(parsed.name).slice(0, 40));
      if (typeof parsed.light === "boolean") setLight(parsed.light);
      if (parsed.accent && VALID_HEX.test(parsed.accent)) setAccent(parsed.accent);
      if (parsed.bg && VALID_HEX.test(parsed.bg)) setBg(parsed.bg);
      if (parsed.sidebar && VALID_HEX.test(parsed.sidebar)) setSidebar(parsed.sidebar);
      if (parsed.surface2 && VALID_HEX.test(parsed.surface2)) setSurface2(parsed.surface2);
      if (parsed.surface3 && VALID_HEX.test(parsed.surface3)) setSurface3(parsed.surface3);
      setShowImport(false);
      setImportJson("");
      fire(t("themes.custom.imported"));
    } catch {
      fire(t("themes.custom.importErr"));
    }
  };

  const previewText = light ? "#0F172A" : "#F4F5F8";
  const previewSub = light ? "#475569" : "#A0A6B8";
  const previewBorder = light ? "rgba(15,23,42,0.12)" : "rgba(255,255,255,0.12)";

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 560,
        background: "rgba(0,0,0,0.6)",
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
          width: "min(440px, 100%)",
          background: C.surface3,
          border: `1px solid ${C.border}`,
          borderRadius: 14,
          overflow: "hidden",
          boxShadow: C.shadowElevated,
          display: "flex",
          flexDirection: "column",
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
          <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 600, color: C.t1 }}>
            <Ic.Palette width={15} height={15} style={{ color: theme.accent }} />
            {t("themes.custom.editorTitle")}
          </span>
          <button
            type="button"
            onClick={onClose}
            style={{ background: "transparent", border: "none", color: C.t2, cursor: "pointer", padding: 4, display: "flex" }}
          >
            <Ic.X width={15} height={15} />
          </button>
        </div>

        <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 11 }}>
          {/* Mini aperçu en direct */}
          <div
            style={{
              height: 68,
              borderRadius: 10,
              overflow: "hidden",
              display: "flex",
              border: `1px solid ${previewBorder}`,
              background: bg,
            }}
          >
            <div style={{ width: 32, background: sidebar, borderRight: `1px solid ${previewBorder}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 6 }}>
              <span style={{ width: 12, height: 4, borderRadius: 2, background: accent }} />
              <span style={{ width: 12, height: 3, borderRadius: 2, background: previewSub, opacity: 0.45 }} />
              <span style={{ width: 12, height: 3, borderRadius: 2, background: previewSub, opacity: 0.3 }} />
            </div>
            <div style={{ flex: 1, padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: previewText }}>{name || "Mon thème"}</span>
                <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 99, background: hexToRgba(accent, 0.2), color: accent, fontWeight: 600 }}>
                  TyroLabs
                </span>
              </div>
              <div style={{ flex: 1, borderRadius: 6, background: surface2, border: `1px solid ${previewBorder}`, padding: "4px 8px", fontSize: 10.5, color: previewSub, display: "flex", alignItems: "center" }}>
                Aperçu carte et couleurs en direct
              </div>
            </div>
          </div>

          {/* Nom + Base Clair/Sombre */}
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("themes.custom.name")}
              style={{
                flex: 1,
                height: 30,
                padding: "0 10px",
                borderRadius: 7,
                border: `1px solid ${C.border}`,
                background: C.surface2,
                color: C.t1,
                fontSize: 12,
                outline: "none",
              }}
            />
            <button
              type="button"
              onClick={() => handleApplyLightBase(false)}
              style={modePill(!light, theme.accent)}
            >
              {t("themes.custom.dark")}
            </button>
            <button
              type="button"
              onClick={() => handleApplyLightBase(true)}
              style={modePill(light, theme.accent)}
            >
              {t("themes.custom.light")}
            </button>
          </div>

          {/* Sélecteurs de couleurs */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <ColorField label={t("themes.custom.accent")} value={accent} onChange={setAccent} />
            <ColorField label={t("themes.custom.bg")} value={bg} onChange={setBg} />
            <ColorField label={t("themes.custom.sidebar")} value={sidebar} onChange={setSidebar} />
            <ColorField label={t("themes.custom.cards")} value={surface2} onChange={setSurface2} />
            <ColorField label={t("themes.custom.menus")} value={surface3} onChange={setSurface3} />
          </div>

          {/* Import / Export JSON */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" onClick={handleExport} style={subBtn}>
              {t("themes.custom.export")}
            </button>
            <button type="button" onClick={() => setShowImport((v) => !v)} style={subBtn}>
              {t("themes.custom.import")}
            </button>
          </div>

          {showImport && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <textarea
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
                rows={3}
                placeholder='{"name":"Océan","accent":"#0EA5E9",...}'
                style={{
                  width: "100%",
                  padding: 8,
                  borderRadius: 7,
                  border: `1px solid ${C.border}`,
                  background: C.surface2,
                  color: C.t1,
                  fontSize: 11,
                  fontFamily: theme.fontMono,
                  boxSizing: "border-box",
                }}
              />
              <button type="button" onClick={handleImport} style={{ ...subBtn, color: theme.accent, borderColor: theme.accent }}>
                {t("themes.custom.applyImport")}
              </button>
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 2 }}>
            <button type="button" onClick={onClose} style={subBtn}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={() => onSave(buildDraft())}
              style={{
                height: 30,
                padding: "0 14px",
                borderRadius: 7,
                border: "none",
                background: theme.accent,
                color: "#fff",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {t("common.save")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const theme = useTheme();
  return (
    <label
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        padding: "5px 8px",
        borderRadius: 7,
        background: C.surface2,
        border: `1px solid ${C.borderDim}`,
        fontSize: 11,
        color: C.t2,
      }}
    >
      <span>{label}</span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
        <span style={{ fontFamily: theme.fontMono, fontSize: 10, color: C.t3 }}>{value}</span>
        <input
          type="color"
          value={VALID_HEX.test(value) ? value : "#3B82F6"}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          style={{ width: 22, height: 22, border: "none", background: "transparent", cursor: "pointer", padding: 0 }}
        />
      </span>
    </label>
  );
}

const modePill = (active: boolean, accent: string): React.CSSProperties => ({
  height: 30,
  padding: "0 9px",
  borderRadius: 7,
  border: `1px solid ${active ? accent : C.border}`,
  background: active ? hexToRgba(accent, 0.16) : C.surface2,
  color: active ? accent : C.t2,
  fontSize: 11,
  fontWeight: 600,
  cursor: "pointer",
});

const subBtn: React.CSSProperties = {
  height: 28,
  padding: "0 10px",
  borderRadius: 7,
  border: `1px solid ${C.border}`,
  background: C.surface2,
  color: C.t2,
  fontSize: 11.5,
  cursor: "pointer",
};
