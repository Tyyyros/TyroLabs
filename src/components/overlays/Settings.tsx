import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import type {
  BackupSummary,
  ClipboardSettings,
  PurgeResult,
  StorageStats,
  Theme,
  ThemeId,
  UpdateCheckResult,
} from "../../types";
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
  shortcutToggle: string;
  shortcutCapture: string;
  shortcutOcr: string;
  shortcutEmoji: string;
  instantPaste: boolean;
  onShortcutsChange: (patch: {
    shortcut_toggle?: string;
    shortcut_capture?: string;
    shortcut_ocr?: string;
    shortcut_emoji?: string;
    instant_paste?: boolean;
  }) => void;
  disabledTabs: string[];
  onDisabledTabsChange: (next: string[]) => void;
  privacyPeek: boolean;
  onPrivacyPeekChange: (enabled: boolean) => void;
  encryptAtRest: boolean;
  onEncryptAtRestChange: (enabled: boolean) => void;
  onUpdateFound?: (info: { version: string; url: string }) => void;
  fire: (msg: string) => void;
}

const OPTIONAL_MODULES: Array<{ id: string; labelKey: StringKey }> = [
  { id: "notes", labelKey: "nav.notes" },
  { id: "password", labelKey: "nav.password" },
  { id: "translation", labelKey: "nav.translation" },
  { id: "emoji", labelKey: "nav.emoji" },
  { id: "system", labelKey: "nav.system" },
  { id: "capture", labelKey: "nav.capture.normal" },
  { id: "ocr", labelKey: "nav.capture.ocr" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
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
  shortcutToggle,
  shortcutCapture,
  shortcutOcr,
  shortcutEmoji,
  instantPaste,
  onShortcutsChange,
  disabledTabs,
  onDisabledTabsChange,
  privacyPeek,
  onPrivacyPeekChange,
  encryptAtRest,
  onEncryptAtRestChange,
  onUpdateFound,
  fire,
}: Props) {
  const theme = useTheme();
  const { t, lang, setLang } = useI18n();
  const [anim, setAnim] = useState(false);
  const [appVersion, setAppVersion] = useState("...");
  const [clipboardDraft, setClipboardDraft] = useState(clipboardSettings);
  const clipboardDraftRef = useRef(clipboardSettings);
  const [backupBusy, setBackupBusy] = useState<"export" | "import" | null>(null);
  const [backupPassword, setBackupPassword] = useState("");
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [maintBusy, setMaintBusy] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateState, setUpdateState] = useState<UpdateCheckResult | null>(null);

  const loadStorageStats = () => {
    invoke<StorageStats>("get_storage_stats")
      .then(setStorageStats)
      .catch((e) => console.error("[get_storage_stats] failed:", e));
  };

  const handleExportZip = async () => {
    if (backupBusy) return;
    setBackupBusy("export");
    try {
      const pw = backupPassword.trim() || null;
      const summary = await invoke<BackupSummary | null>("export_backup_zip", { password: pw });
      if (!summary) return;
      fire(
        t("toast.backup.exported", {
          clips: summary.clips_count,
          notes: summary.notes_count,
          images: summary.images_count,
        }),
      );
    } catch (e) {
      const msg = String(e);
      if (msg.includes("BACKUP_PASSWORD_TOO_SHORT")) {
        fire(t("toast.backup.passwordShort"));
      } else {
        console.error("[export_backup_zip] failed:", e);
        fire(t("toast.backup.failed", { error: msg }));
      }
    } finally {
      setBackupBusy(null);
    }
  };

  const handleImportZip = async () => {
    if (backupBusy) return;
    setBackupBusy("import");
    try {
      const pw = backupPassword.trim() || null;
      const summary = await invoke<BackupSummary | null>("import_backup_zip", { password: pw });
      if (!summary) return;
      loadStorageStats();
      fire(
        t("toast.backup.imported", {
          clips: summary.clips_count,
          notes: summary.notes_count,
          images: summary.images_count,
        }),
      );
    } catch (e) {
      const msg = String(e);
      if (msg.includes("BACKUP_PASSWORD_REQUIRED")) {
        fire(t("toast.backup.passwordRequired"));
      } else if (msg.includes("BACKUP_WRONG_PASSWORD")) {
        fire(t("toast.backup.passwordWrong"));
      } else {
        console.error("[import_backup_zip] failed:", e);
        fire(t("toast.backup.failed", { error: msg }));
      }
    } finally {
      setBackupBusy(null);
    }
  };

  const handlePurgeImages = async (days: number) => {
    if (maintBusy) return;
    setMaintBusy(true);
    try {
      const res = await invoke<PurgeResult>("purge_old_images", { olderThanDays: days });
      loadStorageStats();
      fire(
        t("settings.storage.purged", {
          clips: res.removed_clips,
          freed: formatBytes(res.freed_bytes),
        }),
      );
    } catch (e) {
      console.error("[purge_old_images] failed:", e);
      fire(t("toast.delete.failed"));
    } finally {
      setMaintBusy(false);
    }
  };

  const handleCleanupOrphans = async () => {
    if (maintBusy) return;
    setMaintBusy(true);
    try {
      const res = await invoke<PurgeResult>("cleanup_orphan_media");
      loadStorageStats();
      fire(
        t("settings.storage.orphansCleaned", {
          files: res.removed_files,
          freed: formatBytes(res.freed_bytes),
        }),
      );
    } catch (e) {
      console.error("[cleanup_orphan_media] failed:", e);
      fire(t("toast.delete.failed"));
    } finally {
      setMaintBusy(false);
    }
  };

  const handleCheckUpdates = async () => {
    if (updateBusy) return;
    setUpdateBusy(true);
    try {
      const res = await invoke<UpdateCheckResult>("check_for_updates");
      setUpdateState(res);
      if (res.update_available) {
        onUpdateFound?.({ version: res.latest_version, url: res.release_url });
      }
    } catch {
      fire(t("update.check.failed"));
    } finally {
      setUpdateBusy(false);
    }
  };

  const toggleModule = (id: string) => {
    const isDisabled = disabledTabs.includes(id);
    const next = isDisabled
      ? disabledTabs.filter((x) => x !== id)
      : [...disabledTabs, id];
    onDisabledTabsChange(next);
  };

  useEffect(() => {
    requestAnimationFrame(() => setAnim(true));
    getVersion().then(setAppVersion).catch(() => setAppVersion(t("common.unknown")));
    loadStorageStats();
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

          {/* Source app tracking */}
          <Row label={t("settings.trackSource.label")} description={t("settings.trackSource.desc")}>
            <Toggle
              value={clipboardDraft.track_source_app}
              onChange={(value) => updateClipboardSetting({ track_source_app: value })}
            />
          </Row>

          {/* Privacy Peek on hover */}
          <Row label={t("settings.privacyPeek.label")} description={t("settings.privacyPeek.desc")}>
            <Toggle value={privacyPeek} onChange={onPrivacyPeekChange} />
          </Row>

          {/* Local DPAPI Encryption at rest */}
          <Row label={t("settings.encryptAtRest.label")} description={t("settings.encryptAtRest.desc")}>
            <Toggle value={encryptAtRest} onChange={onEncryptAtRestChange} />
          </Row>

          <AutostartToggle />

          {/* Modularité de la barre latérale (4.1) */}
          <div style={{ padding: "14px 0", borderBottom: `1px solid ${C.borderDim}` }}>
            <div style={sectionHeaderStyle}>
              <Ic.Layers width={13} height={13} strokeWidth={theme.iconStroke} />
              <span>{t("settings.section.modules")}</span>
            </div>
            <div style={{ fontSize: 11, color: C.t3, lineHeight: "15px", marginBottom: 10 }}>
              {t("settings.modules.desc")}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {OPTIONAL_MODULES.map((mod) => {
                const enabled = !disabledTabs.includes(mod.id);
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => toggleModule(mod.id)}
                    style={{
                      padding: "5px 10px",
                      fontSize: 11.5,
                      fontWeight: enabled ? 600 : 400,
                      borderRadius: 6,
                      border: `1px solid ${enabled ? theme.accent : C.border}`,
                      background: enabled ? hexToRgba(theme.accent, 0.14) : C.surface2,
                      color: enabled ? theme.accent : C.t3,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      transition: "all 0.12s ease",
                    }}
                  >
                    {enabled && <Ic.Check width={11} height={11} strokeWidth={2.5} />}
                    <span>{t(mod.labelKey)}</span>
                  </button>
                );
              })}
            </div>
          </div>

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

          {/* Global Shortcuts & Instant Paste */}
          <div style={{ padding: "14px 0 6px", borderBottom: `1px solid ${C.borderDim}` }}>
            <div style={sectionHeaderStyle}>
              <Ic.Keyboard width={13} height={13} strokeWidth={theme.iconStroke} />
              <span>{t("settings.section.shortcuts")}</span>
            </div>

            <Row
              label={t("settings.instantPaste.label")}
              description={t("settings.instantPaste.desc")}
            >
              <Toggle
                value={instantPaste}
                onChange={(v) => onShortcutsChange({ instant_paste: v })}
              />
            </Row>

            <ShortcutRow
              label={t("settings.shortcut.toggle")}
              value={shortcutToggle}
              defaultValue="Alt+V"
              onChange={(v) => onShortcutsChange({ shortcut_toggle: v })}
            />
            <ShortcutRow
              label={t("settings.shortcut.capture")}
              value={shortcutCapture}
              defaultValue="Alt+C"
              onChange={(v) => onShortcutsChange({ shortcut_capture: v })}
            />
            <ShortcutRow
              label={t("settings.shortcut.ocr")}
              value={shortcutOcr}
              defaultValue="Alt+Shift+C"
              onChange={(v) => onShortcutsChange({ shortcut_ocr: v })}
            />
            <ShortcutRow
              label={t("settings.shortcut.emoji")}
              value={shortcutEmoji}
              defaultValue="Alt+."
              onChange={(v) => onShortcutsChange({ shortcut_emoji: v })}
            />
          </div>

          {/* Stockage disque & Purge médias (4.3) */}
          <div style={{ padding: "14px 0", borderBottom: `1px solid ${C.borderDim}` }}>
            <div style={sectionHeaderStyle}>
              <Ic.HardDrive width={13} height={13} strokeWidth={theme.iconStroke} />
              <span>{t("settings.section.storage")}</span>
            </div>
            {storageStats ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
                    gap: 6,
                  }}
                >
                  <div style={statBoxStyle}>
                    <span style={{ fontSize: 10, color: C.t3 }}>{t("settings.storage.total")}</span>
                    <span style={{ fontSize: 13, fontFamily: theme.fontMono, fontWeight: 700, color: theme.accent }}>
                      {formatBytes(storageStats.total_bytes)}
                    </span>
                  </div>
                  <div style={statBoxStyle}>
                    <span style={{ fontSize: 10, color: C.t3 }}>
                      Images ({storageStats.images_count})
                    </span>
                    <span style={{ fontSize: 12, fontFamily: theme.fontMono, fontWeight: 600, color: C.t1 }}>
                      {formatBytes(storageStats.images_bytes + storageStats.thumbs_bytes)}
                    </span>
                  </div>
                  <div style={statBoxStyle}>
                    <span style={{ fontSize: 10, color: C.t3 }}>
                      Notes ({storageStats.notes_assets_count})
                    </span>
                    <span style={{ fontSize: 12, fontFamily: theme.fontMono, fontWeight: 600, color: C.t1 }}>
                      {formatBytes(storageStats.notes_store_bytes + storageStats.notes_assets_bytes)}
                    </span>
                  </div>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  <button
                    type="button"
                    disabled={maintBusy}
                    onClick={() => handlePurgeImages(30)}
                    style={maintBtnStyle}
                  >
                    {t("settings.storage.purge30")}
                  </button>
                  <button
                    type="button"
                    disabled={maintBusy}
                    onClick={() => handlePurgeImages(90)}
                    style={maintBtnStyle}
                  >
                    {t("settings.storage.purge90")}
                  </button>
                  <button
                    type="button"
                    disabled={maintBusy}
                    onClick={handleCleanupOrphans}
                    style={maintBtnStyle}
                  >
                    {t("settings.storage.cleanOrphans")}
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 11, color: C.t3 }}>…</div>
            )}
          </div>

          {/* Full ZIP Backup & Migration (with optional AES-256-GCM password) */}
          <div style={{ padding: "14px 0", borderBottom: `1px solid ${C.borderDim}` }}>
            <div style={sectionHeaderStyle}>
              <Ic.Download width={13} height={13} strokeWidth={theme.iconStroke} />
              <span>{t("settings.section.backup")}</span>
            </div>
            <div style={{ fontSize: 11, color: C.t3, lineHeight: "16px", marginBottom: 10 }}>
              {t("settings.backup.desc")}
            </div>
            <div style={{ marginBottom: 10 }}>
              <input
                type="password"
                value={backupPassword}
                onChange={(e) => setBackupPassword(e.target.value)}
                placeholder={t("settings.backup.passwordPlaceholder")}
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  height: 30,
                  padding: "0 10px",
                  borderRadius: 7,
                  border: `1px solid ${C.border}`,
                  background: C.surface2,
                  color: C.t1,
                  fontSize: 11.5,
                  fontFamily: theme.fontUI,
                  outline: "none",
                }}
              />
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                disabled={backupBusy !== null}
                onClick={handleExportZip}
                style={{
                  height: 32,
                  padding: "0 12px",
                  borderRadius: 7,
                  border: `1px solid ${theme.accent}`,
                  background: hexToRgba(theme.accent, 0.14),
                  color: theme.accent,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: backupBusy ? "wait" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                }}
              >
                <Ic.Download width={14} height={14} strokeWidth={2} />
                <span>
                  {backupBusy === "export"
                    ? t("settings.backup.exporting")
                    : t("settings.backup.export")}
                </span>
              </button>
              <button
                type="button"
                disabled={backupBusy !== null}
                onClick={handleImportZip}
                style={{
                  height: 32,
                  padding: "0 12px",
                  borderRadius: 7,
                  border: `1px solid ${C.border}`,
                  background: C.surface2,
                  color: C.t1,
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: backupBusy ? "wait" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                }}
              >
                <Ic.Upload width={14} height={14} strokeWidth={2} />
                <span>
                  {backupBusy === "import"
                    ? t("settings.backup.importing")
                    : t("settings.backup.import")}
                </span>
              </button>
            </div>
          </div>

          <div style={{ marginTop: 16, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <div>
              <div style={{ fontSize: 11, color: C.t2, fontFamily: theme.fontMono }}>
                {t("settings.app.version", { version: appVersion })}
              </div>
              <div style={{ fontSize: 10.5, color: C.t3, fontFamily: theme.fontMono, marginTop: 4 }}>
                {t("settings.copyright")}
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {updateState?.update_available ? (
                <button
                  type="button"
                  onClick={() => invoke("open_file_or_url", { path: updateState.release_url }).catch(console.error)}
                  style={{
                    height: 28,
                    padding: "0 10px",
                    borderRadius: 7,
                    border: `1px solid ${theme.accent}`,
                    background: hexToRgba(theme.accent, 0.16),
                    color: theme.accent,
                    fontSize: 11.5,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {t("update.download", { version: updateState.latest_version })}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={updateBusy}
                  onClick={handleCheckUpdates}
                  style={maintBtnStyle}
                >
                  {updateBusy
                    ? t("update.checking")
                    : updateState
                      ? t("update.upToDate")
                      : t("update.check")}
                </button>
              )}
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

const statBoxStyle: React.CSSProperties = {
  padding: "7px 9px",
  borderRadius: 7,
  background: C.surface2,
  border: `1px solid ${C.borderDim}`,
  display: "flex",
  flexDirection: "column",
  gap: 2,
};

const maintBtnStyle: React.CSSProperties = {
  height: 28,
  padding: "0 10px",
  borderRadius: 7,
  border: `1px solid ${C.border}`,
  background: C.surface2,
  color: C.t1,
  fontSize: 11.5,
  fontWeight: 500,
  cursor: "pointer",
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

function LanguageBtn({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  const theme = useTheme();
  return (
    <button
      onClick={onClick}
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
}

function LanguagePicker({ lang, onChange }: { lang: Lang; onChange: (l: Lang) => void }) {
  const { t } = useI18n();
  return (
    <div style={{ display: "flex", gap: 6 }}>
      <LanguageBtn active={lang === "fr"} label={t("settings.language.fr")} onClick={() => onChange("fr")} />
      <LanguageBtn active={lang === "en"} label={t("settings.language.en")} onClick={() => onChange("en")} />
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

function formatShortcutFromEvent(e: React.KeyboardEvent): string | null {
  const key = e.key;
  if (key === "Control" || key === "Alt" || key === "Shift" || key === "Meta") {
    return null;
  }

  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Super");

  let mainKey = key;
  if (mainKey === " ") mainKey = "Space";
  else if (mainKey.length === 1) mainKey = mainKey.toUpperCase();
  else if (/^F\d{1,2}$/i.test(mainKey)) mainKey = mainKey.toUpperCase();
  else if (mainKey === "Escape") return null;

  // Autoriser F1-F12 sans modificateur, sinon exiger au moins un modificateur.
  if (mods.length === 0 && !/^F\d{1,2}$/.test(mainKey)) {
    return null;
  }

  return [...mods, mainKey].join("+");
}

function ShortcutRow({
  label,
  value,
  defaultValue,
  onChange,
}: {
  label: string;
  value: string;
  defaultValue: string;
  onChange: (next: string) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const [recording, setRecording] = useState(false);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        padding: "8px 0",
        borderBottom: `1px solid ${C.borderDim}`,
      }}
    >
      <span style={{ fontSize: 12.5, color: C.t1 }}>{label}</span>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <button
          type="button"
          onClick={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={(e) => {
            if (!recording) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Escape") {
              setRecording(false);
              return;
            }
            const combo = formatShortcutFromEvent(e);
            if (combo) {
              onChange(combo);
              setRecording(false);
            }
          }}
          style={{
            minWidth: 112,
            height: 28,
            padding: "0 10px",
            borderRadius: 6,
            border: `1px solid ${recording ? theme.accent : C.border}`,
            background: recording ? hexToRgba(theme.accent, 0.16) : C.surface2,
            color: recording ? theme.accent : C.t1,
            fontSize: 11.5,
            fontFamily: theme.fontMono,
            fontWeight: 600,
            cursor: "pointer",
            boxShadow: recording ? `0 0 0 2px ${hexToRgba(theme.accent, 0.2)}` : "none",
          }}
        >
          {recording ? t("settings.shortcut.recording") : value || "—"}
        </button>
        {value !== defaultValue && (
          <button
            type="button"
            title={t("settings.shortcut.reset")}
            onClick={() => onChange(defaultValue)}
            style={{
              width: 24,
              height: 24,
              borderRadius: 5,
              border: `1px solid ${C.border}`,
              background: "transparent",
              color: C.t3,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
            }}
          >
            <Ic.RefreshCw width={11} height={11} strokeWidth={2} />
          </button>
        )}
      </div>
    </div>
  );
}
