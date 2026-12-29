import type { UiMode } from "../types";

/**
 * Modules visibles en Mode Compact (les essentiels du quotidien).
 * Le Mode Avancé est strictement additif : il conserve tout le Mode Compact
 * et fait apparaître les modules et options techniques supplémentaires.
 */
export const COMPACT_SIDEBAR_ITEMS = [
  "text",
  "images",
  "links",
  "notes",
  "password",
  "translation",
  "emoji",
  "capture",
  "ocr",
  "system",
] as const;

/** Modules de la barre latérale visibles uniquement en Mode Avancé. */
export const ADVANCED_ONLY_SIDEBAR_ITEMS = [
  "snippets",
  "graph",
  "devutils",
] as const;

const ADVANCED_ONLY_SET = new Set<string>(ADVANCED_ONLY_SIDEBAR_ITEMS);

export function isAdvancedOnlyTab(id: string): boolean {
  return ADVANCED_ONLY_SET.has(id);
}

/**
 * Calcule la liste effective des onglets masqués sans jamais écraser les
 * préférences personnalisées (`userDisabledTabs`) de l'utilisateur.
 */
export function computeEffectiveDisabledTabs(
  uiMode: UiMode,
  userDisabledTabs: string[],
): string[] {
  if (uiMode === "advanced") return userDisabledTabs;
  const set = new Set<string>(userDisabledTabs);
  for (const id of ADVANCED_ONLY_SIDEBAR_ITEMS) {
    set.add(id);
  }
  return Array.from(set);
}
