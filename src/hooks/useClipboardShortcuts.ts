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
  onArrowNavigate,
  onEnterActivate,
}: {
  selectedCount: number;
  disabled?: boolean;
  onDelete: () => void;
  onCopy: () => void;
  onSelectAll?: () => void;
  onFocusSearch?: () => void;
  onArrowNavigate?: (direction: "up" | "down") => void;
  onEnterActivate?: () => void;
}) {
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;

      // Ctrl+F focus la recherche même depuis un autre élément (sauf si un modal est ouvert).
      if (!disabled && mod && event.key.toLowerCase() === "f" && onFocusSearch) {
        event.preventDefault();
        onFocusSearch();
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
    onDelete,
    onEnterActivate,
    onFocusSearch,
    onSelectAll,
    selectedCount,
  ]);
}
