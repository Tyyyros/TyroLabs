import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { disable, enable, isEnabled } from "@tauri-apps/plugin-autostart";
import { useI18n } from "../lib/i18n";

export interface UseAutostartResult {
  available: boolean;
  availabilityMessage: string | null;
  enabled: boolean;
  loading: boolean;
  saving: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  setEnabled: (next: boolean) => Promise<void>;
}

export function useAutostart(): UseAutostartResult {
  const { t } = useI18n();
  const [available, setAvailable] = useState(false);
  const [availabilityMessage, setAvailabilityMessage] = useState<string | null>(null);
  const [enabled, setLocalEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const formatAutostartError = useCallback(
    (err: unknown, action: "read" | "write"): string => {
      const raw = err instanceof Error ? err.message : String(err);
      const lower = raw.toLowerCase();
      const prefix = action === "read" ? t("autostart.error.read") : t("autostart.error.write");

      if (
        lower.includes("access") ||
        lower.includes("denied") ||
        lower.includes("permission") ||
        lower.includes("registry") ||
        lower.includes("registre")
      ) {
        return `${prefix} ${t("autostart.error.registry")}`;
      }

      return `${prefix} ${t("autostart.error.detail", { detail: raw })}`;
    },
    [t],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const productionBuild = await invoke<boolean>("is_production_build");
      if (!productionBuild) {
        setAvailable(false);
        setAvailabilityMessage(t("autostart.unavailable"));
        setLocalEnabled(false);
        return;
      }

      setAvailable(true);
      setAvailabilityMessage(null);
      setLocalEnabled(await isEnabled());
    } catch (err) {
      setAvailable(false);
      setAvailabilityMessage(t("autostart.unavailable"));
      setError(formatAutostartError(err, "read"));
    } finally {
      setLoading(false);
    }
  }, [formatAutostartError, t]);

  const setEnabled = useCallback(
    async (next: boolean) => {
      if (!available) {
        setError(t("autostart.unavailable"));
        return;
      }

      setSaving(true);
      setError(null);

      try {
        const current = await isEnabled();
        if (current !== next) {
          if (next) {
            await enable();
          } else {
            await disable();
          }
        }

        const actual = await isEnabled();
        setLocalEnabled(actual);
        await invoke("set_app_settings", {
          settings: { autostart_enabled: actual },
        }).catch((e) => console.error("[set_app_settings] autostart_enabled failed:", e));
      } catch (err) {
        setError(formatAutostartError(err, "write"));
      } finally {
        setSaving(false);
      }
    },
    [available, formatAutostartError, t],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    available,
    availabilityMessage,
    enabled,
    loading,
    saving,
    error,
    refresh,
    setEnabled,
  };
}
