import { useEffect } from "react";

function isEditableTarget(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if ((el as HTMLElement).isContentEditable) return true;
  return false;
}

export function useClipboardShortcuts({
  selectedCount,
  disabled,
  onDelete,
  onCopy,
  onSelectAll,
  onFocusSearch,
  onDailyNote,
  onQuickJump,
  onArrowNavigate,
  onEnterActivate,
}: {
  selectedCount: number;
  disabled?: boolean;
  onDelete: () => void;
  onCopy: () => void;
  onSelectAll?: () => void;
  onFocusSearch?: () => void;
  onDailyNote?: () => void;
  onQuickJump?: () => void;
  onArrowNavigate?: (direction: "up" | "down") => void;
  onEnterActivate?: () => void;
}) {
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;

      // Raccourcis globaux internes (actifs même dans un champ ou TipTap, hors modal bloquant).
      const lowerKey = event.key.toLowerCase();
      if (!disabled && mod && (lowerKey === "f" || lowerKey === "k") && onFocusSearch) {
        event.preventDefault();
        onFocusSearch();
        return;
      }

      if (!disabled && mod && !event.shiftKey && !event.altKey && lowerKey === "j" && onDailyNote) {
        event.preventDefault();
        onDailyNote();
        return;
      }

      if (
        !disabled &&
        mod &&
        !event.shiftKey &&
        !event.altKey &&
        (lowerKey === "p" || lowerKey === "o") &&
        onQuickJump
      ) {
        event.preventDefault();
        onQuickJump();
        return;
      }

      if (disabled || isEditableTarget(document.activeElement)) return;

      if (event.key === "Delete" && selectedCount > 0) {
        event.preventDefault();
        onDelete();
        return;
      }

      if (mod && event.key.toLowerCase() === "c" && selectedCount >= 1) {
        // Ne pas écraser une sélection texte native dans le navigateur.
        const nativeSelection = window.getSelection()?.toString();
        if (nativeSelection) return;
        event.preventDefault();
        onCopy();
        return;
      }

      if (mod && event.key.toLowerCase() === "a" && onSelectAll) {
        event.preventDefault();
        onSelectAll();
        return;
      }

      if (event.key === "ArrowDown" && onArrowNavigate) {
        event.preventDefault();
        onArrowNavigate("down");
        return;
      }

      if (event.key === "ArrowUp" && onArrowNavigate) {
        event.preventDefault();
        onArrowNavigate("up");
        return;
      }

      if (event.key === "Enter" && selectedCount === 1 && onEnterActivate) {
        event.preventDefault();
        onEnterActivate();
      }
    };

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [
    disabled,
    onArrowNavigate,
    onCopy,
    onDailyNote,
    onDelete,
    onEnterActivate,
    onFocusSearch,
    onQuickJump,
    onSelectAll,
    selectedCount,
  ]);
}
